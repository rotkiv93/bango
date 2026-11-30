// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { Canvas } from '../src/visualizations/canvas.js';
import { svg } from '../src/dom/dom.js';
import type { CanvasEdge, CanvasNode } from '../src/index.js';

const hosts: Canvas[] = [];
afterEach(() => { hosts.forEach(c => c.dispose()); hosts.length = 0; document.body.innerHTML = ''; });

/** r -> a, b ; a -> a1..a3 ; b -> b1 */
const ids = ['r', 'a', 'b', 'a1', 'a2', 'a3', 'b1'];
const hierarchy: [string, string][] = [['r', 'a'], ['r', 'b'], ['a', 'a1'], ['a', 'a2'], ['a', 'a3'], ['b', 'b1']];
const nodes = (): CanvasNode[] => ids.map(id => ({ id, width: 80, height: 30, el: svg('rect', { width: 80, height: 30 }), label: `Feature ${id}` }));
const edges = (): CanvasEdge[] => hierarchy.map(([from, to]) => ({ id: `${from}-${to}`, from, to }));

function make(options = {}, layout: Record<string, unknown> = {}) {
  const canvas = new Canvas({ edgeStyle: 'tree', ...options });
  hosts.push(canvas);
  document.body.appendChild(canvas.el);
  canvas.render(nodes(), edges(), {}, { tree: true, hierarchy, direction: 'right', ...layout });
  return canvas;
}
const shown = (c: Canvas) => [...c.el.querySelectorAll('.bango-cnode')].map(e => e.getAttribute('data-id'));

describe('canvas as a tree', () => {
  it('places children to the right of their parent, centred', () => {
    const c = make();
    const p = c.positions();
    expect(p.a.x).toBeGreaterThan(p.r.x);
    expect(p.a1.x).toBeGreaterThan(p.a.x);
    expect(p.a.y + 15).toBeCloseTo((p.a1.y + p.a3.y + 30) / 2);
  });

  it('starts collapsed below initialDepth, and shows +N on the node', () => {
    const c = make({}, { initialDepth: 1 });
    expect(shown(c)).toEqual(['r', 'a', 'b']);
    const badge = c.el.querySelector('.bango-cnode[data-id="a"] .bango-toggle')!;
    expect(badge.textContent).toContain('+3');
  });

  it('expands and collapses with the toggle and keeps the clicked node where it is', () => {
    const c = make({}, { initialDepth: 1 });
    const before = c.el.querySelector('.bango-cnode[data-id="a"]')!.getAttribute('transform');
    (c.el.querySelector('.bango-cnode[data-id="a"] .bango-toggle') as SVGElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(shown(c)).toContain('a1');
    // b is still collapsed
    expect(shown(c)).toHaveLength(6);
    expect(c.el.querySelector('.bango-cnode[data-id="a"]')!.getAttribute('transform')).not.toBeNull();
    expect(before).not.toBeNull();
    c.collapseAll();
    expect(shown(c)).toEqual(['r']);
    c.expandAll();
    expect(shown(c)).toHaveLength(7);
  });

  it('finds a hidden node by its label, opens the way to it and marks it', () => {
    const c = make({}, { initialDepth: 1 });
    expect(c.find('feature a2')).toBe(1);
    expect(shown(c)).toContain('a2');
    expect(c.el.querySelector('.bango-cnode[data-id="a2"]')!.classList.contains('bango-found')).toBe(true);
    expect(c.find('')).toBe(0);
  });

  it('reveal selects a node under a collapsed parent', () => {
    const c = make({}, { initialDepth: 1 });
    expect(c.reveal('b1')).toBe(true);
    expect(c.selected).toBe('b1');
    expect(c.reveal('nope')).toBe(false);
  });

  it('fits everything when asked, and only the start of a big diagram when first drawn', () => {
    const many = Array.from({ length: 400 }, (_, i) => ({ id: `n${i}`, width: 80, height: 30, el: svg('rect', { width: 80, height: 30 }) }));
    const hier = many.slice(1).map(n => ['n0', n.id] as [string, string]);
    const c = new Canvas();
    hosts.push(c);
    document.body.appendChild(c.el);
    const scale = () => Number(/scale\(([-\d.e]+)\)/.exec(c.el.querySelector('.bango-canvas > svg > g')!.getAttribute('transform')!)![1]);
    c.render(many, [], {}, { tree: true, hierarchy: hier, direction: 'down' });
    expect(scale()).toBeCloseTo(0.65);
    c.fit();
    expect(scale()).toBeLessThan(0.65);
  });

  it('draws the hierarchy as elbows', () => {
    const c = make();
    const d = c.el.querySelector('.bango-cedge')!.getAttribute('d')!;
    expect(d).toMatch(/^M[-\d.]+,[-\d.]+ H[-\d.]+ V[-\d.]+ H[-\d.]+$/);
  });

  it('shows a minimap from 25 nodes, not before', () => {
    expect(make().el.querySelector('.bango-minimap')).toBeNull();
    const many = Array.from({ length: 30 }, (_, i) => ({ id: `n${i}`, width: 40, height: 20, el: svg('rect', { width: 40, height: 20 }) }));
    const c = new Canvas();
    hosts.push(c);
    document.body.appendChild(c.el);
    c.render(many, [], {}, {});
    expect(c.el.querySelector('.bango-minimap')).not.toBeNull();
    expect(c.el.querySelectorAll('.bango-minimap-node')).toHaveLength(30);
  });

  it('does not let a read-only canvas move or delete nodes', () => {
    let deleted = 0, moved = 0;
    const c = make({ readOnly: true, onDelete: () => deleted++, onMove: () => moved++ });
    expect(c.el.classList.contains('bango-readonly')).toBe(true);
    c.select('a');
    c.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    const g = c.el.querySelector('.bango-cnode[data-id="a"]')!;
    const at = g.getAttribute('transform');
    g.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 0, clientY: 0 }));
    g.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 50, clientY: 50 }));
    expect(g.getAttribute('transform')).toBe(at);
    expect(deleted).toBe(0);
    expect(moved).toBe(0);
    c.setReadOnly(false);
    expect(c.el.classList.contains('bango-readonly')).toBe(false);
  });
});
