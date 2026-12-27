// WebScribe content script: injects a floating sidebar into web pages.

const NOTE_PREFIX = "note:";
const THEME_KEY = "settings:theme";
const SIDEBAR_HIDE_FALLBACK_MS = 400;

let sidebarContainer = null;
let sidebarPanel = null;
let sidebarVisible = false;
let sidebarSaveTimeoutId = null;
let sidebarHideTimeoutId = null;
let sidebarTransitionHandler = null;
let activeSidebarUrl = "";

let sidebarTextarea = null;
let sidebarTagsInput = null;
let sidebarWordCount = null;
let sidebarSaveStatus = null;
let sidebarThemeToggle = null;

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== "object") return;

  if (message.type === "toggleSidebar") {
    toggleSidebar();
    sendResponse({ ok: true, visible: sidebarVisible });
  }
});

// Keep sidebar theme synced in real time when changed in popup/annotations.
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local" && changes[THEME_KEY]) {
    const newTheme = changes[THEME_KEY].newValue || "light";
    applySidebarTheme(newTheme);
  }
});

function toggleSidebar() {
  if (sidebarVisible) {
    hideSidebar();
  } else {
    showSidebar();
  }
}

function clearPendingSidebarHide() {
  if (sidebarHideTimeoutId) {
    clearTimeout(sidebarHideTimeoutId);
    sidebarHideTimeoutId = null;
  }
  if (sidebarPanel && sidebarTransitionHandler) {
    sidebarPanel.removeEventListener("transitionend", sidebarTransitionHandler);
    sidebarTransitionHandler = null;
  }
}

function showSidebar() {
  if (!sidebarContainer) {
    createSidebar();
  }
  clearPendingSidebarHide();

  sidebarContainer.style.display = "flex";
  // Force reflow so the slide-in transition runs reliably.
  void sidebarContainer.offsetWidth;
  sidebarContainer.classList.add("WebScribe-open");
  sidebarVisible = true;

  activeSidebarUrl = window.location.href;
  loadSidebarTheme();
  loadSidebarNote(activeSidebarUrl);
  if (sidebarTextarea) {
    requestAnimationFrame(() => sidebarTextarea.focus());
  }
}

function hideSidebar() {
  if (!sidebarContainer) return;
  flushPendingSidebarSave();
  clearPendingSidebarHide();

  sidebarVisible = false;
  sidebarContainer.classList.remove("WebScribe-open");

  const finalizeHide = () => {
    clearPendingSidebarHide();
    if (!sidebarVisible && sidebarContainer) {
      sidebarContainer.style.display = "none";
    }
  };

  if (sidebarPanel) {
    sidebarTransitionHandler = event => {
      if (event.target === sidebarPanel && event.propertyName === "transform") {
        finalizeHide();
      }
    };
    sidebarPanel.addEventListener("transitionend", sidebarTransitionHandler);
  }
  sidebarHideTimeoutId = setTimeout(finalizeHide, SIDEBAR_HIDE_FALLBACK_MS);
}

