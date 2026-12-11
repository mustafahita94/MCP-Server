type StructuralElement = {
  startIndex?: number | null;
  endIndex?: number | null;
  paragraph?: {
    elements?: Array<{
      startIndex?: number | null;
      endIndex?: number | null;
      textRun?: { content?: string | null } | null;
      inlineObjectElement?: unknown;
      person?: unknown;
      richLink?: unknown;
      autoText?: unknown;
      pageBreak?: unknown;
      columnBreak?: unknown;
      footnoteReference?: unknown;
      horizontalRule?: unknown;
      equation?: unknown;
    }> | null;
  } | null;
  table?: unknown;
  tableOfContents?: unknown;
  sectionBreak?: unknown;
};

export type ParagraphSegment = {
  text: string;
  /** Maps offset in concatenated paragraph text -> absolute Google index. */
  absoluteIndexes: number[];
  startIndex: number;
  endIndex: number;
};

export type BodyIndex = {
  paragraphs: ParagraphSegment[];
  bodyEndIndex: number;
  insertionIndex: number;
};

function isBarrier(element: NonNullable<
  NonNullable<StructuralElement["paragraph"]>["elements"]
>[number]): boolean {
  return Boolean(
    element.inlineObjectElement ||
      element.person ||
      element.richLink ||
      element.autoText ||
      element.pageBreak ||
      element.columnBreak ||
      element.footnoteReference ||
      element.horizontalRule ||
      element.equation,
  );
}

export function buildBodyIndex(body: {
  content?: StructuralElement[] | null;
}): BodyIndex {
  const paragraphs: ParagraphSegment[] = [];
  let bodyEndIndex = 1;

  for (const element of body.content ?? []) {
    if (typeof element.endIndex === "number") {
      bodyEndIndex = Math.max(bodyEndIndex, element.endIndex);
    }

    if (element.table || element.tableOfContents) {
      continue;
    }

    const paragraph = element.paragraph;
    if (!paragraph?.elements) continue;

    let text = "";
    const absoluteIndexes: number[] = [];
    let barrierBroken = false;

    for (const child of paragraph.elements) {
      if (isBarrier(child)) {
        // Flush any accumulated text as a matchable segment ending here.
        if (text.length > 0) {
          paragraphs.push({
            text,
            absoluteIndexes,
            startIndex: absoluteIndexes[0] ?? element.startIndex ?? 0,
            endIndex:
              absoluteIndexes[absoluteIndexes.length - 1]! + 1 ||
              element.endIndex ||
              0,
          });
        }
        text = "";
        absoluteIndexes.length = 0;
        barrierBroken = true;
        continue;
      }

      const content = child.textRun?.content ?? "";
      if (!content) continue;
      const start = child.startIndex ?? 0;
      for (let i = 0; i < content.length; i += 1) {
        text += content[i];
        absoluteIndexes.push(start + i);
      }
      barrierBroken = false;
    }

    if (text.length > 0 && !barrierBroken) {
      paragraphs.push({
        text,
        absoluteIndexes,
        startIndex: absoluteIndexes[0] ?? element.startIndex ?? 0,
        endIndex:
          (absoluteIndexes[absoluteIndexes.length - 1] ?? 0) + 1,
      });
    } else if (text.length > 0) {
      paragraphs.push({
        text,
        absoluteIndexes,
        startIndex: absoluteIndexes[0] ?? element.startIndex ?? 0,
        endIndex:
          (absoluteIndexes[absoluteIndexes.length - 1] ?? 0) + 1,
      });
    }
  }

  // Google Docs body ends with a mandatory newline. Insert before it.
  const insertionIndex = Math.max(1, bodyEndIndex - 1);

  return { paragraphs, bodyEndIndex, insertionIndex };
}

export function findParagraphsIntersectingRange(
  bodyIndex: BodyIndex,
  startIndex: number,
  endIndex: number,
): { startIndex: number; endIndex: number } {
  const hits = bodyIndex.paragraphs.filter(
    (paragraph) =>
      paragraph.startIndex < endIndex && paragraph.endIndex > startIndex,
  );
  if (hits.length === 0) {
    return { startIndex, endIndex };
  }
  return {
    startIndex: Math.min(...hits.map((p) => p.startIndex)),
    endIndex: Math.max(...hits.map((p) => p.endIndex)),
  };
}
