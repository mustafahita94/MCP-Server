import { describe, expect, it } from "vitest";
import { assertNoStyleConflicts } from "../../src/docs/style-conflicts.js";
import { AppError } from "../../src/mcp/errors.js";

describe("style conflicts", () => {
  it("allows identical overlapping assignments", () => {
    expect(() =>
      assertNoStyleConflicts([
        {
          kind: "text",
          property: "bold",
          value: true,
          startIndex: 1,
          endIndex: 5,
        },
        {
          kind: "text",
          property: "bold",
          value: true,
          startIndex: 3,
          endIndex: 8,
        },
      ]),
    ).not.toThrow();
  });

  it("rejects conflicting overlapping assignments", () => {
    expect(() =>
      assertNoStyleConflicts([
        {
          kind: "text",
          property: "bold",
          value: true,
          startIndex: 1,
          endIndex: 5,
        },
        {
          kind: "text",
          property: "bold",
          value: false,
          startIndex: 3,
          endIndex: 8,
        },
      ]),
    ).toThrow(AppError);
  });
});
