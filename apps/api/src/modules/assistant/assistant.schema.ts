import { z } from "zod";
import { idParamSchema } from "../../common/http/schemas.js";

export const listBriefingsSchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const briefingIdSchema = idParamSchema;
export type ListBriefingsQuery = z.infer<typeof listBriefingsSchema>;
