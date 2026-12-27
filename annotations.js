// In-page text annotations for each URL.
// Stores per-page annotations in chrome.storage.local using a serialized Range.
// Key format: "annotations:<pageUrl>" → Array<Annotation>
//
// Annotation:
// {
//   id: string,
//   text: string,       // selected text
//   note: string,       // user note
//   createdAt: number,
//   startPath: number[],
//   endPath: number[],
//   startOffset: number,
//   endOffset: number
// }

const WebScribe_THEME_KEY = "settings:theme";
const WebScribe_HIGHLIGHT_CLASS = "WebScribe-annotation-highlight";
const WebScribe_COLORS = ["amber", "green", "blue"];

// Current theme state: "light" or "dark"
let WebScribeCurrentTheme = "light";
let WebScribeSelectedColor = "amber";
let WebScribeTooltipEditing = false;

// SPA URL tracking
let WebScribeLastUrl = window.location.href;
let WebScribePopupAnnotationKey = null;

// Reused DOM elements for UI
let WebScribeAddNoteButton = null;
let WebScribeNotePopup = null;
let WebScribeNotePopupTextarea = null;
let WebScribeCurrentSelectionRange = null; // Range for which we are creating a note
let WebScribeHoverTooltip = null; // Shared tooltip element for hover
let WebScribeHoverTooltipTimeout = null; // Delay before hiding tooltip

function WebScribeGetAnnotationKey(url) {
  return "annotations:" + (url || window.location.href);
}

// Initialize after DOM is ready
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", WebScribeInitAnnotations);
} else {
  WebScribeInitAnnotations();
}

function WebScribeInitAnnotations() {
  WebScribeLoadTheme(() => {
    WebScribeCreateFloatingButton();
    WebScribeCreateNotePopup();
    WebScribeCreateHoverTooltip();
    WebScribeHookSelectionEvents();
    WebScribeHookUrlChangeEvents();
    WebScribeRestoreAnnotationsForPage();
    WebScribeListenForThemeChanges();
  });
}

/**
 * Loads the saved theme from chrome.storage.local.
 */
function WebScribeLoadTheme(callback) {
  chrome.storage.local.get(WebScribe_THEME_KEY, result => {
    if (!chrome.runtime.lastError) {
      WebScribeCurrentTheme = (result && result[WebScribe_THEME_KEY]) || "light";
    }
    if (callback) callback();
  });
}

/**
 * Listens for theme changes made in the popup settings (real-time sync).
 */
function WebScribeListenForThemeChanges() {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "local" && changes[WebScribe_THEME_KEY]) {
      WebScribeCurrentTheme = changes[WebScribe_THEME_KEY].newValue || "light";
      WebScribeApplyThemeToAllElements();
    }
  });
}

/**
 * Returns true if the current theme is light.
 */
function WebScribeIsLightTheme() {
  return WebScribeCurrentTheme !== "dark";
}

/**
 * Applies or removes the .ws-light class on an element based on the current theme.
 */
function WebScribeApplyThemeClass(element) {
  if (!element) return;
  if (WebScribeIsLightTheme()) {
    element.classList.add("ws-light");
  } else {
    element.classList.remove("ws-light");
  }
}

/**
 * Updates theme class on all annotation UI elements (button, popup, highlights).
 */
function WebScribeApplyThemeToAllElements() {
  WebScribeApplyThemeClass(WebScribeAddNoteButton);
  WebScribeApplyThemeClass(WebScribeNotePopup);
  WebScribeApplyThemeClass(WebScribeHoverTooltip);

  const highlights = document.querySelectorAll("." + WebScribe_HIGHLIGHT_CLASS);
  highlights.forEach(el => WebScribeApplyThemeClass(el));
}

/**
 * Tracks SPA URL changes (popstate, hashchange, and isolated-world polling).
 */
function WebScribeHookUrlChangeEvents() {
  window.addEventListener("popstate", WebScribeHandleUrlChange);
  window.addEventListener("hashchange", WebScribeHandleUrlChange);
  setInterval(WebScribeHandleUrlChange, 1000);
}

function WebScribeHandleUrlChange() {
  const currentUrl = window.location.href;
  if (currentUrl === WebScribeLastUrl) return;

  WebScribeLastUrl = currentUrl;
  WebScribeCurrentSelectionRange = null;
  WebScribePopupAnnotationKey = null;
  WebScribeHideAddNoteButton();
  WebScribeHideNotePopup();
  WebScribeHideHoverTooltip();
  WebScribeUnwrapAllHighlights();
  WebScribeRestoreAnnotationsForPage();
}

