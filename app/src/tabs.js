// Open score tabs (app.js): which tab already holds a file, and which one takes over when a tab closes.

// Same file: same path when both know one, else same name and size (browser files have no path).
export const sameFile = (a, b) => (a.path && b.path ? a.path === b.path : a.name === b.name && a.size === b.size);

// The tab showing this file; a preset matches only the tab it is open in. Media-only tabs (loaded null) show none.
export const findTab = (tabs, file, presetId = null) => tabs.find((t) => t.loaded && sameFile(t.loaded, file) && (presetId == null || t.presetId === presetId));

// The tab shown after `tab` closes: the one to its right, else to its left.
export function neighbour(tabs, tab) {
  const i = tabs.indexOf(tab);
  return tabs[i + 1] ?? tabs[i - 1] ?? null;
}
