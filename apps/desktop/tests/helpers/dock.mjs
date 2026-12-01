/**
 * An agent in the Danil Bots dock of the rail: its face (the first five), or its row in the inline list.
 * Without a face or a row, it opens the inline list so the next poll finds the row.
 */
export function dockEntry(doc, name) {
  const face = doc.querySelector(`[data-sidebar-bots] [data-dock-agent="${name}"]`);
  if (face) return face;
  const row = doc.querySelector(`[data-sidebar-bots] [data-dock-list-agent="${name}"]`);
  if (row) return row;
  doc.querySelector('[data-sidebar-bots] [data-dock-header] button[aria-expanded="false"]')?.click();
  return null;
}
