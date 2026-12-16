/**
 * Saving and restoring highlight positions (runs in the content script).
 *
 * A highlight is stored as { startXPath, startOffset, endXPath, endOffset, text }:
 *  - startXPath / endXPath: path to the nearest ELEMENT containing each end of the range,
 *    e.g. /html[1]/body[1]/div[2]/p[3]. Highlight <span>s are ignored when computing it.
 *  - startOffset / endOffset: CHARACTER offsets into that element's text.
 *
 * Because highlight spans only ever wrap text, ignoring them makes these anchors identical
 * whether or not other highlights are currently on the page. Highlights can therefore be
 * restored in any order, and removing one never invalidates the others.
 *
 * Older versions stored text-node XPaths (".../p[1]/text()[2]") computed on a page that
 * already contained earlier highlights. Those are still read, and every anchor is checked
 * against the saved text; if it doesn't match, the saved text is searched for instead.
 */

(function (global) {
  const HIGHLIGHT_CLASS = 'wh-highlight';
  const SKIP_PARENTS = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TEXTAREA|SELECT|OPTION|TITLE)$/;

  function isHighlightEl(node) {
    return !!(node && node.nodeType === 1 && node.classList && node.classList.contains(HIGHLIGHT_CLASS));
  }

  function normalizeSpace(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
  }

  /**
   * The readable text inside a range: like range.toString(), but without the contents of
   * <style>, <script> and similar elements (which would otherwise end up in saved highlights).
   */
  function rangeText(range) {
    const root = range.commonAncestorContainer;
    const skip = n => !!(n.parentNode && SKIP_PARENTS.test(n.parentNode.nodeName));
    if (root.nodeType === 3) return skip(root) ? '' : root.data.slice(range.startOffset, range.endOffset);
    const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let out = '';
    let n;
    while ((n = walker.nextNode())) {
      if (skip(n) || !range.intersectsNode(n)) continue;
      const start = n === range.startContainer ? range.startOffset : 0;
      const end = n === range.endContainer ? range.endOffset : n.data.length;
      if (end > start) out += n.data.slice(start, end);
    }
    return out;
  }

  // ---------- element paths that ignore highlight spans ----------

  function elementPath(el, root) {
    const parts = [];
    let n = el;
    while (n && n !== root) {
      if (n.nodeType !== 1 || isHighlightEl(n)) return null;
      const name = n.localName;
      let idx = 1;
      for (let s = n.previousElementSibling; s; s = s.previousElementSibling) {
        if (s.localName === name && !isHighlightEl(s)) idx++;
      }
      parts.push(name + '[' + idx + ']');
      n = n.parentNode;
    }
    if (n !== root) return null;
    parts.push(root.localName + '[1]');
    return '/' + parts.reverse().join('/');
  }

  function parseStep(step) {
    const m = /^([^[\]()]+)\[(\d+)\]$/.exec(step);
    return m ? { name: m[1], index: parseInt(m[2], 10) } : null;
  }

  function resolveElementPath(doc, path) {
    if (!path || path.charAt(0) !== '/') return null;
    const steps = path.slice(1).split('/');
    const root = doc.documentElement;
    const first = parseStep(steps[0]);
    if (!root || !first || first.name !== root.localName) return null;
    let cur = root;
    for (let i = 1; i < steps.length; i++) {
      const st = parseStep(steps[i]);
      if (!st) return null;
      let count = 0;
      let found = null;
      for (let c = cur.firstElementChild; c; c = c.nextElementSibling) {
        if (c.localName === st.name && !isHighlightEl(c) && ++count === st.index) {
          found = c;
          break;
        }
      }
      if (!found) return null;
      cur = found;
    }
    return cur;
  }

  /** Paths written by older versions point at text nodes: ".../text()[2]". */
  function isLegacyPath(path) {
    return typeof path === 'string' && /\)\[\d+\]$/.test(path);
  }

  // ---------- character offsets within an element ----------

  function anchorElement(node) {
    let n = node && node.nodeType === 1 ? node : node && node.parentNode;
    while (n && isHighlightEl(n)) n = n.parentNode;
    return n && n.nodeType === 1 ? n : null;
  }

  function charOffsetWithin(el, node, offset) {
    const r = el.ownerDocument.createRange();
    r.setStart(el, 0);
    r.setEnd(node, offset);
    return r.toString().length;
  }

  /** (text node, offset) for a character offset inside `el`. */
  function positionAt(el, charOffset, isEnd) {
    const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let seen = 0;
    let last = null;
    let node;
    while ((node = walker.nextNode())) {
      const len = node.data.length;
      if (isEnd ? charOffset <= seen + len : charOffset < seen + len) {
        return { node, offset: charOffset - seen };
      }
      seen += len;
      last = node;
    }
    if (last && charOffset === seen) return { node: last, offset: last.data.length };
    return null;
  }

  // ---------- serialize / restore ----------

  function serializeRange(range) {
    if (!range) return null;
    const doc = range.startContainer.ownerDocument || range.startContainer;
    const root = doc.documentElement;
    const startEl = anchorElement(range.startContainer);
    const endEl = anchorElement(range.endContainer);
    if (!startEl || !endEl) return null;
    const startXPath = elementPath(startEl, root);
    const endXPath = elementPath(endEl, root);
    if (!startXPath || !endXPath) return null;
    return {
      startXPath,
      startOffset: charOffsetWithin(startEl, range.startContainer, range.startOffset),
      endXPath,
      endOffset: charOffsetWithin(endEl, range.endContainer, range.endOffset)
    };
  }

  function makeRange(doc, sNode, sOffset, eNode, eOffset) {
    try {
      const range = doc.createRange();
      range.setStart(sNode, sOffset);
      range.setEnd(eNode, eOffset);
      return range.collapsed ? null : range;
    } catch (e) {
      return null;
    }
  }

  function rangeFromAnchor(doc, h) {
    const startEl = resolveElementPath(doc, h.startXPath);
    const endEl = resolveElementPath(doc, h.endXPath);
    if (!startEl || !endEl) return null;
    const s = positionAt(startEl, Number(h.startOffset) || 0, false);
    const e = positionAt(endEl, Number(h.endOffset) || 0, true);
    if (!s || !e) return null;
    return makeRange(doc, s.node, s.offset, e.node, e.offset);
  }

  function getNodeFromXPath(doc, xpathStr) {
    if (!doc || !xpathStr) return null;
    try {
      return doc.evaluate(xpathStr, doc, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
    } catch (e) {
      return null;
    }
  }

  function clampOffset(node, offset) {
    const max = node.nodeType === 3 ? node.data.length : node.childNodes.length;
    return Math.max(0, Math.min(Number(offset) || 0, max));
  }

  function rangeFromLegacyPaths(doc, h) {
    const startNode = getNodeFromXPath(doc, h.startXPath);
    const endNode = getNodeFromXPath(doc, h.endXPath);
    if (!startNode || !endNode) return null;
    return makeRange(doc, startNode, clampOffset(startNode, h.startOffset), endNode, clampOffset(endNode, h.endOffset));
  }

  /** Find `quote` (whitespace-insensitive) inside `root`. */
  function findQuote(doc, root, quote) {
    const target = normalizeSpace(quote);
    if (!target || !root) return null;
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        return n.parentNode && SKIP_PARENTS.test(n.parentNode.nodeName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      }
    });
    // Build a whitespace-collapsed copy of the text, remembering where each character came from.
    const chars = [];
    const map = [];
    let prevSpace = true;
    let node;
    while ((node = walker.nextNode())) {
      const data = node.data;
      for (let i = 0; i < data.length; i++) {
        const ch = data.charAt(i);
        if (/\s/.test(ch)) {
          if (prevSpace) continue;
          chars.push(' ');
          prevSpace = true;
        } else {
          chars.push(ch);
          prevSpace = false;
        }
        map.push({ node, offset: i });
      }
    }
    const text = chars.join('');
    const idx = text.indexOf(target);
    if (idx < 0) return null;
    const unique = text.indexOf(target, idx + 1) < 0;
    const start = map[idx];
    const end = map[idx + target.length - 1];
    const range = makeRange(doc, start.node, start.offset, end.node, end.offset + 1);
    return range ? { range, unique } : null;
  }

  /**
   * Locate a stored highlight in the current page.
   * Returns { range, reanchor } or null. `reanchor` is true when the stored anchor was
   * outdated and the highlight was found another way, so it's worth saving a fresh anchor.
   */
  function locate(doc, h) {
    const quote = normalizeSpace(h.text);
    const legacy = isLegacyPath(h.startXPath) || isLegacyPath(h.endXPath);
    const range = legacy ? rangeFromLegacyPaths(doc, h) : rangeFromAnchor(doc, h);
    // range.toString() keeps highlights saved by older versions (which included <style> text) working.
    if (range && (!quote || normalizeSpace(rangeText(range)) === quote || normalizeSpace(range.toString()) === quote)) {
      return { range, reanchor: legacy };
    }
    if (!quote) return null;
    // Anchor missing or pointing at different text: search for the saved text,
    // preferring the element the highlight used to start in.
    const hint = legacy ? null : resolveElementPath(doc, h.startXPath);
    const found = (hint && findQuote(doc, hint, quote)) || findQuote(doc, doc.body || doc.documentElement, quote);
    if (!found) return null;
    return { range: found.range, reanchor: found.unique };
  }

  global.WebsiteHighlighterXPath = {
    serializeRange,
    locate,
    rangeText,
    isHighlightEl,
    normalizeSpace,
    SKIP_PARENTS
  };
})(typeof window !== 'undefined' ? window : self);
