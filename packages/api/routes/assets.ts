import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";

import { Asset } from "@karakeep/trpc/models/assets";

import { apiKeyScopeMiddleware } from "../middlewares/apiKeyScopes";
import { authMiddleware } from "../middlewares/auth";
import { createRateLimitMiddleware } from "../middlewares/rateLimit";
import { rejectMutationInReadOnlyMode } from "../middlewares/readOnlyMode";
import { getAssetDownloadUrl, serveAsset } from "../utils/assets";
import { uploadAsset, uploadBodyLimit } from "../utils/upload";

const app = new Hono()
  .use(authMiddleware)
  .post(
    "/",
    rejectMutationInReadOnlyMode,
    apiKeyScopeMiddleware("assets", "readwrite"),
    createRateLimitMiddleware({
      name: "assets.upload",
      windowMs: 60 * 1000,
      maxRequests: 30,
    }),
    uploadBodyLimit,
    zValidator(
      "form",
      z
        .object({ file: z.instanceof(File) })
        .or(z.object({ image: z.instanceof(File) })),
    ),
    async (c) => {
      const body = c.req.valid("form");
      const up = await uploadAsset(c.var.ctx.user, c.var.ctx.db, body);
      if ("error" in up) {
        return c.json({ error: up.error }, up.status);
      }
      return c.json({
        assetId: up.assetId,
        contentType: up.contentType,
        size: up.size,
        fileName: up.fileName,
      });
    },
  )
  .get(
    "/:assetId/signed-url",
    apiKeyScopeMiddleware("assets", "read"),
    async (c) => {
      const assetId = c.req.param("assetId");
      const asset = await Asset.fromId(c.var.ctx, assetId);
      const isCommunityView =
        asset.asset.userId !== c.var.ctx.user.id &&
        !!asset.asset.bookmarkId &&
        asset.asset.assetType !== "avatar";
      if (isCommunityView) {
        // Community viewers get a short-lived signed URL that is rechecked
        // against live visibility on every request, with no presigned bypass.
        const expiresAt = Date.now() + 60_000;
        await getAssetDownloadUrl(asset.asset, {
          tokenExpiresAt: Date.now() + 30_000,
        });
        return c.json({
          assetId,
          signedUrl: Asset.getPublicSignedAssetUrl(
            assetId,
            asset.asset.userId,
            expiresAt,
            true,
          ),
          expiresAt: new Date(expiresAt).toISOString(),
        });
      }
      const { url, expiresAt } = await getAssetDownloadUrl(asset.asset);

      return c.json({
        assetId,
        signedUrl:
          url ??
          Asset.getPublicSignedAssetUrl(assetId, asset.asset.userId, expiresAt),
        expiresAt: new Date(expiresAt).toISOString(),
      });
    },
  )
  .get("/:assetId", apiKeyScopeMiddleware("assets", "read"), async (c) => {
    const assetId = c.req.param("assetId");

    const asset = await Asset.fromId(c.var.ctx, assetId);
    await asset.ensureCanView();

    return await serveAsset(
      c,
      asset.asset,
      undefined,
      asset.asset.userId !== c.var.ctx.user.id,
    );
  });

export default app;
