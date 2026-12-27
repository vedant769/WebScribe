// WebScribe popup logic: URL-based notes, tag chips, undo clear, filtered search/history,
// export (notes + annotations), segmented theme, keyboard shortcuts, and sidebar toggle.

const NOTE_PREFIX = "note:";
const ANNOT_PREFIX = "annotations:";
const THEME_KEY = "settings:theme";
const UNDO_WINDOW_MS = 5000;

let currentUrl = "";
let currentTags = [];
let saveTimeoutId = null;
let statusResetTimeoutId = null;
let searchDebounceId = null;
let lastCleared = null; // { url, note, timeoutId }

let currentView = "editor";
let lastNonSettingsView = "editor";
let allNotesFilter = "all"; // "all" | "note" | "annotation"
let historyScope = "all"; // "all" | "page"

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

  els.noteTextarea = document.getElementById("noteTextarea");
  els.tagsBox = document.getElementById("tagsBox");
  els.tagsChips = document.getElementById("tagsChips");
  els.tagsInput = document.getElementById("tagsInput");
  els.wordCount = document.getElementById("wordCount");
  els.saveStatus = document.getElementById("saveStatus");
  els.undoClearBtn = document.getElementById("undoClearBtn");
  els.deleteBtn = document.getElementById("deleteBtn");

  els.searchInput = document.getElementById("searchInput");
  els.allFilterPills = document.getElementById("allFilterPills");
  els.searchResults = document.getElementById("searchResults");

  els.historyScopeToggle = document.getElementById("historyScopeToggle");
  els.historyResults = document.getElementById("historyResults");

  els.exportBtn = document.getElementById("exportBtn");
  els.openSidebarBtn = document.getElementById("openSidebarBtn");
  els.saveBtn = document.getElementById("saveBtn");

  els.themeSegmented = document.getElementById("themeSegmented");
  els.settingsBackBtn = document.getElementById("settingsBackBtn");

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
    clearUndoState();
    updateWordCount();
    scheduleSave();
  });

  // Tag chip box interactions
  els.tagsBox.addEventListener("click", () => {
    els.tagsInput.focus();
  });

  els.tagsInput.addEventListener("keydown", e => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      commitTagsFromInput();
    } else if (e.key === "Backspace" && !els.tagsInput.value && currentTags.length > 0) {
      currentTags.pop();
      renderTagChips();
      scheduleSave();
    }
  });

  els.tagsInput.addEventListener("blur", () => {
    commitTagsFromInput();
  });

  els.deleteBtn.addEventListener("click", handleDelete);
  els.undoClearBtn.addEventListener("click", handleUndoClear);

  els.searchInput.addEventListener("input", handleSearchInput);

  els.allFilterPills.addEventListener("click", e => {
    const btn = e.target.closest(".ws-pill");
    if (!btn) return;
    allNotesFilter = btn.dataset.filter || "all";
    els.allFilterPills.querySelectorAll(".ws-pill").forEach(pill => {
      const active = pill === btn;
      pill.classList.toggle("ws-pill--active", active);
      pill.setAttribute("aria-pressed", String(active));
    });
    performSearch(els.searchInput.value || "");
  });

  els.historyScopeToggle.addEventListener("click", e => {
    const btn = e.target.closest(".ws-seg-btn");
    if (!btn) return;
    historyScope = btn.dataset.scope || "all";
    els.historyScopeToggle.querySelectorAll(".ws-seg-btn").forEach(seg => {
      const active = seg === btn;
      seg.classList.toggle("ws-seg-btn--active", active);
      seg.setAttribute("aria-pressed", String(active));
    });
    renderHistory();
  });

  els.themeSegmented.addEventListener("click", e => {
    const btn = e.target.closest(".ws-seg-btn");
    if (!btn) return;
    const theme = btn.dataset.theme === "dark" ? "dark" : "light";
    applyTheme(theme);
    chrome.storage.local.set({ [THEME_KEY]: theme });
  });

  els.exportBtn.addEventListener("click", exportNotesAsText);

  if (els.openSidebarBtn) {
    els.openSidebarBtn.addEventListener("click", toggleSidebarOnCurrentTab);
  }

  els.saveBtn.addEventListener("click", triggerImmediateSave);

  els.tabEditorBtn.addEventListener("click", () => setView("editor"));
  els.tabAllBtn.addEventListener("click", () => setView("all"));
  els.tabHistoryBtn.addEventListener("click", () => setView("history"));
  els.settingsBtn.addEventListener("click", () => {
    setView(currentView === "settings" ? lastNonSettingsView : "settings");
  });
  els.settingsBackBtn.addEventListener("click", () => setView(lastNonSettingsView));

  document.addEventListener("keydown", handleGlobalKeydown);
}

