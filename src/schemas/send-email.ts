import * as z from "zod/v4";
import { sharedInputFields } from "./common.js";

const MAX_BODY_BYTES = 100 * 1024;
const MAX_SUBJECT_BYTES = 998;
const MAX_RECIPIENTS = 50;

function utf8ByteLength(value: string): number {
  return Buffer.byteLength(value, "utf8");
}

function hasHeaderInjection(value: string): boolean {
  return /[\r\n\u0000]/.test(value);
}

const emailAddressSchema = z
  .string()
  .trim()
  .min(1)
  .max(320)
  .refine((value) => !hasHeaderInjection(value), {
    message: "Email address must not contain CR/LF",
  })
  .refine((value) => !/[<>"]/.test(value), {
    message: "Display names are not supported; supply a bare email address",
  })
  .refine(
    (value) =>
      /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/.test(
        value,
      ),
    { message: "Invalid email address" },
  );

export const sendEmailInputSchema = z
  .object({
    ...sharedInputFields,
    to: z.array(emailAddressSchema).min(1),
    cc: z.array(emailAddressSchema).default([]),
    bcc: z.array(emailAddressSchema).default([]),
    subject: z
      .string()
      .min(1)
      .refine((value) => !hasHeaderInjection(value), {
        message: "Subject must not contain CR/LF or NUL",
      })
      .refine((value) => utf8ByteLength(value) <= MAX_SUBJECT_BYTES, {
        message: `Subject must be at most ${MAX_SUBJECT_BYTES} UTF-8 bytes`,
      }),
    body: z
      .string()
      .min(1)
      .refine((value) => utf8ByteLength(value) <= MAX_BODY_BYTES, {
        message: "Body must be at most 100 KiB in UTF-8",
      }),
    body_format: z.enum(["text", "html"]).default("text"),
  })
  .strict()
  .superRefine((value, ctx) => {
    const total = value.to.length + value.cc.length + value.bcc.length;
    if (total > MAX_RECIPIENTS) {
      ctx.addIssue({
        code: "custom",
        message: `Combined recipient count must be at most ${MAX_RECIPIENTS}`,
        path: ["to"],
      });
    }
  });

export type SendEmailInput = z.infer<typeof sendEmailInputSchema>;
