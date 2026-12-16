/* global normalizeUrl, legacyPageKey, isContentUrl, withStorageLock, getHighlightsForUrl, setHighlightsForUrl, getNotesForUrl,
   setNotesForUrl, getAllDataForSheets, migrateLegacyFileKeys, removeStorageForExcludedUrls, removeHighlightsWithNoText */

importScripts('lib/url.js', 'lib/colors.js', 'lib/storage.js');

/* global WebMarkColors */
const COLORS = WebMarkColors.ids;

// Move data saved by older versions to the current key format before anything reads it.
const ready = withStorageLock(() => migrateLegacyFileKeys()).catch(e => console.warn('[Web Mark] migration failed', e));

// ---------- toolbar badge ----------

function updateHighlightingBadge(enabled) {
  try {
    chrome.action.setBadgeText({ text: enabled ? 'ON' : '' });
    if (enabled) chrome.action.setBadgeBackgroundColor({ color: '#4caf50' });
  } catch (e) {}
}

function syncBadgeFromStorage() {
  chrome.storage.local.get('highlightingEnabled', result => {
    updateHighlightingBadge(result.highlightingEnabled === true);
  });
}

// The badge isn't persisted across browser restarts, so restore it whenever the worker starts,
// and keep it in step with the setting whichever page changes it.
syncBadgeFromStorage();
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.highlightingEnabled) {
    updateHighlightingBadge(changes.highlightingEnabled.newValue === true);
  }
});

chrome.commands.onCommand.addListener(command => {
  if (command === 'toggle-highlighting') {
    chrome.storage.local.get('highlightingEnabled', result => {
      chrome.storage.local.set({ highlightingEnabled: result.highlightingEnabled !== true });
    });
  }
});

// ---------- tabs that were open before install / reload ----------

/**
 * Chrome only injects manifest content scripts into pages loaded after the extension is
 * installed. Without this, tabs that were already open (or open when the extension was
 * reloaded/updated) silently ignore selections until they are refreshed.
 */
async function injectIntoOpenTabs() {
  const cs = (chrome.runtime.getManifest().content_scripts || [])[0];
  if (!cs) return;
  let tabs = [];
  try {
    tabs = await chrome.tabs.query({ url: cs.matches });
  } catch (e) {
    return;
  }
  for (const tab of tabs) {
    if (!tab.id || tab.discarded) continue;
    try {
      const target = { tabId: tab.id, allFrames: !!cs.all_frames };
      if (cs.css && cs.css.length) await chrome.scripting.insertCSS({ target, files: cs.css });
      await chrome.scripting.executeScript({ target, files: cs.js });
    } catch (e) {
      // Not scriptable (Chrome Web Store, PDF viewer, file:// without file access, ...).
    }
  }
}

chrome.runtime.onInstalled.addListener(() => {
  syncBadgeFromStorage();
  injectIntoOpenTabs();
});

// ---------- messages ----------

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.action !== 'string') return false;
  handleMessage(message, sender)
    .then(sendResponse)
    .catch(err => sendResponse({ error: String((err && err.message) || err) }));
  return true;
});