function handleGlobalKeydown(e) {
  const isMod = e.ctrlKey || e.metaKey;

  if (isMod && e.key.toLowerCase() === "k") {
    e.preventDefault();
    setView("all");
    return;
  }

  if (isMod && e.key.toLowerCase() === "s" && currentView === "editor") {
    e.preventDefault();
    triggerImmediateSave();
    return;
  }

  if (isMod && e.key === "Enter" && currentView === "editor") {
    e.preventDefault();
    triggerImmediateSave();
    return;
  }

  if (e.key === "Escape") {
    if (currentView === "settings") {
      e.preventDefault();
      setView(lastNonSettingsView);
    } else if (document.activeElement === els.searchInput && els.searchInput.value) {
      e.preventDefault();
      els.searchInput.value = "";
      performSearch("");
    }
  }
}

function triggerImmediateSave() {
  if (!currentUrl) return;
  if (saveTimeoutId) {
    clearTimeout(saveTimeoutId);
    saveTimeoutId = null;
  }
  commitTagsFromInput(true);
  setStatus("Saving...");
  saveNote();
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
      if (chrome.runtime.lastError) return;
      const raw = result ? result[key] : undefined;
      const note = normalizeNote(raw);
      els.noteTextarea.value = note.content || "";
      currentTags = [...(note.tags || [])];
      renderTagChips();
      updateWordCount();
      clearSaveStatus();
    });
  });
}

// ---------- Tag Chips ----------
function commitTagsFromInput(silent = false) {
  const raw = els.tagsInput.value || "";
  if (!raw.trim()) {
    els.tagsInput.value = "";
    return;
  }
  const parts = raw
    .split(",")
    .map(t => t.trim())
    .filter(Boolean);

  let changed = false;
  parts.forEach(tag => {
    const exists = currentTags.some(t => t.toLowerCase() === tag.toLowerCase());
    if (!exists) {
      currentTags.push(tag);
      changed = true;
    }
  });
  els.tagsInput.value = "";
  if (changed) {
    renderTagChips();
    if (!silent) {
      clearUndoState();
      scheduleSave();
    }
  }
}

function createCloseIcon(size = 12) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", "M6 6l12 12M18 6L6 18");
  path.setAttribute("stroke-linecap", "round");
  svg.appendChild(path);
  return svg;
}

function renderEmptyState(container, title, sub) {
  const empty = document.createElement("div");
  empty.className = "ws-empty-state";

  const ns = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(ns, "svg");
  icon.setAttribute("width", "28");
  icon.setAttribute("height", "28");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("fill", "none");
  icon.setAttribute("stroke", "currentColor");
  icon.setAttribute("stroke-width", "1.4");
  icon.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(ns, "path");
  p.setAttribute("d", "M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm7 0v5h5M9 13h6M9 17h4");
  p.setAttribute("stroke-linecap", "round");
  p.setAttribute("stroke-linejoin", "round");
  icon.appendChild(p);
  empty.appendChild(icon);

  const titleEl = document.createElement("div");
  titleEl.className = "ws-empty-title";
  titleEl.textContent = title;
  empty.appendChild(titleEl);

  if (sub) {
    const subEl = document.createElement("div");
    subEl.className = "ws-empty-sub";
    subEl.textContent = sub;
    empty.appendChild(subEl);
  }

  container.appendChild(empty);
}