/**
 * Creates the floating "Add note" button (hidden by default).
 */
function WebScribeCreateFloatingButton() {
  WebScribeAddNoteButton = document.createElement("button");
  WebScribeAddNoteButton.textContent = "Add note";
  WebScribeAddNoteButton.className = "WebScribe-add-note-btn";
  WebScribeApplyThemeClass(WebScribeAddNoteButton);
  WebScribeAddNoteButton.style.display = "none";

  WebScribeAddNoteButton.addEventListener("click", WebScribeOnAddNoteClicked);
  document.documentElement.appendChild(WebScribeAddNoteButton);
}

/**
 * Creates the small note input popup (hidden by default).
 */
function WebScribeCreateNotePopup() {
  WebScribeNotePopup = document.createElement("div");
  WebScribeNotePopup.className = "WebScribe-note-popup";
  WebScribeApplyThemeClass(WebScribeNotePopup);
  WebScribeNotePopup.style.display = "none";

  const textarea = document.createElement("textarea");
  textarea.placeholder = "Write a note for this selection... (Ctrl+Enter to save)";
  textarea.addEventListener("keydown", event => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      WebScribeOnSaveAnnotation();
    } else if (event.key === "Escape") {
      event.preventDefault();
      WebScribeHideNotePopup();
      WebScribeHideAddNoteButton();
    }
  });
  WebScribeNotePopupTextarea = textarea;

  const footer = document.createElement("div");
  footer.className = "WebScribe-note-popup-footer";

  const colorPicker = WebScribeCreateColorPicker("amber", color => {
    WebScribeSelectedColor = color;
  });

  const actions = document.createElement("div");
  actions.className = "WebScribe-note-popup-actions";

  const btnSave = document.createElement("button");
  btnSave.textContent = "Save";
  btnSave.className = "WebScribe-note-popup-btn save";
  btnSave.addEventListener("click", WebScribeOnSaveAnnotation);

  const btnCancel = document.createElement("button");
  btnCancel.textContent = "Cancel";
  btnCancel.className = "WebScribe-note-popup-btn cancel";
  btnCancel.addEventListener("click", () => {
    WebScribeHideNotePopup();
  });

  actions.appendChild(btnCancel);
  actions.appendChild(btnSave);

  footer.appendChild(colorPicker);
  footer.appendChild(actions);

  WebScribeNotePopup.appendChild(textarea);
  WebScribeNotePopup.appendChild(footer);

  document.documentElement.appendChild(WebScribeNotePopup);
}

function WebScribeNormalizeColor(color) {
  return WebScribe_COLORS.includes(color) ? color : "amber";
}

function WebScribeCreateColorPicker(initialColor, onChange) {
  const active = WebScribeNormalizeColor(initialColor);
  const group = document.createElement("div");
  group.className = "WebScribe-color-picker";
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "Highlight color");

  WebScribe_COLORS.forEach(color => {
    const dot = document.createElement("button");
    dot.type = "button";
    dot.className = `WebScribe-color-dot ws-dot-${color}` + (color === active ? " is-active" : "");
    dot.dataset.color = color;
    dot.title = color.charAt(0).toUpperCase() + color.slice(1);
    dot.setAttribute("aria-label", `${color} highlight`);
    dot.addEventListener("click", e => {
      e.stopPropagation();
      group.querySelectorAll(".WebScribe-color-dot").forEach(el => {
        el.classList.toggle("is-active", el === dot);
      });
      if (onChange) onChange(color);
    });
    group.appendChild(dot);
  });

  return group;
}

function WebScribeApplyHighlightColor(span, color) {
  const normalized = WebScribeNormalizeColor(color);
  span.classList.remove("ws-hl-amber", "ws-hl-green", "ws-hl-blue");
  span.classList.add(`ws-hl-${normalized}`);
  span.dataset.color = normalized;
}

/**
 * Hooks selection-related events to show/hide the floating button.
 */
