import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";

import { zCommunityFeedRequestSchema } from "@karakeep/shared/types/community";

import { authMiddleware } from "../middlewares/auth";
import { rejectMutationInReadOnlyMode } from "../middlewares/readOnlyMode";

const app = new Hono()
  .use(authMiddleware)

  // GET /community/feed
  .get(
    "/feed",
    zValidator(
      "query",
      z.object({
        kind: z.enum(["all", "bookmark", "topic", "source"]).optional(),
        q: z.string().max(200).optional(),
        tag: z.string().max(120).optional(),
        sinceDays: z.coerce.number().int().min(1).max(3650).optional(),
        offset: z.coerce.number().int().nonnegative().optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
      }),
    ),
    async (c) => {
      const query = c.req.valid("query");
      const feed = await c.var.api.community.feed(
        zCommunityFeedRequestSchema.parse(query),
      );
      return c.json(feed, 200);
    },
  )

  // GET /community/topics/:id
  .get(
    "/topics/:id",
    zValidator("param", z.object({ id: z.coerce.number().int().positive() })),
    async (c) => {
      const { id } = c.req.valid("param");
      return c.json(await c.var.api.community.getTopic({ id }), 200);
    },
  )

  // GET /community/sources/:id
  .get(
    "/sources/:id",
    zValidator("param", z.object({ id: z.coerce.number().int().positive() })),
    async (c) => {
      const { id } = c.req.valid("param");
      return c.json(await c.var.api.community.getSource({ id }), 200);
    },
  )

  // POST /community/sources/:id/save
  .post(
    "/sources/:id/save",
    rejectMutationInReadOnlyMode,
    zValidator("param", z.object({ id: z.coerce.number().int().positive() })),
    zValidator(
      "json",
      z
        .object({ visibility: z.enum(["private", "community"]).optional() })
        .optional(),
    ),
    async (c) => {
      const { id } = c.req.valid("param");
      const body = c.req.valid("json") ?? {};
      return c.json(
        await c.var.api.community.saveSource({
          id,
          visibility: body.visibility,
        }),
        201,
      );
    },
  )

  // PATCH /community/visibility
  .patch(
    "/visibility",
    rejectMutationInReadOnlyMode,
    zValidator(
      "json",
      z.object({
        kind: z.enum(["bookmark", "topic", "source"]),
        id: z.union([z.string(), z.number().int().positive()]),
        visibility: z.enum(["private", "community"]),
      }),
    ),
    async (c) => {
      const body = c.req.valid("json");
      return c.json(await c.var.api.community.setVisibility(body), 200);
    },
  );

export default app;
