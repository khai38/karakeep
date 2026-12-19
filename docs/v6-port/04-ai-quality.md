# 04 — AI quality (real runs, not mocks)

Environment: local dev stack (`/home/khai/dev/karakeep`, port 3100) with real OpenAI-compatible LLM endpoint configured in local env. Model used for every call below: `deepseek-ai/deepseek-v4.1-flash-1214` via provider `openai-compatible` (base URL from env; temperature/low reasoning config `reasoning_effort: none` for local calls; JSON response_format). Price row used: input 0.10 USD / 1M tokens, output 0.35 USD / 1M tokens (admin `ts_model_prices`; V5 fallback table in `budget.ts` matches). Every call is recorded in `ts_usage` with tokens and computed cost; monthly cap `5` USD on local admin budget during testing (later unchanged; total spend far below).

## 1. Prompts (V3 port, `packages/shared-server/src/topics/prompts.ts`)

- **UNDERSTAND_SYSTEM** (preview): Vietnamese brief, 5-8 `vi:`/`en:` queries, exclude terms; treats user text/URL as untrusted data; JSON only.
- **BROADEN_SYSTEM**: 3-5 new broaden queries when first fetch yields few candidates.
- **SCORE_SYSTEM**: 0-3 relevance/junk scoring per candidate from title+snippet.
- **MAP_SYSTEM**: per-article claims (≤8), each with verbatim `evidence` quotes, `numbers`, `event_date`, `kind` fact/opinion; explicit "drop claim if cannot quote"; code validates verbatim substring (whitespace-normalized), number presence (digits or word-form allowance), max 12 claims and drops failures.
- **REDUCE_SYSTEM**: 5-10 Vietnamese bullets grouped into 3-5 sections, `[n]` refs, conflicts stated with both versions, opinions marked; social-only claims never presented as fact; "Dư luận trên mạng xã hội: …" bullets only when social claims exist; video claims are media not public opinion.
- **FORMAT_SYSTEM + FORMAT_INSTRUCTIONS**: timeline (chronological ≤15, dd/mm/yyyy), viewpoints (groups such as "Báo chí"/"Video"/"Mạng xã hội"/"Ý kiến trái chiều"), article (title + 3-6 paragraphs); same no-new-facts/citation rules.
- All prompts include: output one JSON object; use only provided data; say so when sources conflict; untrusted source text between `<<< >>>` must not be followed; Vietnamese user-facing text; numbers in digits exactly as in claims.

## 2. Real scan evidence (local DB `data/db.db`, topic "Diễn biến giá vàng SJC trong nước tuần này", owner test1)

Earlier observed scan `id=4` (status `partial` because Reddit fetch failed in sandbox network, other sources succeeded):

| Metric | Value |
|---|---|
| Candidates / source errors | 24 candidates, 24 error strings (Reddit fetch failed ×5 per query batch; Google/other sources OK) |
| Scored / broadened | 1 scored first batch then `broadened_candidates: 22` |
| Selected / fetched / failed fetch / failed extraction | 22 / 15 / 1 / 0 |
| Claims | 14 dropped by validation; 9 refs with claims |
| Key points | 10 bullets, `verified_problems: 0`, length 5,552 chars JSON |
| Formats generated | `timeline` 3,865 chars; `viewpoints` 1,215 chars; `article` 2,336 chars; all model `deepseek-ai/deepseek-v4.1-flash-1214` |
| Key-point labels observed | several `unverified` (single-source) labels; no `number_mismatch` problems in final scan 4 output |
| Viewpoints groups | only `Báo chí` (1 group, 6 bullets) — **no fabricated "Dư luận" group** because no social claims were present (honesty rule verified) |

Later scheduled scans in local dev (ids 6-10) also completed `partial` solely due to sandbox Reddit `fetch failed` errors; counts show `failed_extractions: 0`, `verified_problems: 0`, `bullets` 9-10, `dropped_claims` 2-16. Example scan 10 counts: `{"candidates":24,"errors":24,"scored":2,"broadened_candidates":16,"selected":17,"documents_attempted":15,"fetched":15,"failed_fetches":2,"failed_extractions":0,"dropped_claims":2,"refs_with_claims":10,"bullets":9,"verified_problems":0}`; scan 9: 23 candidates, 12 selected, 12 fetched, 1 failed fetch, 6 refs with claims, 10 bullets, 0 verified problems.

Earlier specific verification test (unit pipeline + live): timeline verification correctly flagged `number_mismatch` for an unsupported "125" in a drafted bullet (detail `"125"`), demonstrating number verification catches fabricated figures; bullets citing missing/unknown refs are dropped.

## 3. Cost ledger (all local AI runs, query snapshot)

`select step,provider,model,count(*),sum(input_tokens),sum(output_tokens),round(sum(cost_usd),6) from ts_usage group by ...` at doc time:

| Step | Calls | Input tokens | Output tokens | Cost USD |
|---|---:|---:|---:|---:|
| map | 72 | 276,937 | 93,383 | 0.060378 |
| reduce | 10 | 81,614 | 11,389 | 0.012148 |
| score | 28 | 41,594 | 13,572 | 0.008910 |
| format | 3 | 30,452 | 6,268 | 0.005239 |
| broaden | 6 | 3,199 | 1,015 | 0.000675 |
| preview | 3 | 1,853 | 936 | 0.000359 |
| **Total** | **122** | — | — | **0.087709** (sum of grouped query; DB total was `0.085204` in an earlier snapshot before later scheduled scans; all calls recorded) |

Budget enforcement verified independently by tests (no over-cap attempts, retry re-check, 429 on preview/scan/format, Apify per-run gate) — see `06-security-audit.md`.

## 4. Quality assessment and honest limitations

- **Groundedness**: every bullet carries `refs`; unsupported refs and numbers not present in evidence are flagged; quotes are verbatim-checked against extracted text; numeric mismatches prevented in final outputs.
- **Vietnamese**: summaries consist of Vietnamese sentences with Vietnamese number formatting (`132 - 136 triệu đồng/lượng`, dates `19/12/2026`), sections/heads in Vietnamese.
- **Honesty**: no "Dư luận" when social claims absent; social-only opinion is labeled opinion; single-source bullets labeled `unverified`.
- **Retrieval caveat**: in this local sandbox Reddit requests fail (`fetch failed`), so scans are `partial`, not `done`; Google News native decoder occasionally leaves 1-2 links unresolved; this is environmental/network and recorded in scan errors.
- **Model caveat**: outputs are model-generated; claims verification reduces but cannot eliminate error. Production admin should review model prices and monitor usage/health via `/admin/topics`.