async function handleMessage(message, sender) {
  await ready;
  switch (message.action) {
    case 'getHighlights': {
      const highlights = await getHighlightsForUrl(message.url);
      const response = { highlights };
      // Older versions keyed pages without their ?query. Offer those highlights to the page;
      // the content script only keeps (and adopts) the ones whose text it finds.
      const legacyUrl = legacyPageKey(message.url);
      if (message.includeLegacy && legacyUrl !== normalizeUrl(message.url)) {
        response.legacy = await getHighlightsForUrl(legacyUrl);
        response.legacyUrl = legacyUrl;
      }
      return response;
    }
    case 'adoptHighlight': {
      return withStorageLock(async () => {
        if (!message.fromUrl || normalizeUrl(message.fromUrl) === normalizeUrl(message.url)) return { ok: false };
        const from = await getHighlightsForUrl(message.fromUrl);
        const h = from.find(x => x.id === message.highlightId);
        if (!h) return { ok: false };
        const a = message.anchor;
        if (a && typeof a.startXPath === 'string' && typeof a.endXPath === 'string') {
          Object.assign(h, { startXPath: a.startXPath, startOffset: Number(a.startOffset) || 0, endXPath: a.endXPath, endOffset: Number(a.endOffset) || 0 });
        }
        const to = await getHighlightsForUrl(message.url);
        if (!to.some(x => x.id === h.id)) to.push(h);
        await setHighlightsForUrl(message.url, to);
        await setHighlightsForUrl(message.fromUrl, from.filter(x => x.id !== h.id));
        await touchPageMeta(message.url, sender && sender.tab && sender.frameId === 0 ? sender.tab.title : '');
        return { ok: true };
      });
    }
    case 'saveHighlight': {
      if (!isContentUrl(message.url)) return { ok: true, skipped: true };
      const highlight = message.highlight;
      if (!highlight || !highlight.id) return { error: 'Invalid highlight.' };
      return withStorageLock(async () => {
        const highlights = await getHighlightsForUrl(message.url);
        const idx = highlights.findIndex(h => h.id === highlight.id);
        if (idx >= 0) highlights[idx] = highlight;
        else highlights.push(highlight);
        await setHighlightsForUrl(message.url, highlights);
        // Inside an embedded frame, label the Library entry with the tab the user is reading.
        const inFrame = sender && sender.tab && sender.frameId > 0;
        await touchPageMeta(message.url, inFrame ? (sender.tab.title || message.title) : message.title,
          inFrame ? sender.tab.url : null);
        return { ok: true };
      });
    }
    case 'removeHighlight': {
      return withStorageLock(async () => {
        const highlights = await getHighlightsForUrl(message.url);
        const removed = highlights.find(h => h.id === message.highlightId) || null;
        const next = highlights.filter(h => h.id !== message.highlightId);
        await setHighlightsForUrl(message.url, next);
        // Returned so the caller can offer Undo.
        return { ok: true, removed };
      });
    }
    case 'updateHighlight': {
      return withStorageLock(async () => {
        const highlights = await getHighlightsForUrl(message.url);
        const h = highlights.find(x => x.id === message.highlightId);
        if (!h) return { ok: false, error: 'Highlight not found.' };
        if (message.color && COLORS.includes(message.color)) h.color = message.color;
        const a = message.anchor;
        if (a && typeof a.startXPath === 'string' && typeof a.endXPath === 'string') {
          h.startXPath = a.startXPath;
          h.startOffset = Number(a.startOffset) || 0;
          h.endXPath = a.endXPath;
          h.endOffset = Number(a.endOffset) || 0;
        }
        await setHighlightsForUrl(message.url, highlights);
        return { ok: true };
      });
    }
    case 'getHighlightingEnabled': {
      const result = await chrome.storage.local.get('highlightingEnabled');
      return { enabled: result.highlightingEnabled === true };
    }
    case 'setHighlightingEnabled': {
      await chrome.storage.local.set({ highlightingEnabled: message.enabled === true });
      return { ok: true };
    }
    case 'siteState': {
      // A page on a site where highlighting is off: hide the ON badge for that tab only.
      // null clears the tab's own text so it follows the global badge again.
      const tabId = sender && sender.tab && sender.frameId === 0 ? sender.tab.id : null;
      if (tabId == null) return { ok: false };
      try {
        await chrome.action.setBadgeText({ tabId, text: message.off ? '' : null });
      } catch (e) {
        return { ok: false };
      }
      return { ok: true };
    }
    case 'getNotes': {
      const notes = await getNotesForUrl(message.url);
      const legacyUrl = legacyPageKey(message.url);
      if (notes.length === 0 && legacyUrl !== normalizeUrl(message.url)) {
        // A note saved before page keys included the ?query: show it here; saving moves it.
        const old = await getNotesForUrl(legacyUrl);
        if (old.length > 0) return { notes: old, legacyUrl };
      }
      return { notes };
    }
    case 'saveNotes': {
      if (!isContentUrl(message.url)) return { error: 'Notes can’t be saved on this page.' };
      return withStorageLock(async () => {
        await setNotesForUrl(message.url, Array.isArray(message.notes) ? message.notes : []);
        await touchPageMeta(message.url, message.title);
        if (message.fromLegacyUrl && normalizeUrl(message.fromLegacyUrl) !== normalizeUrl(message.url)) {
          await setNotesForUrl(message.fromLegacyUrl, []);
        }
        return { ok: true };
      });
    }
    case 'getCurrentColor': {
      const result = await chrome.storage.local.get('selectedColor');
      return { color: COLORS.includes(result.selectedColor) ? result.selectedColor : 'yellow' };
    }
    case 'setCurrentColor': {
      if (!COLORS.includes(message.color)) return { error: 'Unknown colour.' };
      await chrome.storage.local.set({ selectedColor: message.color });
      return { ok: true };
    }
    case 'getAllData': {
      return withStorageLock(() => getAllDataForSheets());
    }
    case 'importFromSheets': {
      await withStorageLock(() => saveImported(message.payload || {}));
      return { ok: true };
    }
    case 'deletePage': {
      return withStorageLock(async () => {
        await deletePageData(message.url);
        return { ok: true };
      });
    }
    case 'getSyncStatus': {
      const stored = await chrome.storage.local.get(['lastSyncedAt', 'sheetsSpreadsheetId']);
      const issue = oauthConfigIssue();
      return {
        configured: !issue,
        configIssue: issue ? issue.kind : null,
        configError: issue ? issue.message : null,
        extensionId: chrome.runtime.id,
        lastSyncedAt: stored.lastSyncedAt || null,
        spreadsheetId: stored.sheetsSpreadsheetId || null
      };
    }
    case 'syncToGoogle':
      return syncToGoogle();
    case 'importFromGoogle':
      return importFromGoogle();
    default:
      return { error: 'Unknown action' };
  }
}

