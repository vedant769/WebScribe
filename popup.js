// WebScribe popup logic: URL-based notes, auto-save, search, export, dark mode, sidebar toggle.

const NOTE_PREFIX = "note:";
const ANNOT_PREFIX = "annotations:";
const THEME_KEY = "settings:theme";

let currentUrl = "";
let saveTimeoutId = null;
let statusResetTimeoutId = null;
let currentView = "editor";

const els = {};

document.addEventListener("DOMContentLoaded", initPopup);

function initPopup() {
  cacheElements();
  attachEventListeners();
  loadTheme();
  loadCurrentTabNote();
  setView("editor");
}

function cacheElements() {
  els.siteDomain = document.getElementById("siteDomain");
  els.siteFavicon = document.getElementById("siteFavicon"); // may be null if removed from HTML

  els.noteTextarea = document.getElementById("noteTextarea");
  els.tagsInput = document.getElementById("tagsInput");
  els.wordCount = document.getElementById("wordCount");
  els.saveStatus = document.getElementById("saveStatus");
  els.deleteBtn = document.getElementById("deleteBtn");
  els.themeToggleBtn = document.getElementById("themeToggleBtn");
  els.searchInput = document.getElementById("searchInput");
  els.searchResults = document.getElementById("searchResults");
  els.historyResults = document.getElementById("historyResults");
  els.exportBtn = document.getElementById("exportBtn");
  els.openSidebarBtn = document.getElementById("openSidebarBtn");

  els.saveBtn = document.getElementById("saveBtn");

  els.viewEditor = document.getElementById("viewEditor");
  els.viewAllNotes = document.getElementById("viewAllNotes");
  els.viewHistory = document.getElementById("viewHistory");
  els.viewSettings = document.getElementById("viewSettings");

  els.settingsBtn = document.getElementById("settingsBtn");
  els.tabEditorBtn = document.getElementById("tabEditorBtn");
  els.tabAllBtn = document.getElementById("tabAllBtn");
  els.tabHistoryBtn = document.getElementById("tabHistoryBtn");
}

function attachEventListeners() {
  els.noteTextarea.addEventListener("input", () => {
    updateWordCount();
    scheduleSave();
  });

  els.tagsInput.addEventListener("input", () => {
    scheduleSave();
  });

  els.deleteBtn.addEventListener("click", handleDelete);

  els.themeToggleBtn.addEventListener("click", handleThemeToggle);

  els.searchInput.addEventListener("input", handleSearchInput);

  els.exportBtn.addEventListener("click", exportNotesAsText);

  if (els.openSidebarBtn) {
    els.openSidebarBtn.addEventListener("click", toggleSidebarOnCurrentTab);
  }

  els.saveBtn.addEventListener("click", () => {
    // Immediate save (still keeps debounced autosave)
    if (saveTimeoutId) {
      clearTimeout(saveTimeoutId);
      saveTimeoutId = null;
    }
    setStatus("Saving...");
    saveNote();
  });

  els.tabEditorBtn.addEventListener("click", () => setView("editor"));
  els.tabAllBtn.addEventListener("click", () => setView("all"));
  els.tabHistoryBtn.addEventListener("click", () => setView("history"));
  els.settingsBtn.addEventListener("click", () => setView("settings"));
}

function getNoteKey(url) {
  return NOTE_PREFIX + url;
}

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

function loadCurrentTabNote() {
  chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
    const tab = tabs && tabs[0];
    if (!tab || !tab.url) return;
    currentUrl = tab.url;
    setHeaderForUrl(currentUrl);

    const key = getNoteKey(currentUrl);
    chrome.storage.local.get(key, result => {
      const raw = result[key];
      const note = normalizeNote(raw);
      els.noteTextarea.value = note.content || "";
      els.tagsInput.value = (note.tags || []).join(", ");
      updateWordCount();
      clearSaveStatus();
    });
  });
}

function setStatus(text, autoReset = false) {
  if (statusResetTimeoutId) {
    clearTimeout(statusResetTimeoutId);
    statusResetTimeoutId = null;
  }
  if (els.saveStatus) {
    els.saveStatus.textContent = text;
  }
  if (autoReset) {
    statusResetTimeoutId = setTimeout(() => {
      statusResetTimeoutId = null;
      if (els.saveStatus) {
        els.saveStatus.textContent = "Auto-saved";
      }
    }, 2000);
  }
}

function scheduleSave() {
  if (!currentUrl) return;
  if (saveTimeoutId) {
    clearTimeout(saveTimeoutId);
  }
  setStatus("Saving...");

  // Debounced auto-save (1 second after typing stops)
  saveTimeoutId = setTimeout(() => {
    saveTimeoutId = null;
    saveNote();
  }, 1000);
}

