import * as z from "zod/v4";
import { formatInstructionSchema, sharedInputFields } from "./common.js";

const MAX_TEXT_BYTES = 100 * 1024;

function utf8ByteLength(value: string): number {
  return Buffer.byteLength(value, "utf8");
}

const documentIdSchema = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => !/^https?:\/\//i.test(value), {
    message: "document_id must be a Google document ID, not a URL",
  })
  .refine((value) => !/[/?#]/.test(value), {
    message: "document_id must not contain path or query characters",
  });

export const updateGoogleDocInputSchema = z
  .object({
    ...sharedInputFields,
    document_id: documentIdSchema,
    tab_id: z.string().min(1).optional(),
    mode: z.enum(["append", "format", "append_and_format"]),
    text: z.string().optional(),
    formatting: z.array(formatInstructionSchema).max(100).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const appendMode =
      value.mode === "append" || value.mode === "append_and_format";
    const formatMode =
      value.mode === "format" || value.mode === "append_and_format";

    if (appendMode) {
      if (value.text === undefined || value.text.length === 0) {
        ctx.addIssue({
          code: "custom",
          message: "text is required and nonempty for append modes",
          path: ["text"],
        });
      } else if (utf8ByteLength(value.text) > MAX_TEXT_BYTES) {
        ctx.addIssue({
          code: "custom",
          message: "text must be at most 100 KiB in UTF-8",
          path: ["text"],
        });
      }
    } else if (value.text !== undefined) {
      ctx.addIssue({
        code: "custom",
        message: "text is forbidden in format mode",
        path: ["text"],
      });
    }

    if (formatMode) {
      if (!value.formatting || value.formatting.length === 0) {
        ctx.addIssue({
          code: "custom",
          message: "formatting is required and nonempty for format modes",
          path: ["formatting"],
        });
      } else {
        for (const [index, instruction] of value.formatting.entries()) {
          if (
            instruction.target.type === "appended_range" &&
            value.mode !== "append_and_format"
          ) {
            ctx.addIssue({
              code: "custom",
              message:
                "appended_range targets are only allowed in append_and_format mode",
              path: ["formatting", index, "target"],
            });
          }
        }
      }
    } else if (value.formatting && value.formatting.length > 0) {
      ctx.addIssue({
        code: "custom",
        message: "formatting must be absent or empty for append mode",
        path: ["formatting"],
      });
    }
  });

export type UpdateGoogleDocInput = z.infer<typeof updateGoogleDocInputSchema>;