function WebScribeHookSelectionEvents() {
  document.addEventListener("mouseup", WebScribeHandleSelectionChange);
  document.addEventListener("keyup", WebScribeHandleSelectionChange);

  // Hide UI when clicking elsewhere
  document.addEventListener("mousedown", event => {
    if (
      WebScribeAddNoteButton &&
      WebScribeNotePopup &&
      !WebScribeAddNoteButton.contains(event.target) &&
      !WebScribeNotePopup.contains(event.target)
    ) {
      WebScribeHideAddNoteButton();
      WebScribeHideNotePopup();
    }
    if (
      WebScribeTooltipEditing &&
      WebScribeHoverTooltip &&
      !WebScribeHoverTooltip.contains(event.target)
    ) {
      WebScribeHideHoverTooltip();
    }
  });

  // On scroll, hide transient UI (position may no longer be correct)
  window.addEventListener("scroll", () => {
    WebScribeHideAddNoteButton();
    WebScribeHideNotePopup();
    if (!WebScribeTooltipEditing) {
      WebScribeHideHoverTooltip();
    }
  });
}

/**
 * Handles a potential new selection and shows/hides the "Add note" button.
 */
function WebScribeHandleSelectionChange() {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) {
    WebScribeHideAddNoteButton();
    return;
  }

  const range = selection.getRangeAt(0);

  // Ignore empty or whitespace-only selections
  const selectedText = selection.toString().trim();
  if (!selectedText) {
    WebScribeHideAddNoteButton();
    return;
  }

  // Only support selections that stay within a single text node.
  if (
    range.startContainer !== range.endContainer ||
    range.startContainer.nodeType !== Node.TEXT_NODE
  ) {
    WebScribeHideAddNoteButton();
    return;
  }

  // Ignore selections inside WebScribe's own UI.
  if (WebScribeIsInsideOwnUI(range.startContainer)) {
    WebScribeHideAddNoteButton();
    return;
  }

  // Store the range for later use when user clicks "Add note"
  WebScribeCurrentSelectionRange = range.cloneRange();

  const rect = range.getBoundingClientRect();
  WebScribePositionAddNoteButton(rect);
}

function WebScribeClampPosition(left, top, width, height) {
  const margin = 8;
  const maxLeft = Math.max(margin, window.scrollX + window.innerWidth - width - margin);
  const minLeft = window.scrollX + margin;
  const clampedLeft = Math.min(maxLeft, Math.max(minLeft, left));
  const clampedTop = Math.max(margin, top);
  return { left: clampedLeft, top: clampedTop };
}

/**
 * Positions the floating "Add note" button near the given selection rect.
 */
function WebScribePositionAddNoteButton(rect) {
  const button = WebScribeAddNoteButton;
  if (!button) return;
  button.style.display = "block";

  let top = rect.top + window.scrollY - button.offsetHeight - 6;
  if (rect.top - button.offsetHeight - 6 < 4) {
    top = rect.bottom + window.scrollY + 6;
  }
  const left = rect.left + window.scrollX;
  const pos = WebScribeClampPosition(left, top, button.offsetWidth, button.offsetHeight);

  button.style.top = `${pos.top}px`;
  button.style.left = `${pos.left}px`;
}

/**
 * Event handler when user clicks "Add note" for the current selection.
 */
function WebScribeOnAddNoteClicked() {
  if (!WebScribeCurrentSelectionRange) {
    WebScribeHideAddNoteButton();
    return;
  }

  WebScribePopupAnnotationKey = WebScribeGetAnnotationKey();
  WebScribeSelectedColor = "amber";
  WebScribeNotePopup.querySelectorAll(".WebScribe-color-dot").forEach(dot => {
    dot.classList.toggle("is-active", dot.dataset.color === "amber");
  });

  const rect = WebScribeCurrentSelectionRange.getBoundingClientRect();
  WebScribeNotePopupTextarea.value = "";
  WebScribeNotePopup.style.display = "block";

  let top = rect.bottom + window.scrollY + 4;
  const popupHeight = WebScribeNotePopup.offsetHeight;
  if (rect.bottom + popupHeight + 12 > window.innerHeight && rect.top - popupHeight - 8 > 0) {
    top = rect.top + window.scrollY - popupHeight - 4;
  }
  const left = rect.left + window.scrollX;
  const pos = WebScribeClampPosition(left, top, WebScribeNotePopup.offsetWidth, popupHeight);

  WebScribeNotePopup.style.top = `${pos.top}px`;
  WebScribeNotePopup.style.left = `${pos.left}px`;
  WebScribeNotePopupTextarea.focus();
}

/**
 * Saves the annotation into chrome.storage.local and highlights the selected text.
 */
