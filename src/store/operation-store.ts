import type { ToolResult } from "../mcp/result.js";

export type OperationKey = {
  userId: string;
  toolName: "send_email" | "update_google_doc";
  requestId: string;
};

export type ClaimResult =
  | { kind: "claimed"; operationId: string }
  | { kind: "replay"; result: ToolResult }
  | { kind: "conflict" }
  | { kind: "in_progress" }
  | { kind: "unknown"; result: ToolResult };

export interface OperationStore {
  claim(key: OperationKey, payloadHash: string): Promise<ClaimResult>;
  markDispatched(operationId: string): Promise<void>;
  complete(operationId: string, result: ToolResult): Promise<void>;
  failBeforeWrite(operationId: string, result: ToolResult): Promise<void>;
  markUnknown(operationId: string, result: ToolResult): Promise<void>;
  recoverAbandoned(): Promise<number>;
  deleteExpired(now: Date): Promise<number>;
  close(): void;
}
