import { AppError } from "../mcp/errors.js";

export type DocTab = {
  tabId: string;
  title: string;
  body: unknown;
};

type GoogleTab = {
  tabProperties?: { tabId?: string | null; title?: string | null };
  documentTab?: { body?: unknown };
  childTabs?: GoogleTab[];
};

export function flattenTabs(document: {
  tabs?: GoogleTab[] | null;
}): DocTab[] {
  const result: DocTab[] = [];

  const walk = (tabs: GoogleTab[] | undefined | null): void => {
    if (!tabs) return;
    for (const tab of tabs) {
      const tabId = tab.tabProperties?.tabId;
      if (tabId && tab.documentTab?.body) {
        result.push({
          tabId,
          title: tab.tabProperties?.title ?? tabId,
          body: tab.documentTab.body,
        });
      }
      walk(tab.childTabs);
    }
  };

  walk(document.tabs);
  return result;
}

export function resolveTab(options: {
  document: { tabs?: GoogleTab[] | null };
  tabId?: string;
}): DocTab {
  const tabs = flattenTabs(options.document);
  if (tabs.length === 0) {
    throw new AppError({
      code: "UNSUPPORTED_STRUCTURE",
      message: "Document has no editable tabs with body content",
    });
  }

  if (!options.tabId) {
    if (tabs.length === 1) {
      return tabs[0]!;
    }
    throw new AppError({
      code: "TAB_REQUIRED",
      message:
        "tab_id is required because the document has multiple editable tabs",
      details: {
        available_tabs: tabs.map((tab) => ({
          tab_id: tab.tabId,
          title: tab.title,
        })),
      },
    });
  }

  const match = tabs.find((tab) => tab.tabId === options.tabId);
  if (!match) {
    throw new AppError({
      code: "TAB_NOT_FOUND",
      message: `tab_id ${options.tabId} was not found in the document`,
      details: {
        available_tabs: tabs.map((tab) => ({
          tab_id: tab.tabId,
          title: tab.title,
        })),
      },
    });
  }
  return match;
}
