import { REDUCE_SYSTEM } from "./prompts";
import { callLlmJson } from "./llm";
import type { LlmDeps, LlmUsageContext } from "./llm";
import {
  formatDateVi,
  makeUntrustedDelimiters,
  stripDelimiters,
  unsupportedNumbers,
} from "./text";
import type { Brief, Claim, RefInfo, SummaryBullet } from "./types";

export interface VerifyProblem {
  bullet: number;
  kind: "missing_ref" | "unknown_ref" | "number_mismatch" | "number_words";
  detail: string;
}

export interface VerifiedBullet extends SummaryBullet {
  labels: string[];
}

export interface VerifyResult {
  bullets: VerifiedBullet[];
  problems: VerifyProblem[];
}

const MAX_BULLETS = 10;
const MAX_OPINION_BULLETS = 2;
const OPINION_PREFIX = "Dư luận trên mạng xã hội";
const OPINION_SECTION = "Dư luận";
const MARKER_RE = /\[\s*(\d+(?:\s*,\s*\d+)*)\s*\]/g;

export function selectClaims(
  claimsByRef: Record<number, Claim[]>,
  refs: Record<number, RefInfo> | null,
  window: string,
): Record<number, Claim[]> {
  const cap = window === "all" ? 60 : 200;
  const order = Object.keys(claimsByRef)
    .map(Number)
    .filter((n) => (claimsByRef[n]?.length ?? 0) > 0)
    .sort((a, b) => {
      const da = refs?.[a]?.publishedAt?.getTime() ?? 0;
      const db = refs?.[b]?.publishedAt?.getTime() ?? 0;
      return db - da || a - b;
    });
  const picked: Record<number, Claim[]> = {};
  let total = 0;
  let depth = 0;
  while (total < cap && order.some((n) => depth < claimsByRef[n].length)) {
    for (const n of order) {
      if (total >= cap) break;
      if (depth < claimsByRef[n].length) {
        (picked[n] ??= []).push(claimsByRef[n][depth]);
        total++;
      }
    }
    depth++;
  }
  const sorted: Record<number, Claim[]> = {};
  for (const n of Object.keys(picked)
    .map(Number)
    .sort((a, b) => a - b))
    sorted[n] = picked[n];
  return sorted;
}

function quoteText(quote: string): string {
  return stripDelimiters(quote).replace(/"/g, "'").replace(/\|/g, "/");
}

export function claimLines(
  claimsByRef: Record<number, Claim[]>,
  refs: Record<number, RefInfo> | null,
): string[] {
  const out: string[] = [];
  for (const n of Object.keys(claimsByRef)
    .map(Number)
    .sort((a, b) => a - b)) {
    const info = refs?.[n];
    const domain = info?.domain ?? "?";
    const date = info?.publishedAt
      ? formatDateVi(info.publishedAt)
      : "không rõ ngày";
    const social = info?.isSocial ? ", social" : "";
    for (const claim of claimsByRef[n]) {
      const quotes = claim.evidence.map((q) => `"${quoteText(q)}"`).join(" | ");
      const kind = info?.isVideo ? "video" : claim.kind;
      out.push(
        `[${n}] (${domain}, ${date}, ${kind}${social}) ${stripDelimiters(claim.text)} — trích: ${quotes}`,
      );
    }
  }
  return out;
}

export function buildReduceUserMessage(
  brief: Brief,
  claimsByRef: Record<number, Claim[]>,
  refs: Record<number, RefInfo> | null,
  feedback?: string[],
): string {
  const delims = makeUntrustedDelimiters();
  const lines = [
    `Topic: ${stripDelimiters(brief.title)}`,
    `Summary: ${stripDelimiters(brief.summary ?? "")}`,
    delims.open,
    ...claimLines(claimsByRef, refs),
    delims.close,
  ];
  if (feedback?.length) {
    lines.push("Previous attempt problems:", ...feedback.map((f) => `- ${f}`));
  }
  return lines.join("\n");
}

function labelText(value: unknown, maxWords: number): string {
  if (typeof value !== "string") return "";
  const text = value
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[:\s–—-]+|[:\s–—.,;-]+$/g, "");
  if (
    !text ||
    text.length > 60 ||
    text.split(" ").length > maxWords ||
    /\d/.test(text)
  )
    return "";
  return text;
}

