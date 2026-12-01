import type { EngineApi, PathStep, Range0 } from '@bango/core';
import { clear, h } from '../dom/dom.js';
import { FormRenderer } from '../views/form/form-renderer.js';
import { MemoryLayoutStore, VISUALIZATION_PREFIX, VisualizationStore, kit, loadVisualizations, visualizationViews } from '../visualizations/store.js';
import type { LayoutStore, ViewInfo, Visualization, VisualizationState } from '../visualizations/types.js';
import { getRenderer, registeredViews } from './registry.js';
import { applySelection, selectionFor, type ViewSelections } from './view-selection.js';
import { injectStyles } from '../dom/styles.js';
import type { InstanceRenderer, ViewKind } from './types.js';

export interface ModelRendererOptions {
  /**
   * A view asks to show a source position (a diagram node was clicked, say). By default the same
   * metamodel switches to its text view; pass this to handle it yourself, e.g. to open another tab.
   */
  onReveal?(metamodel: string, range: Range0): void;
  /** skip adding the default stylesheet (you bring your own CSS) */
  noStyles?: boolean;
  /** the visualizations the metamodels bring (`<name>.visualizations.js`); each is offered as a view named `viz:<id>` */
  visualizations?: VisualizationStore;
  /** where the visualizations keep the positions of their nodes; in memory by default (lost with the page) */
  layouts?: LayoutStore;
  /** a visualization has a panel at its side that edits the node you select (default true) */
  inspector?: boolean;
  /**
   * Which views each metamodel is offered in, and in what order: `{ featuremodel: ['viz:uvl', 'viz:xml'] }`, or `{ '*': { exclude: ['ast'] } }`.
   * Every view is offered by default. A host that wants a metamodel configured in one format only says so here.
   */
  views?: ViewSelections;
  /** The names the tabs show, by view id (`{ 'viz:uvl': 'UVL text' }`), for every metamodel or from a function of the metamodel. Not named: its own label. */
  labels?: Record<string, string> | ((metamodel: string) => Record<string, string> | undefined);
  /** The view a metamodel opens on when `mount` is not told (`{ featuremodel: 'viz:uvl' }`). Ignored when the host's selection leaves it out. */
  defaultViews?: Record<string, string>;
  /** The model is not edited from here: visualizations hide what edits (`ctx.readOnly`). Can change later with `setReadOnly`. */
  readOnly?: boolean;
}

/** What `ModelRenderer.configure` can change once it is mounted. */
export type ModelRendererConfig = Pick<ModelRendererOptions, 'views' | 'labels' | 'defaultViews'>;

const BUILTIN_LABELS: Record<string, string> = {
  text: 'Text', form: 'Form', diagram: 'Diagram', ast: 'AST', 'project-ast': 'Project AST', json: 'JSON', 'project-json': 'Project JSON'
};

/**
 * Shows one metamodel's instance in an element and keeps it in sync with the engine.
 * Switch between views (`text`, `form`, `diagram`, `ast`, ... and the visualizations of the metamodel) without losing the instance.
 *
 *   const view = new ModelRenderer(engine, { visualizations });
 *   await view.mount(el, 'datamodel', 'form');
 *   await view.setView('viz:class-diagram');
 */
export class ModelRenderer {
  private el?: HTMLElement;
  private container?: HTMLElement;
  private renderer?: InstanceRenderer;
  private inspector?: { form: FormRenderer; panel: HTMLElement };
  private _view: ViewKind = 'text';
  private _metamodel = '';
  private unsubscribe?: () => void;
  private disposed = false;
  private token = 0;
  private refreshSeq = 0;
  private readonly layouts: LayoutStore;

  constructor(private engine: EngineApi, private options: ModelRendererOptions = {}) {
    this.layouts = options.layouts ?? new MemoryLayoutStore();
  }

  get view(): ViewKind { return this._view; }
  get metamodel(): string { return this._metamodel; }

  /** The views this metamodel can be shown in: the built-in ones, and those it brings (named `viz:<id>`). */
  views(metamodel: string = this._metamodel): ViewInfo[] {
    const builtin = registeredViews().filter(id => id in BUILTIN_LABELS).map((id): ViewInfo => ({ id, label: BUILTIN_LABELS[id], kind: 'builtin' }));
    const labels = typeof this.options.labels === 'function' ? this.options.labels(metamodel) : this.options.labels;
    const chosen = applySelection([...builtin, ...visualizationViews(this.options.visualizations?.get(metamodel))], selectionFor(this.options.views, metamodel));
    return labels ? chosen.map(v => (labels[v.id] ? { ...v, label: labels[v.id] } : v)) : chosen;
  }

  /** The view a metamodel opens on: the one the host asked for if it is offered, else the first it offers. */
  defaultView(metamodel: string = this._metamodel): ViewKind | undefined {
    const offered = this.views(metamodel);
    const wanted = this.options.defaultViews?.[metamodel] ?? this.options.defaultViews?.['*'];
    return offered.find(v => v.id === wanted)?.id ?? offered[0]?.id;
  }

