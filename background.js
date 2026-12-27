// WebScribe background service worker: context menu "Add to Notes" for selected text.

const NOTE_PREFIX = "note:";

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    if (chrome.runtime.lastError) {
      console.warn("WebScribe contextMenus.removeAll:", chrome.runtime.lastError.message);
    }
    chrome.contextMenus.create(
      {
        id: "WebScribe-add-selection",
        title: "Add to WebScribe",
        contexts: ["selection"]
      },
      () => {
        if (chrome.runtime.lastError) {
          console.warn("WebScribe contextMenus.create:", chrome.runtime.lastError.message);
        }
      }
    );
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== "WebScribe-add-selection") return;
  if (!info.selectionText || !tab || !tab.url) return;

  const url = tab.url;
  const selectedText = info.selectionText.trim();
  if (!selectedText) return;

  const key = NOTE_PREFIX + url;

  chrome.storage.local.get(key, result => {
    if (chrome.runtime.lastError) {
      console.error("WebScribe storage.get:", chrome.runtime.lastError.message);
      return;
    }

    const raw = result ? result[key] : undefined;
    const existing = normalizeNote(raw);
    const now = Date.now();

    const prefix = existing.content ? existing.content + "\n\n" : "";
    const appendedSnippet = `➤ ${selectedText}`;

    const updated = {
      content: prefix + appendedSnippet,
      tags: existing.tags || [],
      createdAt: existing.createdAt || now,
      updatedAt: now
    };

    chrome.storage.local.set({ [key]: updated }, () => {
      if (chrome.runtime.lastError) {
        console.error("WebScribe storage.set:", chrome.runtime.lastError.message);
      }
    });
  });
});

// Matches the popup/content-script logic so the structure is consistent.
function normalizeNote(raw) {
  if (!raw) return { content: "", tags: [], createdAt: Date.now(), updatedAt: Date.now() };
  if (typeof raw === "string") {
    return {
      content: raw,
      tags: [],
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
  }
  return {
    content: raw.content || "",
    tags: Array.isArray(raw.tags) ? raw.tags : [],
    createdAt: raw.createdAt || Date.now(),
    updatedAt: raw.updatedAt || Date.now()
  };
}

