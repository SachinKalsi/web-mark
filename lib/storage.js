/**
 * Storage helpers for Web Mark.
 * Must run in extension context (background) - uses chrome.storage.local.
 * Requires lib/url.js (normalizeUrl, isContentUrl).
 * Keys: highlights_${normalizedUrl}, notes_${normalizedUrl}
 */

/* global normalizeUrl, isContentUrl */

function highlightsKey(url) {
  return 'highlights_' + normalizeUrl(url);
}

function notesKey(url) {
  return 'notes_' + normalizeUrl(url);
}

/** Page title + last activity, shown in the popup's Library. Not synced to Sheets. */
function metaKey(url) {
  return 'meta_' + normalizeUrl(url);
}

async function touchPageMeta(url, title, openUrl) {
  const key = metaKey(url);
  const current = (await chrome.storage.local.get(key))[key] || {};
  const cleanTitle = typeof title === 'string' ? title.trim().slice(0, 300) : '';
  const meta = { title: cleanTitle || current.title || '', updatedAt: new Date().toISOString() };
  // For highlights inside an embedded frame: the page the user actually visited.
  const link = openUrl || current.openUrl;
  if (link) meta.openUrl = link;
  await chrome.storage.local.set({ [key]: meta });
}

async function deletePageData(url) {
  await chrome.storage.local.remove([highlightsKey(url), notesKey(url), metaKey(url)]);
}

/**
 * Run storage read-modify-write operations one at a time. Without this, two messages
 * handled concurrently (e.g. two quick highlights) both read the old list and the second
 * write silently drops the first highlight.
 */
let storageQueue = Promise.resolve();
function withStorageLock(fn) {
  const run = storageQueue.then(fn, fn);
  storageQueue = run.catch(() => {});
  return run;
}

async function getHighlightsForUrl(url) {
  const key = highlightsKey(url);
  const result = await chrome.storage.local.get(key);
  return result[key] || [];
}

async function setHighlightsForUrl(url, highlights) {
  const key = highlightsKey(url);
  await chrome.storage.local.set({ [key]: highlights });
}

async function getNotesForUrl(url) {
  const key = notesKey(url);
  const result = await chrome.storage.local.get(key);
  return result[key] || [];
}

async function setNotesForUrl(url, notes) {
  const key = notesKey(url);
  await chrome.storage.local.set({ [key]: notes });
}

async function getAllHighlightsKeys() {
  const all = await chrome.storage.local.get(null);
  return Object.keys(all).filter(k => k.startsWith('highlights_'));
}

async function getAllNotesKeys() {
  const all = await chrome.storage.local.get(null);
  return Object.keys(all).filter(k => k.startsWith('notes_'));
}

function mergeById(a, b) {
  const out = [];
  const seen = new Set();
  for (const item of [].concat(a || [], b || [])) {
    const id = item && item.id;
    if (id && seen.has(id)) continue;
    if (id) seen.add(id);
    out.push(item);
  }
  return out;
}

/**
 * Older versions stored file:// pages under "highlights_null/..." / "notes_null/...".
 * Move them to "highlights_file:///..." / "notes_file:///...", merging with anything
 * already saved under the new key instead of overwriting it.
 */
async function migrateLegacyFileKeys() {
  const all = await chrome.storage.local.get(null);
  const updates = {};
  const removes = [];
  for (const key of Object.keys(all)) {
    let prefix = null;
    if (key.startsWith('highlights_null/')) prefix = 'highlights_';
    else if (key.startsWith('notes_null/')) prefix = 'notes_';
    if (!prefix) continue;
    const fixedKey = prefix + 'file://' + key.slice((prefix + 'null').length);
    const current = updates[fixedKey] || all[fixedKey];
    if (prefix === 'highlights_') {
      updates[fixedKey] = mergeById(current, all[key]);
    } else {
      // Notes: one note per page; keep the newer key's note if it has one.
      updates[fixedKey] = Array.isArray(current) && current.length > 0 ? current : all[key];
    }
    removes.push(key);
  }
  if (removes.length > 0) {
    await chrome.storage.local.set(updates);
    await chrome.storage.local.remove(removes);
  }
}

async function getAllDataForSheets() {
  await migrateLegacyFileKeys();
  const all = await chrome.storage.local.get(null);
  const highlightsByUrl = {};
  const notesByUrl = {};
  for (const key of Object.keys(all)) {
    if (key.startsWith('highlights_')) {
      const url = key.slice('highlights_'.length);
      if (isContentUrl(url)) highlightsByUrl[url] = all[key];
    } else if (key.startsWith('notes_')) {
      const url = key.slice('notes_'.length);
      if (isContentUrl(url)) notesByUrl[url] = all[key];
    }
  }
  return { highlightsByUrl, notesByUrl };
}

async function removeStorageForExcludedUrls() {
  // Migrate first: legacy "null/..." keys don't parse as URLs and would be deleted below.
  await migrateLegacyFileKeys();
  const all = await chrome.storage.local.get(null);
  const toRemove = [];
  for (const key of Object.keys(all)) {
    if (key.startsWith('highlights_') || key.startsWith('notes_')) {
      const url = key.slice(key.startsWith('highlights_') ? 'highlights_'.length : 'notes_'.length);
      if (!isContentUrl(url)) toRemove.push(key);
    }
  }
  if (toRemove.length > 0) {
    await chrome.storage.local.remove(toRemove);
  }
}

async function removeHighlightsWithNoText() {
  const all = await chrome.storage.local.get(null);
  for (const key of Object.keys(all)) {
    if (!key.startsWith('highlights_')) continue;
    const highlights = all[key];
    if (!Array.isArray(highlights) || highlights.length === 0) continue;
    const kept = highlights.filter(function (h) {
      return h && (h.text || '').trim().length > 0;
    });
    if (kept.length !== highlights.length) {
      await chrome.storage.local.set({ [key]: kept });
    }
  }
}
