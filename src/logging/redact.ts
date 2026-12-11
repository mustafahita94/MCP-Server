const SENSITIVE_KEYS = new Set([
  "authorization",
  "access_token",
  "refresh_token",
  "client_secret",
  "token",
  "password",
  "bcc",
  "body",
  "text",
]);

export function redactValue(key: string, value: unknown): unknown {
  const normalized = key.toLowerCase();
  if (SENSITIVE_KEYS.has(normalized)) {
    if (normalized === "bcc" && Array.isArray(value)) {
      return `[${value.length} recipients redacted]`;
    }
    if (typeof value === "string") {
      return value.length > 0 ? "[redacted]" : value;
    }
    return "[redacted]";
  }
  return value;
}

export function redactObject(
  input: Record<string, unknown>,
): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      output[key] = redactObject(value as Record<string, unknown>);
    } else {
      output[key] = redactValue(key, value);
    }
  }
  return output;
}