function createSidebar() {
  sidebarContainer = document.createElement("div");
  sidebarContainer.id = "WebScribe-sidebar-container";
  sidebarContainer.style.display = "none";

  sidebarContainer.innerHTML = `
    <div class="WebScribe-sidebar">
      <div class="WebScribe-sidebar-header">
        <div class="WebScribe-sidebar-title">
          <span class="WebScribe-sidebar-brand-mark" aria-hidden="true"></span>
          <span>WebScribe</span>
        </div>
        <div class="WebScribe-sidebar-header-actions">
          <label class="WebScribe-sidebar-toggle" title="Toggle dark mode">
            <input type="checkbox" id="WebScribeSidebarThemeToggle" aria-label="Toggle dark mode" />
            <span class="WebScribe-sidebar-toggle-slider"></span>
          </label>
          <button class="WebScribe-sidebar-close" type="button" title="Close sidebar" aria-label="Close sidebar">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" stroke-linecap="round" />
            </svg>
          </button>
        </div>
      </div>
      <div class="WebScribe-sidebar-body">
        <textarea
          id="WebScribeSidebarTextarea"
          class="WebScribe-sidebar-textarea"
          placeholder="Write your note for this page..."
        ></textarea>
        <div class="WebScribe-sidebar-meta-row">
          <div class="WebScribe-sidebar-tags-wrapper">
            <label for="WebScribeSidebarTags">Tags</label>
            <input
              id="WebScribeSidebarTags"
              class="WebScribe-sidebar-tags-input"
              type="text"
              placeholder="e.g. docs, research"
            />
          </div>
          <div class="WebScribe-sidebar-meta-right">
            <span id="WebScribeSidebarWordCount" class="WebScribe-sidebar-wordcount">
              0 words
            </span>
            <span id="WebScribeSidebarSaveStatus" class="WebScribe-sidebar-savestatus"></span>
          </div>
        </div>
      </div>
    </div>
  `;

  document.documentElement.appendChild(sidebarContainer);

  sidebarPanel = sidebarContainer.querySelector(".WebScribe-sidebar");
  sidebarTextarea = sidebarContainer.querySelector("#WebScribeSidebarTextarea");
  sidebarTagsInput = sidebarContainer.querySelector("#WebScribeSidebarTags");
  sidebarWordCount = sidebarContainer.querySelector("#WebScribeSidebarWordCount");
  sidebarSaveStatus = sidebarContainer.querySelector("#WebScribeSidebarSaveStatus");
  sidebarThemeToggle = sidebarContainer.querySelector("#WebScribeSidebarThemeToggle");

  const closeButton = sidebarContainer.querySelector(".WebScribe-sidebar-close");
  closeButton.addEventListener("click", hideSidebar);

  sidebarTextarea.addEventListener("input", () => {
    updateSidebarWordCount();
    scheduleSidebarSave();
  });

  sidebarTagsInput.addEventListener("input", () => {
    scheduleSidebarSave();
  });

  sidebarThemeToggle.addEventListener("change", handleSidebarThemeToggle);

  sidebarContainer.addEventListener("keydown", e => {
    const isMod = e.ctrlKey || e.metaKey;
    if (e.key === "Escape") {
      e.preventDefault();
      hideSidebar();
    } else if (isMod && (e.key.toLowerCase() === "s" || e.key === "Enter")) {
      e.preventDefault();
      if (sidebarSaveTimeoutId) {
        clearTimeout(sidebarSaveTimeoutId);
        sidebarSaveTimeoutId = null;
      }
      saveSidebarNote(activeSidebarUrl || window.location.href);
    }
  });

  const header = sidebarContainer.querySelector(".WebScribe-sidebar-header");
  enableSidebarDrag(header, sidebarPanel);
}

function getSidebarNoteKey(url) {
  return NOTE_PREFIX + (url || window.location.href);
}

