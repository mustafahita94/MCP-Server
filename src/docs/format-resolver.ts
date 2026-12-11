import { AppError } from "../mcp/errors.js";
import type { BodyIndex } from "./paragraph-index.js";
import { findParagraphsIntersectingRange } from "./paragraph-index.js";
import {
  assertNoStyleConflicts,
  type StyleAssignment,
} from "./style-conflicts.js";
import { findTextMatches, selectMatches } from "./text-matcher.js";
import { assertUtf16Boundary, utf16Length } from "./utf16.js";

export type TextStyle = {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  font_size_pt?: number;
  font_family?: string;
  foreground_color?: string;
};

export type ParagraphStyle = {
  named_style_type?: string;
  alignment?: string;
};

export type FormatInstruction = {
  target:
    | { type: "appended_range"; start_offset: number; end_offset: number }
    | {
        type: "text_match";
        text: string;
        occurrence?: number | "all";
      };
  text_style?: TextStyle;
  paragraph_style?: ParagraphStyle;
};

export type ResolvedFormatRange = {
  start_index: number;
  end_index: number;
  expanded_paragraph_range?: { start_index: number; end_index: number };
  text_style?: TextStyle;
  paragraph_style?: ParagraphStyle;
};

export function resolveFormatting(options: {
  instructions: FormatInstruction[];
  bodyIndex: BodyIndex;
  insertionIndex?: number;
  appendedText?: string;
  mode: "append" | "format" | "append_and_format";
}): ResolvedFormatRange[] {
  const resolved: ResolvedFormatRange[] = [];
  const assignments: StyleAssignment[] = [];

  for (const instruction of options.instructions) {
    const ranges = resolveTargetRanges({
      instruction,
      bodyIndex: options.bodyIndex,
      insertionIndex: options.insertionIndex,
      appendedText: options.appendedText,
      mode: options.mode,
    });

    for (const range of ranges) {
      let expanded: { start_index: number; end_index: number } | undefined;
      if (instruction.paragraph_style) {
        const expandedRaw = findParagraphsIntersectingRange(
          options.bodyIndex,
          range.startIndex,
          range.endIndex,
        );
        // For appended ranges, paragraph expansion uses post-insert indexes.
        // Existing matches use the snapshot paragraphs which already cover them.
        expanded = {
          start_index: expandedRaw.startIndex,
          end_index: expandedRaw.endIndex,
        };
        if (
          instruction.target.type === "appended_range" &&
          options.insertionIndex !== undefined &&
          options.appendedText
        ) {
          expanded = {
            start_index: range.startIndex,
            end_index: range.endIndex,
          };
        }
      }

      if (instruction.text_style) {
        for (const [property, value] of Object.entries(instruction.text_style)) {
          if (value === undefined) continue;
          assignments.push({
            kind: "text",
            property,
            value,
            startIndex: range.startIndex,
            endIndex: range.endIndex,
          });
        }
      }

      if (instruction.paragraph_style && expanded) {
        for (const [property, value] of Object.entries(
          instruction.paragraph_style,
        )) {
          if (value === undefined) continue;
          assignments.push({
            kind: "paragraph",
            property,
            value,
            startIndex: expanded.start_index,
            endIndex: expanded.end_index,
          });
        }
      }

      resolved.push({
        start_index: range.startIndex,
        end_index: range.endIndex,
        ...(expanded ? { expanded_paragraph_range: expanded } : {}),
        ...(instruction.text_style
          ? { text_style: instruction.text_style }
          : {}),
        ...(instruction.paragraph_style
          ? { paragraph_style: instruction.paragraph_style }
          : {}),
      });
    }
  }

  assertNoStyleConflicts(assignments);
  return resolved;
}

function resolveTargetRanges(options: {
  instruction: FormatInstruction;
  bodyIndex: BodyIndex;
  insertionIndex?: number;
  appendedText?: string;
  mode: "append" | "format" | "append_and_format";
}): Array<{ startIndex: number; endIndex: number }> {
  const { instruction } = options;
  if (instruction.target.type === "appended_range") {
    if (options.mode !== "append_and_format") {
      throw new AppError({
        code: "INVALID_ARGUMENT",
        message: "appended_range is only valid in append_and_format mode",
      });
    }
    if (options.insertionIndex === undefined || options.appendedText === undefined) {
      throw new AppError({
        code: "INVALID_ARGUMENT",
        message: "appended_range requires append text and insertion index",
      });
    }
    const { start_offset, end_offset } = instruction.target;
    if (end_offset <= start_offset) {
      throw new AppError({
        code: "INVALID_ARGUMENT",
        message: "appended_range end_offset must be greater than start_offset",
      });
    }
    assertUtf16Boundary(options.appendedText, start_offset, "start_offset");
    assertUtf16Boundary(options.appendedText, end_offset, "end_offset");
    if (end_offset > utf16Length(options.appendedText)) {
      throw new AppError({
        code: "INVALID_ARGUMENT",
        message: "appended_range end_offset exceeds text length",
      });
    }
    return [
      {
        startIndex: options.insertionIndex + start_offset,
        endIndex: options.insertionIndex + end_offset,
      },
    ];
  }

  const matches = findTextMatches(options.bodyIndex, instruction.target.text);
  const selected = selectMatches({
    matches,
    occurrence: instruction.target.occurrence,
  });
  return selected.map((match) => ({
    startIndex: match.startIndex,
    endIndex: match.endIndex,
  }));
}
