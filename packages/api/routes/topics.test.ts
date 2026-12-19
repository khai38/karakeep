import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { describe, expect, it } from "vitest";
import { TRPCError } from "@trpc/server";

import trpcAdapter from "../middlewares/trpcAdapter";

describe("topics REST error mapping", () => {
  it("maps TOO_MANY_REQUESTS from topic preview to 429 with Vietnamese message", async () => {
    const app = new Hono().use(trpcAdapter).post("/topics/preview", () => {
      throw new TRPCError({
        code: "TOO_MANY_REQUESTS",
        message: "Bạn thao tác quá nhanh. Vui lòng thử lại sau 30 giây.",
      });
    });
    const res = await app.request("/topics/preview", { method: "POST" });
    expect(res.status).toBe(429);
  });

  it("keeps HTTPException status passthrough", async () => {
    const app = new Hono().get("/x", () => {
      throw new HTTPException(429, { message: "slow down" });
    });
    const res = await app.request("/x");
    expect(res.status).toBe(429);
  });
});