function WebScribeOnSaveAnnotation() {
  if (!WebScribeCurrentSelectionRange) {
    WebScribeHideNotePopup();
    WebScribeHideAddNoteButton();
    return;
  }

  const noteText = (WebScribeNotePopupTextarea.value || "").trim();
  if (!noteText) {
    WebScribeHideNotePopup();
    WebScribeHideAddNoteButton();
    return;
  }

  const selectionText = WebScribeCurrentSelectionRange.toString();
  if (!selectionText.trim()) {
    WebScribeHideNotePopup();
    WebScribeHideAddNoteButton();
    return;
  }

  const { startContainer, startOffset, endOffset } = WebScribeCurrentSelectionRange;
  const logicalStart = WebScribeGetLogicalPosition(startContainer, startOffset);
  const length = endOffset - startOffset;

  if (!logicalStart || length <= 0) {
    WebScribeHideNotePopup();
    WebScribeHideAddNoteButton();
    return;
  }

  const storageKey = WebScribePopupAnnotationKey || WebScribeGetAnnotationKey();
  const savedUrl = window.location.href;

  const annotation = {
    id: WebScribeGenerateAnnotationId(),
    text: selectionText,
    note: noteText,
    color: WebScribeNormalizeColor(WebScribeSelectedColor),
    createdAt: Date.now(),
    startPath: logicalStart.path,
    endPath: logicalStart.path,
    startOffset: logicalStart.offset,
    endOffset: logicalStart.offset + length
  };

  chrome.storage.local.get(storageKey, data => {
    if (chrome.runtime.lastError) {
      WebScribeHideNotePopup();
      WebScribeHideAddNoteButton();
      WebScribeCurrentSelectionRange = null;
      WebScribePopupAnnotationKey = null;
      return;
    }

    const existing = Array.isArray(data && data[storageKey])
      ? data[storageKey]
      : [];
    existing.push(annotation);
    chrome.storage.local.set({ [storageKey]: existing }, () => {
      try {
        if (window.location.href === savedUrl && storageKey === WebScribeGetAnnotationKey()) {
          WebScribeRestoreAnnotationsForPage();
        }
      } catch (err) {
        // Ignore highlight errors; data is still saved
      } finally {
        WebScribeHideNotePopup();
        WebScribeHideAddNoteButton();
        WebScribeCurrentSelectionRange = null;
        WebScribePopupAnnotationKey = null;
      }
    });
  });
}

function WebScribeHideAddNoteButton() {
  if (WebScribeAddNoteButton) {
    WebScribeAddNoteButton.style.display = "none";
  }
}

function WebScribeHideNotePopup() {
  if (WebScribeNotePopup) {
    WebScribeNotePopup.style.display = "none";
  }
}

function WebScribeHideHoverTooltip() {
  if (WebScribeHoverTooltipTimeout) {
    clearTimeout(WebScribeHoverTooltipTimeout);
    WebScribeHoverTooltipTimeout = null;
  }
  WebScribeTooltipEditing = false;
  if (WebScribeHoverTooltip) {
    WebScribeHoverTooltip.style.display = "none";
  }
}

/**
 * Generates a reasonably unique string ID for each annotation.
 */
function WebScribeGenerateAnnotationId() {
  return (
    Date.now().toString(36) +
    "-" +
    Math.random().toString(36).slice(2, 8)
  );
}

function WebScribeIsHighlightSpan(node) {
  return (
    node &&
    node.nodeType === Node.ELEMENT_NODE &&
    node.classList &&
    node.classList.contains(WebScribe_HIGHLIGHT_CLASS)
  );
}

function WebScribeIsTextLike(node) {
  return node && (node.nodeType === Node.TEXT_NODE || WebScribeIsHighlightSpan(node));
}

function WebScribeIsInsideOwnUI(node) {
  let current = node;
  while (current) {
    if (
      current === WebScribeAddNoteButton ||
      current === WebScribeNotePopup ||
      current === WebScribeHoverTooltip
    ) {
      return true;
    }
    if (
      current.nodeType === Node.ELEMENT_NODE &&
      current.id === "WebScribe-sidebar-container"
    ) {
      return true;
    }
    current = current.parentNode;
  }
  return false;
}

/**
 * Computes the child index of `child` inside `parent` as if WebScribe highlight
 * spans were unwrapped and adjacent text nodes were merged.
 */
function WebScribeGetLogicalChildIndex(parent, child) {
  let logicalIndex = -1;
  let prevWasTextLike = false;

  for (let i = 0; i < parent.childNodes.length; i++) {
    const sibling = parent.childNodes[i];
    const isTextLike = WebScribeIsTextLike(sibling);
    if (!isTextLike || !prevWasTextLike) {
      logicalIndex++;
    }
    if (sibling === child) {
      return logicalIndex;
    }
    prevWasTextLike = isTextLike;
  }
  return -1;
}

