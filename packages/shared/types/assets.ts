import { z } from "zod";

export const zAssetSignedTokenSchema = z.object({
  assetId: z.string(),
  userId: z.string(),
  // Set when the token was issued to a non-owner viewing a community
  // bookmark; the public route rechecks live visibility before serving.
  community: z.boolean().optional(),
});