async function saveImported({ highlightsByUrl, notesByUrl }) {
  for (const [url, highlights] of Object.entries(highlightsByUrl || {})) {
    if (Array.isArray(highlights) && highlights.length > 0) {
      await setHighlightsForUrl(url, highlights);
    }
  }
  for (const [url, notes] of Object.entries(notesByUrl || {})) {
    if (Array.isArray(notes) && notes.length > 0) {
      await setNotesForUrl(url, notes);
    }
  }
}

// ---------- Google sign-in ----------

/** The manifest ships with a placeholder client ID; explain that instead of failing obscurely. */
function oauthConfigIssue() {
  const oauth = chrome.runtime.getManifest().oauth2;
  const clientId = ((oauth && oauth.client_id) || '').trim();
  if (!clientId || /^YOUR_CLIENT_ID/i.test(clientId) || !/\.apps\.googleusercontent\.com$/.test(clientId)) {
    return {
      kind: 'missing',
      message: 'Google Sync isn’t set up: put your OAuth Client ID in manifest.json (oauth2 → client_id), ' +
        'then reload the extension. See README → “Google Sheets setup”.'
    };
  }
  // Easy mix-up: the extension ID belongs in the OAuth client's "Item ID" field in Google Cloud,
  // not in manifest.json. Extension IDs are 32 letters a–p; Google client IDs look like
  // 123456789012-abc123….apps.googleusercontent.com.
  const prefix = clientId.replace(/\.apps\.googleusercontent\.com$/, '');
  if (prefix === chrome.runtime.id || /^[a-p]{32}$/.test(prefix)) {
    return {
      kind: 'extension-id',
      message: 'manifest.json has the extension ID in oauth2.client_id. That field needs the Client ID Google ' +
        'shows for your OAuth client (APIs & Services → Credentials), which looks like ' +
        '123456789012-abc…xyz.apps.googleusercontent.com. The extension ID goes in that client’s Item ID field instead.'
    };
  }
  return null;
}

function oauthConfigError() {
  const issue = oauthConfigIssue();
  return issue ? issue.message : null;
}

