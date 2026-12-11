import { AppError } from "../mcp/errors.js";
import type { Principal } from "../auth/principal.js";
import type { UpdateGoogleDocInput } from "../schemas/update-google-doc.js";
import { buildBatchUpdateRequest } from "./batch-builder.js";
import type { DocsClient } from "./docs-client.js";
import {
  resolveFormatting,
  type FormatInstruction,
  type ResolvedFormatRange,
} from "./format-resolver.js";
import { buildBodyIndex } from "./paragraph-index.js";
import { resolveTab } from "./tab-resolver.js";
import { assertInsertableText, utf16Length } from "./utf16.js";

export type DocsPreviewOrPlan = {
  documentId: string;
  documentUrl: string;
  tabId: string;
  revisionId: string;
  insertedRange: { start_index: number; end_index: number } | null;
  formattingRanges: ResolvedFormatRange[];
  batch: ReturnType<typeof buildBatchUpdateRequest> | null;
  summary: string;
};

function documentUrl(documentId: string): string {
  return `https://docs.google.com/document/d/${documentId}/edit`;
}

export async function planGoogleDocUpdate(options: {
  docs: DocsClient;
  principal: Principal;
  input: UpdateGoogleDocInput;
}): Promise<DocsPreviewOrPlan> {
  const snapshot = await options.docs.getDocument(
    options.principal,
    options.input.document_id,
  );
  const tab = resolveTab({
    document: snapshot.raw,
    tabId: options.input.tab_id,
  });

  const body = tab.body as {
    content?: Array<Record<string, unknown>> | null;
  };
  const bodyIndex = buildBodyIndex(
    body as Parameters<typeof buildBodyIndex>[0],
  );

  // Detect body ending in a table without a usable final paragraph.
  const lastElement = (body.content ?? []).at(-1) as
    | { table?: unknown; paragraph?: unknown; endIndex?: number }
    | undefined;
  if (lastElement?.table && !lastElement.paragraph) {
    throw new AppError({
      code: "UNSUPPORTED_STRUCTURE",
      message:
        "Document body ends in a table without a trailing body paragraph. Append is not supported for this structure.",
    });
  }

  let insertedRange: { start_index: number; end_index: number } | null = null;
  let insertionIndex: number | undefined;
  const text = options.input.text;

  if (
    options.input.mode === "append" ||
    options.input.mode === "append_and_format"
  ) {
    if (!text) {
      throw new AppError({
        code: "INVALID_ARGUMENT",
        message: "text is required for append modes",
      });
    }
    assertInsertableText(text);
    insertionIndex = bodyIndex.insertionIndex;
    insertedRange = {
      start_index: insertionIndex,
      end_index: insertionIndex + utf16Length(text),
    };
  }

  const formatting = (options.input.formatting ??
    []) as FormatInstruction[];
  const formattingRanges =
    formatting.length > 0
      ? resolveFormatting({
          instructions: formatting,
          bodyIndex,
          insertionIndex,
          appendedText: text,
          mode: options.input.mode,
        })
      : [];

  const batch =
    options.input.dry_run
      ? null
      : buildBatchUpdateRequest({
          tabId: tab.tabId,
          revisionId: snapshot.revisionId,
          insert:
            text !== undefined && insertionIndex !== undefined
              ? { index: insertionIndex, text }
              : undefined,
          formatting: formattingRanges,
        });

  const summaryParts = [
    `Document ${options.input.document_id}`,
    `tab ${tab.tabId}`,
    `mode ${options.input.mode}`,
  ];
  if (insertedRange) {
    summaryParts.push(
      `insert [${insertedRange.start_index}, ${insertedRange.end_index})`,
    );
  }
  if (formattingRanges.length > 0) {
    summaryParts.push(`${formattingRanges.length} formatting range(s)`);
  }

  return {
    documentId: options.input.document_id,
    documentUrl: documentUrl(options.input.document_id),
    tabId: tab.tabId,
    revisionId: snapshot.revisionId,
    insertedRange,
    formattingRanges,
    batch,
    summary: summaryParts.join("; "),
  };
}

export async function executeGoogleDocUpdate(options: {
  docs: DocsClient;
  principal: Principal;
  input: UpdateGoogleDocInput;
}): Promise<{
  documentId: string;
  documentUrl: string;
  tabId: string;
  revisionId: string | null;
  insertedRange: { start_index: number; end_index: number } | null;
  formattingRanges: ResolvedFormatRange[];
  summary: string;
}> {
  const plan = await planGoogleDocUpdate(options);
  if (!plan.batch || (plan.batch.requests?.length ?? 0) === 0) {
    throw new AppError({
      code: "INVALID_ARGUMENT",
      message: "No document mutations were produced for this request",
    });
  }

  const response = await options.docs.batchUpdate(
    options.principal,
    plan.documentId,
    plan.batch,
  );

  return {
    documentId: plan.documentId,
    documentUrl: plan.documentUrl,
    tabId: plan.tabId,
    revisionId: response.writeControl?.requiredRevisionId ?? null,
    insertedRange: plan.insertedRange,
    formattingRanges: plan.formattingRanges,
    summary: `Applied update: ${plan.summary}`,
  };
}
