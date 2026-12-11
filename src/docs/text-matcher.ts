import { AppError } from "../mcp/errors.js";
import type { BodyIndex } from "./paragraph-index.js";

export type TextMatch = {
  startIndex: number;
  endIndex: number;
  occurrence: number;
};

export function findTextMatches(
  bodyIndex: BodyIndex,
  needle: string,
): TextMatch[] {
  if (!needle || needle.includes("\n")) {
    throw new AppError({
      code: "INVALID_ARGUMENT",
      message: "text_match text must be nonempty and must not contain a newline",
    });
  }

  const matches: TextMatch[] = [];
  for (const paragraph of bodyIndex.paragraphs) {
    // Strip the trailing paragraph newline for matching ordinary body text,
    // but keep absolute indexes mapped through absoluteIndexes.
    const searchable = paragraph.text.endsWith("\n")
      ? paragraph.text.slice(0, -1)
      : paragraph.text;

    let from = 0;
    while (from <= searchable.length - needle.length) {
      const index = searchable.indexOf(needle, from);
      if (index < 0) break;
      const startAbs = paragraph.absoluteIndexes[index];
      const endAbs = paragraph.absoluteIndexes[index + needle.length - 1];
      if (startAbs === undefined || endAbs === undefined) {
        break;
      }
      matches.push({
        startIndex: startAbs,
        endIndex: endAbs + 1,
        occurrence: matches.length + 1,
      });
      from = index + 1;
    }
  }
  return matches;
}

export function selectMatches(options: {
  matches: TextMatch[];
  occurrence?: number | "all";
}): TextMatch[] {
  const { matches, occurrence } = options;
  if (matches.length === 0) {
    throw new AppError({
      code: "TEXT_NOT_FOUND",
      message: "No exact match was found in ordinary body paragraphs",
    });
  }

  if (occurrence === undefined) {
    if (matches.length === 1) return matches;
    throw new AppError({
      code: "AMBIGUOUS_TARGET",
      message: `Found ${matches.length} matches; supply occurrence or use "all"`,
      details: { match_count: matches.length },
    });
  }

  if (occurrence === "all") {
    return matches;
  }

  const selected = matches.find((match) => match.occurrence === occurrence);
  if (!selected) {
    throw new AppError({
      code: "TEXT_NOT_FOUND",
      message: `occurrence ${occurrence} was not found (${matches.length} match(es) present)`,
      details: { match_count: matches.length },
    });
  }
  return [selected];
}