function describeAuthError(message) {
  const msg = message || 'unknown error';
  if (/client.?id|invalid_client|bad client|unauthorized_client/i.test(msg)) {
    return 'Google rejected the OAuth Client ID in manifest.json (' + msg + '). Check that: it was copied from ' +
      'APIs & Services → Credentials; the client’s type is “Chrome Extension”; its Item ID is this extension’s ID (' +
      chrome.runtime.id + '); and you reloaded the extension after editing manifest.json. New clients can take a few minutes to work.';
  }
  if (/did not approve|cancel|closed by the user/i.test(msg)) return 'Google sign-in was cancelled.';
  if (/not signed in|sign.?in/i.test(msg)) return 'Sign in to Chrome with your Google account, then try again. (' + msg + ')';
  if (/not supported|unsupported/i.test(msg)) {
    return 'This browser doesn’t support Chrome’s Google sign-in (' + msg + '). Use Google Chrome.';
  }
  return 'Google sign-in failed: ' + msg;
}

function getGoogleToken(interactive = true) {
  return new Promise(resolve => {
    try {
      chrome.identity.getAuthToken({ interactive }, token => {
        const err = chrome.runtime.lastError;
        const value = token && typeof token === 'object' ? token.token : token;
        if (err || !value) resolve({ error: describeAuthError(err && err.message) });
        else resolve({ token: value });
      });
    } catch (e) {
      resolve({ error: describeAuthError(e && e.message) });
    }
  });
}

function removeCachedToken(token) {
  return new Promise(resolve => {
    try {
      chrome.identity.removeCachedAuthToken({ token }, () => resolve());
    } catch (e) {
      resolve();
    }
  });
}

/** fetch with the current token; on 401 (expired/revoked token) drop it from Chrome's cache and retry once. */
async function googleFetch(auth, url, init) {
  const attempt = () => fetch(url, Object.assign({}, init, {
    headers: Object.assign({}, init && init.headers, { Authorization: 'Bearer ' + auth.token })
  }));
  let res = await attempt();
  if (res.status === 401 && !auth.refreshed) {
    auth.refreshed = true;
    await removeCachedToken(auth.token);
    const fresh = await getGoogleToken(true);
    if (fresh.error) throw new Error(fresh.error);
    auth.token = fresh.token;
    res = await attempt();
  }
  return res;
}

class SheetsError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function sheetsApi(auth, path, method, body) {
  const init = { method: method || 'GET' };
  if (body !== undefined) {
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify(body);
  }
  const res = await googleFetch(auth, 'https://sheets.googleapis.com/v4/spreadsheets' + path, init);
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch (e) {
    data = null;
  }
  if (!res.ok) {
    const msg = (data && data.error && data.error.message) || text || res.statusText;
    throw new SheetsError(msg, res.status);
  }
  return data || {};
}

function friendlySheetsError(e) {
  const status = e && e.status;
  const msg = (e && e.message) || String(e);
  if (status === 404) {
    return 'Spreadsheet not found. Check the Spreadsheet ID in Options, or clear it to create a new spreadsheet.';
  }
  if (status === 403) {
    return 'Google refused access (' + msg + '). Make sure the Google Sheets API is enabled for your Cloud ' +
      'project and this Google account can edit the spreadsheet.';
  }
  if (status === 401) return 'Google sign-in expired. Please try again.';
  return 'Sync failed: ' + msg;
}

// ---------- Google Sheets ----------

