import { redactObject } from "./redact.js";

export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export type Logger = {
  debug: (message: string, fields?: Record<string, unknown>) => void;
  info: (message: string, fields?: Record<string, unknown>) => void;
  warn: (message: string, fields?: Record<string, unknown>) => void;
  error: (message: string, fields?: Record<string, unknown>) => void;
  child: (fields: Record<string, unknown>) => Logger;
};

export function createLogger(
  level: LogLevel = "info",
  baseFields: Record<string, unknown> = {},
): Logger {
  const write = (
    entryLevel: LogLevel,
    message: string,
    fields?: Record<string, unknown>,
  ): void => {
    if (LEVEL_ORDER[entryLevel] < LEVEL_ORDER[level]) return;
    const payload = {
      ts: new Date().toISOString(),
      level: entryLevel,
      message,
      ...redactObject({ ...baseFields, ...(fields ?? {}) }),
    };
    const line = `${JSON.stringify(payload)}\n`;
    if (entryLevel === "error" || entryLevel === "warn") {
      process.stderr.write(line);
    } else {
      process.stderr.write(line);
    }
  };

  return {
    debug: (message, fields) => write("debug", message, fields),
    info: (message, fields) => write("info", message, fields),
    warn: (message, fields) => write("warn", message, fields),
    error: (message, fields) => write("error", message, fields),
    child: (fields) => createLogger(level, { ...baseFields, ...fields }),
  };
}
