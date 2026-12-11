import { AppError } from "../mcp/errors.js";

export type StyleAssignment = {
  kind: "text" | "paragraph";
  property: string;
  value: unknown;
  startIndex: number;
  endIndex: number;
};

function rangesOverlap(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
): boolean {
  return aStart < bEnd && bStart < aEnd;
}

export function assertNoStyleConflicts(assignments: StyleAssignment[]): void {
  for (let i = 0; i < assignments.length; i += 1) {
    for (let j = i + 1; j < assignments.length; j += 1) {
      const a = assignments[i]!;
      const b = assignments[j]!;
      if (a.kind !== b.kind || a.property !== b.property) continue;
      if (!rangesOverlap(a.startIndex, a.endIndex, b.startIndex, b.endIndex)) {
        continue;
      }
      if (JSON.stringify(a.value) !== JSON.stringify(b.value)) {
        throw new AppError({
          code: "INVALID_ARGUMENT",
          message: `Conflicting ${a.kind} style assignments for ${a.property} on overlapping ranges`,
        });
      }
    }
  }
}
