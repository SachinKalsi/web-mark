/**
 * URL helpers shared by the background service worker, content script and popup.
 * Keep them in this one file so the storage keys computed in each context always agree.
 */

(function (global) {
  // Query parameters that only track how you arrived; they never change what the page shows.
  const TRACKING_PARAM = /^(utm_[a-z_]+|fbclid|gclid|dclid|gbraid|wbraid|msclkid|yclid|igshid|mc_cid|mc_eid|_ga|_gl|_hsenc|_hsmi|mkt_tok|ref_src|ref_url|spm|si)$/i;

  function isGoogleSearch(u) {
    return /(^|\.)google\.[a-z.]{2,}$/i.test(u.hostname) && u.pathname === '/search';
  }

  /** Meaningful part of the query string, with parameters sorted so the key is stable. */
  function cleanQuery(u) {
    let params = [];
    u.searchParams.forEach((value, key) => {
      if (!TRACKING_PARAM.test(key)) params.push([key, value]);
    });
    // Google adds per-visit parameters (ei, ved, sca_esv…); the search itself is q (+ tbm for the tab).
    if (isGoogleSearch(u)) params = params.filter(([key]) => key === 'q' || key === 'tbm');
    if (params.length === 0) return '';
    params.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return '?' + new URLSearchParams(params).toString();
  }

  /**
   * Storage key for a page: origin + path + meaningful query string (hash ignored).
   * example.com/item?id=1 and ?id=2 are different pages; tracking parameters are dropped.
   */
  function normalizeUrl(url) {
    try {
      const u = new URL(url);
      if (u.protocol === 'file:') {
        return 'file://' + u.pathname;
      }
      const base = u.origin && u.origin !== 'null' ? u.origin + u.pathname : u.protocol + '//' + u.pathname;
      return base + cleanQuery(u);
    } catch (e) {
      return url;
    }
  }

  /**
   * The key used by versions before query strings were included (origin + path only).
   * Highlights saved under it are moved to the right page when their text is found there.
   */
  function legacyPageKey(url) {
    try {
      const u = new URL(url);
      if (u.protocol === 'file:') return 'file://' + u.pathname;
      if (u.origin && u.origin !== 'null') return u.origin + u.pathname;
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
  global.legacyPageKey = legacyPageKey;
  global.isContentUrl = isContentUrl;
})(typeof window !== 'undefined' ? window : self);