/** A1-notation sheet reference; always quoted so names with spaces/punctuation work. */
function sheetRangeName(name) {
  const n = (name || '').trim() || 'Sheet1';
  return "'" + n.replace(/'/g, "''") + "'";
}

async function getSheetNames() {
  const stored = await chrome.storage.local.get(['sheetsHighlightsName', 'sheetsNotesName']);
  return {
    highlights: (stored.sheetsHighlightsName || 'Highlights').trim() || 'Highlights',
    notes: (stored.sheetsNotesName || 'PageNotes').trim() || 'PageNotes'
  };
}

async function getOrCreateSpreadsheetId(auth, names) {
  const stored = await chrome.storage.local.get('sheetsSpreadsheetId');
  if (stored.sheetsSpreadsheetId) return stored.sheetsSpreadsheetId;
  const json = await sheetsApi(auth, '', 'POST', {
    properties: { title: 'Web Mark' },
    sheets: [
      { properties: { title: names.highlights } },
      { properties: { title: names.notes } }
    ]
  });
  await chrome.storage.local.set({ sheetsSpreadsheetId: json.spreadsheetId });
  return json.spreadsheetId;
}

/** A spreadsheet chosen in Options may not have our tabs yet: add any that are missing. */
async function ensureSheetTabs(auth, spreadsheetId, titles) {
  const meta = await sheetsApi(auth, '/' + encodeURIComponent(spreadsheetId) + '?fields=sheets.properties.title');
  const existing = new Set((meta.sheets || []).map(s => s.properties && s.properties.title));
  const missing = titles.filter(t => !existing.has(t));
  if (missing.length > 0) {
    await sheetsApi(auth, '/' + encodeURIComponent(spreadsheetId) + ':batchUpdate', 'POST', {
      requests: missing.map(title => ({ addSheet: { properties: { title } } }))
    });
  }
}

const HIGHLIGHT_COLUMNS = ['URL', 'highlightId', 'highlightedText', 'startXPath', 'startOffset', 'endXPath', 'endOffset', 'color', 'createdAt'];
const NOTE_COLUMNS = ['URL', 'noteId', 'content', 'createdAt'];

function buildSheetRows(data) {
  const { highlightsByUrl, notesByUrl } = data;
  const highlightRows = [HIGHLIGHT_COLUMNS];
  for (const [url, highlights] of Object.entries(highlightsByUrl || {})) {
    for (const h of highlights || []) {
      const text = ((h && h.text) || '').trim().replace(/\r?\n/g, ' ');
      if (!text) continue;
      highlightRows.push([
        url,
        h.id || '',
        text,
        h.startXPath || '',
        String(h.startOffset ?? ''),
        h.endXPath || '',
        String(h.endOffset ?? ''),
        h.color || 'yellow',
        h.createdAt || ''
      ]);
    }
  }
  const noteRows = [NOTE_COLUMNS];
  for (const [url, notes] of Object.entries(notesByUrl || {})) {
    for (const n of notes || []) {
      const noteObj = typeof n === 'string' ? { id: 'n1', content: n, createdAt: '' } : (n || {});
      // Sheets cells hold line breaks fine; keep them so notes round-trip unchanged.
      noteRows.push([url, noteObj.id || '', noteObj.content || '', noteObj.createdAt || '']);
    }
  }
  return { highlightRows, noteRows };
}

async function syncToSheets(auth, data, names) {
  const spreadsheetId = await getOrCreateSpreadsheetId(auth, names);
  const id = encodeURIComponent(spreadsheetId);
  await ensureSheetTabs(auth, spreadsheetId, [names.highlights, names.notes]);
  const highlightsSheet = sheetRangeName(names.highlights);
  const notesSheet = sheetRangeName(names.notes);
  const { highlightRows, noteRows } = buildSheetRows(data);
  // Clear both tabs completely so rows for deleted highlights/notes don't linger.
  await sheetsApi(auth, '/' + id + '/values:batchClear', 'POST', {
    ranges: [highlightsSheet + '!A:I', notesSheet + '!A:D']
  });
  await sheetsApi(auth, '/' + id + '/values:batchUpdate', 'POST', {
    valueInputOption: 'RAW',
    data: [
      { range: highlightsSheet + '!A1', values: highlightRows },
      { range: notesSheet + '!A1', values: noteRows }
    ]
  });
}

async function syncToGoogle() {
  const configError = oauthConfigError();
  if (configError) return { error: configError };
  const names = await getSheetNames();
  if (names.highlights === names.notes) {
    return { error: 'The highlights and notes sheet names must be different (see Options).' };
  }
  const auth = await getGoogleToken(true);
  if (auth.error) return { error: auth.error };
  const data = await withStorageLock(async () => {
    await removeStorageForExcludedUrls();
    await removeHighlightsWithNoText();
    return getAllDataForSheets();
  });
  try {
    await syncToSheets(auth, data, names);
    const lastSyncedAt = new Date().toISOString();
    await chrome.storage.local.set({ lastSyncedAt });
    return { ok: true, lastSyncedAt };
  } catch (e) {
    return { error: friendlySheetsError(e) };
  }
}

/** Column index by header name, so both the current and the older 8-column layout import correctly. */
function columnReader(headerRow, defaults) {
  const header = (headerRow || []).map(c => String(c || '').trim().toLowerCase());
  const cols = header.indexOf('url') === 0 ? header : defaults.map(c => c.toLowerCase());
  return (row, name) => {
    const i = cols.indexOf(name.toLowerCase());
    return i >= 0 && row[i] != null ? String(row[i]) : '';
  };
}

function parseHighlightRows(rows) {
  const highlightsByUrl = {};
  const cell = columnReader(rows[0], HIGHLIGHT_COLUMNS);
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.length === 0) continue;
    const url = cell(row, 'URL');
    if (!url || !isContentUrl(url)) continue;
    const startXPath = cell(row, 'startXPath');
    const text = cell(row, 'highlightedText');
    if (!startXPath && !text) continue;
    if (!highlightsByUrl[url]) highlightsByUrl[url] = [];
    highlightsByUrl[url].push({
      id: cell(row, 'highlightId') || ('h_' + i),
      text,
      startXPath,
      startOffset: parseInt(cell(row, 'startOffset'), 10) || 0,
      endXPath: cell(row, 'endXPath'),
      endOffset: parseInt(cell(row, 'endOffset'), 10) || 0,
      color: COLORS.includes(cell(row, 'color')) ? cell(row, 'color') : 'yellow',
      createdAt: cell(row, 'createdAt')
    });
  }
  return highlightsByUrl;
}

