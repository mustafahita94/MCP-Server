import type { docs_v1 } from "googleapis";
import type { ResolvedFormatRange } from "./format-resolver.js";

function hexToRgb(hex: string): { red: number; green: number; blue: number } {
  const normalized = hex.replace("#", "");
  return {
    red: parseInt(normalized.slice(0, 2), 16) / 255,
    green: parseInt(normalized.slice(2, 4), 16) / 255,
    blue: parseInt(normalized.slice(4, 6), 16) / 255,
  };
}

export function buildBatchUpdateRequest(options: {
  tabId: string;
  revisionId: string;
  insert?: { index: number; text: string };
  formatting: ResolvedFormatRange[];
}): docs_v1.Schema$BatchUpdateDocumentRequest {
  const requests: docs_v1.Schema$Request[] = [];

  if (options.insert) {
    requests.push({
      insertText: {
        text: options.insert.text,
        location: {
          index: options.insert.index,
          tabId: options.tabId,
        },
      },
    });
  }

  for (const range of options.formatting) {
    if (range.text_style) {
      const textStyle: docs_v1.Schema$TextStyle = {};
      const fields: string[] = [];
      if (range.text_style.bold !== undefined) {
        textStyle.bold = range.text_style.bold;
        fields.push("bold");
      }
      if (range.text_style.italic !== undefined) {
        textStyle.italic = range.text_style.italic;
        fields.push("italic");
      }
      if (range.text_style.underline !== undefined) {
        textStyle.underline = range.text_style.underline;
        fields.push("underline");
      }
      if (range.text_style.font_size_pt !== undefined) {
        textStyle.fontSize = {
          magnitude: range.text_style.font_size_pt,
          unit: "PT",
        };
        fields.push("fontSize");
      }
      if (range.text_style.font_family !== undefined) {
        textStyle.weightedFontFamily = {
          fontFamily: range.text_style.font_family,
        };
        fields.push("weightedFontFamily");
      }
      if (range.text_style.foreground_color !== undefined) {
        textStyle.foregroundColor = {
          color: { rgbColor: hexToRgb(range.text_style.foreground_color) },
        };
        fields.push("foregroundColor");
      }
      if (fields.length > 0) {
        requests.push({
          updateTextStyle: {
            textStyle,
            fields: fields.join(","),
            range: {
              startIndex: range.start_index,
              endIndex: range.end_index,
              tabId: options.tabId,
            },
          },
        });
      }
    }

    if (range.paragraph_style) {
      const paragraphStyle: docs_v1.Schema$ParagraphStyle = {};
      const fields: string[] = [];
      if (range.paragraph_style.named_style_type) {
        paragraphStyle.namedStyleType = range.paragraph_style.named_style_type;
        fields.push("namedStyleType");
      }
      if (range.paragraph_style.alignment) {
        paragraphStyle.alignment = range.paragraph_style.alignment;
        fields.push("alignment");
      }
      const paragraphRange = range.expanded_paragraph_range ?? {
        start_index: range.start_index,
        end_index: range.end_index,
      };
      if (fields.length > 0) {
        requests.push({
          updateParagraphStyle: {
            paragraphStyle,
            fields: fields.join(","),
            range: {
              startIndex: paragraphRange.start_index,
              endIndex: paragraphRange.end_index,
              tabId: options.tabId,
            },
          },
        });
      }
    }
  }

  return {
    requests,
    writeControl: {
      requiredRevisionId: options.revisionId,
    },
  };
}
