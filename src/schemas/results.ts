import * as z from "zod/v4";
import { ERROR_CODES } from "../mcp/errors.js";

export const toolResultSchema = z
  .object({
    status: z.enum(["success", "preview", "failed", "unknown"]),
    operation: z.enum(["send_email", "update_google_doc"]),
    request_id: z.string(),
    replayed: z.boolean(),
    write_status: z.enum([
      "not_attempted",
      "applied",
      "not_applied",
      "unknown",
    ]),
    summary: z.string(),
    data: z.record(z.string(), z.unknown()).nullable(),
    error: z
      .object({
        code: z.enum(ERROR_CODES),
        message: z.string(),
        retryable: z.boolean(),
        details: z.record(z.string(), z.unknown()).optional(),
      })
      .nullable(),
  })
  .strict();
