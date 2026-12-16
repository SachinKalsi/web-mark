(function () {
  const Colors = window.WebMarkColors;
  const icon = window.WebMarkIcons.icon;
  const $ = id => document.getElementById(id);

  const picker = $('colorPicker');
  const meaning = $('colorMeaning');
  const spreadsheetInput = $('spreadsheetId');
  const spreadsheetError = $('spreadsheetError');
  const openSpreadsheet = $('openSpreadsheet');
  const highlightsSheetInput = $('highlightsSheetName');
  const notesSheetInput = $('notesSheetName');
  const sheetNameError = $('sheetNameError');

  function send(message) {
    return new Promise(resolve => {
      chrome.runtime.sendMessage(message, response => {
        void chrome.runtime.lastError;
        resolve(response || null);
      });
    });
  }

  function flashSaved(forId) {
    const tag = document.querySelector('.saved[data-for="' + forId + '"]');
    if (!tag) return;
    tag.textContent = 'Saved';
    tag.classList.add('show');
    clearTimeout(tag._t);
    tag._t = setTimeout(() => tag.classList.remove('show'), 1500);
  }

  function setPill(pill, text, kind) {
    pill.textContent = text;
    pill.classList.toggle('good', kind === 'good');
    pill.classList.toggle('warn', kind === 'warn');
  }

  // ---------- default colour ----------

  let currentColor = 'yellow';
  const buttons = [];
  Colors.list.forEach((c, i) => {
    if (i === 4) {
      const gap = document.createElement('span');
      gap.className = 'swatch-gap';
      picker.appendChild(gap);
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'swatch' + (c.darkCheck ? ' dark-check' : '');
    btn.dataset.color = c.id;
    btn.title = c.name + ' · ' + c.meaning;
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-label', c.name + ', ' + c.meaning);
    btn.style.setProperty('--sw', c.solid);
    btn.innerHTML = icon('check', 14);
    btn.addEventListener('click', () => choose(c.id));
    btn.addEventListener('keydown', e => {
      const delta = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!delta) return;
      e.preventDefault();
      const next = buttons[(i + delta + buttons.length) % buttons.length];
      next.focus();
      choose(next.dataset.color);
    });
    buttons.push(btn);
    picker.appendChild(btn);
  });

  function renderColor() {
    buttons.forEach(b => {
      const on = b.dataset.color === currentColor;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    });
    const c = Colors.get(currentColor);
    meaning.textContent = c.name + ' · ' + c.meaning;
  }

  function choose(id) {
    if (!Colors.isValid(id)) return;
    currentColor = id;
    renderColor();
    chrome.storage.local.set({ selectedColor: id });
  }

  // ---------- shortcut + file access ----------

  chrome.commands.getAll(commands => {
    const cmd = (commands || []).find(c => c.name === 'toggle-highlighting');
    const el = $('shortcut');
    el.textContent = '';
    if (cmd && cmd.shortcut) {
      // Chrome reports e.g. "⇧⌘L" on macOS and "Ctrl+Shift+L" elsewhere.
      const keys = cmd.shortcut.includes('+') ? cmd.shortcut.split('+') : Array.from(cmd.shortcut);
      keys.forEach(k => {
        const kbd = document.createElement('kbd');
        kbd.textContent = k;
        el.appendChild(kbd);
      });
    } else {
      el.textContent = 'Not set';
    }
  });
  $('changeShortcut').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));
  $('openDetails').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/?id=' + chrome.runtime.id }));

  // ---------- sites where highlighting is off ----------

  const Sites = window.WebMarkSites;
  const siteList = $('offSiteList');
  const addSiteInput = $('addSite');
  const addSiteError = $('addSiteError');
  const resetSites = $('resetSites');
  let offSites = [];

  function renderOffSites() {
    siteList.textContent = '';
    if (!offSites.length) {
      const li = document.createElement('li');
      li.className = 'site-empty';
      li.textContent = 'None. Selecting text highlights it on every site.';
      siteList.appendChild(li);
    }
    offSites.forEach((site, i) => {
      const li = document.createElement('li');
      li.className = 'site-chip';
      const name = document.createElement('span');
      name.textContent = site;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'chip-x';
      remove.innerHTML = icon('close', 13);
      remove.setAttribute('aria-label', 'Turn highlighting back on for ' + site);
      remove.title = 'Turn highlighting back on here';
      remove.addEventListener('click', () => {
        saveOffSites(offSites.filter(s => s !== site));
        // Keep keyboard focus in the list: the chip that took this one's place, else the input.
        const next = siteList.querySelectorAll('.chip-x')[Math.min(i, offSites.length - 1)];
        (next || addSiteInput).focus();
      });
      li.append(name, remove);
      siteList.appendChild(li);
    });
    const defaults = Sites.DEFAULT_OFF_SITES;
    resetSites.hidden = offSites.length === defaults.length && defaults.every(s => offSites.includes(s));
  }

  function saveOffSites(next) {
    offSites = next;
    renderOffSites();
    chrome.storage.local.set({ disabledSites: next });
  }

  $('addSiteForm').addEventListener('submit', e => {
    e.preventDefault();
    const raw = addSiteInput.value.trim();
    if (!raw) return;
    const site = Sites.siteFromInput(raw);
    if (!site) {
      showError(addSiteError, addSiteInput, 'That doesn’t look like a site. Enter one such as example.com, or paste a link to a page on it.');
      return;
    }
    const covered = Sites.offSiteFor(site, offSites);
    if (covered) {
      showError(addSiteError, addSiteInput, covered === site ? site + ' is already on the list.' : site + ' is already covered by ' + covered + '.');
      return;
    }
    showError(addSiteError, addSiteInput, '');
    addSiteInput.value = '';
    saveOffSites(offSites.concat(site));
  });
  addSiteInput.addEventListener('input', () => {
    if (!addSiteError.hidden) showError(addSiteError, addSiteInput, '');
  });
  resetSites.addEventListener('click', () => {
    saveOffSites(Sites.DEFAULT_OFF_SITES.slice());
    addSiteInput.focus();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.disabledSites) {
      // Changed elsewhere (e.g. the popup). Our own saves are already shown; re-rendering would drop focus.
      const next = Sites.offSitesFrom(changes.disabledSites.newValue);
      if (next.join('\n') === offSites.join('\n')) return;
      offSites = next;
      renderOffSites();
    }
  });

  chrome.extension.isAllowedFileSchemeAccess(allowed => {
    setPill($('fileAccessPill'), allowed ? 'Allowed' : 'Off', allowed ? 'good' : 'warn');
    $('fileAccessDesc').textContent = allowed
      ? 'Web Mark can highlight local HTML files (file://).'
      : 'To highlight local HTML files, turn on “Allow access to file URLs” in the extension’s details.';
    $('openDetails').hidden = allowed;
  });

  // ---------- Google Sheets ----------

  $('copyExtensionId').innerHTML = icon('copy', 15);
  $('extensionId').textContent = chrome.runtime.id;
  $('copyExtensionId').addEventListener('click', () => {
    navigator.clipboard.writeText(chrome.runtime.id).then(() => {
      const b = $('copyExtensionId');
      b.innerHTML = icon('check', 15);
      setTimeout(() => { b.innerHTML = icon('copy', 15); }, 1400);
    });
  });

  function relTime(iso) {
    const t = Date.parse(iso || '');
    if (!t) return '';
    return new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  }

  send({ action: 'getSyncStatus' }).then(info => {
    if (!info) return;
    const ready = info.configured;
    setPill($('syncPill'), ready ? 'Ready' : 'Not set up', ready ? 'good' : 'warn');
    $('setupSteps').hidden = ready;
    $('setupAside').hidden = ready;
    $('syncDesc').textContent = ready
      ? (info.lastSyncedAt ? 'Last synced ' + relTime(info.lastSyncedAt) + '. ' : 'Not synced yet. ') +
        'Sync copies every highlight and note into a spreadsheet you own; Import brings them back on another browser.'
      : 'Sync needs a Google OAuth client ID of your own. One-time setup, about five minutes:';
    const problem = $('syncProblem');
    if (!ready && info.configIssue && info.configIssue !== 'missing') {
      problem.textContent = '';
      const wrap = document.createElement('span');
      wrap.innerHTML = icon('alert', 15);
      const text = document.createElement('span');
      text.textContent = info.configError;
      problem.append(wrap.firstChild, text);
      problem.hidden = false;
      setPill($('syncPill'), 'Needs fixing', 'warn');
    }
    if (!ready && location.hash === '#sync') $('sync').scrollIntoView();
  });

  function extractSpreadsheetId(value) {
    const v = value.trim();
    const m = /\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/.exec(v);
    return m ? m[1] : v;
  }

  function renderSpreadsheetLink(id) {
    openSpreadsheet.hidden = !id;
    if (id) openSpreadsheet.href = 'https://docs.google.com/spreadsheets/d/' + encodeURIComponent(id) + '/edit';
  }

  function showError(el, input, message) {
    el.textContent = message || '';
    el.hidden = !message;
    if (input) input.setAttribute('aria-invalid', String(!!message));
  }

  spreadsheetInput.addEventListener('change', () => {
    const raw = spreadsheetInput.value;
    const id = extractSpreadsheetId(raw);
    if (!id) {
      showError(spreadsheetError, spreadsheetInput, '');
      chrome.storage.local.remove('sheetsSpreadsheetId');
      renderSpreadsheetLink('');
      flashSaved('spreadsheetId');
      return;
    }
    if (!/^[a-zA-Z0-9-_]{20,}$/.test(id)) {
      showError(spreadsheetError, spreadsheetInput, 'That doesn’t look like a spreadsheet link or ID. Copy the whole link from the address bar of your sheet.');
      return;
    }
    showError(spreadsheetError, spreadsheetInput, '');
    spreadsheetInput.value = id;
    chrome.storage.local.set({ sheetsSpreadsheetId: id });
    renderSpreadsheetLink(id);
    flashSaved('spreadsheetId');
  });

  function saveSheetNames(changed) {
    const h = highlightsSheetInput.value.trim() || 'Highlights';
    const n = notesSheetInput.value.trim() || 'PageNotes';
    if (h === n) {
      showError(sheetNameError, changed, 'The highlights and notes tabs need different names.');
      return;
    }
    showError(sheetNameError, highlightsSheetInput, '');
    notesSheetInput.setAttribute('aria-invalid', 'false');
    highlightsSheetInput.value = h;
    notesSheetInput.value = n;
    chrome.storage.local.set({ sheetsHighlightsName: h, sheetsNotesName: n });
    flashSaved(changed.id);
  }
  highlightsSheetInput.addEventListener('change', () => saveSheetNames(highlightsSheetInput));
  notesSheetInput.addEventListener('change', () => saveSheetNames(notesSheetInput));

  // ---------- data summary ----------

  function renderSummary(all) {
    let pages = 0;
    let highlights = 0;
    let notes = 0;
    const urls = new Set();
    Object.entries(all).forEach(([k, v]) => {
      if (!Array.isArray(v) || !v.length) return;
      if (k.startsWith('highlights_')) {
        highlights += v.length;
        urls.add(k.slice('highlights_'.length));
      } else if (k.startsWith('notes_')) {
        notes += 1;
        urls.add(k.slice('notes_'.length));
      }
    });
    pages = urls.size;
    const p = (n, one, many) => n + ' ' + (n === 1 ? one : many);
    $('dataSummary').textContent = pages
      ? p(pages, 'page', 'pages') + ', ' + p(highlights, 'highlight', 'highlights') + ' and ' + p(notes, 'note', 'notes') +
        ' are stored in this browser. Browse them from the Library tab in the toolbar popup.'
      : 'Nothing saved yet. Highlights and notes are stored in this browser and only leave it when you sync.';
  }

  // ---------- load ----------

  chrome.storage.local.get(null, all => {
    currentColor = Colors.isValid(all.selectedColor) ? all.selectedColor : 'yellow';
    renderColor();
    offSites = Sites.offSitesFrom(all.disabledSites);
    renderOffSites();
    spreadsheetInput.value = all.sheetsSpreadsheetId || '';
    renderSpreadsheetLink(all.sheetsSpreadsheetId || '');
    highlightsSheetInput.value = all.sheetsHighlightsName || 'Highlights';
    notesSheetInput.value = all.sheetsNotesName || 'PageNotes';
    renderSummary(all);
  });
})();
