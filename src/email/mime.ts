import { randomBytes } from "node:crypto";
import nodemailer from "nodemailer";

export type MimeMessageInput = {
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  body: string;
  bodyFormat: "text" | "html";
  messageId?: string;
};

export async function buildRawMimeMessage(
  input: MimeMessageInput,
): Promise<{ raw: string; messageId: string }> {
  const transport = nodemailer.createTransport({
    streamTransport: true,
    buffer: true,
    newline: "unix",
  });

  const messageId =
    input.messageId ??
    `<${randomBytes(16).toString("hex")}@workspace-actions-mcp.local>`;

  const info = await transport.sendMail({
    from: input.from,
    to: input.to.join(", "),
    cc: input.cc.length > 0 ? input.cc.join(", ") : undefined,
    bcc: input.bcc.length > 0 ? input.bcc.join(", ") : undefined,
    subject: input.subject,
    text: input.bodyFormat === "text" ? input.body : undefined,
    html: input.bodyFormat === "html" ? input.body : undefined,
    messageId,
  });

  const buffer = info.message as Buffer;
  const raw = buffer
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");

  return { raw, messageId };
}