/**
 * Computes a logical (path, offset) from document.body to a text node offset
 * as if existing WebScribe highlight spans were unwrapped and normalized.
 */
function WebScribeGetLogicalPosition(textNode, offsetInNode) {
  if (!textNode || textNode.nodeType !== Node.TEXT_NODE) return null;

  let anchor = textNode;
  let logicalOffset = offsetInNode;

  // If the selection is inside an existing highlight span, step out to the span.
  while (anchor.parentNode && WebScribeIsHighlightSpan(anchor.parentNode)) {
    const span = anchor.parentNode;
    let precedingInSpan = 0;
    let prev = anchor.previousSibling;
    while (prev) {
      precedingInSpan += (prev.textContent || "").length;
      prev = prev.previousSibling;
    }
    logicalOffset += precedingInSpan;
    anchor = span;
  }

  const parent = anchor.parentNode;
  if (!parent) return null;

  // Accumulate lengths of contiguous preceding text-like siblings (text nodes / highlight spans).
  let prev = anchor.previousSibling;
  while (prev && WebScribeIsTextLike(prev)) {
    logicalOffset += (prev.textContent || "").length;
    prev = prev.previousSibling;
  }

  const logicalIndex = WebScribeGetLogicalChildIndex(parent, anchor);
  if (logicalIndex === -1) return null;

  const parentPath = WebScribeGetLogicalNodePath(document.body, parent);
  if (!parentPath) return null;

  parentPath.push(logicalIndex);
  return { path: parentPath, offset: logicalOffset };
}

/**
 * Computes a path of logical childIndexes from root → target element.
 */
function WebScribeGetLogicalNodePath(root, target) {
  const path = [];
  let node = target;
  while (node && node !== root) {
    const parent = node.parentNode;
    if (!parent) return null;
    const index = WebScribeGetLogicalChildIndex(parent, node);
    if (index === -1) return null;
    path.unshift(index);
    node = parent;
  }
  if (node !== root) return null;
  return path;
}

/**
 * Given a path array, traverses from root to find the node.
 */
function WebScribeGetNodeFromPath(root, path) {
  if (!Array.isArray(path)) return null;
  let node = root;
  for (let i = 0; i < path.length; i++) {
    const idx = path[i];
    if (!node.childNodes || idx < 0 || idx >= node.childNodes.length) {
      return null;
    }
    node = node.childNodes[idx];
  }
  return node;
}

/**
 * Unwraps a single highlight span back into plain text node(s) and normalizes its parent.
 */
function WebScribeUnwrapHighlightSpan(span) {
  if (!span || !span.parentNode) return;
  const parent = span.parentNode;
  while (span.firstChild) {
    parent.insertBefore(span.firstChild, span);
  }
  parent.removeChild(span);
  parent.normalize();
}

/**
 * Removes all WebScribe highlight spans from the page and normalizes affected parents.
 */
function WebScribeUnwrapAllHighlights() {
  const spans = Array.from(document.querySelectorAll("." + WebScribe_HIGHLIGHT_CLASS));
  const parents = new Set();
  for (const span of spans) {
    const parent = span.parentNode;
    if (!parent) continue;
    while (span.firstChild) {
      parent.insertBefore(span.firstChild, span);
    }
    parent.removeChild(span);
    parents.add(parent);
  }
  parents.forEach(parent => parent.normalize());
}

/**
 * Resolves an annotation against the clean (unwrapped) DOM.
 * Uses path lookup first (verifying exact text match), then falls back to a
 * deterministic TreeWalker search if DOM indices shifted.
 */
