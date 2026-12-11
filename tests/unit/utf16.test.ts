import { describe, expect, it } from "vitest";
import {
  assertInsertableText,
  assertUtf16Boundary,
  utf16Length,
} from "../../src/docs/utf16.js";
import { AppError } from "../../src/mcp/errors.js";

describe("utf16 helpers", () => {
  it("counts emoji as UTF-16 code units", () => {
    expect(utf16Length("A😀B")).toBe(4);
  });

  it("rejects offsets that split surrogate pairs", () => {
    expect(() => assertUtf16Boundary("😀", 1, "start_offset")).toThrow(
      AppError,
    );
  });

  it("rejects unpaired surrogates and NUL", () => {
    expect(() => assertInsertableText("\u0000")).toThrow(AppError);
    expect(() => assertInsertableText("\uD800")).toThrow(AppError);
  });
});