function parseBulletItems(items: unknown, withLabels = false): SummaryBullet[] {
  if (!Array.isArray(items))
    throw new Error("reduce response has no valid 'bullets' list");
  const out: SummaryBullet[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object")
      throw new Error("reduce bullet item is not an object");
    const rec = item as Record<string, unknown>;
    const rawText = rec.text;
    if (typeof rawText !== "string")
      throw new Error("reduce bullet has no text");
    const text = rawText.trim();
    if (!text) continue;
    const refs = new Set<number>();
    if (Array.isArray(rec.refs)) {
      for (const r of rec.refs)
        if (typeof r === "number" && Number.isInteger(r)) refs.add(r);
    }
    for (const m of text.matchAll(MARKER_RE)) {
      for (const part of m[1].split(",")) refs.add(Number(part.trim()));
    }
    out.push({
      text,
      refs: [...refs].sort((a, b) => a - b),
      section: withLabels ? labelText(rec.section, 7) : "",
      head: withLabels ? labelText(rec.head, 8) : "",
      labels: [],
    });
  }
  return out;
}

function isOpinion(bullet: { text: string }): boolean {
  return bullet.text
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .toLowerCase()
    .startsWith(OPINION_PREFIX.toLowerCase());
}

function refEvidence(ref: RefInfo): string[] {
  const dates = ref.publishedAt
    ? [formatDateVi(ref.publishedAt), formatDateVi(ref.publishedAt)]
    : [];
  const uniqueDates = [...new Set(dates)];
  return ref.evidence.map((q) =>
    uniqueDates.length ? `${q} (${uniqueDates.join(", ")})` : q,
  );
}

export function verifyBullets(
  bullets: SummaryBullet[],
  refs: Record<number, RefInfo>,
): VerifyProblem[] {
  const problems: VerifyProblem[] = [];
  bullets.forEach((bullet, index) => {
    if (bullet.refs.length === 0) {
      problems.push({ bullet: index, kind: "missing_ref", detail: "" });
      return;
    }
    const known = bullet.refs.filter((r) => refs[r]);
    for (const r of bullet.refs) {
      if (!refs[r])
        problems.push({
          bullet: index,
          kind: "unknown_ref",
          detail: String(r),
        });
    }
    if (known.length === 0) return;
    const evidence = known.flatMap((r) => refEvidence(refs[r]));
    const bad = unsupportedNumbers(bullet.text, evidence);
    if (bad.length > 0) {
      problems.push({
        bullet: index,
        kind: "number_mismatch",
        detail: bad.join(", "),
      });
    }
  });
  return problems;
}

function countsAsSource(ref: RefInfo): boolean {
  return !ref.isSocial && !ref.isVideo;
}

export function applyLabels(
  bullets: SummaryBullet[],
  refs: Record<number, RefInfo>,
  problems: VerifyProblem[],
): VerifiedBullet[] {
  const kindsByBullet = new Map<number, Set<string>>();
  for (const p of problems) {
    if (!kindsByBullet.has(p.bullet)) kindsByBullet.set(p.bullet, new Set());
    kindsByBullet.get(p.bullet)!.add(p.kind);
  }
  return bullets.map((bullet, i) => {
    const labels = [...bullet.labels];
    const kinds = kindsByBullet.get(i) ?? new Set<string>();
    if (kinds.has("number_mismatch")) labels.push("number_mismatch");
    const known = bullet.refs.map((r) => refs[r]).filter(Boolean);
    if (known.length > 0) {
      if (known.every((r) => r.isSocial)) labels.push("opinion");
      else if (
        new Set(known.filter(countsAsSource).map((r) => r.domain)).size < 2
      )
        labels.push("unverified");
    }
    return { ...bullet, labels: [...new Set(labels)] };
  });
}

function socialOnlyOpinions(
  bullets: SummaryBullet[],
  refs: Record<number, RefInfo>,
): SummaryBullet[] {
  const kept: SummaryBullet[] = [];
  for (const bullet of bullets) {
    if (!isOpinion(bullet)) {
      kept.push(bullet);
      continue;
    }
    const social = bullet.refs.filter((r) => refs[r]?.isSocial);
    if (social.length === 0) continue;
    let text = bullet.text.replace(MARKER_RE, (_, group: string) =>
      group
        .split(",")
        .map((x) => Number(x.trim()))
        .filter((n) => social.includes(n))
        .map((n) => `[${n}]`)
        .join(""),
    );
    text = text.replace(/ {2,}/g, " ").trim();
    if (!text.endsWith("]")) text += ` ${social.map((n) => `[${n}]`).join("")}`;
    kept.push({
      ...bullet,
      text,
      refs: social,
      section: OPINION_SECTION,
      head: "",
    });
  }
  return kept;
}