function renderTagChips() {
  els.tagsChips.replaceChildren();
  currentTags.forEach((tag, index) => {
    const chip = document.createElement("span");
    chip.className = "ws-tag-chip";

    const label = document.createElement("span");
    label.className = "ws-tag-chip-text";
    label.textContent = tag;
    label.title = tag;
    chip.appendChild(label);

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "ws-tag-chip-remove";
    removeBtn.setAttribute("aria-label", `Remove tag ${tag}`);
    removeBtn.appendChild(createCloseIcon(10));
    removeBtn.addEventListener("click", e => {
      e.stopPropagation();
      currentTags.splice(index, 1);
      renderTagChips();
      scheduleSave();
    });
    chip.appendChild(removeBtn);

    els.tagsChips.appendChild(chip);
  });
}

// ---------- Status & Undo ----------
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
      if (lastCleared) return;
      if (currentView === "editor") {
        els.saveStatus.textContent = "Auto-saved";
      }
    }, 2000);
  }
}

function clearUndoState() {
  if (lastCleared && lastCleared.timeoutId) {
    clearTimeout(lastCleared.timeoutId);
  }
  lastCleared = null;
  if (els.undoClearBtn) {
    els.undoClearBtn.hidden = true;
  }
}

function scheduleSave() {
  if (!currentUrl) return;
  if (saveTimeoutId) {
    clearTimeout(saveTimeoutId);
  }
  setStatus("Saving...");

  saveTimeoutId = setTimeout(() => {
    saveTimeoutId = null;
    saveNote();
  }, 1000);
}

function saveNote() {
  if (!currentUrl) return;
  const key = getNoteKey(currentUrl);
  const content = els.noteTextarea.value || "";
  const tags = [...currentTags];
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
  const previousContent = els.noteTextarea.value || "";
  const previousTags = [...currentTags];
  const hasContent = previousContent.trim().length > 0 || previousTags.length > 0;
  const clearedUrl = currentUrl;
  const key = getNoteKey(clearedUrl);

  chrome.storage.local.get(key, result => {
    const existing = normalizeNote(result ? result[key] : undefined);
    const snapshot = {
      content: previousContent || existing.content,
      tags: previousTags.length ? previousTags : existing.tags,
      createdAt: existing.createdAt || Date.now(),
      updatedAt: Date.now()
    };

    chrome.storage.local.remove(key, () => {
      if (chrome.runtime.lastError) {
        setStatus("Clear failed", true);
        return;
      }
      els.noteTextarea.value = "";
      currentTags = [];
      els.tagsInput.value = "";
      renderTagChips();
      updateWordCount();

      if (hasContent) {
        clearUndoState();
        els.undoClearBtn.hidden = false;
        setStatus("Cleared");
        const timeoutId = setTimeout(() => {
          clearUndoState();
          if (currentView === "editor") {
            setStatus("Auto-saved");
          }
        }, UNDO_WINDOW_MS);
        lastCleared = { url: clearedUrl, note: snapshot, timeoutId };
      } else {
        setStatus("Cleared", true);
      }
    });
  });
}

function handleUndoClear() {
  if (!lastCleared) return;
  const { url, note } = lastCleared;
  clearUndoState();

  const key = getNoteKey(url);
  chrome.storage.local.set({ [key]: note }, () => {
    if (chrome.runtime.lastError) {
      setStatus("Undo failed", true);
      return;
    }
    if (url === currentUrl) {
      els.noteTextarea.value = note.content || "";
      currentTags = [...(note.tags || [])];
      renderTagChips();
      updateWordCount();
    }
    setStatus("Restored ✓", true);
    if (currentView === "all") performSearch(els.searchInput.value || "");
    if (currentView === "history") renderHistory();
  });
}

function updateWordCount() {
  const text = (els.noteTextarea.value || "").trim();
  const words = text ? text.split(/\s+/).length : 0;
  els.wordCount.textContent = `${words} word${words === 1 ? "" : "s"}`;
}

