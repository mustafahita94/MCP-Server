import * as z from "zod/v4";

export const requestIdSchema = z
  .string()
  .min(1)
  .max(128)
  .describe(
    "Caller-generated identifier reused when retrying the same intended write",
  );

export const dryRunSchema = z
  .boolean()
  .default(false)
  .describe("Validate and preview without performing a provider write");

export const sharedInputFields = {
  request_id: requestIdSchema,
  dry_run: dryRunSchema,
};

export const hexColorSchema = z
  .string()
  .regex(/^#[0-9A-Fa-f]{6}$/, "Color must be #RRGGBB");

export const namedStyleSchema = z.enum([
  "NORMAL_TEXT",
  "TITLE",
  "SUBTITLE",
  "HEADING_1",
  "HEADING_2",
  "HEADING_3",
  "HEADING_4",
  "HEADING_5",
  "HEADING_6",
]);

export const alignmentSchema = z.enum([
  "START",
  "CENTER",
  "END",
  "JUSTIFIED",
]);

export const textStyleSchema = z
  .object({
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    underline: z.boolean().optional(),
    font_size_pt: z.number().min(1).max(400).optional(),
    font_family: z.string().min(1).max(100).optional(),
    foreground_color: hexColorSchema.optional(),
  })
  .strict();

export const paragraphStyleSchema = z
  .object({
    named_style_type: namedStyleSchema.optional(),
    alignment: alignmentSchema.optional(),
  })
  .strict();

export const appendedRangeTargetSchema = z
  .object({
    type: z.literal("appended_range"),
    start_offset: z.number().int().min(0),
    end_offset: z.number().int().min(0),
  })
  .strict();

export const textMatchTargetSchema = z
  .object({
    type: z.literal("text_match"),
    text: z.string().min(1).refine((value) => !value.includes("\n"), {
      message: "text_match text must not contain a newline",
    }),
    occurrence: z
      .union([z.number().int().positive(), z.literal("all")])
      .optional(),
  })
  .strict();

export const formatTargetSchema = z.discriminatedUnion("type", [
  appendedRangeTargetSchema,
  textMatchTargetSchema,
]);

export const formatInstructionSchema = z
  .object({
    target: formatTargetSchema,
    text_style: textStyleSchema.optional(),
    paragraph_style: paragraphStyleSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const hasTextStyle =
      value.text_style && Object.keys(value.text_style).length > 0;
    const hasParagraphStyle =
      value.paragraph_style && Object.keys(value.paragraph_style).length > 0;
    if (!hasTextStyle && !hasParagraphStyle) {
      ctx.addIssue({
        code: "custom",
        message:
          "Each formatting instruction requires a nonempty text_style or paragraph_style",
        path: ["text_style"],
      });
    }
  });
