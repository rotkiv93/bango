/**
 * Default look of the built-in renderers (dark). Everything is driven by CSS variables read from any ancestor:
 * --bango-bg, -panel, -fg, -line, -input, -accent, -err, -warn, -ok, -key, -val, -num, -lit, -tint.
 * A page themes them by setting the variables, e.g. `.my-app { --bango-bg: white; --bango-fg: #222 }`.
 */
export const CSS = `
.bango-view { position: relative; box-sizing: border-box; width: 100%; height: 100%; overflow: auto; background: var(--bango-bg, #1e1e1e); color: var(--bango-fg, #d4d4d4);
  font: 13px/1.4 system-ui, sans-serif; }
.bango-view * { box-sizing: border-box; }
.bango-view-text { overflow: hidden; }
.bango-empty { padding: 16px; opacity: .7; }
.bango-pad { padding: 8px 12px; }
.bango-view button { cursor: pointer; background: var(--bango-input, #3c3c3c); color: inherit; border: 1px solid var(--bango-line, #3c3c3c); border-radius: 3px; padding: 1px 8px; font: inherit; }
.bango-view button.bango-on { border-color: var(--bango-accent, #3794ff); }
.bango-view button.bango-link { background: none; border: 0; color: var(--bango-accent, #3794ff); padding: 0 4px; }
.bango-view button.bango-x { background: none; border: 0; color: var(--bango-err, #f48771); }

/* form */
.bango-form-error { color: var(--bango-err, #f48771); margin-bottom: 8px; }
.bango-node { border: 1px solid var(--bango-line, #3c3c3c); border-radius: 4px; margin: 6px 0; padding: 6px 10px; }
.bango-node.bango-depth1 { background: var(--bango-tint, #ffffff0a); }
.bango-node.bango-depth2 { background: var(--bango-tint, #ffffff14); }
.bango-node legend { padding: 0 6px; }
.bango-field { display: flex; gap: 8px; align-items: flex-start; padding: 2px 0; }
.bango-field > label { width: 120px; flex: none; opacity: .8; padding-top: 3px; }
.bango-values, .bango-children { flex: 1; display: flex; flex-direction: column; gap: 3px; align-items: flex-start; }
.bango-children { width: 100%; align-items: stretch; }
.bango-item { display: flex; gap: 4px; }
.bango-field input[type=text], .bango-field input[type=number], .bango-field select { background: var(--bango-input, #3c3c3c); color: inherit; border: 1px solid var(--bango-line, #555); padding: 2px 6px; border-radius: 3px; min-width: 180px; }
.bango-field .bango-invalid { border-color: var(--bango-err, #f48771); color: var(--bango-err, #f48771); }
.bango-add { display: flex; gap: 4px; flex-wrap: wrap; }

/* ast */
.bango-ast-toolbar { display: flex; gap: 4px; margin-bottom: 6px; }
.bango-ast-toolbar .bango-on { background: color-mix(in srgb, var(--bango-accent, #3794ff) 28%, transparent); }
.bango-ast-filename { font-weight: 600; margin: 8px 0 2px; color: var(--bango-key, #9cdcfe); }
.bango-ast-node > summary { cursor: pointer; padding: 1px 0; }
.bango-ast-body { margin-left: 14px; padding-left: 8px; border-left: 1px solid var(--bango-line, #3c3c3c); font-family: ui-monospace, monospace; font-size: 12px; }
.bango-key { color: var(--bango-key, #9cdcfe); }
.bango-val { color: var(--bango-val, #ce9178); }
.bango-dim { opacity: .55; }
.bango-ref.bango-unresolved { color: var(--bango-err, #f48771); }
.bango-json { margin: 0; font: 12px/1.5 ui-monospace, monospace; white-space: pre-wrap; }
.bango-json-toolbar { display: flex; gap: 8px; align-items: center; margin-bottom: 8px; position: sticky; top: 0; background: var(--bango-bg, #1e1e1e); padding: 2px 0; }
.bango-json-toolbar select { background: var(--bango-input, #3c3c3c); color: inherit; border: 1px solid var(--bango-line, #3c3c3c); border-radius: 3px; padding: 1px 4px; }
.bango-spacer { flex: 1; }
.bango-flag { display: inline-flex; align-items: center; gap: 2px; cursor: pointer; }
.bango-j-key { color: var(--bango-key, #9cdcfe); }
.bango-j-str { color: var(--bango-val, #ce9178); }
.bango-j-num { color: var(--bango-num, #b5cea8); }
.bango-j-lit { color: var(--bango-lit, #569cd6); }

/* diagram */
.bango-diagram { position: absolute; inset: 0; overflow: hidden; }
.bango-text-host { position: absolute; inset: 0; }
.bango-diagram svg { width: 100%; height: 100%; display: block; cursor: grab; }
.bango-diagram svg.bango-panning { cursor: grabbing; }
.bango-dnode { cursor: pointer; }
.bango-dnode text { fill: var(--bango-fg, #d4d4d4); font-size: 11px; pointer-events: none; }
.bango-dedge { fill: none; stroke-width: 1.5; }
.bango-dedge.bango-ref { stroke-dasharray: 5 4; }
.bango-legend { position: absolute; left: 8px; bottom: 8px; display: flex; gap: 12px; font-size: 11px; background: var(--bango-panel, #252526); padding: 4px 8px; border-radius: 4px; }

/* visualizations: a canvas of nodes, and the inspector at its side */
.bango-view-viz { display: flex; overflow: hidden; }
.bango-viz-main { position: relative; flex: 1; min-width: 0; }
.bango-inspector { position: relative; display: flex; flex-direction: column; flex: 0 0 auto; width: 35%; min-width: 22em; max-width: 75%; border-left: 1px solid var(--bango-line, #3c3c3c); background: var(--bango-panel, #252526); }
.bango-inspector-wide { width: 60%; }
.bango-inspector-bar { display: flex; align-items: center; gap: .25em; padding: .4em .6em; border-bottom: 1px solid var(--bango-line, #3c3c3c); }
.bango-inspector-title { flex: 1; font-weight: 600; }
.bango-inspector-btn { background: none; border: 0; border-radius: .3em; padding: .2em .5em; color: inherit; cursor: pointer; opacity: .75; font: inherit; }
.bango-inspector-btn:hover { opacity: 1; background: var(--bango-input, #3c3c3c); }
.bango-inspector-body { flex: 1; min-height: 0; overflow: auto; padding: .25em; font-size: 1.1em; }
.bango-inspector-grip { position: absolute; top: 0; bottom: 0; left: -.25em; width: .5em; cursor: col-resize; z-index: 2; }
.bango-inspector-grip:hover { background: var(--bango-accent, #3794ff); opacity: .4; }
.bango-canvas { position: absolute; inset: 0; overflow: hidden; outline: none; }
.bango-canvas > svg { width: 100%; height: 100%; display: block; cursor: grab; }
.bango-canvas > svg.bango-panning { cursor: grabbing; }
.bango-canvas { color: var(--bango-fg, #d4d4d4); }
.bango-cnode { cursor: move; }
.bango-cnode text { fill: var(--bango-fg, #d4d4d4); font-size: 11px; pointer-events: none; }
.bango-selframe { fill: none; stroke: var(--bango-accent, #3794ff); stroke-width: 2; display: none; pointer-events: none; }
.bango-selected .bango-selframe { display: block; }
.bango-toggle { cursor: pointer; }
.bango-toggle rect { fill: var(--bango-panel, #252526); stroke: var(--bango-line, #555); }
.bango-toggle text { fill: var(--bango-fg, #d4d4d4); font-size: 10px; pointer-events: none; }
.bango-toggle:hover rect { stroke: var(--bango-accent, #3794ff); }
.bango-toggle.bango-closed rect { fill: var(--bango-accent, #3794ff); stroke: var(--bango-accent, #3794ff); }
.bango-toggle.bango-closed text { fill: #fff; }
.bango-found .bango-selframe { stroke: var(--bango-warn, #e5a50a); stroke-width: 2; fill: none; opacity: 1; }
.bango-lod-mid .bango-clabel { display: none; }
.bango-readonly .bango-cnode { cursor: default; }
.bango-readonly .bango-handle { display: none; }
.bango-minimap { position: absolute; right: 8px; bottom: 8px; width: 160px; height: 110px; background: var(--bango-panel, #252526); border: 1px solid var(--bango-line, #3c3c3c); border-radius: 4px; opacity: .92; cursor: pointer; }
.bango-minimap-node { fill: var(--bango-muted, #8a94a6); opacity: .7; }
.bango-minimap-found { fill: var(--bango-warn, #e5a50a); opacity: 1; }
.bango-minimap-view { fill: var(--bango-accent, #3794ff); fill-opacity: .12; stroke: var(--bango-accent, #3794ff); stroke-width: 1; }
.bango-handle { fill: var(--bango-accent, #3794ff); opacity: 0; cursor: crosshair; }
.bango-cnode:hover .bango-handle, .bango-selected .bango-handle { opacity: .85; }
.bango-rubber { stroke: var(--bango-accent, #3794ff); stroke-width: 2; stroke-dasharray: 4 3; pointer-events: none; }
.bango-clabel { font-size: 10px; pointer-events: none; paint-order: stroke; stroke: var(--bango-bg, #1e1e1e); stroke-width: 3px; stroke-linejoin: round; }
.bango-ctoolbar { position: absolute; top: 8px; left: 8px; display: flex; gap: 4px; flex-wrap: wrap; align-items: center; background: var(--bango-panel, #252526); padding: 4px; border-radius: 4px; border: 1px solid var(--bango-line, #3c3c3c); }
.bango-ctoolbar:empty { display: none; }
.bango-ctoolbar input { background: var(--bango-input, #3c3c3c); color: inherit; border: 1px solid var(--bango-line, #555); border-radius: 3px; padding: 1px 6px; font: inherit; width: 140px; }
.bango-ctoolbar .bango-spacer { width: 8px; }
.bango-cmessage { position: absolute; left: 8px; bottom: 8px; max-width: 70%; padding: 4px 8px; border-radius: 4px; background: var(--bango-panel, #252526); border: 1px solid var(--bango-err, #f48771); color: var(--bango-err, #f48771); font-size: 12px; }
`;

const STYLE_ID = 'bango-renderer-styles';

/** Adds the default styles once per document. */
export function injectStyles(doc: Document = document) {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  doc.head.appendChild(style);
}