  /** Change which views are offered, how they are called and which one opens first; the current view is replaced if it is no longer offered. */
  async configure(config: ModelRendererConfig): Promise<void> {
    this.options = { ...this.options, ...config };
    const offered = this.views();
    if (this.el && offered.length && !offered.some(v => v.id === this._view)) await this.show(this.defaultView() ?? offered[0].id);
  }

  /** The model is (not) edited from here. A visualization that cares (`setReadOnly`) hides what edits. */
  setReadOnly(readOnly: boolean): void {
    this.options = { ...this.options, readOnly };
    (this.renderer as { setReadOnly?(r: boolean): void } | undefined)?.setReadOnly?.(readOnly);
  }

  /** Ask the current view to show a node by name (a visualization that can: it opens the way to it and selects it). */
  focus(name: string): void {
    (this.renderer as { focus?(n: string): void } | undefined)?.focus?.(name);
  }

  /** Called when the visualizations of some metamodel change (so a tab list can be redrawn). Returns what stops it. */
  onViewsChange(listener: () => void): () => void {
    return this.options.visualizations?.subscribe(listener) ?? (() => undefined);
  }

  async mount(el: HTMLElement, metamodel: string, view?: ViewKind): Promise<void> {
    if (this.el) throw new Error('This ModelRenderer is already mounted; call dispose() first');
    this.disposed = false;
    this.el = el;
    this._metamodel = metamodel;
    if (!this.options.noStyles) injectStyles(el.ownerDocument);
    const unsubscribe = await this.engine.subscribe(() => void this.refresh());
    if (this.disposed) { unsubscribe(); return; }
    this.unsubscribe = unsubscribe;
    // the visualizations of this metamodel changed (someone is writing them): draw the view again from the new text
    const stopWatching = this.options.visualizations?.subscribe(() => {
      if (this._view.startsWith(VISUALIZATION_PREFIX) && this.el) void this.show(this._view).catch(() => undefined);
    });
    if (stopWatching) { const stop = this.unsubscribe; this.unsubscribe = () => { stop(); stopWatching(); }; }
    // when the host chose the views, the one asked for may not be among them: start from the first it offers
    const offered = selectionFor(this.options.views, metamodel) ? this.views(metamodel) : [];
    const wanted = view ?? this.options.defaultViews?.[metamodel] ?? this.options.defaultViews?.['*'] ?? 'text';
    await this.show(offered.length && !offered.some(v => v.id === wanted) ? offered[0].id : wanted);
  }

  async setView(view: ViewKind): Promise<void> {
    if (view === this._view && this.renderer) return;
    await this.show(view);
  }

  async setMetamodel(metamodel: string): Promise<void> {
    this._metamodel = metamodel;
    await this.show(this._view);
  }

  /** Select and show a source range, switching to the text view when the current view cannot. */
  async reveal(range: Range0): Promise<void> {
    if (!this.renderer?.reveal) await this.setView('text');
    this.renderer?.reveal?.(range);
  }

  /** Re-read the instance from the engine and update the view. Called automatically on engine events. */
  async refresh(): Promise<void> {
    const renderer = this.renderer;
    if (!renderer || this.disposed) return;
    const seq = ++this.refreshSeq;
    const viz = this._view.startsWith(VISUALIZATION_PREFIX);
    const [state, contributed] = await Promise.all([this.engine.getInstance(this._metamodel), viz ? this.engine.getContributed() : Promise.resolve([])]);
    if (this.disposed || renderer !== this.renderer || seq !== this.refreshSeq) return;
    if (viz) {
      try {
        // the read-only instances that others offer, to draw next to the project's own
        const drawn: VisualizationState = { ...state, offered: contributed.filter(c => c.available && c.ast) };
        await renderer.update(drawn);
        // the inspector is a form of the whole instance: only keep it up to date while it is open
        if (this.inspector && this.inspector.panel.style.display !== 'none') await this.inspector.form.update(state);
      } catch (e) {
        this.showProblem(`The view '${this._view}' failed: ${(e as Error).message}`);
      }
      return;
    }
    await renderer.update(state);
  }

  dispose(): void {
    this.disposed = true;
    this.token++;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.teardown();
    this.container?.remove();
    this.container = undefined;
    this.el = undefined;
  }

  // ---------------------------------------------------------------- internals

  private teardown() {
    this.renderer?.dispose();
    this.renderer = undefined;
    this.inspector?.form.dispose();
    this.inspector = undefined;
  }

