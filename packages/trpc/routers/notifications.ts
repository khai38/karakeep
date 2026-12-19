import { z } from "zod";

import {
  markAllRead,
  markNotificationRead,
  listNotifications,
  trackEvent,
  unreadCount,
} from "@karakeep/shared-server";

import { authedProcedure, router } from "../index";

export const notificationsAppRouter = router({
  list: authedProcedure
    .input(
      z
        .object({
          unread_only: z.boolean().optional(),
          limit: z.number().int().min(1).max(100).optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) =>
      listNotifications(ctx.db, ctx.user.id, {
        unreadOnly: input?.unread_only,
        limit: input?.limit,
      }),
    ),
  unreadCount: authedProcedure.query(({ ctx }) => ({
    count: unreadCount(ctx.db, ctx.user.id),
  })),
  markRead: authedProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        read: z.boolean().default(true),
      }),
    )
    .mutation(({ ctx, input }) => {
      const ok = markNotificationRead(
        ctx.db,
        ctx.user.id,
        input.id,
        input.read,
      );
      if (!ok) return { ok: false };
      if (input.read) trackEvent(ctx.db, "notification_read", {}, ctx.user.id);
      return { ok: true };
    }),
  markAllRead: authedProcedure.mutation(({ ctx }) => {
    const count = markAllRead(ctx.db, ctx.user.id);
    return { count };
  }),
});
