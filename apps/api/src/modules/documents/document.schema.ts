import { z } from "zod";
import { paginationQuerySchema } from "../../common/http/schemas.js";

const documentContentSchema = z.record(z.string(), z.unknown()).default({});

export const createDocumentSchema = z.object({
  title: z.string().trim().min(1).max(180),
  content: documentContentSchema,
}).strict();

export const updateDocumentSchema = z.object({
  title: z.string().trim().min(1).max(180).optional(),
  content: documentContentSchema.optional(),
  isArchived: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, { message: "At least one field is required" });

export const listDocumentsQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().min(1).max(100).optional(),
  archived: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
});

export type CreateDocumentInput = z.infer<typeof createDocumentSchema>;
export type UpdateDocumentInput = z.infer<typeof updateDocumentSchema>;
export type ListDocumentsQuery = z.infer<typeof listDocumentsQuerySchema>;