function clearSaveStatus() {
  if (!lastCleared) {
    setStatus("Auto-saved");
  }
}

// ---------- Theme ----------
function applyTheme(theme) {
  const isDark = theme === "dark";
  document.body.classList.toggle("dark", isDark);
  if (els.themeSegmented) {
    els.themeSegmented.querySelectorAll(".ws-seg-btn").forEach(btn => {
      const active = btn.dataset.theme === (isDark ? "dark" : "light");
      btn.classList.toggle("ws-seg-btn--active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
  }
}

function loadTheme() {
  chrome.storage.local.get(THEME_KEY, result => {
    if (chrome.runtime.lastError) return;
    const theme = (result && result[THEME_KEY]) || "light";
    applyTheme(theme);
  });
}

// ---------- Formatting Helpers ----------
function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getDomainLabel(url) {
  try {
    const u = new URL(url);
    return u.hostname.replace(/^www\./, "") || url;
  } catch {
    return url || "this page";
  }
}

function formatRelativeDate(timestamp) {
  if (!timestamp) return "";
  const diff = Date.now() - timestamp;
  if (diff < 60 * 1000) return "Just now";
  if (diff < 60 * 60 * 1000) return `${Math.floor(diff / 60000)}m ago`;
  if (diff < 24 * 60 * 60 * 1000) return `${Math.floor(diff / 3600000)}h ago`;
  return new Date(timestamp).toLocaleDateString([], { month: "short", day: "numeric" });
}

function collectAllEntries(items, { scope = "all", filter = "all", query = "" } = {}) {
  const lower = query.trim().toLowerCase();
  const entries = [];

  Object.entries(items || {}).forEach(([key, value]) => {
    if (key.startsWith(NOTE_PREFIX) && (filter === "all" || filter === "note")) {
      const url = key.slice(NOTE_PREFIX.length);
      if (scope === "page" && url !== currentUrl) return;
      const note = normalizeNote(value);
      if (!(note.content || "").trim() && !(note.tags || []).length) return;

      if (lower) {
        const haystack = (
          (note.content || "") +
          " " +
          (note.tags || []).join(" ") +
          " " +
          url
        ).toLowerCase();
        if (!haystack.includes(lower)) return;
      }

      entries.push({
        url,
        note,
        updatedAt: note.updatedAt || 0,
        type: "note"
      });
    }

    if (key.startsWith(ANNOT_PREFIX) && (filter === "all" || filter === "annotation")) {
      const url = key.slice(ANNOT_PREFIX.length);
      if (scope === "page" && url !== currentUrl) return;
      const annotations = Array.isArray(value) ? value : [];
      annotations.forEach(annot => {
        if (!(annot.note || "").trim()) return;
        if (lower) {
          const haystack = (
            (annot.text || "") +
            " " +
            (annot.note || "") +
            " " +
            url
          ).toLowerCase();
          if (!haystack.includes(lower)) return;
        }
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
          color: annot.color || "amber",
          updatedAt: annot.createdAt || 0,
          type: "annotation"
        });
      });
    }
  });

  entries.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return entries;
}

function buildResultCard(entry, { showDate = false, allowTagFilter = false, onDeleted }) {
  const container = document.createElement("div");
  container.className = "ws-result-card";
  container.title = entry.url;
  container.setAttribute("role", "button");
  container.setAttribute("tabindex", "0");

  const domain = getDomainLabel(entry.url);
  const dateStr = showDate ? formatRelativeDate(entry.updatedAt) : "";
  const colorClass = entry.color === "green" || entry.color === "blue" ? entry.color : "";

  let html = `<div class="ws-result-meta">`;
  if (entry.type === "annotation") {
    const dotCls = colorClass ? `ws-annot-dot ws-annot-dot--${colorClass}` : "ws-annot-dot";
    html += `<span class="ws-result-badge"><span class="${dotCls}"></span>Highlight</span>`;
  }
  html += `<span class="ws-result-domain">${escapeHtml(domain)}</span>`;
  if (dateStr) {
    html += `<span class="ws-result-date">· ${escapeHtml(dateStr)}</span>`;
  }
  html += `</div>`;

  if (entry.type === "annotation") {
    const selText = (entry.selectedText || "").length > 90
      ? entry.selectedText.slice(0, 90) + "…"
      : entry.selectedText;
    const quoteCls = colorClass ? `ws-result-quote ws-result-quote--${colorClass}` : "ws-result-quote";
    html += `<div class="${quoteCls}">"${escapeHtml(selText)}"</div>`;
  }

  const snippetSource = entry.note.content || "";
  const snippet = snippetSource.length > 110
    ? snippetSource.slice(0, 110) + "…"
    : snippetSource;
  html += `<div class="ws-result-snippet">${escapeHtml(snippet || "(empty)")}</div>`;

  container.innerHTML = html;

  // Interactive tag pills
  const tags = entry.note.tags || [];
  if (tags.length > 0) {
    const tagsRow = document.createElement("div");
    tagsRow.className = "ws-result-tags";
    tags.forEach(tag => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ws-result-tag-btn";
      btn.textContent = `#${tag}`;
      if (allowTagFilter) {
        btn.addEventListener("click", e => {
          e.stopPropagation();
          els.searchInput.value = tag;
          performSearch(tag);
        });
      }
      tagsRow.appendChild(btn);
    });
    container.appendChild(tagsRow);
  }

  // Subtle delete button (SVG icon, always accessible to keyboard/touch)
  const delBtn = document.createElement("button");
  delBtn.type = "button";
  delBtn.className = "ws-card-delete";
  delBtn.title = entry.type === "annotation" ? "Delete highlight" : "Delete note";
  delBtn.setAttribute("aria-label", delBtn.title);
  delBtn.appendChild(createCloseIcon(13));
  delBtn.addEventListener("click", e => {
    e.stopPropagation();
    deleteEntryFromStorage(entry, onDeleted);
  });
  container.appendChild(delBtn);

  const openEntry = () => {
    if (entry.type === "annotation" && entry.url === currentUrl && entry.annotationId) {
      chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
        const tab = tabs && tabs[0];
        if (!tab || !tab.id) {
          setStatus("Unavailable on this page", true);
          return;
        }
        chrome.tabs.sendMessage(
          tab.id,
          { type: "scrollToAnnotation", annotationId: entry.annotationId },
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
  };

  container.addEventListener("click", openEntry);
  container.addEventListener("keydown", e => {
    if (e.target === container && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      openEntry();
    }
  });

  return container;
}

function deleteEntryFromStorage(entry, callback) {
  if (entry.type === "note") {
    const key = NOTE_PREFIX + entry.url;
    chrome.storage.local.remove(key, () => {
      if (chrome.runtime.lastError) return;
      if (entry.url === currentUrl) {
        els.noteTextarea.value = "";
        currentTags = [];
        renderTagChips();
        updateWordCount();
      }
      if (callback) callback();
    });
    return;
  }

  if (entry.type === "annotation") {
    const key = ANNOT_PREFIX + entry.url;
    chrome.storage.local.get(key, data => {
      if (chrome.runtime.lastError) return;
      const list = Array.isArray(data && data[key]) ? data[key] : [];
      const updated = list.filter(a => a.id !== entry.annotationId);
      const done = () => {
        if (entry.url === currentUrl) {
          chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
            const tab = tabs && tabs[0];
            if (tab && tab.id) {
              chrome.tabs.sendMessage(tab.id, { type: "refreshAnnotations" }, () => {
                void chrome.runtime.lastError;
              });
            }
          });
        }
        if (callback) callback();
      };
      if (updated.length === 0) {
        chrome.storage.local.remove(key, done);
      } else {
        chrome.storage.local.set({ [key]: updated }, done);
      }
    });
  }
}

