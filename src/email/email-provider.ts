import type { Principal } from "../auth/principal.js";

export type OutboundEmail = {
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  body: string;
  bodyFormat: "text" | "html";
  messageId: string;
};

export type SendReceipt = {
  messageId: string | null;
  threadId: string | null;
};

export interface EmailProvider {
  send(principal: Principal, message: OutboundEmail): Promise<SendReceipt>;
}
