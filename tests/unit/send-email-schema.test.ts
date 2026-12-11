import { describe, expect, it } from "vitest";
import { sendEmailInputSchema } from "../../src/schemas/send-email.js";

describe("sendEmailInputSchema", () => {
  it("rejects header injection in subject", () => {
    const result = sendEmailInputSchema.safeParse({
      request_id: "x",
      to: ["a@example.com"],
      subject: "Hello\nBcc: evil@example.com",
      body: "hi",
    });
    expect(result.success).toBe(false);
  });

  it("applies defaults and accepts a valid request", () => {
    const result = sendEmailInputSchema.parse({
      request_id: "email-1",
      to: ["a@example.com"],
      subject: "Hello",
      body: "Body",
    });
    expect(result.dry_run).toBe(false);
    expect(result.body_format).toBe("text");
    expect(result.cc).toEqual([]);
  });

  it("rejects oversized recipient lists", () => {
    const to = Array.from({ length: 51 }, (_, i) => `u${i}@example.com`);
    const result = sendEmailInputSchema.safeParse({
      request_id: "x",
      to,
      subject: "Hello",
      body: "Body",
    });
    expect(result.success).toBe(false);
  });
});
