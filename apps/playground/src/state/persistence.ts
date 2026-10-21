import type { WorkspaceData, WorkspaceStorage } from '@bango/engine/workspace';
import { get as idbGet, set as idbSet } from 'idb-keyval';
import type { Theme } from './types.js';

// v6: metamodels bring visualizations (a class diagram, a sensor diagram), and the data model has enumerations and inheritance, so the
// examples are not what an older saved workspace has
// v8: a metamodel has a level (`// @level n`): the models of the levels above 0 (a feature model) are what the final ones are made from
const STORAGE_KEY = 'bango-workspace-v8';
const THEME_KEY = 'bango-theme';

/** The workspace in the browser's IndexedDB. When storage is unavailable the playground still works, it just forgets. */
export class IdbStorage implements WorkspaceStorage {
  async load() {
    try { return await idbGet<Partial<WorkspaceData>>(STORAGE_KEY); } catch { return undefined; }
  }

  async save(data: WorkspaceData) {
    try { await idbSet(STORAGE_KEY, data); } catch { /* storage unavailable */ }
  }
}

export function loadTheme(): Theme {
  try { if (localStorage.getItem(THEME_KEY) === 'light') return 'light'; } catch { /* storage blocked */ }
  return 'dark';
}

export function saveTheme(theme: Theme): void {
  try { localStorage.setItem(THEME_KEY, theme); } catch { /* storage blocked */ }
}
