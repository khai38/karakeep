# Sao Việt Bookmark CLI

Command-line client for Sao Việt Bookmark (based on Karakeep). The bundle in
`/downloads` (`saoviet-bookmark-cli.tar.gz`) contains:

- `cli/index.mjs` — self-contained CLI (Node.js 22+)
- `mcp/index.js` — self-contained MCP server
- `sdk/` — TypeScript SDK dist (`index.js`, `index.d.ts`, `karakeep-api.d.ts`); install `openapi-fetch` when importing it
- `LICENSE` — AGPL-3.0 license text

## Quick start

```bash
export KARAKEEP_API_KEY="<API key from Settings → API Keys>"
node cli/index.mjs --help
node cli/index.mjs bookmark add --link https://example.com --private
node cli/index.mjs bookmark list
```

The CLI defaults to `https://topic.aisaoviet.com`. Override with
`--server <url>` or `KARAKEEP_SERVER_ADDR` if your instance differs.

`bookmark add --private` keeps a new bookmark private; omit it to use the
server default (community for logged-in users). Imports and RSS feeds always
default to private.

## MCP

See `mcp/README.md` or the Downloads page. Set `KARAKEEP_API_KEY`, optionally
`KARAKEEP_API_ADDR` (default `https://topic.aisaoviet.com`), and run
`node mcp/index.js` as an MCP stdio server.

## SDK

```ts
import { createKarakeepClient } from "./sdk/index.js";

const client = createKarakeepClient({
  baseUrl: "https://topic.aisaoviet.com/api/v1",
  apiKey: process.env.KARAKEEP_API_KEY!,
});
```

This is a modified distribution of Karakeep under AGPL-3.0. Source code is
available at `/source` on the server.
