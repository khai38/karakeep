import { z } from "zod";

export const timeWindowSchema = z.enum(["24h", "7d", "30d", "all"]);
export const modeSchema = z.enum(["once", "watch"]);
export const frequencySchema = z.union([
  z.literal(1),
  z.literal(6),
  z.literal(24),
]);
export const watchDaysSchema = z.union([
  z.literal(3),
  z.literal(7),
  z.literal(30),
]);

export const briefSchema = z.object({
  title: z.string().min(1).max(200),
  summary: z.string().max(2000).default(""),
  entities: z.array(z.string().max(100)).max(20).default([]),
  queries: z.array(z.string().max(200)).max(100).default([]),
  exclude_terms: z.array(z.string().max(100)).max(20).default([]),
  input_fetch_failed: z.boolean().default(false),
});
export type Brief = z.infer<typeof briefSchema>;

export interface Claim {
  text: string;
  evidence: string[];
  numbers: string[];
  event_date: string | null;
  kind: "fact" | "opinion";
}

export interface RefInfo {
  refNo: number;
  domain: string;
  isSocial: boolean;
  isVideo: boolean;
  evidence: string[];
  publishedAt: Date | null;
  firstSeenAt: Date;
  dateOnly: boolean;
}

export interface Bullet {
  text: string;
  refs: number[];
  labels: string[];
}

export interface SummaryBullet {
  text: string;
  refs: number[];
  section: string;
  head: string;
  labels: string[];
}

export interface KeyPointsContent {
  bullets: SummaryBullet[];
  banner?: string;
}