function parseNoteRows(rows) {
  const notesByUrl = {};
  const cell = columnReader(rows[0], NOTE_COLUMNS);
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.length === 0) continue;
    const url = cell(row, 'URL');
    if (!url || !isContentUrl(url)) continue;
    if (!notesByUrl[url]) notesByUrl[url] = [];
    notesByUrl[url].push({
      id: cell(row, 'noteId') || ('n_' + i),
      // " | | " was used by an early version to flatten line breaks.
      content: cell(row, 'content').replace(/ \| \| /g, '\n'),
      createdAt: cell(row, 'createdAt')
    });
  }
  return notesByUrl;
}

async function importFromGoogle() {
  const configError = oauthConfigError();
  if (configError) return { error: configError };
  const stored = await chrome.storage.local.get('sheetsSpreadsheetId');
  const spreadsheetId = stored.sheetsSpreadsheetId;
  if (!spreadsheetId) {
    return { error: 'No spreadsheet linked. Sync to Google first, or paste a Spreadsheet ID in Options.' };
  }
  const auth = await getGoogleToken(true);
  if (auth.error) return { error: auth.error };
  const names = await getSheetNames();
  const id = encodeURIComponent(spreadsheetId);
  let highlightRows;
  let noteRows;
  try {
    const r1 = await sheetsApi(auth, '/' + id + '/values/' + encodeURIComponent(sheetRangeName(names.highlights)) + '?majorDimension=ROWS');
    const r2 = await sheetsApi(auth, '/' + id + '/values/' + encodeURIComponent(sheetRangeName(names.notes)) + '?majorDimension=ROWS');
    highlightRows = r1.values || [];
    noteRows = r2.values || [];
  } catch (e) {
    if (e && e.status === 400 && /parse range/i.test(e.message)) {
      return { error: 'The spreadsheet has no “' + names.highlights + '” / “' + names.notes + '” tabs. Check the sheet names in Options.' };
    }
    return { error: friendlySheetsError(e).replace(/^Sync failed/, 'Import failed') };
  }
  await withStorageLock(() => saveImported({
    highlightsByUrl: parseHighlightRows(highlightRows),
    notesByUrl: parseNoteRows(noteRows)
  }));
  return { ok: true };
}
