import { describe, expect, it } from "vitest";

import { safeHttpUrl } from "./safeUrl";

describe("safeHttpUrl", () => {
  it("keeps http and https links", () => {
    expect(safeHttpUrl("https://example.com/a?b=1")).toBe(
      "https://example.com/a?b=1",
    );
    expect(safeHttpUrl("http://example.com")).toBe("http://example.com/");
  });

  it("drops javascript, data and malformed URLs", () => {
    expect(safeHttpUrl("javascript:alert(1)")).toBeUndefined();
    expect(
      safeHttpUrl("data:text/html,<script>alert(1)</script>"),
    ).toBeUndefined();
    expect(safeHttpUrl("not a url")).toBeUndefined();
    expect(safeHttpUrl(null)).toBeUndefined();
    expect(safeHttpUrl("")).toBeUndefined();
  });
});
