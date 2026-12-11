import { AppError } from "../mcp/errors.js";

const EMAIL_RE =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export function normalizeEmailAddress(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new AppError({
      code: "INVALID_ARGUMENT",
      message: "Email address must not be empty",
    });
  }
  if (/[\r\n\u0000]/.test(trimmed)) {
    throw new AppError({
      code: "INVALID_ARGUMENT",
      message: "Email address must not contain CR/LF",
    });
  }
  if (/[<>"]/.test(trimmed)) {
    throw new AppError({
      code: "INVALID_ARGUMENT",
      message: "Display names are not supported; supply a bare email address",
    });
  }
  if (!EMAIL_RE.test(trimmed)) {
    throw new AppError({
      code: "INVALID_ARGUMENT",
      message: `Invalid email address: ${trimmed}`,
    });
  }
  return trimmed;
}

export function normalizeAddressList(values: string[]): string[] {
  return values.map(normalizeEmailAddress);
}