// ---------- Search (All Notes) ----------
function handleSearchInput() {
  const query = els.searchInput.value || "";
  if (searchDebounceId) {
    clearTimeout(searchDebounceId);
  }
  searchDebounceId = setTimeout(() => {
    performSearch(query);
  }, 150);
}

function performSearch(query) {
  els.searchResults.replaceChildren();

  chrome.storage.local.get(null, items => {
    if (chrome.runtime.lastError) return;
    const matches = collectAllEntries(items, {
      scope: "all",
      filter: allNotesFilter,
      query
    });

    if (currentView === "all" && !lastCleared) {
      setStatus(`${matches.length} item${matches.length === 1 ? "" : "s"}`);
    }

    if (matches.length === 0) {
      const hasQuery = (query || "").trim().length > 0;
      renderEmptyState(
        els.searchResults,
        hasQuery ? "No matching items" : "No notes yet",
        hasQuery
          ? "Try a different keyword, tag, or filter."
          : "Write a page note or highlight text on any webpage to get started."
      );
      return;
    }

    matches.slice(0, 50).forEach(match => {
      const card = buildResultCard(match, {
        showDate: true,
        allowTagFilter: true,
        onDeleted: () => performSearch(els.searchInput.value || "")
      });
      els.searchResults.appendChild(card);
    });
  });
}