function WebScribeResolveAnnotationTarget(annotation) {
  const { startPath, startOffset, endOffset, text } = annotation || {};
  if (typeof text !== "string" || !text.length) return null;

  // Primary lookup: serialized path + offsets with exact text check.
  if (
    Array.isArray(startPath) &&
    Number.isInteger(startOffset) &&
    Number.isInteger(endOffset) &&
    startOffset >= 0 &&
    endOffset > startOffset
  ) {
    const node = WebScribeGetNodeFromPath(document.body, startPath);
    if (
      node &&
      node.nodeType === Node.TEXT_NODE &&
      endOffset <= node.textContent.length &&
      node.textContent.slice(startOffset, endOffset) === text
    ) {
      return { node, startOffset, endOffset };
    }
  }

  // Fallback: locate matching text in clean DOM (skipping scripts/styles/inputs/own UI).
  const walker = document.createTreeWalker(
    document.body,
    NodeFilter.SHOW_TEXT,
    {
      acceptNode(candidate) {
        const parent = candidate.parentNode;
        if (!parent) return NodeFilter.FILTER_REJECT;
        const tag = parent.nodeName;
        if (
          tag === "SCRIPT" ||
          tag === "STYLE" ||
          tag === "NOSCRIPT" ||
          tag === "TEXTAREA"
        ) {
          return NodeFilter.FILTER_REJECT;
        }
        if (WebScribeIsInsideOwnUI(candidate)) {
          return NodeFilter.FILTER_REJECT;
        }
        if (!candidate.textContent || !candidate.textContent.includes(text)) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    }
  );

  const exactOffsetMatches = [];
  const allMatches = [];
  let current;
  while ((current = walker.nextNode())) {
    const content = current.textContent;
    let searchFrom = 0;
    while (searchFrom <= content.length - text.length) {
      const idx = content.indexOf(text, searchFrom);
      if (idx === -1) break;
      const match = { node: current, startOffset: idx, endOffset: idx + text.length };
      allMatches.push(match);
      if (idx === startOffset) {
        exactOffsetMatches.push(match);
      }
      searchFrom = idx + 1;
    }
  }

  if (exactOffsetMatches.length === 1) return exactOffsetMatches[0];
  if (allMatches.length === 1) return allMatches[0];
  return null;
}

/**
 * Wraps a text-node offset range in a highlight span with hover tooltip wiring.
 */
function WebScribeWrapTextRange(textNode, startOffset, endOffset, annotation) {
  if (
    !textNode ||
    textNode.nodeType !== Node.TEXT_NODE ||
    startOffset < 0 ||
    endOffset > textNode.textContent.length ||
    startOffset >= endOffset
  ) {
    return;
  }

  const range = document.createRange();
  range.setStart(textNode, startOffset);
  range.setEnd(textNode, endOffset);

  const span = document.createElement("span");
  span.className = WebScribe_HIGHLIGHT_CLASS;
  WebScribeApplyThemeClass(span);
  WebScribeApplyHighlightColor(span, annotation.color);
  span.dataset.annotationId = annotation.id;
  span.dataset.note = annotation.note;

  span.addEventListener("mouseenter", e => WebScribeShowHoverTooltip(e, span));
  span.addEventListener("mouseleave", () => WebScribeScheduleHideTooltip());

  try {
    range.surroundContents(span);
  } catch (e) {
    // If surroundContents fails (e.g., invalid range), skip for safety
  }
}

/**
 * Creates the shared hover tooltip element (hidden by default).
 */
function WebScribeCreateHoverTooltip() {
  WebScribeHoverTooltip = document.createElement("div");
  WebScribeHoverTooltip.className = "WebScribe-hover-tooltip";
  WebScribeApplyThemeClass(WebScribeHoverTooltip);
  WebScribeHoverTooltip.style.display = "none";

  // Keep tooltip visible when hovering over it (so user can click Delete)
  WebScribeHoverTooltip.addEventListener("mouseenter", () => {
    if (WebScribeHoverTooltipTimeout) {
      clearTimeout(WebScribeHoverTooltipTimeout);
      WebScribeHoverTooltipTimeout = null;
    }
  });
  WebScribeHoverTooltip.addEventListener("mouseleave", () => {
    WebScribeScheduleHideTooltip();
  });

  document.documentElement.appendChild(WebScribeHoverTooltip);
}

/**
 * Shows the hover tooltip near a highlight span with note text + edit/delete actions.
 */
function WebScribeShowHoverTooltip(event, span) {
  if (WebScribeTooltipEditing) return;
  if (WebScribeHoverTooltipTimeout) {
    clearTimeout(WebScribeHoverTooltipTimeout);
    WebScribeHoverTooltipTimeout = null;
  }

  WebScribeRenderTooltipViewMode(span);

  const rect = span.getBoundingClientRect();
  WebScribeHoverTooltip.style.display = "block";
  WebScribePositionTooltip(rect);
}

function WebScribePositionTooltip(rect) {
  const tooltipHeight = WebScribeHoverTooltip.offsetHeight;
  let top = rect.top + window.scrollY - tooltipHeight - 8;
  if (rect.top - tooltipHeight - 8 < 4) {
    top = rect.bottom + window.scrollY + 8;
  }
  const left = rect.left + window.scrollX;
  const pos = WebScribeClampPosition(left, top, WebScribeHoverTooltip.offsetWidth, tooltipHeight);

  WebScribeHoverTooltip.style.top = `${pos.top}px`;
  WebScribeHoverTooltip.style.left = `${pos.left}px`;
}

function WebScribeRenderTooltipViewMode(span) {
  WebScribeTooltipEditing = false;
  const noteText = span.dataset.note || "";
  const annotId = span.dataset.annotationId || "";

  WebScribeHoverTooltip.replaceChildren();

  const noteEl = document.createElement("div");
  noteEl.className = "WebScribe-tooltip-note";
  noteEl.textContent = noteText;
  WebScribeHoverTooltip.appendChild(noteEl);

  const actions = document.createElement("div");
  actions.className = "WebScribe-tooltip-actions";

  const editBtn = document.createElement("button");
  editBtn.type = "button";
  editBtn.className = "WebScribe-tooltip-action-btn edit";
  editBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><path d="M16.862 4.487a2.1 2.1 0 1 1 2.97 2.97L7.5 19.79l-4 1 1-4L16.862 4.487Z" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Edit</span>`;
  editBtn.addEventListener("click", e => {
    e.stopPropagation();
    WebScribeRenderTooltipEditMode(span);
  });

  const deleteBtn = document.createElement("button");
  deleteBtn.type = "button";
  deleteBtn.className = "WebScribe-tooltip-action-btn delete";
  deleteBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 13a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-13M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Delete</span>`;
  deleteBtn.addEventListener("click", e => {
    e.stopPropagation();
    WebScribeDeleteAnnotation(annotId, span);
  });

  actions.appendChild(editBtn);
  actions.appendChild(deleteBtn);
  WebScribeHoverTooltip.appendChild(actions);

  WebScribeApplyThemeClass(WebScribeHoverTooltip);
}

function WebScribeRenderTooltipEditMode(span) {
  WebScribeTooltipEditing = true;
  if (WebScribeHoverTooltipTimeout) {
    clearTimeout(WebScribeHoverTooltipTimeout);
    WebScribeHoverTooltipTimeout = null;
  }

  const annotId = span.dataset.annotationId || "";
  let draftColor = WebScribeNormalizeColor(span.dataset.color);

  WebScribeHoverTooltip.replaceChildren();

  const body = document.createElement("div");
  body.className = "WebScribe-tooltip-edit-body";

  const textarea = document.createElement("textarea");
  textarea.className = "WebScribe-tooltip-edit-textarea";
  textarea.value = span.dataset.note || "";

  const commitEdit = () => {
    const updatedText = (textarea.value || "").trim();
    if (!updatedText) return;
    WebScribeUpdateAnnotation(annotId, span, updatedText, draftColor);
  };

  textarea.addEventListener("keydown", e => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      commitEdit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      WebScribeRenderTooltipViewMode(span);
      WebScribePositionTooltip(span.getBoundingClientRect());
    }
  });

  const footer = document.createElement("div");
  footer.className = "WebScribe-note-popup-footer";

  const picker = WebScribeCreateColorPicker(draftColor, color => {
    draftColor = color;
  });

  const btns = document.createElement("div");
  btns.className = "WebScribe-note-popup-actions";

  const cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.className = "WebScribe-note-popup-btn cancel";
  cancelBtn.textContent = "Cancel";
  cancelBtn.addEventListener("click", e => {
    e.stopPropagation();
    WebScribeRenderTooltipViewMode(span);
    WebScribePositionTooltip(span.getBoundingClientRect());
  });

  const saveBtn = document.createElement("button");
  saveBtn.type = "button";
  saveBtn.className = "WebScribe-note-popup-btn save";
  saveBtn.textContent = "Save";
  saveBtn.addEventListener("click", e => {
    e.stopPropagation();
    commitEdit();
  });

  btns.appendChild(cancelBtn);
  btns.appendChild(saveBtn);
  footer.appendChild(picker);
  footer.appendChild(btns);

  body.appendChild(textarea);
  body.appendChild(footer);
  WebScribeHoverTooltip.appendChild(body);

  WebScribeApplyThemeClass(WebScribeHoverTooltip);
  WebScribePositionTooltip(span.getBoundingClientRect());
  textarea.focus();
  textarea.setSelectionRange(textarea.value.length, textarea.value.length);
}