function normalizeSidebarNote(raw) {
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

function loadSidebarNote(targetUrl) {
  const url = targetUrl || window.location.href;
  const key = getSidebarNoteKey(url);
  chrome.storage.local.get(key, result => {
    if (chrome.runtime.lastError) {
      console.error("WebScribe sidebar storage.get:", chrome.runtime.lastError.message);
      return;
    }
    if (url !== activeSidebarUrl) return;
    const raw = result ? result[key] : undefined;
    const note = normalizeSidebarNote(raw);
    sidebarTextarea.value = note.content || "";
    sidebarTagsInput.value = (note.tags || []).join(", ");
    updateSidebarWordCount();
    clearSidebarSaveStatus();
  });
}

function getSidebarTagsFromInput() {
  const raw = sidebarTagsInput.value || "";
  return raw
    .split(",")
    .map(t => t.trim())
    .filter(Boolean);
}

function scheduleSidebarSave() {
  if (sidebarSaveTimeoutId) {
    clearTimeout(sidebarSaveTimeoutId);
  }
  const targetUrl = activeSidebarUrl || window.location.href;
  sidebarSaveStatus.textContent = "Saving...";
  sidebarSaveStatus.classList.remove("WebScribe-saved");

  sidebarSaveTimeoutId = setTimeout(() => {
    sidebarSaveTimeoutId = null;
    saveSidebarNote(targetUrl);
  }, 1000);
}

function flushPendingSidebarSave() {
  if (!sidebarSaveTimeoutId) return;
  clearTimeout(sidebarSaveTimeoutId);
  sidebarSaveTimeoutId = null;
  saveSidebarNote(activeSidebarUrl || window.location.href);
}

function saveSidebarNote(targetUrl) {
  const url = targetUrl || activeSidebarUrl || window.location.href;
  const key = getSidebarNoteKey(url);
  const content = sidebarTextarea.value || "";
  const tags = getSidebarTagsFromInput();
  const now = Date.now();

  chrome.storage.local.get(key, result => {
    if (chrome.runtime.lastError) {
      console.error("WebScribe sidebar storage.get:", chrome.runtime.lastError.message);
      return;
    }
    const existing = normalizeSidebarNote(result ? result[key] : undefined);
    const note = {
      content,
      tags,
      createdAt: existing.createdAt || now,
      updatedAt: now
    };

    chrome.storage.local.set({ [key]: note }, () => {
      if (chrome.runtime.lastError) {
        console.error("WebScribe sidebar storage.set:", chrome.runtime.lastError.message);
        return;
      }
      if (url === activeSidebarUrl && sidebarSaveStatus) {
        sidebarSaveStatus.textContent = "Saved";
        sidebarSaveStatus.classList.remove("WebScribe-saved");
        void sidebarSaveStatus.offsetWidth;
        sidebarSaveStatus.classList.add("WebScribe-saved");
      }
    });
  });
}

function updateSidebarWordCount() {
  const text = (sidebarTextarea.value || "").trim();
  const words = text ? text.split(/\s+/).length : 0;
  sidebarWordCount.textContent = `${words} word${words === 1 ? "" : "s"}`;
}

function clearSidebarSaveStatus() {
  sidebarSaveStatus.textContent = "";
  sidebarSaveStatus.classList.remove("WebScribe-saved");
}

function applySidebarTheme(theme) {
  const isDark = theme === "dark";
  if (sidebarContainer) {
    sidebarContainer.classList.toggle("WebScribe-dark", isDark);
  }
  if (sidebarThemeToggle) {
    sidebarThemeToggle.checked = isDark;
  }
}

// Sidebar theme is linked to the global WebScribe theme key.
function handleSidebarThemeToggle() {
  const isDark = !!sidebarThemeToggle.checked;
  applySidebarTheme(isDark ? "dark" : "light");
  chrome.storage.local.set({ [THEME_KEY]: isDark ? "dark" : "light" });
}

function loadSidebarTheme() {
  chrome.storage.local.get(THEME_KEY, result => {
    if (chrome.runtime.lastError) return;
    const theme = (result && result[THEME_KEY]) || "light";
    applySidebarTheme(theme);
  });
}

// Horizontal drag behavior for the sidebar panel (not the full-screen overlay).
function enableSidebarDrag(handleEl, panelEl) {
  let isDragging = false;
  let startX = 0;
  let startRight = 0;

  handleEl.style.cursor = "move";

  handleEl.addEventListener("mousedown", e => {
    if (e.button !== 0) return;
    if (e.target.closest(".WebScribe-sidebar-header-actions, button, label, input")) {
      return;
    }
    e.preventDefault();
    isDragging = true;
    startX = e.clientX;
    const rect = panelEl.getBoundingClientRect();
    startRight = window.innerWidth - rect.right;
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
  });

  function onMouseMove(e) {
    if (!isDragging) return;
    const deltaX = e.clientX - startX;
    const panelWidth = panelEl.getBoundingClientRect().width;
    const maxRight = Math.max(0, window.innerWidth - panelWidth);
    const newRight = Math.min(maxRight, Math.max(0, startRight - deltaX));
    panelEl.style.right = `${newRight}px`;
  }

  function onMouseUp() {
    if (!isDragging) return;
    isDragging = false;
    document.removeEventListener("mousemove", onMouseMove);
    document.removeEventListener("mouseup", onMouseUp);
  }
}
