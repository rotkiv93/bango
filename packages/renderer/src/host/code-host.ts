import type * as Monaco from 'monaco-editor/editor/editor.api';

let monaco: typeof Monaco | undefined;

/** The Monaco the page registered with `registerTextRenderer(monaco)`, if any: the code editors of the visualizations use it when it is there. */
export const codeHost = (): typeof Monaco | undefined => monaco;
export const setCodeHost = (api: typeof Monaco | undefined): void => { monaco = api; };
