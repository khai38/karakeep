import { describe, expect, it } from "vitest";

import { buildVideoFormatSelector } from "./common";

describe("buildVideoFormatSelector", () => {
  it("falls back to filesize_approx and best for formats without exact filesize", () => {
    expect(buildVideoFormatSelector(50)).toBe(
      "best[filesize<50M]/best[filesize_approx<50M]/best",
    );
  });
});