function WebScribeUpdateAnnotation(annotationId, span, noteText, color) {
  const storageKey = WebScribeGetAnnotationKey();
  chrome.storage.local.get(storageKey, data => {
    if (chrome.runtime.lastError) return;
    const existing = Array.isArray(data && data[storageKey])
      ? data[storageKey]
      : [];
    const updated = existing.map(a =>
      a.id === annotationId ? { ...a, note: noteText, color } : a
    );
    chrome.storage.local.set({ [storageKey]: updated }, () => {
      if (chrome.runtime.lastError) return;
      span.dataset.note = noteText;
      WebScribeApplyHighlightColor(span, color);
      WebScribeRenderTooltipViewMode(span);
      WebScribePositionTooltip(span.getBoundingClientRect());
    });
  });
}

/**
 * Schedules hiding the tooltip after a short delay (skipped while editing).
 */
function WebScribeScheduleHideTooltip() {
  if (WebScribeTooltipEditing) return;
  if (WebScribeHoverTooltipTimeout) {
    clearTimeout(WebScribeHoverTooltipTimeout);
  }
  WebScribeHoverTooltipTimeout = setTimeout(() => {
    if (!WebScribeTooltipEditing) {
      WebScribeHideHoverTooltip();
    }
  }, 250);
}

/**
 * Deletes an annotation from storage and unwraps its highlight span.
 */
