# Web Mark – Chrome Extension

Highlight text on any webpage in different colours and take page-level notes. Data is stored in the browser for fast access and can be synced to Google Sheets for backup and use on other devices.
<img width="1039" height="423" alt="image" src="https://github.com/user-attachments/assets/75cf69e0-8ed5-4682-bc66-32d7dd125ebb" />



## Features

- **Highlight text**: Select text on any webpage or local document (`file://`); it is highlighted with the currently chosen colour. Highlights persist when you revisit the page. This also works inside embedded frames, e.g. articles on Hugging Face Spaces (those highlights are stored under the frame's URL and listed with the page in the popup).
- **Primary & Secondary colour palettes**:
  - **Primary** (High priority & important): Red (critical / alerts), Yellow, Green, Blue.
  - **Secondary** (Accents & categories): Orange, Pink, Purple (Violet), Cyan.
- **Library**: The popup's **Library** tab lists every page you've highlighted or annotated, newest first. Search across titles, URLs, highlight text and notes; open a page, or delete its data (with Undo).
- **This page**: The popup lists the current page's highlights in reading order. Click one to scroll to it, or copy/remove it (with Undo).
- **Off on search sites**: Highlighting is off by default on Google, Bing and DuckDuckGo, where you usually select text to copy it or refine a search. Turn any site off or back on from the popup, or edit the list in Options. Highlights you already made on those sites still show.
- **Page-level notes**: One note per page in the popup. It saves automatically as you type.
- **Storage**: Data is stored in `chrome.storage.local` (browser) and can be synced to a Google Sheet (one spreadsheet per user, created on first sync).
- **Which page is which**: A page is its address including the `?query` (so `item?id=1` and `item?id=2` are different pages). Tracking parameters such as `utm_*`, `fbclid` and `gclid` are ignored, as is the `#hash`, and Google searches are grouped by the search terms. Highlights saved by older versions without the query move to the right page automatically the first time their text is found on it.

## Installation

1. Clone or download this folder.
2. Open Chrome and go to `chrome://extensions/`.
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select this folder (e.g. `web-mark` or your repo name).
5. To use Web Mark on local files (`file://`), click **Details** on Web Mark in `chrome://extensions/` and toggle ON **Allow access to file URLs**.

For **Sync to Google Sheets**, edit `manifest.json` and replace `YOUR_CLIENT_ID.apps.googleusercontent.com` with your Google OAuth Client ID (see Google Sheets setup below).

## Google Sheets setup (required for Sync / Import)

To use **Sync to Google Sheets** and **Import from Google Sheets**, you must configure OAuth.  
If you see **“Access blocked: chrome-extension has not completed the Google verification process”**, see the section **Avoid “Access blocked”** below.

1. Go to [Google Cloud Console](https://console.cloud.google.com/).
2. Create a new project or select an existing one.
3. Enable the **Google Sheets API**: APIs & Services → Library → search “Google Sheets API” → Enable.
4. Create OAuth credentials:
   - APIs & Services → Credentials → Create Credentials → **OAuth client ID**.
   - Application type: **Chrome app**.
   - Name it (e.g. “Web Mark”).
   - You will need your extension ID: go to `chrome://extensions/`, find Web Mark, and copy the **ID** (e.g. `abcdefghijklmnop`).
   - In the OAuth client creation screen, paste that ID under “Application ID” (or similar, depending on UI).
5. Copy the **Client ID** (looks like `123456789-xxx.apps.googleusercontent.com`).
6. Edit **`manifest.json`**: find `oauth2` → `client_id` and replace `YOUR_CLIENT_ID.apps.googleusercontent.com` with your full Client ID.  
   You don't need to remove it before committing: see **Keeping your client ID out of git** below.

After that, the first time you click **Sync to Google Sheets** in the popup, Chrome will ask you to sign in to Google and allow the extension to access spreadsheets. The extension will create a spreadsheet named “Web Mark” (or use an existing one if you set its ID in Options).

### Avoid “Access blocked: chrome-extension has not completed the Google verification process”

Google blocks unverified apps by default. For **personal use** (or a small number of users), you can run the app in **Testing** mode so only you (and up to 100 test users) can sign in without verification:

1. In [Google Cloud Console](https://console.cloud.google.com/), select your project.
2. Go to **APIs & Services** → **OAuth consent screen**.
3. Set **User type** to **External** (if not already), then click **Save**.
4. Under **Publishing status**, ensure it says **Testing**. If it says “In production”, click **Back to testing** (or change **Publishing status** to **Testing**). In Testing mode, only test users can use the app.
5. Scroll to **Test users**. Click **+ ADD USERS** and add the **Google account email(s)** that will use this extension (e.g. your Gmail). Click **Save**.
6. When you click **Sync to Google Sheets** in the extension, Google may still show “This app isn’t verified”. Click **Advanced** → **Go to Web Mark (unsafe)** to continue. This is safe for your own app and test users.

**Summary**: Keep the OAuth consent screen in **Testing** and add your email as a **Test user**. Then use “Advanced” → “Go to … (unsafe)” when Google shows the unverified-app warning.

### How to refer to your spreadsheet and sheet names

- **Spreadsheet ID**: In the spreadsheet URL, the ID is the long string between `/d/` and `/edit`:
  - URL: `https://docs.google.com/spreadsheets/d/1ABC...xyz/edit`
  - **Spreadsheet ID**: `1ABC...xyz` — paste this in the extension **Options** page in the **Google Spreadsheet ID** field (see **Options** section below for how to open Options).
- **Sheet names**: The extension uses two tabs inside the spreadsheet:
  - **Highlights** – one row per highlight (URL, highlightId, highlightedText, startXPath, startOffset, endXPath, endOffset, color, createdAt). Only highlights with captured text are synced; those without text are removed from storage on sync.
  - **PageNotes** – one row per page note (URL, noteId, content, createdAt).
- In **Options** you can set **Sheet name for highlights** and **Sheet name for notes** if your spreadsheet uses different tab names (e.g. “My Highlights”, “My Notes”). Leave them at the defaults if you use “Highlights” and “PageNotes”.

## Usage

- **Enable highlighting**: Use the switch at the top of the popup, or press **Cmd+Shift+L** (Mac) / **Ctrl+Shift+L** (Windows/Linux). The popup shows the current shortcut next to the tabs; click it to change it (Chrome may leave it unassigned if another extension already uses that key). A short toast on the page confirms each toggle. When it's on, the extension icon shows a green **ON** badge (hidden on sites where highlighting is off).
- **Highlight**: With highlighting enabled, select text on a page; it is highlighted with the default colour. Change the colour in the popup before selecting if you want a different colour. Clicking text that's already selected or highlighted doesn't highlight it again.
- **Turn a site off**: In the popup, click **Turn off for this site** under the page address; on a site that's off, the popup says so and offers **Turn on here**. The list (default: www.google.com, www.bing.com, duckduckgo.com) is in Options; an entry covers its subdomains, so `google.com` would also cover mail.google.com. An embedded frame follows the page it's shown on.
- **Recolour, copy or remove a highlight**: Right‑click the highlighted text to open a small toolbar: pick a colour, copy the text, or remove it (an **Undo** toast appears). Run **Sync** afterwards so the sheet matches.
- **Notes**: Click the extension icon and type in **Note**. It saves automatically.
- **Sync**: Click **Sync** in the popup footer to upload all local highlights and notes. Until an OAuth client ID is configured, the footer shows **Set up**, which opens the setup steps in Options (including the extension ID you need). Only “content” URLs are synced; the following are excluded: sign‑in pages (e.g. accounts.google.com), Google Cloud Console, and Google Sheets pages (docs.google.com/spreadsheets/…). Click **Import from Google Sheets** to replace local data with the sheet (e.g. on a new device).

## Options (where to set Google Spreadsheet ID, sheet names, default colour)

**Where to open Options:** In Chrome, find the **Web Mark** icon in the toolbar (top right, next to the address bar). **Right‑click** the icon and choose **Options** from the menu. A new tab opens with the extension’s settings.

If you don’t see the icon, click the **puzzle piece** (Extensions) in the toolbar and pin **Web Mark** so its icon appears.

The Options page also shows the keyboard shortcut, whether local-file access is on, and the step-by-step Google Sheets setup with your extension ID. On the Options page you can set:

- **Default highlight colour** – colour used when you highlight text.
- **Sites where highlighting is off** – add a site (or paste a link to any page on it), remove one, or restore the default list.
- **Spreadsheet** – paste the spreadsheet link or ID to use that file for Sync/Import (missing tabs are created). Leave blank to let the extension create a new spreadsheet on first sync.
- **Sheet name for highlights** / **Sheet name for notes** – tab names inside the spreadsheet (defaults: “Highlights” and “PageNotes”).

## Where to set things

| What you're setting | Where | What to do |
|---------------------|--------|------------|
| Google OAuth Client ID (for Sync/Import) | **`manifest.json`** | Edit `oauth2` → `client_id`; replace the placeholder with your Client ID. A git filter keeps it out of commits (see below). |
| Spreadsheet ID, sheet names, default colour | Extension **Options** (right‑click icon → Options) | Use the Options page; no file edit needed. |

## Keeping your client ID out of git

`manifest.json` holds your real OAuth client ID locally, while commits get the placeholder. A git clean/smudge filter does the swap. Set it up once per clone, from the repo folder:

```sh
cp scripts/git-oauth-filter.sh .git/oauth-filter.sh   # inside .git so checking out old commits can't remove it
git config filter.oauth-client-id.clean  'sh .git/oauth-filter.sh clean'
git config filter.oauth-client-id.smudge 'sh .git/oauth-filter.sh smudge'
git config webmark.oauthClientId 'YOUR-REAL-ID.apps.googleusercontent.com'
```

After that, edit `manifest.json` normally. `git add` stores the placeholder, and `git checkout` / `git pull` put your ID back. The ID itself lives only in `.git/config`, which is never pushed. (A Chrome Extension client ID only works for the extension ID it was created for, so it isn't a password, but keeping it out of a public repo is tidy.)

## File structure

- `manifest.json` – Extension manifest. Edit `client_id` for Google Sheets; the git filter commits the placeholder instead.
- `scripts/git-oauth-filter.sh` + `.gitattributes` – Git filter that swaps your client ID for the placeholder on commit and back on checkout.
- `background.js` – Service worker: storage, messaging, Google Sheets sync/import.
- `content.js` / `content.css` – Content script: selection → highlight, restore on load, right-click toolbar (rendered in a shadow root so page CSS can't affect it).
- `popup/` – Popup UI (This page / Library tabs, colour picker, autosaving note, sync footer).
- `options/` – Options page (default colour, shortcut, file access, Google Sheets setup).
- `ui/base.css` – Shared design tokens and components for the popup and options page.
- `lib/xpath.js` – Saves and restores highlight positions (element path + character offsets, verified against the saved text).
- `lib/url.js` – URL normalisation shared by every part of the extension.
- `lib/colors.js` / `lib/icons.js` – The highlight palette and icon set, shared by every surface.
- `lib/storage.js` – Storage helpers (used by background).
- `PRODUCT.md` – Design brief: who the extension is for and the principles behind the UI.
- `icons/` – Extension icons (replace with your own if desired).
