import { createHash } from "node:crypto";

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeys);
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(
      ([a], [b]) => a.localeCompare(b),
    );
    const sorted: Record<string, unknown> = {};
    for (const [key, nested] of entries) {
      sorted[key] = sortKeys(nested);
    }
    return sorted;
  }
  return value;
}

export function canonicalPayloadHash(
  toolName: "send_email" | "update_google_doc",
  payload: Record<string, unknown>,
): string {
  const { dry_run: _dryRun, request_id: _requestId, ...rest } = payload;
  const canonical = {
    tool: toolName,
    payload: sortKeys(rest),
  };
  return createHash("sha256")
    .update(JSON.stringify(canonical))
    .digest("hex");
}
