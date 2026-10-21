import type { ViewInfo } from '../visualizations/types.js';

/**
 * Which of a metamodel's views a host offers: the ids in the order they are shown (`['viz:uvl', 'viz:xml']`), or everything but some
 * (`{ exclude: ['ast'] }`), or a list to start from with some taken out (`{ include, exclude }`). Every view is offered by default.
 */
export type ViewSelection = string[] | { include?: string[]; exclude?: string[] };

/** What a host asks for, by metamodel (`'*'` is for the metamodels that are not named), or from a function of the metamodel. */
export type ViewSelections = Record<string, ViewSelection> | ((metamodel: string) => ViewSelection | undefined);

export function selectionFor(selections: ViewSelections | undefined, metamodel: string): ViewSelection | undefined {
  if (!selections) return undefined;
  return typeof selections === 'function' ? selections(metamodel) : selections[metamodel] ?? selections['*'];
}

/** The views left after the selection, in the order it asks for (the rest of them in their own order). Views it names that do not exist are ignored. */
export function applySelection(views: ViewInfo[], selection: ViewSelection | undefined): ViewInfo[] {
  if (!selection) return views;
  const { include, exclude = [] } = Array.isArray(selection) ? { include: selection, exclude: [] as string[] } : selection;
  const kept = views.filter(v => !exclude.includes(v.id));
  if (!include) return kept;
  const byId = new Map(kept.map(v => [v.id, v]));
  return include.flatMap(id => (byId.has(id) ? [byId.get(id)!] : []));
}
