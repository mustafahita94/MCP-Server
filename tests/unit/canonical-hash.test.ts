import { describe, expect, it } from "vitest";
import { canonicalPayloadHash } from "../../src/store/canonical-hash.js";

describe("canonicalPayloadHash", () => {
  it("excludes dry_run and request_id", () => {
    const a = canonicalPayloadHash("send_email", {
      request_id: "a",
      dry_run: true,
      to: ["a@example.com"],
      subject: "Hello",
      body: "Body",
      body_format: "text",
      cc: [],
      bcc: [],
    });
    const b = canonicalPayloadHash("send_email", {
      request_id: "b",
      dry_run: false,
      to: ["a@example.com"],
      subject: "Hello",
      body: "Body",
      body_format: "text",
      cc: [],
      bcc: [],
    });
    expect(a).toBe(b);
  });

  it("changes when business fields change", () => {
    const a = canonicalPayloadHash("send_email", {
      request_id: "a",
      dry_run: false,
      to: ["a@example.com"],
      subject: "Hello",
      body: "Body",
      body_format: "text",
      cc: [],
      bcc: [],
    });
    const b = canonicalPayloadHash("send_email", {
      request_id: "a",
      dry_run: false,
      to: ["a@example.com"],
      subject: "Hello!",
      body: "Body",
      body_format: "text",
      cc: [],
      bcc: [],
    });
    expect(a).not.toBe(b);
  });
});
