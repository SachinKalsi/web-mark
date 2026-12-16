/* global normalizeUrl, isContentUrl */
(function () {
  const Colors = window.WebMarkColors;
  const Sites = window.WebMarkSites;
  const icon = window.WebMarkIcons.icon;
  const $ = id => document.getElementById(id);

  const els = {
    enabled: $('highlightingEnabled'),
    switchText: $('switchText'),
    switchWrap: $('switchWrap'),
    openOptions: $('openOptions'),
    tabPage: $('tab-page'),
    tabLibrary: $('tab-library'),
    shortcutHint: $('shortcutHint'),
    panelPage: $('panel-page'),
    panelLibrary: $('panel-library'),
    libraryCount: $('libraryCount'),
    pageTitle: $('pageTitle'),
    pageUrl: $('pageUrl'),
    pageWarning: $('pageWarning'),
    siteOff: $('siteOff'),
    siteNotice: $('siteNotice'),
    siteNoticeText: $('siteNoticeText'),
    siteOn: $('siteOn'),
    swatches: $('swatches'),
    colorMeaning: $('colorMeaning'),
    highlightsGroup: $('highlightsGroup'),
    highlightTotal: $('pageHighlightTotal'),
    highlightList: $('highlightList'),
    highlightEmpty: $('highlightEmpty'),
    notesGroup: $('notesGroup'),
    notesInput: $('notesInput'),
    notesStatus: $('notesStatus'),
    search: $('librarySearch'),
    searchIcon: $('searchIcon'),
    pageList: $('pageList'),
    libraryEmpty: $('libraryEmpty'),
    snackbar: $('snackbar'),
    snackbarText: $('snackbarText'),
    snackbarAction: $('snackbarAction'),
    syncMeta: $('syncMeta'),
    syncStatus: $('syncStatus'),
    syncBtn: $('syncToGoogle'),
    syncIcon: $('syncIcon'),
    importBtn: $('importFromGoogle'),
    setupBtn: $('setupSync'),
    openSheet: $('openSheet')
  };

  els.openOptions.innerHTML = icon('settings', 16);
  els.searchIcon.innerHTML = icon('search', 14);
  els.syncIcon.innerHTML = icon('sync', 14);
  els.openSheet.innerHTML = icon('external', 15);

  // ---------- helpers ----------

  function send(message) {
    return new Promise(resolve => {
      try {
        chrome.runtime.sendMessage(message, response => {
          if (chrome.runtime.lastError) resolve({ error: chrome.runtime.lastError.message });
          else resolve(response || null);
        });
      } catch (e) {
        resolve({ error: String(e && e.message || e) });
      }
    });
  }

  function sendTab(tabId, message, frameId) {
    return new Promise(resolve => {
      if (!tabId) {
        resolve(null);
        return;
      }
      try {
        const opts = typeof frameId === 'number' ? { frameId } : {};
        chrome.tabs.sendMessage(tabId, message, opts, response => {
          void chrome.runtime.lastError; // no content script on this tab
          resolve(response || null);
        });
      } catch (e) {
        resolve(null);
      }
    });
  }

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function oneLine(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
  }

  function plural(n, one, many) {
    return n + ' ' + (n === 1 ? one : many);
  }

  function relTime(iso) {
    const t = Date.parse(iso || '');
    if (!t) return '';
    const s = (Date.now() - t) / 1000;
    if (s < 45) return 'just now';
    const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto', style: 'short' });
    if (s < 3600) return rtf.format(-Math.round(s / 60), 'minute');
    if (s < 86400) return rtf.format(-Math.round(s / 3600), 'hour');
    if (s < 86400 * 7) return rtf.format(-Math.round(s / 86400), 'day');
    const d = new Date(t);
    const sameYear = d.getFullYear() === new Date().getFullYear();
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: sameYear ? undefined : 'numeric' });
  }

  function prettyUrl(url) {
    try {
      const u = new URL(url);
      if (u.protocol === 'file:') return decodeURIComponent(u.pathname);
      return u.host + (u.pathname === '/' ? '' : decodeURIComponent(u.pathname));
    } catch (e) {
      return url || '';
    }
  }

  function fallbackTitle(url) {
    try {
      const u = new URL(url);
      const parts = decodeURIComponent(u.pathname).split('/').filter(Boolean);
      if (u.protocol === 'file:') return parts[parts.length - 1] || u.pathname;
      return u.host + (parts.length ? ' / ' + parts[parts.length - 1] : '');
    } catch (e) {
      return url || '';
    }
  }

  function markFor(colorId, text) {
    const c = Colors.get(colorId);
    const mark = el('mark', 'mk', text);
    mark.style.setProperty('--mk', c.mark);
    mark.style.setProperty('--sw', c.solid);
    return mark;
  }

  function armButton(btn, armedLabel, onConfirm) {
    // Two-step confirm for destructive actions: first click arms, second click runs.
    const label = btn.innerHTML;
    let timer = null;
    btn.addEventListener('click', () => {
      if (btn.dataset.armed) {
        clearTimeout(timer);
        delete btn.dataset.armed;
        btn.innerHTML = label;
        onConfirm();
        return;
      }
      btn.dataset.armed = '1';
      btn.textContent = armedLabel;
      timer = setTimeout(() => {
        delete btn.dataset.armed;
        btn.innerHTML = label;
      }, 3000);
    });
  }

  let snackTimer = null;
  function snackbar(message, action) {
    els.snackbarText.textContent = message;
    els.snackbarAction.hidden = !action;
    els.snackbarAction.onclick = null;
    if (action) {
      els.snackbarAction.textContent = action.label;
      els.snackbarAction.onclick = () => {
        hideSnackbar();
        action.run();
      };
    }
    els.snackbar.hidden = false;
    // Restart the entrance animation.
    els.snackbar.style.animation = 'none';
    void els.snackbar.offsetWidth;
    els.snackbar.style.animation = '';
    clearTimeout(snackTimer);
    snackTimer = setTimeout(hideSnackbar, action ? 5000 : 2200);
  }
  function hideSnackbar() {
    clearTimeout(snackTimer);
    els.snackbar.hidden = true;
  }

  function copy(text) {
    return navigator.clipboard.writeText(text).then(() => true, () => false);
  }

  // ---------- state ----------

  let tab = null;
  let pageUrl = null;
  let canStore = false;
  let enabled = false;
  let currentColor = 'yellow';
  let highlights = [];
  let site = ''; // host of the tab's page ('' for files and browser pages)
  let offSites = Sites.offSitesFrom(undefined);

  /** The "highlighting off" entry covering this tab's site, or ''. */
  function siteOffEntry() {
    return site ? Sites.offSiteFor(site, offSites) : '';
  }

  function getCurrentTab() {
    return chrome.tabs.query({ active: true, currentWindow: true }).then(tabs => tabs[0] || null);
  }

  // ---------- highlighting switch ----------

  function renderSwitch() {
    els.enabled.checked = enabled;
    els.switchText.textContent = enabled ? 'Highlighting on' : 'Highlighting off';
  }

  els.enabled.addEventListener('change', () => {
    enabled = els.enabled.checked;
    renderSwitch();
    renderHighlights();
    send({ action: 'setHighlightingEnabled', enabled });
  });

  // The toggle's keyboard shortcut, shown next to the tabs (click to change it in Chrome).
  let shortcut = '';
  chrome.commands.getAll(commands => {
    const cmd = (commands || []).find(c => c.name === 'toggle-highlighting');
    shortcut = (cmd && cmd.shortcut) || '';
    els.switchWrap.title = shortcut ? 'Turn highlighting on or off (' + shortcut + ')' : 'Turn highlighting on or off';
    els.shortcutHint.textContent = '';
    if (shortcut) {
      els.shortcutHint.append(el('span', null, 'On/off'), el('kbd', null, shortcut));
      els.shortcutHint.title = 'Keyboard shortcut for highlighting on/off. Click to change it.';
    } else {
      // Chrome leaves the suggested key unassigned if something else already uses it.
      els.shortcutHint.append(el('span', null, 'On/off'), el('kbd', 'unset', 'Set key'));
      els.shortcutHint.title = 'No keyboard shortcut is assigned yet. Click to pick one in Chrome’s shortcut settings.';
    }
    els.shortcutHint.hidden = false;
    if (!highlights.length) renderHighlights();
  });
  els.shortcutHint.addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));

  // Keep the switch in step when the shortcut is used while the popup is open.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.highlightingEnabled) {
      enabled = changes.highlightingEnabled.newValue === true;
      renderSwitch();
      if (!highlights.length) renderHighlights();
    }
    if (area === 'local' && changes.disabledSites) {
      offSites = Sites.offSitesFrom(changes.disabledSites.newValue);
      renderSite();
      if (!highlights.length) renderHighlights();
    }
  });

  els.openOptions.addEventListener('click', () => chrome.runtime.openOptionsPage());

  // ---------- colour picker (radio group) ----------

  const swatchButtons = [];
  Colors.list.forEach((c, i) => {
    if (i === 4) els.swatches.appendChild(el('span', 'swatch-gap'));
    const btn = el('button', 'swatch' + (c.darkCheck ? ' dark-check' : ''));
    btn.type = 'button';
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-label', c.name + ', ' + c.meaning);
    btn.title = c.name + ' · ' + c.meaning;
    btn.dataset.color = c.id;
    btn.style.setProperty('--sw', c.solid);
    btn.innerHTML = icon('check', 14);
    btn.addEventListener('click', () => chooseColor(c.id, true));
    btn.addEventListener('keydown', e => {
      const delta = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!delta) return;
      e.preventDefault();
      const next = swatchButtons[(i + delta + swatchButtons.length) % swatchButtons.length];
      next.focus();
      chooseColor(next.dataset.color, true);
    });
    swatchButtons.push(btn);
    els.swatches.appendChild(btn);
  });

  function renderColor() {
    swatchButtons.forEach(btn => {
      const on = btn.dataset.color === currentColor;
      btn.setAttribute('aria-checked', String(on));
      btn.tabIndex = on ? 0 : -1;
    });
    const c = Colors.get(currentColor);
    els.colorMeaning.textContent = c.name + ' · ' + c.meaning;
  }

  function chooseColor(id, save) {
    if (!Colors.isValid(id)) return;
    currentColor = id;
    renderColor();
    if (save) send({ action: 'setCurrentColor', color: id });
    if (!highlights.length) renderHighlights();
  }

  // ---------- tabs ----------

  const tabs = [els.tabPage, els.tabLibrary];
  function selectTab(which) {
    tabs.forEach(t => {
      const on = t === which;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
    });
    els.panelPage.hidden = which !== els.tabPage;
    els.panelLibrary.hidden = which !== els.tabLibrary;
    hideSnackbar();
    if (which === els.tabLibrary) {
      loadLibrary().then(() => els.search.focus());
    }
  }
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => selectTab(t));
    t.addEventListener('keydown', e => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      const next = tabs[(i + 1) % tabs.length];
      next.focus();
      selectTab(next);
    });
  });

  // ---------- this page ----------

  function pageSupport(url) {
    if (!url || !/^(https?|file):/i.test(url)) {
      return { ok: false, warning: 'Web Mark can’t work on this page. Browser and extension pages are off-limits.' };
    }
    if (!isContentUrl(url)) {
      return { ok: false, warning: 'Highlights and notes aren’t saved on this page (sign-in, console and spreadsheet pages are skipped).' };
    }
    if (/^file:/i.test(url) && /\.pdf$/i.test(url)) {
      return { ok: true, warning: 'Chrome’s PDF viewer doesn’t let extensions highlight text. Notes still work.' };
    }
    return { ok: true, warning: '' };
  }

  function showWarning(text) {
    els.pageWarning.textContent = '';
    if (!text) {
      els.pageWarning.hidden = true;
      return;
    }
    const wrap = el('span');
    wrap.innerHTML = icon('alert', 14);
    els.pageWarning.append(wrap.firstChild, el('span', null, text));
    els.pageWarning.hidden = false;
  }

  // ---------- sites where highlighting is off ----------

  function renderSite() {
    const entry = siteOffEntry();
    els.siteOff.hidden = !site || !canStore || !!entry;
    els.siteNotice.hidden = !entry || !canStore;
    els.siteNoticeText.textContent = '';
    if (entry) {
      els.siteNoticeText.append(document.createTextNode('Highlighting is off on '), el('strong', null, entry),
        document.createTextNode('. Selecting text here won’t highlight it.'));
    }
  }

  function saveOffSites(next) {
    offSites = next;
    renderSite();
    renderHighlights();
    chrome.storage.local.set({ disabledSites: next });
  }

  els.siteOff.addEventListener('click', () => {
    if (!site || siteOffEntry()) return;
    saveOffSites(offSites.concat(site));
    els.siteOn.focus();
  });

  els.siteOn.addEventListener('click', () => {
    // Drop every entry covering this site (it may be a parent domain such as google.com).
    saveOffSites(offSites.filter(s => !Sites.offSiteFor(site, [s])));
    els.siteOff.focus();
  });

  async function loadPage() {
    tab = await getCurrentTab();
    const url = tab && tab.url;
    pageUrl = url ? normalizeUrl(url) : null;
    site = Sites.siteOfUrl(url);
    els.pageTitle.textContent = oneLine(tab && tab.title) || fallbackTitle(url) || 'No page';
    els.pageUrl.textContent = prettyUrl(url);
    els.pageUrl.title = url || '';

    const support = pageSupport(url);
    canStore = support.ok;
    showWarning(support.warning);
    renderSite();
    if (support.ok && /^file:/i.test(url)) {
      chrome.extension.isAllowedFileSchemeAccess(allowed => {
        if (!allowed) {
          showWarning('To highlight local files, open chrome://extensions → Web Mark → Details and turn on “Allow access to file URLs”, then reload this page.');
        }
      });
    }

    els.highlightsGroup.hidden = !canStore;
    els.notesInput.disabled = !canStore;
    if (!canStore) {
      els.notesInput.placeholder = 'Notes aren’t available on this page.';
      return;
    }
    await Promise.all([loadHighlights(), loadNotes()]);
  }

  /**
   * Every document in the tab that can hold highlights: the page itself plus embedded frames
   * (e.g. a Hugging Face Space or an embedded article). Each is stored under its own URL.
   */
  let frames = [];
  async function loadFrames() {
    const fallback = [{ frameId: 0, key: pageUrl }];
    if (!tab || !tab.id) return fallback;
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        func: () => location.href
      });
      const seen = new Set();
      const list = [];
      results.sort((a, b) => a.frameId - b.frameId).forEach(r => {
        if (!r || !r.result || !isContentUrl(r.result)) return;
        const key = normalizeUrl(r.result);
        if (seen.has(key)) return;
        seen.add(key);
        list.push({ frameId: r.frameId, key });
      });
      return list.length ? list : fallback;
    } catch (e) {
      return fallback;
    }
  }

  async function loadHighlights() {
    frames = await loadFrames();
    const lists = await Promise.all(frames.map(f => send({ action: 'getHighlights', url: f.key })));
    // Reading order: page first, then each frame, each in document order when the page can tell us.
    const orders = await Promise.all(frames.map(f => sendTab(tab && tab.id, { action: 'getHighlightOrder' }, f.frameId)));
    const rank = new Map();
    const merged = [];
    frames.forEach((f, i) => {
      const ids = (orders[i] && orders[i].ids) || [];
      ((lists[i] && lists[i].highlights) || []).forEach(h => {
        const at = ids.indexOf(h.id);
        rank.set(h.id, i * 1e6 + (at < 0 ? 1e5 : at));
        merged.push(Object.assign({}, h, { _frameId: f.frameId, _key: f.key }));
      });
    });
    merged.sort((a, b) => (rank.get(a.id) - rank.get(b.id)) || String(a.createdAt).localeCompare(String(b.createdAt)));
    highlights = merged;
    renderHighlights();
  }

  function renderHighlights() {
    els.highlightList.textContent = '';
    els.highlightTotal.textContent = highlights.length ? String(highlights.length) : '';
    els.highlightEmpty.hidden = highlights.length > 0;
    if (!highlights.length) {
      els.highlightEmpty.textContent = '';
      if (siteOffEntry()) {
        els.highlightEmpty.append(el('p', null, 'No highlights on this page.'));
      } else if (!enabled) {
        const p = el('p');
        p.append(el('strong', null, 'Highlighting is off.'), document.createTextNode(' Turn it on'));
        if (shortcut) p.append(document.createTextNode(' (or press '), el('kbd', null, shortcut), document.createTextNode(')'));
        p.append(document.createTextNode(', then select text on the page.'));
        const btn = el('button', 'btn btn-quiet', 'Turn on highlighting');
        btn.type = 'button';
        btn.addEventListener('click', () => {
          els.enabled.checked = true;
          els.enabled.dispatchEvent(new Event('change'));
        });
        els.highlightEmpty.append(p, btn);
      } else {
        const c = Colors.get(currentColor);
        const p = el('p');
        p.append(document.createTextNode('Select text on the page to highlight it in '), el('strong', null, c.name.toLowerCase()),
          document.createTextNode('. Right-click a highlight to recolour, copy or remove it.'));
        els.highlightEmpty.append(p);
      }
      return;
    }
    highlights.forEach(h => els.highlightList.appendChild(renderQuote(h)));
  }

  function renderQuote(h) {
    const li = el('li', 'quote');
    const body = el('button', 'quote-body');
    body.type = 'button';
    body.title = 'Show on page';
    const text = el('span', 'quote-text');
    text.appendChild(markFor(h.color, oneLine(h.text) || '(no text)'));
    body.appendChild(text);
    body.addEventListener('click', async () => {
      const r = await sendTab(tab && tab.id, { action: 'scrollToHighlight', id: h.id }, h._frameId);
      if (!r || !r.ok) snackbar('Not found on the page. It may have changed since you marked it.');
    });

    const actions = el('div', 'quote-actions');
    const copyBtn = el('button', 'icon-btn');
    copyBtn.type = 'button';
    copyBtn.title = 'Copy text';
    copyBtn.setAttribute('aria-label', 'Copy text');
    copyBtn.innerHTML = icon('copy', 15);
    copyBtn.addEventListener('click', async () => {
      snackbar((await copy(h.text || '')) ? 'Copied to clipboard' : 'Couldn’t copy');
    });
    const delBtn = el('button', 'icon-btn danger');
    delBtn.type = 'button';
    delBtn.title = 'Remove highlight';
    delBtn.setAttribute('aria-label', 'Remove highlight');
    delBtn.innerHTML = icon('trash', 15);
    delBtn.addEventListener('click', async () => {
      const url = h._key || pageUrl;
      const r = await send({ action: 'removeHighlight', url, highlightId: h.id });
      if (!r || !r.ok) {
        snackbar('Couldn’t remove that highlight.');
        return;
      }
      highlights = highlights.filter(x => x.id !== h.id);
      renderHighlights();
      if (r.removed) {
        snackbar('Highlight removed', {
          label: 'Undo',
          run: async () => {
            await send({ action: 'saveHighlight', url, highlight: r.removed, title: tab && tab.title });
            loadHighlights();
          }
        });
      }
    });
    actions.append(copyBtn, delBtn);
    li.append(body, actions);
    return li;
  }

  // ---------- note (autosaves) ----------

  let savedNote = '';
  let noteLegacyUrl = null; // note was saved under the old (query-less) key; saving moves it
  let noteTimer = null;
  let noteStatusTimer = null;

  function setNoteStatus(text, isError) {
    clearTimeout(noteStatusTimer);
    els.notesStatus.textContent = text;
    els.notesStatus.style.color = isError ? 'var(--danger)' : '';
  }

  async function loadNotes() {
    const response = await send({ action: 'getNotes', url: pageUrl });
    const notes = response && response.notes;
    const content = Array.isArray(notes)
      ? notes.map(n => (typeof n === 'string' ? n : (n && n.content) || '')).filter(Boolean).join('\n\n')
      : ((notes && notes.content) || '');
    savedNote = content;
    noteLegacyUrl = (response && response.legacyUrl) || null;
    els.notesInput.value = content;
  }

  async function saveNote() {
    clearTimeout(noteTimer);
    noteTimer = null;
    if (!canStore || !pageUrl) return;
    const content = els.notesInput.value.trim();
    if (content === savedNote.trim()) return;
    setNoteStatus('Saving…');
    const notes = content ? [{ id: 'n1', content, createdAt: new Date().toISOString() }] : [];
    const r = await send({ action: 'saveNotes', url: pageUrl, notes, title: tab && tab.title, fromLegacyUrl: noteLegacyUrl });
    if (r && r.ok) {
      savedNote = content;
      noteLegacyUrl = null;
      setNoteStatus('Saved');
      noteStatusTimer = setTimeout(() => setNoteStatus(''), 1800);
    } else {
      setNoteStatus((r && r.error) || 'Couldn’t save', true);
    }
  }

  els.notesInput.addEventListener('input', () => {
    setNoteStatus('Editing…');
    clearTimeout(noteTimer);
    noteTimer = setTimeout(saveNote, 500);
  });
  els.notesInput.addEventListener('blur', saveNote);
  // The popup can close at any moment (clicking the page); flush pending edits.
  window.addEventListener('pagehide', () => { if (noteTimer) saveNote(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && noteTimer) saveNote(); });

  // ---------- library ----------

  let pages = [];

  async function loadLibrary() {
    const all = await chrome.storage.local.get(null);
    const byUrl = new Map();
    const entry = url => {
      if (!byUrl.has(url)) byUrl.set(url, { url, highlights: [], note: '', title: '', updated: '' });
      return byUrl.get(url);
    };
    const later = (a, b) => (String(a || '') > String(b || '') ? a : b);
    for (const [key, value] of Object.entries(all)) {
      if (key.startsWith('highlights_') && Array.isArray(value) && value.length) {
        const p = entry(key.slice('highlights_'.length));
        p.highlights = value;
        value.forEach(h => { p.updated = later(p.updated, h && h.createdAt); });
      } else if (key.startsWith('notes_') && Array.isArray(value) && value.length) {
        const p = entry(key.slice('notes_'.length));
        p.note = value.map(n => (typeof n === 'string' ? n : (n && n.content) || '')).filter(Boolean).join('\n\n');
        value.forEach(n => { p.updated = later(p.updated, n && n.createdAt); });
      } else if (key.startsWith('meta_') && value) {
        const p = entry(key.slice('meta_'.length));
        p.title = value.title || '';
        p.openUrl = value.openUrl || '';
        p.updated = later(p.updated, value.updatedAt);
      }
    }
    pages = Array.from(byUrl.values())
      .filter(p => p.highlights.length > 0 || p.note.trim())
      .filter(p => isContentUrl(p.url))
      .sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
    els.libraryCount.textContent = pages.length ? String(pages.length) : '';
    renderLibrary();
  }

  function matchSnippet(page, terms) {
    if (!terms.length) return null;
    const sources = page.highlights.map(h => oneLine(h.text)).concat(page.note ? [oneLine(page.note)] : []);
    const hit = sources.find(s => terms.every(t => s.toLowerCase().includes(t)) || s.toLowerCase().includes(terms[0]));
    if (!hit) return null;
    const lower = hit.toLowerCase();
    const at = lower.indexOf(terms[0]);
    const start = Math.max(0, at - 40);
    const snippet = (start > 0 ? '…' : '') + hit.slice(start, start + 160);
    // Bold the first term without using innerHTML.
    const node = el('span', 'page-match');
    const i = snippet.toLowerCase().indexOf(terms[0]);
    if (i < 0) {
      node.textContent = snippet;
    } else {
      node.append(document.createTextNode(snippet.slice(0, i)), el('b', null, snippet.slice(i, i + terms[0].length)),
        document.createTextNode(snippet.slice(i + terms[0].length)));
    }
    return node;
  }

  function renderLibrary() {
    const query = els.search.value.trim().toLowerCase();
    const terms = query.split(/\s+/).filter(Boolean);
    const visible = pages.filter(p => {
      if (!terms.length) return true;
      const hay = [p.title, p.url, p.note].concat(p.highlights.map(h => h.text)).join('\n').toLowerCase();
      return terms.every(t => hay.includes(t));
    });
    els.pageList.textContent = '';
    els.libraryEmpty.textContent = '';
    els.libraryEmpty.hidden = visible.length > 0;
    if (!pages.length) {
      const p = el('p');
      p.append(el('strong', null, 'Nothing saved yet.'), document.createTextNode(' Pages you highlight or write a note on show up here, newest first.'));
      els.libraryEmpty.append(p);
      return;
    }
    if (!visible.length) {
      els.libraryEmpty.append(el('p', null, 'No pages match “' + els.search.value.trim() + '”.'));
      return;
    }
    visible.forEach(p => els.pageList.appendChild(renderPage(p, terms)));
  }

  function renderPage(page, terms) {
    const li = el('li', 'page-item');
    const row = el('button', 'page-row');
    row.type = 'button';
    row.setAttribute('aria-expanded', 'false');

    const main = el('span', 'page-main');
    main.appendChild(el('span', 'page-name', oneLine(page.title) || fallbackTitle(page.url)));
    const shownUrl = page.openUrl || page.url;
    const bits = [prettyUrl(shownUrl).split('/')[0] || 'Local file'];
    if (/^file:/i.test(page.url)) bits[0] = 'Local file';
    if (page.highlights.length) bits.push(plural(page.highlights.length, 'highlight', 'highlights'));
    if (page.note.trim()) bits.push('note');
    if (page.updated) bits.push(relTime(page.updated));
    main.appendChild(el('span', 'page-sub', bits.join(' · ')));
    const snippet = matchSnippet(page, terms);
    if (snippet) main.appendChild(snippet);

    const dots = el('span', 'dots');
    const used = Colors.list.filter(c => page.highlights.some(h => (h.color || 'yellow') === c.id));
    used.slice(0, 5).forEach(c => {
      const d = el('span', 'dot');
      d.style.setProperty('--sw', c.solid);
      d.title = c.name;
      dots.appendChild(d);
    });

    const chev = el('span', 'chev');
    chev.innerHTML = icon('chevron', 16);
    row.append(main, dots, chev);

    const detail = el('div', 'page-detail');
    detail.hidden = true;
    row.addEventListener('click', () => {
      const open = row.getAttribute('aria-expanded') !== 'true';
      row.setAttribute('aria-expanded', String(open));
      detail.hidden = !open;
      if (open && !detail.childElementCount) fillDetail(detail, page);
    });

    li.append(row, detail);
    return li;
  }

  function fillDetail(detail, page) {
    if (page.highlights.length) {
      const list = el('ul', 'quotes compact');
      page.highlights.slice().sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))).forEach(h => {
        const li = el('li', 'quote');
        const body = el('div', 'quote-body');
        const text = el('span', 'quote-text');
        text.appendChild(markFor(h.color, oneLine(h.text) || '(no text)'));
        body.appendChild(text);
        li.appendChild(body);
        list.appendChild(li);
      });
      detail.appendChild(list);
    }
    if (page.note.trim()) detail.appendChild(el('p', 'note-preview', page.note));

    const actions = el('div', 'row-actions');
    const del = el('button', 'btn btn-danger');
    del.type = 'button';
    del.innerHTML = icon('trash', 14) + 'Delete';
    armButton(del, 'Delete all for this page?', async () => {
      const keys = ['highlights_' + page.url, 'notes_' + page.url, 'meta_' + page.url];
      const backup = await chrome.storage.local.get(keys);
      const r = await send({ action: 'deletePage', url: page.url });
      if (!r || !r.ok) {
        snackbar('Couldn’t delete that page.');
        return;
      }
      await loadLibrary();
      if (page.url === pageUrl) loadPage();
      snackbar('Page removed from library', {
        label: 'Undo',
        run: async () => {
          await chrome.storage.local.set(backup);
          await loadLibrary();
          if (page.url === pageUrl) loadPage();
        }
      });
    });
    const open = el('button', 'btn btn-quiet');
    open.type = 'button';
    open.innerHTML = icon('external', 14) + 'Open page';
    open.addEventListener('click', () => chrome.tabs.create({ url: page.openUrl || page.url }));
    actions.append(del, open);
    detail.appendChild(actions);
  }

  els.search.addEventListener('input', renderLibrary);

  // ---------- Google Sheets ----------

  let syncInfo = null;

  function setSyncStatus(text, kind) {
    els.syncStatus.textContent = text || '';
    els.syncStatus.classList.toggle('error', kind === 'error');
    els.syncStatus.classList.toggle('ok', kind === 'ok');
  }

  function renderSyncMeta() {
    if (!syncInfo) return;
    els.setupBtn.hidden = syncInfo.configured;
    els.syncBtn.hidden = !syncInfo.configured;
    els.importBtn.hidden = !syncInfo.configured;
    els.openSheet.hidden = !(syncInfo.configured && syncInfo.spreadsheetId);
    if (syncInfo.spreadsheetId) {
      els.openSheet.href = 'https://docs.google.com/spreadsheets/d/' + encodeURIComponent(syncInfo.spreadsheetId) + '/edit';
    }
    if (!syncInfo.configured) {
      els.syncMeta.textContent = syncInfo.configIssue === 'extension-id' ? 'Client ID needs fixing' : 'Not set up yet';
      els.setupBtn.textContent = syncInfo.configIssue === 'extension-id' ? 'Fix' : 'Set up';
    } else if (syncInfo.lastSyncedAt) {
      els.syncMeta.textContent = 'Synced ' + relTime(syncInfo.lastSyncedAt);
      els.syncMeta.title = new Date(syncInfo.lastSyncedAt).toLocaleString();
    } else {
      els.syncMeta.textContent = 'Not synced yet';
    }
  }

  async function loadSyncStatus() {
    syncInfo = await send({ action: 'getSyncStatus' });
    if (!syncInfo || syncInfo.error) {
      syncInfo = { configured: true };
    }
    renderSyncMeta();
  }

  function setBusy(btn, busy) {
    els.syncBtn.disabled = busy;
    els.importBtn.disabled = busy;
    btn.setAttribute('aria-busy', String(busy));
  }

  els.setupBtn.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('options/options.html#sync') });
  });

  els.syncBtn.addEventListener('click', async () => {
    setBusy(els.syncBtn, true);
    setSyncStatus('');
    els.syncMeta.textContent = 'Syncing…';
    const r = await send({ action: 'syncToGoogle' });
    setBusy(els.syncBtn, false);
    if (r && r.ok) {
      syncInfo = Object.assign({}, syncInfo, { lastSyncedAt: r.lastSyncedAt || new Date().toISOString() });
      await loadSyncStatus();
      setSyncStatus('All highlights and notes are in the sheet.', 'ok');
    } else {
      renderSyncMeta();
      setSyncStatus((r && r.error) || 'Sync failed.', 'error');
    }
  });

  armButton(els.importBtn, 'Replace?', async () => {
    setBusy(els.importBtn, true);
    setSyncStatus('');
    els.syncMeta.textContent = 'Importing…';
    const r = await send({ action: 'importFromGoogle' });
    setBusy(els.importBtn, false);
    renderSyncMeta();
    if (r && r.ok) {
      setSyncStatus('Imported from the sheet.', 'ok');
      if (canStore) loadPage();
      if (!els.panelLibrary.hidden) loadLibrary();
    } else {
      setSyncStatus((r && r.error) || 'Import failed.', 'error');
    }
  });

  // Keep the list in step if highlights change while the popup is open.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !pageUrl) return;
    const keys = frames.length ? frames.map(f => f.key) : [pageUrl];
    if (canStore && keys.some(k => changes['highlights_' + k])) loadHighlights();
  });

  // ---------- initial load ----------

  chrome.storage.local.get(['highlightingEnabled', 'selectedColor', 'disabledSites'], result => {
    enabled = result.highlightingEnabled === true;
    currentColor = Colors.isValid(result.selectedColor) ? result.selectedColor : 'yellow';
    offSites = Sites.offSitesFrom(result.disabledSites);
    renderSwitch();
    renderColor();
    loadPage();
  });
  loadSyncStatus();
  chrome.storage.local.get(null, all => {
    const urls = new Set();
    Object.entries(all).forEach(([k, v]) => {
      if ((k.startsWith('highlights_') || k.startsWith('notes_')) && Array.isArray(v) && v.length) {
        const url = k.slice(k.indexOf('_') + 1);
        if (isContentUrl(url)) urls.add(url);
      }
    });
    els.libraryCount.textContent = urls.size ? String(urls.size) : '';
  });
})();
