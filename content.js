/**
 * Content script: selection → highlight, restore highlights on load, right-click menu.
 * Uses lib/url.js, lib/colors.js, lib/icons.js and lib/xpath.js (loaded before this);
 * messages the background for storage.
 */

(function () {
  const Anchor = window.WebsiteHighlighterXPath;
  const Colors = window.WebMarkColors;
  const Sites = window.WebMarkSites;
  const icon = window.WebMarkIcons.icon;
  const HIGHLIGHT_CLASS_PREFIX = 'wh-highlight wh-highlight-';
  const UI_HOST_ID = 'wh-ui-host';
  const RETRY_WINDOW_MS = 15000;

  // If an older copy of this script is still attached to the page (e.g. the extension was
  // reloaded and re-injected), switch it off so every action isn't handled twice.
  if (typeof window.__webMarkTeardown === 'function') {
    try { window.__webMarkTeardown(); } catch (e) {}
  }

  const cleanups = [];
  function listen(target, type, fn, opts) {
    target.addEventListener(type, fn, opts);
    cleanups.push(() => target.removeEventListener(type, fn, opts));
  }
  function teardown() {
    while (cleanups.length) {
      try { cleanups.pop()(); } catch (e) {}
    }
    if (window.__webMarkTeardown === teardown) window.__webMarkTeardown = null;
  }
  window.__webMarkTeardown = teardown;

  /** False once the extension has been reloaded/removed; this copy of the script is then orphaned. */
  function extensionAlive() {
    try {
      return !!(chrome.runtime && chrome.runtime.id);
    } catch (e) {
      return false;
    }
  }

  function send(message) {
    return new Promise(resolve => {
      if (!extensionAlive()) {
        teardown();
        resolve(null);
        return;
      }
      try {
        chrome.runtime.sendMessage(message, response => {
          if (chrome.runtime.lastError) {
            resolve({ error: chrome.runtime.lastError.message });
            return;
          }
          resolve(response || null);
        });
      } catch (e) {
        resolve({ error: String(e && e.message || e) });
      }
    });
  }

  function getSettings() {
    return new Promise(resolve => {
      const fallback = { enabled: false, color: 'yellow', offSite: '' };
      if (!extensionAlive()) {
        teardown();
        resolve(fallback);
        return;
      }
      try {
        chrome.storage.local.get(['highlightingEnabled', 'selectedColor', 'disabledSites'], result => {
          if (chrome.runtime.lastError || !result) {
            resolve(fallback);
            return;
          }
          resolve({
            enabled: result.highlightingEnabled === true,
            color: Colors.isValid(result.selectedColor) ? result.selectedColor : 'yellow',
            offSite: offSiteHere(Sites.offSitesFrom(result.disabledSites))
          });
        });
      } catch (e) {
        resolve(fallback);
      }
    });
  }

  /**
   * The entry of the "highlighting off" list that covers this document, or ''. An embedded
   * frame also follows the page it's shown in (location.ancestorOrigins ends with the top page).
   */
  function offSiteHere(sites) {
    const hosts = [Sites.siteOfUrl(window.location.href)];
    const ancestors = window.location.ancestorOrigins;
    if (ancestors && ancestors.length) hosts.push(Sites.siteOfUrl(ancestors[ancestors.length - 1]));
    for (const host of hosts) {
      const hit = Sites.offSiteFor(host, sites);
      if (hit) return hit;
    }
    return '';
  }

  /** Last known state for this page, for the on-page confirmation and the toolbar badge. */
  let offSite = '';

  /** Tell the toolbar (top frame only) whether highlighting is off on this tab's site. */
  function reportSiteState() {
    if (window === window.top) send({ action: 'siteState', off: !!offSite });
  }

  function pageKey() {
    return normalizeUrl(window.location.href);
  }

  function newId() {
    return 'h_' + Date.now() + '_' + Math.random().toString(36).slice(2, 9);
  }

  function spansFor(id) {
    return Array.from(document.querySelectorAll('[data-wh-highlight-id="' + CSS.escape(id) + '"]'));
  }

  function elementOf(node) {
    return node && (node.nodeType === 1 ? node : node.parentElement);
  }

  function isInOwnUi(node) {
    const el = elementOf(node);
    return !!(el && el.closest && el.closest('#' + UI_HOST_ID));
  }

  function isEditable(node) {
    const el = elementOf(node);
    if (!el) return false;
    if (el.isContentEditable) return true;
    return !!(el.closest && el.closest('input, textarea, select'));
  }

  /** Highlights of this page we know about (id → stored object); used for Copy and Undo. */
  let known = new Map();
  /** Highlights created here whose save hasn't been confirmed yet; never unwrap these on sync. */
  const unsaved = new Set();

  // ---------- wrapping ----------

  /** The visible text pieces inside `range`: [{ node, start, end }] over its text nodes. */
  function textSegments(range) {
    if (!range || range.collapsed) return [];
    const root = range.commonAncestorContainer;
    const segments = [];
    const consider = node => {
      const parent = node.parentNode;
      if (!parent || Anchor.SKIP_PARENTS.test(parent.nodeName) || isInOwnUi(node)) return;
      const start = node === range.startContainer ? range.startOffset : 0;
      const end = node === range.endContainer ? range.endOffset : node.data.length;
      if (end <= start) return;
      // Whitespace-only nodes sit between block elements (e.g. inside <ul> or <tr>), where a <span> would be invalid.
      if (!node.data.trim()) return;
      segments.push({ node, start, end });
    };
    if (root.nodeType === Node.TEXT_NODE) {
      consider(root);
    } else {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        if (range.intersectsNode(node)) consider(node);
      }
    }
    return segments;
  }

  /** True when every visible character of `range` already sits inside a highlight. */
  function isAlreadyHighlighted(range) {
    const pieces = textSegments(range).filter(seg => seg.node.data.slice(seg.start, seg.end).trim());
    return pieces.length > 0 && pieces.every(seg => !!(seg.node.parentElement && seg.node.parentElement.closest('.wh-highlight')));
  }

  /**
   * Wrap every text segment inside `range` in its own <span> (all sharing one highlight id).
   * Unlike surroundContents/extractContents this never moves or clones elements, so a
   * selection spanning several paragraphs, list items or links leaves the page intact.
   */
  function wrapRange(range, color, id) {
    const segments = textSegments(range);
    const cls = HIGHLIGHT_CLASS_PREFIX + (Colors.isValid(color) ? color : 'yellow');
    const spans = [];
    for (const seg of segments) {
      let node = seg.node;
      if (seg.end < node.data.length) node.splitText(seg.end);
      if (seg.start > 0) node = node.splitText(seg.start);
      const span = document.createElement('span');
      span.className = cls;
      span.setAttribute('data-wh-highlight-id', id);
      node.parentNode.insertBefore(span, node);
      span.appendChild(node);
      spans.push(span);
    }
    return spans;
  }

  function unwrapHighlight(id) {
    for (const span of spansFor(id)) {
      const parent = span.parentNode;
      if (!parent) continue;
      while (span.firstChild) parent.insertBefore(span.firstChild, span);
      parent.removeChild(span);
    }
  }

  function setHighlightColor(id, color) {
    if (!Colors.isValid(color)) return;
    for (const span of spansFor(id)) {
      const flashing = span.classList.contains('wh-flash');
      span.className = HIGHLIGHT_CLASS_PREFIX + color + (flashing ? ' wh-flash' : '');
    }
  }

  // ---------- creating highlights ----------

  function highlightRange(range, color) {
    if (!range || range.collapsed) return false;
    const url = pageKey();
    if (!isContentUrl(window.location.href)) return false;
    if (isEditable(range.startContainer) || isEditable(range.endContainer)) return false;
    if (isInOwnUi(range.commonAncestorContainer)) return false;
    // Selecting highlighted text (to copy it, say) must not stack a second highlight on it.
    if (isAlreadyHighlighted(range)) return false;
    const text = Anchor.rangeText(range);
    if (!text.trim()) return false;
    const anchor = Anchor.serializeRange(range);
    if (!anchor) return false;
    const id = newId();
    const spans = wrapRange(range, color, id);
    if (spans.length === 0) return false;
    const highlight = {
      id,
      text,
      startXPath: anchor.startXPath,
      startOffset: anchor.startOffset,
      endXPath: anchor.endXPath,
      endOffset: anchor.endOffset,
      color,
      createdAt: new Date().toISOString()
    };
    known.set(id, highlight);
    unsaved.add(id);
    send({ action: 'saveHighlight', url, highlight, title: document.title }).then(response => {
      unsaved.delete(id);
      if (!response || response.error) {
        console.warn('[Web Mark] Save highlight failed:', response && response.error);
        unwrapHighlight(id);
        known.delete(id);
        toast('Couldn’t save that highlight. Try again.');
      }
    });
    // Keep the highlighted text selected (wrapping can disturb the native selection).
    try {
      const sel = window.getSelection();
      const r = document.createRange();
      r.setStartBefore(spans[0]);
      r.setEndAfter(spans[spans.length - 1]);
      sel.removeAllRanges();
      sel.addRange(r);
    } catch (e) {}
    return true;
  }

  /** The selection as it was when the mouse went down; a mouseup that leaves it unchanged was only a click. */
  let selectionAtMouseDown = null;

  function sameRange(a, b) {
    try {
      return a.compareBoundaryPoints(Range.START_TO_START, b) === 0 && a.compareBoundaryPoints(Range.END_TO_END, b) === 0;
    } catch (e) {
      return false; // different documents or shadow roots
    }
  }

  function onMouseDown(e) {
    if (e.button !== 0) return;
    const sel = window.getSelection();
    // Runs before the browser updates the selection for this press.
    selectionAtMouseDown = sel && sel.rangeCount > 0 && !sel.isCollapsed ? sel.getRangeAt(0).cloneRange() : null;
  }

  function onMouseUp(e) {
    if (e.button !== 0) return; // right/middle clicks must not create highlights
    const before = selectionAtMouseDown;
    selectionAtMouseDown = null;
    if (isInOwnUi(e.target)) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
    // Capture the range now; the selection may change before the settings arrive.
    const range = sel.getRangeAt(0).cloneRange();
    if (range.collapsed) return;
    // Clicking inside an existing selection: Chrome only clears it after this event, so it still looks selected here.
    if (before && sameRange(before, range)) return;
    getSettings().then(settings => {
      if (settings.enabled && !settings.offSite) highlightRange(range, settings.color);
    });
  }

  // ---------- restoring highlights ----------

  let pending = [];
  let observer = null;
  let retryTimer = null;
  let retryDeadline = 0;

  /** Apply stored highlights that aren't on the page yet. Returns the ones that couldn't be placed. */
  function applyHighlights(list) {
    const missing = [];
    for (const h of list) {
      if (!h || !h.id) continue;
      if (spansFor(h.id).length > 0) continue;
      const found = Anchor.locate(document, h);
      if (!found) {
        missing.push(h);
        continue;
      }
      const fresh = found.reanchor ? Anchor.serializeRange(found.range) : null;
      if (wrapRange(found.range, h.color || 'yellow', h.id).length === 0) {
        missing.push(h);
        continue;
      }
      if (h._legacyFrom) {
        // Saved by an older version under the address without its ?query; it belongs here.
        adopt(h, fresh);
      } else if (fresh) {
        send({ action: 'updateHighlight', url: pageKey(), highlightId: h.id, anchor: fresh });
      }
    }
    return missing;
  }

  function adopt(h, fresh) {
    const highlight = Object.assign({}, h, fresh || {});
    delete highlight._legacyFrom;
    known.set(h.id, highlight);
    unsaved.add(h.id);
    send({ action: 'adoptHighlight', fromUrl: h._legacyFrom, url: pageKey(), highlightId: h.id, anchor: fresh || null })
      .then(() => unsaved.delete(h.id));
  }

  function stopRetrying() {
    if (observer) observer.disconnect();
    observer = null;
    clearTimeout(retryTimer);
    retryTimer = null;
  }

  /** Pages that render content after load (SPAs, lazy sections): keep trying for a while. */
  function retryMissing() {
    retryTimer = null;
    pending = applyHighlights(pending);
    if (pending.length === 0 || Date.now() > retryDeadline) stopRetrying();
  }

  function restore(highlights) {
    if (!Array.isArray(highlights) || highlights.length === 0) return;
    pending = applyHighlights(highlights);
    if (pending.length === 0 || !document.body) return;
    retryDeadline = Date.now() + RETRY_WINDOW_MS;
    if (!observer) {
      observer = new MutationObserver(() => {
        if (!retryTimer) retryTimer = setTimeout(retryMissing, 250);
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      cleanups.push(stopRetrying);
    }
    if (!retryTimer) retryTimer = setTimeout(retryMissing, 250);
  }

  function remember(list) {
    const next = new Map((list || []).filter(h => h && h.id).map(h => [h.id, h]));
    // Keep local highlights whose save is still in flight.
    unsaved.forEach(id => {
      if (!next.has(id) && known.has(id)) next.set(id, known.get(id));
    });
    known = next;
  }

  function loadAndRestore() {
    return send({ action: 'getHighlights', url: pageKey(), includeLegacy: true }).then(response => {
      if (response && Array.isArray(response.highlights)) {
        remember(response.highlights);
        const ids = new Set(response.highlights.map(h => h && h.id));
        // Candidates from the pre-query-string key: only placed (and moved here) if their text is on this page.
        const legacy = (response.legacy || [])
          .filter(h => h && h.id && !ids.has(h.id) && (h.text || '').trim())
          .map(h => Object.assign({}, h, { _legacyFrom: response.legacyUrl }));
        restore(response.highlights.concat(legacy));
        return true;
      }
      return false;
    });
  }

  /** Storage changed elsewhere (popup, library, import, another tab): bring the page in line. */
  function reconcile(list) {
    const byId = new Map(list.filter(h => h && h.id).map(h => [h.id, h]));
    const onPage = new Set(Array.from(document.querySelectorAll('.wh-highlight[data-wh-highlight-id]'))
      .map(s => s.getAttribute('data-wh-highlight-id')));
    onPage.forEach(id => {
      if (!byId.has(id) && !unsaved.has(id)) unwrapHighlight(id);
    });
    byId.forEach((h, id) => {
      const first = spansFor(id)[0];
      if (first && h.color && !first.classList.contains('wh-highlight-' + h.color)) setHighlightColor(id, h.color);
    });
    remember(list);
    restore(list);
  }

  function onStorageChanged(changes, area) {
    if (area !== 'local' || !extensionAlive()) return;
    // Confirm the keyboard shortcut / popup switch on the page itself (once per tab: top frame only).
    const confirmHere = window === window.top && document.visibilityState === 'visible';
    if (changes.disabledSites) {
      const before = offSite;
      offSite = offSiteHere(Sites.offSitesFrom(changes.disabledSites.newValue));
      if (!before !== !offSite) {
        reportSiteState();
        if (confirmHere) toast(offSite ? 'Highlighting off on this site' : 'Highlighting on for this site');
      }
    }
    if (changes.highlightingEnabled && confirmHere) {
      const on = changes.highlightingEnabled.newValue === true;
      toast(!on ? 'Highlighting off' : offSite ? 'Highlighting on, except on this site' : 'Highlighting on: select text to highlight it');
    }
    const change = changes['highlights_' + pageKey()];
    if (!change) return;
    reconcile(Array.isArray(change.newValue) ? change.newValue : []);
  }

  function scrollToHighlight(id) {
    const spans = spansFor(id);
    if (spans.length === 0) return false;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    spans[0].scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
    spans.forEach(s => {
      s.classList.remove('wh-flash');
      void s.offsetWidth; // restart the animation
      s.classList.add('wh-flash');
    });
    setTimeout(() => spans.forEach(s => s.classList.remove('wh-flash')), 1600);
    return true;
  }

  function highlightOrder() {
    const seen = new Set();
    document.querySelectorAll('.wh-highlight[data-wh-highlight-id]').forEach(s => seen.add(s.getAttribute('data-wh-highlight-id')));
    return Array.from(seen);
  }

  // ---------- in-page UI (isolated in a shadow root so page CSS can't touch it) ----------

  const UI_CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .menu, .toast {
      --bg: oklch(1 0 0); --ink: oklch(0.24 0.012 180); --ink-2: oklch(0.41 0.012 180);
      --line: oklch(0.9 0.006 180); --hover: oklch(0.953 0.006 180);
      --danger: oklch(0.52 0.18 27); --danger-soft: oklch(0.962 0.022 27); --focus: oklch(0.56 0.11 180);
      font: 13px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      color: var(--ink);
    }
    @media (prefers-color-scheme: dark) {
      .menu, .toast {
        --bg: oklch(0.24 0.006 180); --ink: oklch(0.94 0.006 180); --ink-2: oklch(0.8 0.01 180);
        --line: oklch(0.34 0.008 180); --hover: oklch(0.3 0.008 180);
        --danger: oklch(0.73 0.15 27); --danger-soft: oklch(0.32 0.06 27); --focus: oklch(0.75 0.1 180);
      }
    }
    .menu {
      position: fixed; inset: auto; margin: 0;
      display: none; align-items: center; gap: 6px;
      padding: 6px; border: 1px solid var(--line); border-radius: 12px;
      background: var(--bg);
      box-shadow: 0 1px 2px oklch(0 0 0 / 0.08), 0 12px 32px oklch(0 0 0 / 0.18);
      opacity: 0; transform: translateY(-3px) scale(0.98); transform-origin: top left;
      transition: opacity 140ms cubic-bezier(0.22,1,0.36,1), transform 140ms cubic-bezier(0.22,1,0.36,1),
        display 140ms allow-discrete, overlay 140ms allow-discrete;
    }
    .menu:popover-open { display: flex; opacity: 1; transform: none; }
    .menu:focus { outline: none; }
    @starting-style { .menu:popover-open { opacity: 0; transform: translateY(-3px) scale(0.98); } }
    .swatches { display: flex; align-items: center; gap: 4px; }
    .gap { width: 6px; }
    .sep { width: 1px; align-self: stretch; margin: 2px 2px; background: var(--line); }
    button { font: inherit; color: inherit; margin: 0; }
    .wh-menu-color {
      display: grid; place-items: center; width: 22px; height: 22px; padding: 0; border: 0; border-radius: 6px;
      background: var(--sw); box-shadow: inset 0 0 0 1px oklch(0 0 0 / 0.14); cursor: pointer;
      transition: transform 120ms cubic-bezier(0.22,1,0.36,1);
    }
    .wh-menu-color:hover { transform: translateY(-1px); }
    .wh-menu-color svg { color: #fff; opacity: 0; }
    .wh-menu-color.dark-check svg { color: oklch(0.22 0.02 90); }
    .wh-menu-color[aria-pressed="true"] { box-shadow: inset 0 0 0 1px oklch(0 0 0 / 0.14), 0 0 0 2px var(--bg), 0 0 0 3.5px var(--ink); }
    .wh-menu-color[aria-pressed="true"] svg { opacity: 1; }
    .ibtn {
      display: grid; place-items: center; width: 28px; height: 28px; padding: 0; border: 0; border-radius: 7px;
      background: none; color: var(--ink-2); cursor: pointer;
      transition: background-color 120ms ease, color 120ms ease;
    }
    .ibtn:hover { background: var(--hover); color: var(--ink); }
    .ibtn.wh-menu-remove:hover { background: var(--danger-soft); color: var(--danger); }
    button:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .toast {
      position: fixed; inset: auto auto 24px 50%; margin: 0; transform: translateX(-50%);
      display: none; align-items: center; gap: 12px;
      padding: 8px 8px 8px 14px; border: 0; border-radius: 10px;
      background: oklch(0.24 0.012 180); color: oklch(0.96 0.004 180);
      box-shadow: 0 10px 30px oklch(0 0 0 / 0.25);
      opacity: 0;
      transition: opacity 180ms cubic-bezier(0.22,1,0.36,1), display 180ms allow-discrete, overlay 180ms allow-discrete;
    }
    .toast:popover-open { display: flex; opacity: 1; }
    @starting-style { .toast:popover-open { opacity: 0; } }
    .toast.solo { padding-right: 14px; }
    .toast .undo {
      height: 26px; padding: 0 10px; border: 0; border-radius: 6px; cursor: pointer;
      background: oklch(1 0 0 / 0.12); color: oklch(0.86 0.09 180); font-weight: 600;
    }
    .toast .undo:hover { background: oklch(1 0 0 / 0.2); }
    @media (prefers-reduced-motion: reduce) {
      .menu, .toast, .wh-menu-color { transition: none; transform: none; }
      .toast { transform: translateX(-50%); }
    }
  `;

  let ui = null;
  function getUi() {
    if (ui && ui.host.isConnected) return ui;
    const host = document.createElement('div');
    host.id = UI_HOST_ID;
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = UI_CSS;
    const menu = document.createElement('div');
    menu.id = 'wh-context-menu';
    menu.className = 'menu';
    menu.setAttribute('popover', 'auto');
    menu.setAttribute('role', 'toolbar');
    menu.setAttribute('aria-label', 'Highlight');
    const toastEl = document.createElement('div');
    toastEl.className = 'toast';
    toastEl.setAttribute('popover', 'manual');
    toastEl.setAttribute('role', 'status');
    root.append(style, menu, toastEl);
    (document.body || document.documentElement).appendChild(host);
    ui = { host, root, menu, toast: toastEl };
    return ui;
  }

  let toastTimer = null;
  function toast(message, action) {
    const { toast: el } = getUi();
    el.textContent = '';
    const msg = document.createElement('span');
    msg.textContent = message;
    el.appendChild(msg);
    el.classList.toggle('solo', !action);
    if (action) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'undo';
      btn.textContent = action.label;
      btn.addEventListener('click', () => {
        hideToast();
        action.run();
      });
      el.appendChild(btn);
    }
    try {
      if (el.matches(':popover-open')) el.hidePopover();
      el.showPopover();
    } catch (e) {}
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, action ? 5000 : 2200);
  }
  function hideToast() {
    clearTimeout(toastTimer);
    if (ui && ui.toast.matches(':popover-open')) {
      try { ui.toast.hidePopover(); } catch (e) {}
    }
  }

  function hideMenu() {
    if (ui && ui.menu.matches(':popover-open')) {
      try { ui.menu.hidePopover(); } catch (e) {}
    }
  }
  cleanups.push(() => {
    hideMenu();
    hideToast();
    if (ui) ui.host.remove();
  });

  function copyText(text) {
    const fallback = () => {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
      getUi().root.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e) {}
      ta.remove();
      return ok;
    };
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(() => true, fallback);
    }
    return Promise.resolve(fallback());
  }

  function textOf(id) {
    const h = known.get(id);
    if (h && h.text) return h.text;
    return spansFor(id).map(s => s.textContent).join(' ');
  }

  function removeWithUndo(id) {
    const url = pageKey();
    unwrapHighlight(id);
    send({ action: 'removeHighlight', url, highlightId: id }).then(response => {
      if (!response || !response.ok) {
        toast('Couldn’t remove that highlight from storage.');
        loadAndRestore();
        return;
      }
      const removed = response.removed;
      toast('Highlight removed', removed ? {
        label: 'Undo',
        run: () => send({ action: 'saveHighlight', url, highlight: removed, title: document.title })
      } : null);
    });
  }

  function showHighlightMenu(e, id) {
    e.preventDefault();
    e.stopPropagation();
    const { menu } = getUi();
    hideMenu();
    menu.textContent = '';
    const currentSpan = spansFor(id)[0];
    const current = Colors.list.find(c => currentSpan && currentSpan.classList.contains('wh-highlight-' + c.id));

    const row = document.createElement('div');
    row.className = 'swatches';
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', 'Change colour');
    Colors.list.forEach((c, i) => {
      if (i === 4) {
        const gap = document.createElement('span');
        gap.className = 'gap';
        row.appendChild(gap);
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'wh-menu-color ' + c.id + (c.darkCheck ? ' dark-check' : '');
      btn.style.setProperty('--sw', c.solid);
      btn.title = c.name + ' · ' + c.meaning;
      btn.setAttribute('aria-label', c.name);
      btn.setAttribute('aria-pressed', String(!!current && current.id === c.id));
      btn.innerHTML = icon('check', 14);
      btn.addEventListener('click', () => {
        hideMenu();
        setHighlightColor(id, c.id);
        const h = known.get(id);
        if (h) h.color = c.id;
        send({ action: 'updateHighlight', url: pageKey(), highlightId: id, color: c.id });
      });
      row.appendChild(btn);
    });

    const sep = document.createElement('span');
    sep.className = 'sep';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'ibtn wh-menu-copy';
    copyBtn.title = 'Copy text';
    copyBtn.setAttribute('aria-label', 'Copy text');
    copyBtn.innerHTML = icon('copy', 16);
    copyBtn.addEventListener('click', () => {
      hideMenu();
      copyText(textOf(id)).then(ok => toast(ok ? 'Copied to clipboard' : 'Couldn’t copy on this page'));
    });

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'ibtn wh-menu-remove';
    removeBtn.title = 'Remove highlight';
    removeBtn.setAttribute('aria-label', 'Remove highlight');
    removeBtn.innerHTML = icon('trash', 16);
    removeBtn.addEventListener('click', () => {
      hideMenu();
      removeWithUndo(id);
    });

    menu.append(row, sep, copyBtn, removeBtn);
    try { menu.showPopover(); } catch (err) { return; }
    // Place just below-right of the pointer, kept inside the viewport.
    const rect = menu.getBoundingClientRect();
    const x = Math.max(8, Math.min(e.clientX + 4, window.innerWidth - rect.width - 8));
    const below = e.clientY + 10;
    const y = below + rect.height + 8 > window.innerHeight ? Math.max(8, e.clientY - rect.height - 10) : below;
    menu.style.left = x + 'px';
    menu.style.top = y + 'px';
    // Focus the toolbar (not a button) so Esc/Tab work without a focus ring on mouse open.
    menu.tabIndex = -1;
    menu.focus({ preventScroll: true });
  }

  function onContextMenu(e) {
    if (isInOwnUi(e.target)) {
      e.preventDefault();
      return;
    }
    const el = elementOf(e.target);
    const span = el && el.closest ? el.closest('.wh-highlight') : null;
    if (!span) return;
    if (!extensionAlive()) {
      teardown();
      return;
    }
    showHighlightMenu(e, span.getAttribute('data-wh-highlight-id'));
  }

  // ---------- wiring ----------

  function onMessage(message, sender, sendResponse) {
    switch (message && message.action) {
      case 'restoreHighlights':
        loadAndRestore().then(ok => sendResponse({ ok }));
        return true;
      case 'scrollToHighlight':
        sendResponse({ ok: scrollToHighlight(message.id) });
        return false;
      case 'getHighlightOrder':
        sendResponse({ ids: highlightOrder() });
        return false;
      case 'highlightSelection': {
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
          sendResponse({ ok: false });
          return false;
        }
        const range = sel.getRangeAt(0).cloneRange();
        getSettings().then(settings => sendResponse({ ok: highlightRange(range, settings.color) }));
        return true;
      }
      default:
        return false;
    }
  }

  listen(document, 'mousedown', onMouseDown, true);
  listen(document, 'mouseup', onMouseUp, false);
  listen(document, 'contextmenu', onContextMenu, true);
  listen(window, 'scroll', hideMenu, { capture: true, passive: true });
  listen(window, 'resize', hideMenu, false);
  chrome.runtime.onMessage.addListener(onMessage);
  chrome.storage.onChanged.addListener(onStorageChanged);
  cleanups.push(() => {
    try {
      chrome.runtime.onMessage.removeListener(onMessage);
      chrome.storage.onChanged.removeListener(onStorageChanged);
    } catch (e) {}
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', loadAndRestore, { once: true });
  } else {
    loadAndRestore();
  }
  getSettings().then(settings => {
    offSite = settings.offSite;
    reportSiteState();
  });
})();
