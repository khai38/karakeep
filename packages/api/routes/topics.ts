import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";

import { MAX_RAW_INPUT } from "@karakeep/shared-server";

import { authMiddleware } from "../middlewares/auth";

const app = new Hono()
  .use(authMiddleware)

  // POST /topics/preview
  .post(
    "/preview",
    zValidator(
      "json",
      z.object({ raw_input: z.string().min(1).max(MAX_RAW_INPUT) }),
    ),
    async (c) => {
      const body = c.req.valid("json");
      const preview = await c.var.api.topics.preview(body);
      return c.json(preview, 200);
    },
  )

  // POST /topics/:id/scan
  .post(
    "/:id/scan",
    zValidator("param", z.object({ id: z.coerce.number().int().positive() })),
    async (c) => {
      const { id } = c.req.valid("param");
      const scan = await c.var.api.topics.scan({ id });
      return c.json(scan, 202);
    },
  );

export default app;