  private async show(view: ViewKind): Promise<void> {
    if (!this.el) throw new Error('Call mount() first');
    const token = ++this.token;
    const visualization = view.startsWith(VISUALIZATION_PREFIX) ? this.visualizationFor(view) : undefined;
    const factory = view.startsWith(VISUALIZATION_PREFIX) ? undefined : getRenderer(view); // throws a helpful error before anything is torn down
    this.teardown();
    if (this.container) clear(this.container);
    else this.el.appendChild((this.container = h('div')));
    this.container!.className = `bango-view bango-view-${view.replace(/[^\w-]/g, '-')}`;

    if (visualization === undefined && view.startsWith(VISUALIZATION_PREFIX) || (visualization instanceof Error)) {
      this._view = view;
      this.renderer = { mount: () => undefined, update: () => undefined, dispose: () => undefined };
      this.showProblem(visualization instanceof Error ? visualization.message : `No view '${view}' for '${this._metamodel}'`);
      return;
    }

    const isReadOnly = () => this.options.readOnly === true;
    const context = {
      engine: this.engine,
      metamodel: this._metamodel,
      reveal: (metamodel: string, range: Range0) => this.handleReveal(metamodel, range)
    };
    let renderer: InstanceRenderer;
    let host = this.container!;
    if (visualization) {
      this.container!.classList.add('bango-view-viz');
      const main = h('div', { class: 'bango-viz-main' });
      this.container!.appendChild(main);
      host = main;
      if (this.options.inspector !== false) this.inspector = this.makeInspector(context);
      try {
        renderer = visualization.create({
          ...context,
          layout: {
            get: () => this.layouts.get(this._metamodel, view),
            set: positions => this.layouts.set(this._metamodel, view, positions)
          },
          inspect: path => this.inspect(path),
          get readOnly() { return isReadOnly(); }
        }, kit);
      } catch (e) {
        this._view = view;
        this.renderer = { mount: () => undefined, update: () => undefined, dispose: () => undefined };
        this.showProblem(`The view '${visualization.label}' failed: ${(e as Error).message}`);
        return;
      }
    } else {
      renderer = factory!(context);
    }
    try {
      await renderer.mount(host);
    } catch (e) {
      if (!visualization) throw e;
      this._view = view;
      this.renderer = { mount: () => undefined, update: () => undefined, dispose: () => undefined };
      this.showProblem(`The view '${visualization.label}' failed: ${(e as Error).message}`);
      return;
    }
    if (token !== this.token || this.disposed) { renderer.dispose(); return; }
    this.renderer = renderer;
    this._view = view;
    await this.refresh();
  }

  /** The visualization a view name stands for; an error when the metamodel's file does not load; undefined when it has no such view. */
  private visualizationFor(view: string): Visualization | Error | undefined {
    const code = this.options.visualizations?.get(this._metamodel);
    if (code === undefined) return undefined;
    try {
      return loadVisualizations(code).find(v => VISUALIZATION_PREFIX + v.id === view);
    } catch (e) {
      return e as Error;
    }
  }

  private makeInspector(context: { engine: EngineApi; metamodel: string; reveal(metamodel: string, range: Range0): void }) {
    const panel = h('div', { class: 'bango-inspector' });
    panel.style.display = 'none';
    const body = h('div', { class: 'bango-inspector-body' });
    const wide = h('button', { type: 'button', class: 'bango-inspector-btn', title: 'Wider or narrower', 'aria-label': 'Wider or narrower', onclick: () => {
      panel.classList.toggle('bango-inspector-wide');
      panel.style.width = '';
    } }, '\u2194');
    const close = h('button', { type: 'button', class: 'bango-inspector-btn', title: 'Close', 'aria-label': 'Close', onclick: () => {
      this.inspect(null);
      // the view forgets the selection, so that selecting the same element again opens this panel again
      (this.renderer as { deselect?(): void } | undefined)?.deselect?.();
    } }, '\u2715');
    // drag the left edge to make it as wide as is comfortable
    const grip = h('div', { class: 'bango-inspector-grip', role: 'separator', 'aria-orientation': 'vertical', title: 'Drag to resize' });
    grip.addEventListener('pointerdown', e => {
      e.preventDefault();
      grip.setPointerCapture?.(e.pointerId);
      const startX = e.clientX, startWidth = panel.getBoundingClientRect().width;
      const move = (m: PointerEvent) => { panel.classList.remove('bango-inspector-wide'); panel.style.width = `${startWidth + (startX - m.clientX)}px`; };
      const up = () => { grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', up); };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up);
    });
    panel.append(grip, h('div', { class: 'bango-inspector-bar' }, h('span', { class: 'bango-inspector-title' }, 'Selected element'), wide, close), body);
    this.container!.appendChild(panel);
    const form = new FormRenderer(context);
    form.mount(body);
    return { form, panel };
  }

  private inspect(path: PathStep[] | null) {
    const inspector = this.inspector;
    if (!inspector) return;
    // nothing is edited from a read-only view: the panel of the selected element (a form) has no use there
    if (path && this.options.readOnly) return;
    inspector.panel.style.display = path ? '' : 'none';
    inspector.form.focus(path ?? undefined);
    // the form has the instance only after an update: ask for it when it is shown the first time
    if (path) void this.engine.getInstance(this._metamodel).then(state => inspector.form.update(state)).catch(() => undefined);
  }

  /** Put a message where the view is (a visualization that does not load, or that failed while drawing). */
  private showProblem(message: string) {
    if (!this.container) return;
    clear(this.container);
    this.container.classList.remove('bango-view-viz');
    this.container.appendChild(h('div', { class: 'bango-empty bango-form-error' }, message));
  }

  private handleReveal(metamodel: string, range: Range0) {
    if (this.options.onReveal) return this.options.onReveal(metamodel, range);
    if (metamodel === this._metamodel) void this.reveal(range);
  }
}

