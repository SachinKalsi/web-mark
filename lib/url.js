/**
 * URL helpers shared by the background service worker, content script, popup and options page.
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

  // ---------- sites where selecting text doesn't highlight it ----------

  /**
   * Off by default: on search pages you select text to copy it or refine a query, not to keep it.
   * An entry covers its subdomains too, so "google.com" would also cover mail.google.com;
   * "www.google.com" is only Google's own site.
   */
  const DEFAULT_OFF_SITES = ['www.google.com', 'www.bing.com', 'duckduckgo.com'];

  /** The stored list, or the defaults when the user hasn't changed it yet. */
  function offSitesFrom(stored) {
    return Array.isArray(stored) ? stored.filter(s => typeof s === 'string' && s) : DEFAULT_OFF_SITES.slice();
  }

  /** A site the user typed or pasted (a host or any URL on it) → its host name, or '' if it isn't one. */
  function siteFromInput(value) {
    let s = String(value || '').trim().toLowerCase();
    if (!s) return '';
    if (!/^[a-z][a-z0-9+.-]*:\/\//.test(s)) s = 'http://' + s;
    try {
      const host = new URL(s).hostname.replace(/\.$/, '');
      if (!/^[a-z0-9.-]+$/.test(host) || host.startsWith('.') || host.includes('..')) return '';
      return host.includes('.') || host === 'localhost' ? host : '';
    } catch (e) {
      return '';
    }
  }

  /** The entry in `sites` that turns highlighting off for `host` (the host itself or a parent domain), or ''. */
  function offSiteFor(host, sites) {
    const h = String(host || '').toLowerCase().replace(/\.$/, '');
    if (!h) return '';
    return (sites || []).find(s => h === s || h.endsWith('.' + s)) || '';
  }

  /** Host of a web page URL, or '' for file:, browser and extension pages. */
  function siteOfUrl(url) {
    try {
      const u = new URL(url);
      return /^https?:$/.test(u.protocol) ? u.hostname.toLowerCase() : '';
    } catch (e) {
      return '';
    }
  }

  global.normalizeUrl = normalizeUrl;
  global.legacyPageKey = legacyPageKey;
  global.isContentUrl = isContentUrl;
  global.WebMarkSites = { DEFAULT_OFF_SITES, offSitesFrom, siteFromInput, offSiteFor, siteOfUrl };
})(typeof window !== 'undefined' ? window : self);