function getTagsFromInput() {
  const raw = els.tagsInput.value || "";
  return raw
    .split(",")
    .map(t => t.trim())
    .filter(Boolean);
}

function saveNote() {
  if (!currentUrl) return;
  const key = getNoteKey(currentUrl);
  const content = els.noteTextarea.value || "";
  const tags = getTagsFromInput();
  const now = Date.now();

  chrome.storage.local.get(key, result => {
    if (chrome.runtime.lastError) {
      setStatus("Save failed", true);
      return;
    }
    const existing = normalizeNote(result ? result[key] : undefined);
    const note = {
      content,
      tags,
      createdAt: existing.createdAt || now,
      updatedAt: now
    };

    chrome.storage.local.set({ [key]: note }, () => {
      if (chrome.runtime.lastError) {
        setStatus("Save failed", true);
        return;
      }
      setStatus("Saved ✓", true);
    });
  });
}

function handleDelete() {
  if (!currentUrl) return;
  if (saveTimeoutId) {
    clearTimeout(saveTimeoutId);
    saveTimeoutId = null;
  }
  const key = getNoteKey(currentUrl);
  chrome.storage.local.remove(key, () => {
    if (chrome.runtime.lastError) {
      setStatus("Clear failed", true);
      return;
    }
    els.noteTextarea.value = "";
    els.tagsInput.value = "";
    updateWordCount();
    setStatus("Cleared", true);
  });
}

function updateWordCount() {
  const text = (els.noteTextarea.value || "").trim();
  const words = text ? text.split(/\s+/).length : 0;
  els.wordCount.textContent = `${words} word${words === 1 ? "" : "s"}`;
}

function clearSaveStatus() {
  setStatus("Auto-saved");
}

function handleThemeToggle() {
  const isDark = document.body.classList.contains("dark");
  if (isDark) {
    document.body.classList.remove("dark");
  } else {
    document.body.classList.add("dark");
  }
  const newTheme = isDark ? "light" : "dark";
  chrome.storage.local.set({ [THEME_KEY]: newTheme });
  updateThemeButtonLabel();
}

function loadTheme() {
  chrome.storage.local.get(THEME_KEY, result => {
    const theme = result[THEME_KEY] || "light";
    const isDark = theme === "dark";
    if (isDark) {
      document.body.classList.add("dark");
    } else {
      document.body.classList.remove("dark");
    }
    updateThemeButtonLabel();
  });
}

function updateThemeButtonLabel() {
  if (!els.themeToggleBtn) return;
  const isDark = document.body.classList.contains("dark");
  els.themeToggleBtn.textContent = isDark ? "Light" : "Dark";
}

// Simple HTML escaping for safe rendering in results
function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

let searchDebounceId = null;

function handleSearchInput() {
  const query = els.searchInput.value || "";
  if (searchDebounceId) {
    clearTimeout(searchDebounceId);
  }
  searchDebounceId = setTimeout(() => {
    performSearch(query);
  }, 200);
}

function performSearch(query) {
  els.searchResults.innerHTML = "";
  const trimmed = query.trim();
  if (!trimmed) {
    return;
  }

  const lower = trimmed.toLowerCase();

  chrome.storage.local.get(null, items => {
    const matches = [];

    Object.entries(items || {}).forEach(([key, value]) => {
      // Page notes
      if (key.startsWith(NOTE_PREFIX)) {
        const url = key.slice(NOTE_PREFIX.length);
        const note = normalizeNote(value);
        const haystack = (
          (note.content || "") +
          " " +
          (note.tags || []).join(" ")
        ).toLowerCase();

        if (haystack.includes(lower)) {
          matches.push({ url, note, type: "note" });
        }
      }

      // Annotations (text selection notes)
      if (key.startsWith(ANNOT_PREFIX)) {
        const url = key.slice(ANNOT_PREFIX.length);
        const annotations = Array.isArray(value) ? value : [];
        annotations.forEach(annot => {
          const haystack = (
            (annot.text || "") + " " + (annot.note || "")
          ).toLowerCase();
          if (haystack.includes(lower)) {
            matches.push({
              url,
              note: {
                content: annot.note || "",
                tags: [],
                createdAt: annot.createdAt || Date.now(),
                updatedAt: annot.createdAt || Date.now()
              },
              selectedText: annot.text || "",
              type: "annotation"
            });
          }
        });
      }
    });

    matches.sort((a, b) => (b.note.updatedAt || 0) - (a.note.updatedAt || 0));

    if (matches.length === 0) {
      const empty = document.createElement("div");
      empty.className = "ws-empty-state";
      empty.textContent = "No notes found.";
      els.searchResults.appendChild(empty);
      return;
    }

    matches.slice(0, 30).forEach(match => {
      const container = document.createElement("div");
      container.className = "ws-result-card";

      let html = "";

      if (match.type === "annotation") {
        const selText = match.selectedText.length > 80
          ? match.selectedText.slice(0, 80) + "…"
          : match.selectedText;
        html += `<div class="ws-result-badge">📌 Annotation</div>`;
        html += `<div class="ws-result-quote">"${escapeHtml(selText)}"</div>`;
      }

      const snippetSource = match.note.content || "";
      const snippet = snippetSource.length > 100
        ? snippetSource.slice(0, 100) + "…"
        : snippetSource;

      const tags = (match.note.tags || []).join(", ");

      html += `
        <div class="ws-result-snippet">${escapeHtml(snippet || "(empty)")}</div>
        <div class="ws-result-url">${escapeHtml(match.url)}</div>
      `;
      if (tags) {
        html += `<div class="ws-result-tags">${escapeHtml(tags)}</div>`;
      }

      container.innerHTML = html;

      container.addEventListener("click", () => {
        chrome.tabs.create({ url: match.url });
      });

      els.searchResults.appendChild(container);
    });
  });
}

