import { describe, expect, it } from "vitest";

import { BookmarkTypes, ZBookmark } from "../types/bookmarks";
import { toExportFormat, toNetscapeFormat, zExportSchema } from "./exporters";

function linkBookmark(
  url: string,
  title = "title",
  tagNames: string[] = [],
): ZBookmark {
  return {
    id: "id1",
    createdAt: new Date(1700000000000),
    modifiedAt: null,
    title,
    archived: false,
    favourited: false,
    taggingStatus: "success",
    summarizationStatus: null,
    embeddingStatus: null,
    note: null,
    summary: null,
    source: "api",
    userId: "user1",
    tags: tagNames.map((name, i) => ({
      id: `tag${i}`,
      name,
      attachedBy: "ai" as const,
    })),
    assets: [],
    content: {
      type: BookmarkTypes.LINK,
      url,
    },
  };
}

describe("toNetscapeFormat", () => {
  it("exports http and https links", () => {
    const out = toNetscapeFormat([
      linkBookmark("https://example.com/page"),
      linkBookmark("http://example.com/other"),
    ]);
    expect(out).toContain('HREF="https://example.com/page"');
    expect(out).toContain('HREF="http://example.com/other"');
  });

  it("drops links with unsafe schemes", () => {
    const out = toNetscapeFormat([
      linkBookmark("javascript:alert(document.cookie)"),
      linkBookmark("data:text/html,<script>alert(1)</script>"),
      linkBookmark("vbscript:MsgBox(1)"),
      linkBookmark("https://example.com/safe"),
    ]);
    expect(out).not.toContain("javascript:");
    expect(out).not.toContain("data:");
    expect(out).not.toContain("vbscript:");
    expect(out).toContain('HREF="https://example.com/safe"');
  });

  it("escapes HTML metacharacters in the URL attribute", () => {
    const out = toNetscapeFormat([
      linkBookmark("https://example.com/?a=1&b=2"),
    ]);
    expect(out).toContain('HREF="https://example.com/?a=1&amp;b=2"');
  });

  it("escapes HTML metacharacters in the TAGS attribute", () => {
    const out = toNetscapeFormat([
      linkBookmark("https://example.com/page", "innocent title", [
        'pwn"><script>alert(document.domain)</script><a x="',
      ]),
    ]);
    expect(out).not.toContain("<script>");
    expect(out).toContain("&lt;script&gt;");
    expect(out).toContain('TAGS="pwn&quot;&gt;&lt;script&gt;');
  });
});

describe("toExportFormat", () => {
  it("exports visibility, defaulting legacy bookmarks to private", () => {
    const community = {
      ...linkBookmark("https://example.com/community"),
      visibility: "community" as const,
    };
    expect(toExportFormat(community).visibility).toBe("community");
    expect(
      toExportFormat(linkBookmark("https://example.com/legacy")).visibility,
    ).toBe("private");
  });

  it("parses legacy exports as version 1 with private visibility", () => {
    const parsed = zExportSchema.parse({
      bookmarks: [
        {
          createdAt: 123,
          title: "Legacy",
          tags: [],
          content: { type: "link", url: "https://example.com/legacy" },
          note: null,
        },
      ],
    });
    expect(parsed.version).toBe(1);
    expect(parsed.bookmarks[0]?.visibility).toBe("private");
    expect(parsed.ts).toBeUndefined();
  });
});
