import { describe, expect, it } from "vitest";
import { buildBodyIndex } from "../../src/docs/paragraph-index.js";
import { findTextMatches, selectMatches } from "../../src/docs/text-matcher.js";
import { AppError } from "../../src/mcp/errors.js";

describe("text matcher", () => {
  it("matches across adjacent styled runs", () => {
    const bodyIndex = buildBodyIndex({
      content: [
        {
          startIndex: 1,
          endIndex: 16,
          paragraph: {
            elements: [
              {
                startIndex: 1,
                endIndex: 8,
                textRun: { content: "Project" },
              },
              {
                startIndex: 8,
                endIndex: 15,
                textRun: { content: " status" },
              },
              {
                startIndex: 15,
                endIndex: 16,
                textRun: { content: "\n" },
              },
            ],
          },
        },
      ],
    });

    const matches = findTextMatches(bodyIndex, "Project status");
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({ startIndex: 1, endIndex: 15 });
  });

  it("requires occurrence when multiple matches exist", () => {
    const bodyIndex = buildBodyIndex({
      content: [
        {
          startIndex: 1,
          endIndex: 6,
          paragraph: {
            elements: [
              { startIndex: 1, endIndex: 5, textRun: { content: "todo" } },
              { startIndex: 5, endIndex: 6, textRun: { content: "\n" } },
            ],
          },
        },
        {
          startIndex: 6,
          endIndex: 11,
          paragraph: {
            elements: [
              { startIndex: 6, endIndex: 10, textRun: { content: "todo" } },
              { startIndex: 10, endIndex: 11, textRun: { content: "\n" } },
            ],
          },
        },
      ],
    });
    const matches = findTextMatches(bodyIndex, "todo");
    expect(matches).toHaveLength(2);
    expect(() => selectMatches({ matches })).toThrow(AppError);
    expect(selectMatches({ matches, occurrence: 2 })[0]?.occurrence).toBe(2);
  });
});
