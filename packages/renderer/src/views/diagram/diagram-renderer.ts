import type { InstanceAst, InstanceState } from '@bango/core';
import { clear, h, svg } from '../../dom/dom.js';
import type { InstanceRenderer, RenderContext } from '../../host/types.js';
import { edgeElements, edgeGeometry, legend, markerDefs, nodeElement, routeGeometry } from './draw.js';
import { buildGraph, type Graph, type GraphNode } from './graph.js';
import { elkLayout, type LayoutFn, type LayoutResult, type Point, type Positions } from './layout.js';
import { Viewport } from './viewport.js';

let counter = 0;

export interface DiagramOptions {
  /** how to place the nodes; defaults to elkjs when available, a built-in layered layout otherwise */
  layout?: LayoutFn;
}

/**
 * Diagram of the whole project: every instance of every metamodel as nodes (named elements), linked by
 * containment and by references, including references across metamodels. Pan with the mouse, zoom with
 * the wheel, drag nodes, double-click the background to fit, click a node to show its source.
 */
export class DiagramRenderer implements InstanceRenderer {
  private root!: HTMLElement;
  private svgEl!: SVGSVGElement;
  private camera = new Viewport();
  private edgeLayer = svg('g');
  private nodeLayer = svg('g');
  private positions: Positions = new Map();
  // where the layout put each node and the lines it routed (an edge keeps its routed line while both of its nodes are where the layout left them)
  private laidOut: Positions = new Map();
  private routes = new Map<string, Point[]>();
  // nodes the person moved: a new layout leaves them where they put them
  private pinned = new Map<string, Point>();
  // what the drawing is of: the same nodes and edges need no new layout and no new elements
  private shape = '';
  private graph: Graph = { nodes: [], edges: [] };
  private fitted = false;
  private seq = 0;
  private nodeEls = new Map<string, SVGGElement>();
  private edgeEls = new Map<string, { path: SVGPathElement; label?: SVGTextElement }>();
  private readonly prefix = `bango-d${++counter}`;
  private cleanup: (() => void)[] = [];

  constructor(private ctx: RenderContext, private options: DiagramOptions = {}) {}

  mount(el: HTMLElement) {
    this.root = h('div', { class: 'bango-diagram' });
    this.svgEl = svg('svg');
    this.camera.el.append(this.edgeLayer, this.nodeLayer);
    this.svgEl.append(markerDefs(this.prefix), this.camera.el);
    this.root.append(this.svgEl, legend());
    el.appendChild(this.root);
    this.cleanup.push(this.camera.bind(this.svgEl, () => this.fit()));
  }

  async update(_state: InstanceState) {
    const seq = ++this.seq;
    const instances: InstanceAst[] = (await this.ctx.engine.getInstances()).filter(i => i.ast).map(i => ({ metamodel: i.metamodel, ast: i.ast! }));
    const graph = buildGraph(instances);
    const shape = `${graph.nodes.map(n => n.id).join('\u0000')}\u0001${graph.edges.map(e => `${e.id}:${e.source}>${e.target}`).join('\u0000')}`;
    if (shape === this.shape && this.fitted) {
      // an edit that changed no node or edge (a value, say): what is drawn stays, and the nodes learn their new place in the source
      this.graph = graph;
      return;
    }
    const laid = graph.nodes.length ? await (this.options.layout ?? elkLayout)(graph) : { positions: new Map<string, Point>() };
    if (seq !== this.seq) return;
    const result: LayoutResult = laid instanceof Map ? { positions: laid } : laid;
    this.graph = graph;
    this.shape = shape;
    this.laidOut = new Map(result.positions);
    this.routes = result.routes ?? new Map();
    this.positions = new Map(result.positions);
    for (const [id, p] of this.pinned) {
      if (this.positions.has(id)) this.positions.set(id, p);
      else this.pinned.delete(id);
    }
    this.render();
    if (!this.fitted && graph.nodes.length) { this.fit(); this.fitted = true; }
  }

  dispose() {
    this.seq++;
    this.cleanup.forEach(f => f());
    this.root?.remove();
  }

  /** number of nodes and edges currently drawn (handy for tests and status lines) */
  get stats() {
    return { nodes: this.graph.nodes.length, edges: this.graph.edges.length };
  }

  private fit() {
    this.camera.fit(this.positions, this.svgEl.clientWidth, this.svgEl.clientHeight);
  }

  private render() {
    clear(this.edgeLayer);
    clear(this.nodeLayer);
    this.nodeEls.clear();
    this.edgeEls.clear();
    if (!this.graph.nodes.length) {
      this.nodeLayer.appendChild(svg('text', { x: 16, y: 28, fill: 'currentColor', opacity: 0.7 }, 'No named elements to draw yet.'));
    }
    for (const e of this.graph.edges) {
      const els = edgeElements(e, this.prefix);
      this.edgeLayer.append(els.path, ...(els.label ? [els.label] : []));
      this.edgeEls.set(e.id, els);
    }
    for (const n of this.graph.nodes) {
      const el = nodeElement(n);
      this.bindNode(el, n);
      this.nodeLayer.appendChild(el);
      this.nodeEls.set(n.id, el);
    }
    this.place();
  }

  /** positions nodes and recomputes every edge */
  private place() {
    for (const n of this.graph.nodes) {
      const p = this.positions.get(n.id) ?? { x: 0, y: 0 };
      this.nodeEls.get(n.id)?.setAttribute('transform', `translate(${p.x} ${p.y})`);
    }
    for (const e of this.graph.edges) {
      const a = this.positions.get(e.source);
      const b = this.positions.get(e.target);
      const els = this.edgeEls.get(e.id);
      if (!a || !b || !els) continue;
      const route = this.routes.get(e.id);
      const stayed = (id: string) => { const p = this.positions.get(id), q = this.laidOut.get(id); return !!p && !!q && p.x === q.x && p.y === q.y; };
      // the routed line while both ends are where the layout left them, the curve between the boxes once one was moved
      const { d, labelX, labelY } = route && route.length > 1 && stayed(e.source) && stayed(e.target) ? routeGeometry(route) : edgeGeometry(a, b);
      els.path.setAttribute('d', d);
      els.label?.setAttribute('x', String(labelX));
      els.label?.setAttribute('y', String(labelY));
    }
  }

  private bindNode(g: SVGGElement, n: GraphNode) {
    let drag: { x: number; y: number; px: number; py: number; moved: boolean } | undefined;
    g.addEventListener('pointerdown', e => {
      const p = this.positions.get(n.id) ?? { x: 0, y: 0 };
      drag = { x: e.clientX, y: e.clientY, px: p.x, py: p.y, moved: false };
      g.setPointerCapture?.(e.pointerId);
      e.stopPropagation();
    });
    g.addEventListener('pointermove', e => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      if (!drag.moved) return;
      const k = this.camera.scale;
      this.positions.set(n.id, { x: drag.px + dx / k, y: drag.py + dy / k });
      this.place();
    });
    g.addEventListener('pointerup', () => {
      // a click, not a drag: show the source
      if (drag && !drag.moved && n.range) this.ctx.reveal(n.metamodel, n.range);
      if (drag?.moved) { const p = this.positions.get(n.id); if (p) this.pinned.set(n.id, p); }
      drag = undefined;
    });
  }
}
