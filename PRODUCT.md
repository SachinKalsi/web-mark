# Product

## Register

product

## Users

One person (the author) doing research reading in Chrome: long articles, documentation and local HTML files. The popup is opened briefly, between paragraphs, to pick a colour, glance at what has been marked, or jot a page note. Later they come back to find a passage they marked days ago, and occasionally back everything up to Google Sheets.

## Product Purpose

Web Mark lets you mark passages on any page in a small set of meaningful colours, keep one running note per page, and find those marks again. Highlights must survive reloads and re-render exactly where they were. Data lives in the browser and can be mirrored to a Google Sheet. Success is that the tool feels like reaching for a pencil. It never gets in the way of reading, never loses a mark, and the Library makes old marks easy to find.

## Brand Personality

Calm, bookish, precise. It's quiet like marginalia: neutral surfaces, with the highlight colours doing the talking. Copy is plain and specific. Errors say exactly what to do next.

## Anti-references

- Stacked grey cards with a bold uppercase label on every section (the current popup).
- Bootstrap-style full-width coloured button stacks competing for attention.
- Gamified, emoji-heavy "productivity" extensions.
- In-page UI that inherits the host page's styles and looks broken on some sites.

## Design Principles

1. **Reading comes first.** In-page UI is small, appears only on request, and gets out of the way immediately.
2. **Show the mark, not a label.** Render highlights as highlights (the actual colour on the actual text) wherever they appear.
3. **Never lose work.** Notes autosave, destructive actions can be undone or confirmed, and sync errors say what to fix.
4. **One vocabulary.** The popup, options page and in-page menu share the same swatches, buttons, icons and states.
5. **Explain the edges.** When something can't work (browser pages, file access off, sync not configured), say so where the user is looking.

## Accessibility & Inclusion

WCAG 2.2 AA contrast for all text and controls, full keyboard operation (radio-group swatches, tab list, visible focus), screen-reader labels for icon-only buttons and live regions for status messages, `prefers-reduced-motion` respected, and light and dark themes following the system. Colour is never the only signal: swatches carry names and the selected one shows a check.