function capBullets(bullets: SummaryBullet[]): SummaryBullet[] {
  const tail = bullets.filter(isOpinion).slice(0, MAX_OPINION_BULLETS);
  const head = bullets.filter((b) => !tail.includes(b));
  return [...head.slice(0, MAX_BULLETS - tail.length), ...tail];
}

function groupSections(bullets: SummaryBullet[]): SummaryBullet[] {
  const groups = new Map<string | null, SummaryBullet[]>();
  const names = new Map<string, string>();
  const tail: SummaryBullet[] = [];
  for (const source of bullets) {
    const bullet = { ...source };
    if (isOpinion(bullet)) {
      bullet.section = OPINION_SECTION;
      bullet.head = "";
      tail.push(bullet);
      continue;
    }
    let key: string | null = bullet.section
      ? bullet.section.toLowerCase()
      : null;
    if (key === OPINION_SECTION.toLowerCase()) key = null;
    if (key !== null) {
      if (!names.has(key)) names.set(key, bullet.section);
      bullet.section = names.get(key)!;
    }
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(bullet);
  }
  const unnamed = groups.get(null) ?? [];
  groups.delete(null);
  return [...[...groups.values()].flat(), ...unnamed, ...tail];
}

function describeProblem(p: VerifyProblem): string {
  return `bullet ${p.bullet + 1} ${p.kind}${p.detail ? `: ${p.detail}` : ""}`;
}

export async function summarizeAndVerify(
  db: Parameters<typeof callLlmJson>[0],
  brief: Brief,
  claimsByRef: Record<number, Claim[]>,
  refs: Record<number, RefInfo>,
  opts: {
    window: string;
    ctx: LlmUsageContext;
    deps?: LlmDeps;
    newRefs?: Set<number>;
  },
): Promise<{
  bullets: VerifiedBullet[];
  problems: VerifyProblem[];
  model: string;
  truncated: boolean;
  newRefs: Set<number>;
  content: Record<string, unknown>;
}> {
  const filteredClaims: Record<number, Claim[]> = {};
  for (const n of Object.keys(claimsByRef).map(Number)) {
    if (refs[n]) filteredClaims[n] = claimsByRef[n];
  }
  const selected = selectClaims(filteredClaims, refs, opts.window);

  async function attempt(
    feedback?: string[],
  ): Promise<{ bullets: SummaryBullet[]; model: string; truncated: boolean }> {
    const result = await callLlmJson<{ bullets?: unknown }>(
      db,
      "reduce",
      REDUCE_SYSTEM,
      buildReduceUserMessage(brief, selected, refs, feedback),
      { ctx: opts.ctx, deps: opts.deps, maxTokens: 6000, route: "scan" },
    );
    const parsed = parseBulletItems(result.data?.bullets, true);
    return {
      bullets: socialOnlyOpinions(parsed, refs),
      model: result.model,
      truncated: result.truncated,
    };
  }

  let current = await attempt();
  let problems = verifyBullets(current.bullets, refs);
  if (problems.length > 0) {
    try {
      const retried = await attempt(problems.map(describeProblem));
      if (!(retried.truncated && !current.truncated)) {
        current = retried;
      }
    } catch {
      // keep first result; billed attempt recorded by callLlmJson
    }
  }
  problems = verifyBullets(current.bullets, refs);
  const bad = new Set(
    problems
      .filter((p) => p.kind === "missing_ref" || p.kind === "unknown_ref")
      .map((p) => p.bullet),
  );
  let bullets = current.bullets.filter((_, i) => !bad.has(i));
  problems = verifyBullets(bullets, refs);
  if (bullets.length > MAX_BULLETS) {
    bullets = capBullets(bullets);
    problems = verifyBullets(bullets, refs);
  }
  bullets = groupSections(bullets);
  problems = verifyBullets(bullets, refs);
  const labelled = applyLabels(bullets, refs, problems);
  for (const b of labelled) {
    if (isOpinion(b) && !b.labels.includes("opinion")) b.labels.push("opinion");
  }
  const newRefs = opts.newRefs ?? new Set<number>();
  const content: Record<string, unknown> = {
    bullets: labelled,
    new_since_last: labelled.filter((b) => b.refs.some((r) => newRefs.has(r))),
    ...(current.truncated ? { banner: "truncated" } : {}),
  };
  return {
    bullets: labelled,
    problems,
    model: current.model,
    truncated: current.truncated,
    newRefs,
    content,
  };
}
