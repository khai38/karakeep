# 01 — Search benchmark: SQLite FTS5 vs Meilisearch (Vietnamese)

Date: 2026-12-19. Machine: local dev host (same machine for both engines). Data: V5 production-shaped SQLite copy at `/tmp/ts-v6/migtest/db.db` produced by `tools/v5-migration` (367 documents, 14 topics, 151 summaries). Meilisearch: `getmeili/meilisearch:v1.55.0` (same image pinned in `docker/docker-compose.yml:33`), run in a throwaway loopback container (`127.0.0.1:7701`), development mode, removed after the run. Script: `/tmp/ts-v6/bench-search.mjs` (scratch, outside repo); raw output `/tmp/ts-v6/bench-search.json`.

Not a mock: both engines indexed/queries the real migrated V5 document text. Limit: one topic-heavy 367-doc corpus, single warm JVM/process, no concurrent load, top-20 overlap is not a human relevance judgment.

## Method

- **SQLite FTS5** (current V6 design): `ts_documents_fts` external-content table, `tokenize='unicode61 remove_diacritics 2'`; query built by `buildFtsQuery` in `packages/shared-server/src/topics/search.ts:21-30` from `searchNorm` text (`packages/shared-server/src/topics/text.ts:28-37`): lowercase, strip diacritics, `đ→d`, prefix match `"token"*` AND-joined, top-20 by FTS rank.
- **Meilisearch**: fresh index, `searchableAttributes: ["title","text"]`, default ranking rules (`words,typo,proximity,attribute,sort,exactness`), documents inserted in batches of 200, settings/indexing awaited; query via `POST /indexes/.../search` with `q`, `limit: 20`.
- **Queries**: 14 Vietnamese base terms (`giá vàng`, `SJC`, `ngân hàng nhà nước`, `lãi suất`, `chứng khoán`, `trung quốc`, `lạm phát`, `xuất khẩu`, `bất động sản`, `tỷ giá`, `cổ phiếu`, `thị trường`, `FED`, `điện`) plus diacritic-stripped variants for each → 26 queries. Each query timed 5 warmups + 40 measured iterations (Meilisearch over HTTP incl. JSON serialization).

## Results

| Metric | SQLite FTS5 | Meilisearch 1.55.0 |
|---|---|---|
| Avg median query latency | **0.574 ms** | 3.054 ms |
| Max p95 latency | **1.983 ms** | 7.877 ms |
| Index build time (367 docs) | part of migration (triggers, < tens of ms per batch; no separate service) | 2,265.6 ms (settings + 2 batches + wait) |
| On-disk index footprint | ~1.31 MB (`dbstat` sum of FTS shadow tables) | 31.2 MB (`/meili_data`) |
| Extra runtime dependency | none (same SQLite file) | separate Meilisearch service, sync pipeline, ACL mirroring |
| Vietnamese diacritics | identical hit counts for `giá vàng` vs `gia vang` (50 vs 50), all 13 pairs matched exactly | identical estimated totals for all pairs (e.g. 208 vs 208) |
| Avg top-20 overlap with FTS | — | 0.487 (fuzzy/typo matching returns broader sets, e.g. `giá vàng` 208 vs 50 estimated hits; `SJC` 37 vs 37, overlap 15/20; `FED` 24 vs 24, overlap 18/20) |
| Query with zero hits in both | 0 | 0 |

Full per-query table (`fts_top20 / fts_total / fts_median_ms / meili_top20 / meili_total / meili_median_ms / overlap`):

| Query | Kind | FTS total | FTS med ms | Meili total | Meili med ms | Top-20 overlap |
|---|---|---:|---:|---:|---:|---:|
| giá vàng | co-dau | 50 | 0.894 | 208 | 3.119 | 10 |
| gia vang | khong-dau | 50 | 0.909 | 208 | 3.000 | 10 |
| SJC | co-dau | 37 | 0.120 | 37 | 2.827 | 15 |
| ngân hàng nhà nước | co-dau | 63 | 0.947 | 106 | 4.532 | 7 |
| ngan hang nha nuoc | khong-dau | 63 | 0.894 | 106 | 4.104 | 7 |
| lãi suất | co-dau | 64 | 0.220 | 167 | 2.674 | 15 |
| lai suat | khong-dau | 64 | 0.220 | 167 | 2.492 | 15 |
| chứng khoán | co-dau | 115 | 0.366 | 206 | 3.221 | 6 |
| chung khoan | khong-dau | 115 | 0.329 | 206 | 3.248 | 6 |
| trung quốc | co-dau | 66 | 0.239 | 221 | 2.783 | 11 |
| trung quoc | khong-dau | 66 | 0.276 | 221 | 2.821 | 11 |
| lạm phát | co-dau | 99 | 0.265 | 148 | 2.789 | 4 |
| lam phat | khong-dau | 99 | 0.265 | 148 | 2.805 | 4 |
| xuất khẩu | co-dau | 66 | 0.238 | 121 | 2.580 | 12 |
| xuat khau | khong-dau | 66 | 0.232 | 121 | 2.565 | 12 |
| bất động sản | co-dau | 121 | 0.690 | 137 | 3.694 | 9 |
| bat dong san | khong-dau | 121 | 0.697 | 137 | 3.648 | 9 |
| tỷ giá | co-dau | 112 | 0.870 | 117 | 2.983 | 7 |
| ty gia | khong-dau | 112 | 1.010 | 117 | 3.710 | 7 |
| cổ phiếu | co-dau | 23 | 1.373 | 216 | 3.217 | 17 |
| co phieu | khong-dau | 23 | 1.503 | 216 | 2.694 | 17 |
| thị trường | co-dau | 166 | 0.851 | 172 | 3.079 | 7 |
| thi truong | khong-dau | 166 | 0.862 | 172 | 3.030 | 7 |
| FED | co-dau | 24 | 0.139 | 24 | 2.422 | 18 |
| điện | co-dau | 163 | 0.274 | 163 | 2.645 | 5 |
| dien | khong-dau | 163 | 0.250 | 163 | 2.666 | 5 |

## Interpretation

- **FTS5 wins latency (~5x) and footprint (~24x smaller)**, shares the SQLite transaction with topic/document/summary writes (no sync lag), and already implements V6's ACL visibility (`visibleTopicIds`) inside SQL. Diacritic-insensitive matching is exact: diacritic and non-diacritic queries return identical sets.
- **Meilisearch wins fuzziness/recall**: typo tolerance and prefix behavior return 2–9x more candidates for 2-word Vietnamese phrases (e.g. `giá vàng` 208 vs 50, `cổ phiếu` 216 vs 23), which can surface pages FTS misses due to word-boundary differences. It also does its own diacritic folding correctly. Cost: extra service, 31 MB index for 367 docs, async indexing/sync and ACL duplication, higher latency.
- **Top-20 ordering differs** because ranking models differ; overlap 0.487 is expected, not a bug. No ground-truth relevance labels were collected, so no claim about which ranking is "better".

## Decision (D-19, see `12-DECISIONS.md`)

Keep **SQLite FTS5** as the V6 search engine for topics/documents/summaries/annotations. Reasons: single SQLite DB constraint (`ONE Karakeep SQLite DB`), sub-millisecond latency, no cross-store sync or ACL leak risk, and full Vietnamese parity with/without diacritics. Meilisearch remains available in the Karakeep stack for bookmark search only. Revisit if: corpus grows to ~100k+ documents, search relevance complaints appear, or typo tolerance becomes a requirement; the benchmark script/approach can be rerun and Meilisearch topic indexing added behind the same `searchTopicScanner` interface.