function exportNotesAsText() {
  chrome.storage.local.get(null, items => {
    if (chrome.runtime.lastError) {
      setStatus("Export failed", true);
      return;
    }

    const byUrl = new Map();
    const ensureEntry = url => {
      if (!byUrl.has(url)) {
        byUrl.set(url, { note: null, annotations: [] });
      }
      return byUrl.get(url);
    };

    Object.entries(items || {}).forEach(([key, value]) => {
      if (key.startsWith(NOTE_PREFIX)) {
        const url = key.slice(NOTE_PREFIX.length);
        ensureEntry(url).note = normalizeNote(value);
      } else if (key.startsWith(ANNOT_PREFIX)) {
        const url = key.slice(ANNOT_PREFIX.length);
        const list = Array.isArray(value) ? value : [];
        if (list.length > 0) {
          ensureEntry(url).annotations = list;
        }
      }
    });

    const lines = [];
    lines.push("WebScribe Export");
    lines.push(new Date().toString());
    lines.push("========================================");
    lines.push("");

    if (byUrl.size === 0) {
      lines.push("(No saved notes or annotations.)");
      lines.push("");
    }

    byUrl.forEach((entry, url) => {
      lines.push(`URL: ${url}`);
      if (entry.note) {
        const tags = (entry.note.tags || []).join(", ");
        const updated = entry.note.updatedAt ? new Date(entry.note.updatedAt).toString() : "";
        if (tags) lines.push(`Tags: ${tags}`);
        if (updated) lines.push(`Last Updated: ${updated}`);
        lines.push("----------------------------------------");
        lines.push(entry.note.content || "(empty)");
        lines.push("");
      }

      if (entry.annotations.length > 0) {
        lines.push(`Annotations (${entry.annotations.length}):`);
        lines.push("----------------------------------------");
        entry.annotations.forEach((annot, idx) => {
          const created = annot.createdAt ? new Date(annot.createdAt).toString() : "";
          lines.push(`[${idx + 1}] "${annot.text || ""}"`);
          lines.push(`    Note: ${annot.note || "(empty)"}`);
          if (created) lines.push(`    Created: ${created}`);
          lines.push("");
        });
      }

      lines.push("========================================");
      lines.push("");
    });

    const text = lines.join("\n");
    const blob = new Blob([text], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "WebScribe_export.txt";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });
}

function toggleSidebarOnCurrentTab() {
  chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
    const tab = tabs && tabs[0];
    if (!tab || !tab.id) {
      setStatus("Unavailable on this page", true);
      return;
    }
    chrome.tabs.sendMessage(tab.id, { type: "toggleSidebar" }, () => {
      if (chrome.runtime.lastError) {
        setStatus("Unavailable on this page", true);
        return;
      }
      window.close();
    });
  });
}

function setHeaderForUrl(url) {
  try {
    const u = new URL(url);
    els.siteDomain.textContent = u.hostname || "this page";
  } catch {
    els.siteDomain.textContent = "this page";
  }

  // Built-in Chrome favicon endpoint (only if favicon element exists)
  if (els.siteFavicon) {
    els.siteFavicon.src = `chrome://favicon2/?size=32&url=${encodeURIComponent(url)}`;
  }
}

