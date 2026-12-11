import { AppError } from "../mcp/errors.js";

export function utf16Length(value: string): number {
  return value.length;
}

export function assertUtf16Boundary(
  value: string,
  offset: number,
  label: string,
): void {
  if (offset < 0 || offset > value.length) {
    throw new AppError({
      code: "INVALID_ARGUMENT",
      message: `${label} is out of range for the supplied text`,
    });
  }
  if (offset > 0 && offset < value.length) {
    const code = value.charCodeAt(offset - 1);
    // High surrogate followed by low would be split if we land between them.
    if (code >= 0xd800 && code <= 0xdbff) {
      throw new AppError({
        code: "INVALID_ARGUMENT",
        message: `${label} splits a UTF-16 surrogate pair`,
      });
    }
  }
}

export function assertNoUnpairedSurrogates(value: string): void {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        throw new AppError({
          code: "INVALID_ARGUMENT",
          message: "text contains an unpaired UTF-16 surrogate",
        });
      }
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      throw new AppError({
        code: "INVALID_ARGUMENT",
        message: "text contains an unpaired UTF-16 surrogate",
      });
    }
  }
}

export function assertInsertableText(value: string): void {
  assertNoUnpairedSurrogates(value);
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code === 0) {
      throw new AppError({
        code: "INVALID_ARGUMENT",
        message: "text must not contain NUL characters",
      });
    }
    // Reject C0 controls other than tab/newline/carriage-return.
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) {
      throw new AppError({
        code: "INVALID_ARGUMENT",
        message: "text contains unsupported control characters",
      });
    }
  }
}