// ---------- History ----------
function renderHistory() {
  els.historyResults.replaceChildren();

  chrome.storage.local.get(null, items => {
    if (chrome.runtime.lastError) return;
    const entries = collectAllEntries(items, {
      scope: historyScope,
      filter: "all"
    });

    const top = entries.slice(0, 30);

    if (currentView === "history" && !lastCleared) {
      const scopeLabel = historyScope === "page" ? "on this page" : "recent";
      setStatus(`${top.length} ${scopeLabel}`);
    }

    if (top.length === 0) {
      renderEmptyState(
        els.historyResults,
        historyScope === "page" ? "Nothing on this page yet" : "No recent activity",
        historyScope === "page"
          ? "Add a page note or select text on this tab to highlight it."
          : "Your recently updated notes and highlights will appear here."
      );
      return;
    }

    top.forEach(entry => {
      const card = buildResultCard(entry, {
        showDate: true,
        allowTagFilter: false,
        onDeleted: renderHistory
      });
      els.historyResults.appendChild(card);
    });
  });
}

// ---------- Export ----------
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
          const color = annot.color ? ` [${annot.color}]` : "";
          lines.push(`[${idx + 1}]${color} "${annot.text || ""}"`);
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
  els.siteDomain.textContent = getDomainLabel(url);
  els.siteDomain.title = url;
}

// ---------- Views ----------
function setView(view) {
  if (view !== "settings") {
    lastNonSettingsView = view;
  }
  currentView = view;

  els.viewEditor.classList.toggle("ws-view--active", view === "editor");
  els.viewAllNotes.classList.toggle("ws-view--active", view === "all");
  els.viewHistory.classList.toggle("ws-view--active", view === "history");
  els.viewSettings.classList.toggle("ws-view--active", view === "settings");

  // Context-aware Save button visibility & settings toggle state
  els.saveBtn.hidden = view !== "editor";
  els.settingsBtn.classList.toggle("ws-icon-btn--active", view === "settings");
  els.settingsBtn.setAttribute("aria-pressed", String(view === "settings"));

  const tabMap = {
    editor: els.tabEditorBtn,
    all: els.tabAllBtn,
    history: els.tabHistoryBtn
  };

  Object.entries(tabMap).forEach(([key, btn]) => {
    const active = view === key;
    btn.classList.toggle("ws-tab--active", active);
    btn.setAttribute("aria-selected", String(active));
  });

  if (view === "editor") {
    if (!lastCleared) setStatus("Auto-saved");
    requestAnimationFrame(() => els.noteTextarea.focus());
  } else if (view === "all") {
    performSearch(els.searchInput.value || "");
    requestAnimationFrame(() => els.searchInput.focus());
  } else if (view === "history") {
    renderHistory();
  } else if (view === "settings") {
    if (!lastCleared) setStatus("Preferences");
  }
}
