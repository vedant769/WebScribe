// WebScribe background service worker: context menu "Add to Notes" for selected text.

const NOTE_PREFIX = "note:";
const ANNOT_PREFIX = "annotations:";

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
  refreshActiveTabBadge();
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  chrome.tabs.get(tabId, tab => {
    if (chrome.runtime.lastError || !tab) return;
    updateBadgeForTab(tab.id, tab.url);
  });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url || changeInfo.status === "complete") {
    updateBadgeForTab(tabId, changeInfo.url || (tab && tab.url));
  }
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  const relevant = Object.keys(changes).some(
    k => k.startsWith(NOTE_PREFIX) || k.startsWith(ANNOT_PREFIX)
  );
  if (relevant) {
    refreshActiveTabBadge();
  }
});

function refreshActiveTabBadge() {
  chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
    if (chrome.runtime.lastError || !tabs || !tabs[0]) return;
    updateBadgeForTab(tabs[0].id, tabs[0].url);
  });
}

function updateBadgeForTab(tabId, url) {
  if (!tabId || !chrome.action || !chrome.action.setBadgeText) return;
  if (!url || !/^https?:|^file:/i.test(url)) {
    chrome.action.setBadgeText({ tabId, text: "" }, () => void chrome.runtime.lastError);
    return;
  }

  const noteKey = NOTE_PREFIX + url;
  const annotKey = ANNOT_PREFIX + url;

  chrome.storage.local.get([noteKey, annotKey], result => {
    if (chrome.runtime.lastError) return;
    const rawNote = result ? result[noteKey] : undefined;
    const note = normalizeNote(rawNote);
    const hasNote = (note.content || "").trim().length > 0 || (note.tags || []).length > 0;
    const annotations = result && Array.isArray(result[annotKey]) ? result[annotKey] : [];
    const count = (hasNote ? 1 : 0) + annotations.length;
    const text = count > 0 ? (count > 99 ? "99+" : String(count)) : "";

    chrome.action.setBadgeText({ tabId, text }, () => void chrome.runtime.lastError);
    if (count > 0) {
      chrome.action.setBadgeBackgroundColor(
        { tabId, color: "#f5a623" },
        () => void chrome.runtime.lastError
      );
      if (chrome.action.setBadgeTextColor) {
        chrome.action.setBadgeTextColor(
          { tabId, color: "#000000" },
          () => void chrome.runtime.lastError
        );
      }
    }
  });
}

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

