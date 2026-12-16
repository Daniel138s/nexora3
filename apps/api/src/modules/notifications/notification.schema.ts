import { z } from "zod";
import { paginationQuerySchema } from "../../common/http/schemas.js";

export const notificationIdSchema = z.object({ id: z.uuid() });
export const notificationListQuerySchema = paginationQuerySchema.extend({
  unreadOnly: z.enum(["true", "false"]).transform((value) => value === "true").default(false),
});
export type NotificationListQuery = z.infer<typeof notificationListQuerySchema>;
