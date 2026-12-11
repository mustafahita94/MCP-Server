import { existsSync, readFileSync } from "node:fs";
import * as z from "zod/v4";
import { AppError } from "../mcp/errors.js";
import type { Principal } from "../auth/principal.js";

const policySchema = z
  .object({
    allow_send_email: z.boolean().default(true),
    allow_update_google_doc: z.boolean().default(true),
    allowed_recipient_addresses: z.array(z.string().email()).optional(),
    allowed_recipient_domains: z.array(z.string().min(1)).optional(),
    allowed_document_ids: z.array(z.string().min(1)).optional(),
    max_requests_per_minute: z.number().int().positive().optional(),
  })
  .strict();

export type InvocationPolicyConfig = z.infer<typeof policySchema>;

export class InvocationPolicy {
  private readonly config: InvocationPolicyConfig;
  private readonly hits = new Map<string, number[]>();

  constructor(config?: InvocationPolicyConfig) {
    this.config = config ?? {
      allow_send_email: true,
      allow_update_google_doc: true,
    };
  }

  static fromFile(path: string | undefined): InvocationPolicy {
    if (!path) return new InvocationPolicy();
    if (!existsSync(path)) {
      throw new Error(`POLICY_PATH does not exist: ${path}`);
    }
    const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
    const parsed = policySchema.parse(raw);
    return new InvocationPolicy(parsed);
  }

  assertAllowed(options: {
    principal: Principal;
    operation: "send_email" | "update_google_doc";
    recipients?: string[];
    documentId?: string;
  }): void {
    if (
      options.operation === "send_email" &&
      !this.config.allow_send_email
    ) {
      throw new AppError({
        code: "PERMISSION_DENIED",
        message: "send_email is disabled by the invocation policy.",
      });
    }
    if (
      options.operation === "update_google_doc" &&
      !this.config.allow_update_google_doc
    ) {
      throw new AppError({
        code: "PERMISSION_DENIED",
        message: "update_google_doc is disabled by the invocation policy.",
      });
    }

    if (options.operation === "send_email" && options.recipients) {
      for (const recipient of options.recipients) {
        this.assertRecipientAllowed(recipient);
      }
    }

    if (
      options.operation === "update_google_doc" &&
      options.documentId &&
      this.config.allowed_document_ids &&
      !this.config.allowed_document_ids.includes(options.documentId)
    ) {
      throw new AppError({
        code: "PERMISSION_DENIED",
        message: "document_id is not allowed by the invocation policy.",
      });
    }

    this.assertRateLimit(options.principal.userId);
  }

  private assertRecipientAllowed(recipient: string): void {
    const addressAllow = this.config.allowed_recipient_addresses;
    const domainAllow = this.config.allowed_recipient_domains;
    if (!addressAllow && !domainAllow) return;

    const normalized = recipient.toLowerCase();
    const domain = normalized.split("@")[1] ?? "";
    const addressOk = addressAllow
      ? addressAllow.map((v) => v.toLowerCase()).includes(normalized)
      : false;
    const domainOk = domainAllow
      ? domainAllow.map((v) => v.toLowerCase()).includes(domain)
      : false;

    if (!(addressOk || domainOk)) {
      throw new AppError({
        code: "PERMISSION_DENIED",
        message: "Recipient is not allowed by the invocation policy.",
      });
    }
  }

  private assertRateLimit(userId: string): void {
    const limit = this.config.max_requests_per_minute;
    if (!limit) return;
    const now = Date.now();
    const windowStart = now - 60_000;
    const existing = (this.hits.get(userId) ?? []).filter(
      (ts) => ts >= windowStart,
    );
    if (existing.length >= limit) {
      throw new AppError({
        code: "RATE_LIMITED",
        message: "Application rate limit exceeded. Retry later.",
        retryable: true,
      });
    }
    existing.push(now);
    this.hits.set(userId, existing);
  }
}