function setView(view) {
  currentView = view;

  // Toggle view visibility
  els.viewEditor.classList.toggle("ws-view--active", view === "editor");
  els.viewAllNotes.classList.toggle("ws-view--active", view === "all");
  els.viewHistory.classList.toggle("ws-view--active", view === "history");
  els.viewSettings.classList.toggle("ws-view--active", view === "settings");

  // Update tab button styles
  const tabMap = {
    editor: els.tabEditorBtn,
    all: els.tabAllBtn,
    history: els.tabHistoryBtn,
  };

  Object.entries(tabMap).forEach(([key, btn]) => {
    btn.classList.toggle("ws-tab--active", view === key);
  });

  // Settings isn't a tab — deactivate all tabs when settings is shown
  if (view === "settings") {
    Object.values(tabMap).forEach(btn => btn.classList.remove("ws-tab--active"));
  }

  if (view === "history") {
    renderHistory();
  }
  if (view === "all") {
    // clear results if empty query
    if (!((els.searchInput.value || "").trim())) {
      els.searchResults.innerHTML = "";
    }
  }
}

function renderHistory() {
  els.historyResults.innerHTML = "";

  chrome.storage.local.get(null, items => {
    const entries = [];

    Object.entries(items || {}).forEach(([key, value]) => {
      // Page notes
      if (key.startsWith(NOTE_PREFIX)) {
        const url = key.slice(NOTE_PREFIX.length);
        const note = normalizeNote(value);
        const updatedAt = note.updatedAt || 0;
        if ((note.content || "").trim() || (note.tags || []).length) {
          entries.push({ url, note, updatedAt, type: "note" });
        }
      }

      // Annotations (text selection notes) — only for the current tab
      if (key.startsWith(ANNOT_PREFIX)) {
        const url = key.slice(ANNOT_PREFIX.length);
        if (url !== currentUrl) return; // skip annotations from other pages
        const annotations = Array.isArray(value) ? value : [];
        annotations.forEach(annot => {
          if ((annot.note || "").trim()) {
            entries.push({
              url,
              note: {
                content: annot.note || "",
                tags: [],
                createdAt: annot.createdAt || Date.now(),
                updatedAt: annot.createdAt || Date.now()
              },
              selectedText: annot.text || "",
              annotationId: annot.id || "",
              updatedAt: annot.createdAt || 0,
              type: "annotation"
            });
          }
        });
      }
    });

    entries.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

    const top = entries.slice(0, 20);
    if (top.length === 0) {
      const empty = document.createElement("div");
      empty.className = "ws-empty-state";
      empty.textContent = "No recent notes yet.";
      els.historyResults.appendChild(empty);
      return;
    }

    top.forEach(entry => {
      const container = document.createElement("div");
      container.className = "ws-result-card";

      const dateStr = new Date(entry.updatedAt).toLocaleDateString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

      let html = `<div class="ws-result-date">${escapeHtml(dateStr)}</div>`;

      if (entry.type === "annotation") {
        const selText = (entry.selectedText || "").length > 80
          ? entry.selectedText.slice(0, 80) + "…"
          : entry.selectedText;
        html += `<div class="ws-result-badge">📌 Annotation</div>`;
        html += `<div class="ws-result-quote">"${escapeHtml(selText)}"</div>`;
      }

      const snippetSource = entry.note.content || "";
      const snippet = snippetSource.length > 100 ? snippetSource.slice(0, 100) + "…" : snippetSource;
      const tags = (entry.note.tags || []).join(", ");

      html += `
        <div class="ws-result-snippet">${escapeHtml(snippet || "(empty)")}</div>
        <div class="ws-result-url">${escapeHtml(entry.url)}</div>
      `;
      if (tags) {
        html += `<div class="ws-result-tags">${escapeHtml(tags)}</div>`;
      }

      container.innerHTML = html;
      container.addEventListener("click", () => {
        if (entry.type === "annotation" && entry.url === currentUrl && entry.annotationId) {
          // Same page — scroll to the highlighted text and blink it
          chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
            const tab = tabs && tabs[0];
            if (!tab || !tab.id) {
              setStatus("Unavailable on this page", true);
              return;
            }
            chrome.tabs.sendMessage(
              tab.id,
              {
                type: "scrollToAnnotation",
                annotationId: entry.annotationId
              },
              () => {
                if (chrome.runtime.lastError) {
                  setStatus("Unavailable on this page", true);
                  return;
                }
                window.close();
              }
            );
          });
        } else {
          chrome.tabs.create({ url: entry.url });
        }
      });
      els.historyResults.appendChild(container);
    });
  });
}
