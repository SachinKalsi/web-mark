/**
 * The highlight palette, shared by the popup, options page, content script and background.
 * `solid` is the swatch colour; `mark` is the translucent highlighter colour used on text.
 */

(function (global) {
  const LIST = [
    { id: 'red', name: 'Red', meaning: 'Critical', group: 'primary', solid: 'rgb(244 67 54)', mark: 'rgb(244 67 54 / 0.42)', darkCheck: false },
    { id: 'yellow', name: 'Yellow', meaning: 'Core idea', group: 'primary', solid: 'rgb(255 235 59)', mark: 'rgb(255 235 59 / 0.6)', darkCheck: true },
    { id: 'green', name: 'Green', meaning: 'Key point', group: 'primary', solid: 'rgb(76 175 80)', mark: 'rgb(76 175 80 / 0.45)', darkCheck: true },
    { id: 'blue', name: 'Blue', meaning: 'Reference', group: 'primary', solid: 'rgb(33 150 243)', mark: 'rgb(33 150 243 / 0.38)', darkCheck: false },
    { id: 'orange', name: 'Orange', meaning: 'Category', group: 'secondary', solid: 'rgb(255 152 0)', mark: 'rgb(255 152 0 / 0.48)', darkCheck: true },
    { id: 'pink', name: 'Pink', meaning: 'Category', group: 'secondary', solid: 'rgb(233 30 99)', mark: 'rgb(233 30 99 / 0.36)', darkCheck: false },
    { id: 'purple', name: 'Purple', meaning: 'Category', group: 'secondary', solid: 'rgb(156 39 176)', mark: 'rgb(156 39 176 / 0.36)', darkCheck: false },
    { id: 'cyan', name: 'Cyan', meaning: 'Category', group: 'secondary', solid: 'rgb(0 188 212)', mark: 'rgb(0 188 212 / 0.4)', darkCheck: true }
  ];
  const BY_ID = {};
  LIST.forEach(c => { BY_ID[c.id] = c; });

  global.WebMarkColors = {
    list: LIST,
    ids: LIST.map(c => c.id),
    get(id) {
      return BY_ID[id] || BY_ID.yellow;
    },
    isValid(id) {
      return Object.prototype.hasOwnProperty.call(BY_ID, id);
    }
  };
})(typeof window !== 'undefined' ? window : self);