function WebScribeDeleteAnnotation(annotationId, span) {
  WebScribeHideHoverTooltip();
  WebScribeUnwrapHighlightSpan(span);

  const storageKey = WebScribeGetAnnotationKey();
  chrome.storage.local.get(storageKey, data => {
    if (chrome.runtime.lastError) return;
    const existing = Array.isArray(data && data[storageKey])
      ? data[storageKey]
      : [];
    const updated = existing.filter(a => a.id !== annotationId);
    chrome.storage.local.set({ [storageKey]: updated });
  });
}

/**
 * Restores all annotations for this page URL from storage and highlights them.
 * Resolves all targets against a clean (unwrapped) DOM first, then wraps ranges
 * in descending offset order per text node so sibling highlights never shift
 * each other's offsets.
 */
function WebScribeRestoreAnnotationsForPage() {
  if (!document.body) return;

  const requestedUrl = window.location.href;
  const storageKey = WebScribeGetAnnotationKey(requestedUrl);

  chrome.storage.local.get(storageKey, data => {
    if (chrome.runtime.lastError) return;
    if (window.location.href !== requestedUrl) return;

    const annotations = Array.isArray(data && data[storageKey])
      ? data[storageKey]
      : [];

    WebScribeUnwrapAllHighlights();
    if (annotations.length === 0) return;

    const byNode = new Map();
    for (const annotation of annotations) {
      try {
        const target = WebScribeResolveAnnotationTarget(annotation);
        if (!target) continue;
        if (!byNode.has(target.node)) {
          byNode.set(target.node, []);
        }
        byNode.get(target.node).push({
          annotation,
          startOffset: target.startOffset,
          endOffset: target.endOffset
        });
      } catch (err) {
        // Ignore individual failed lookups
      }
    }

    byNode.forEach((entries, textNode) => {
      entries.sort((a, b) => {
        if (b.startOffset !== a.startOffset) return b.startOffset - a.startOffset;
        return b.endOffset - a.endOffset;
      });

      let lastAppliedStart = Infinity;
      for (const entry of entries) {
        if (entry.endOffset > lastAppliedStart) {
          // Skip overlapping ranges to keep the DOM valid.
          continue;
        }
        try {
          WebScribeWrapTextRange(
            textNode,
            entry.startOffset,
            entry.endOffset,
            entry.annotation
          );
          lastAppliedStart = entry.startOffset;
        } catch (err) {
          // Ignore failed highlights for individual annotations
        }
      }
    });
  });
}

/**
 * Listens for messages from the popup to scroll to and blink a specific annotation.
 */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== "object") return;

  if (message.type === "refreshAnnotations") {
    WebScribeHideHoverTooltip();
    WebScribeRestoreAnnotationsForPage();
    sendResponse({ ok: true });
    return;
  }

  if (message.type === "scrollToAnnotation" && message.annotationId) {
    const escapedId = CSS.escape(String(message.annotationId));
    const span = document.querySelector(
      `.${WebScribe_HIGHLIGHT_CLASS}[data-annotation-id="${escapedId}"]`
    );
    if (span) {
      span.scrollIntoView({ behavior: "smooth", block: "center" });

      setTimeout(() => {
        span.classList.add("WebScribe-annotation-blink");
        span.addEventListener(
          "animationend",
          () => {
            span.classList.remove("WebScribe-annotation-blink");
          },
          { once: true }
        );
      }, 400);
      sendResponse({ ok: true, found: true });
    } else {
      sendResponse({ ok: true, found: false });
    }
  }
});
