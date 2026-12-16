/**
 * URL helpers shared by the background service worker, content script and popup.
 * Keep them in this one file so the storage keys computed in each context always agree.
 */

(function (global) {
  /** Storage key for a page: origin + path (query string and hash are ignored). */
  function normalizeUrl(url) {
    try {
      const u = new URL(url);
      if (u.protocol === 'file:') {
        return 'file://' + u.pathname;
      }
      if (u.origin && u.origin !== 'null') {
        return u.origin + u.pathname;
      }
      return u.protocol + '//' + u.pathname;
    } catch (e) {
      return url;
    }
  }

  /** False for pages whose highlights/notes should never be stored or synced. */
  function isContentUrl(url) {
    try {
      const u = new URL(url);
      const host = u.hostname.toLowerCase();
      const path = u.pathname || '';
      if (u.protocol === 'chrome-extension:' || u.protocol === 'chrome:' || u.protocol === 'about:') return false;
      if (host === 'accounts.google.com' || host.endsWith('.accounts.google.com')) return false;
      if (host === 'console.cloud.google.com' || host.endsWith('.console.cloud.google.com')) return false;
      if (host === 'support.google.com' && path.indexOf('/accounts') === 0) return false;
      if (host === 'docs.google.com' && path.indexOf('/spreadsheets/') !== -1) return false;
      return true;
    } catch (e) {
      return false;
    }
  }

  global.normalizeUrl = normalizeUrl;
  global.isContentUrl = isContentUrl;
})(typeof window !== 'undefined' ? window : self);
