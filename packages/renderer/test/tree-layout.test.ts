import { describe, expect, it } from 'vitest';
import { descendantCounts, treeLayout } from '../src/visualizations/tree-layout.js';

const box = (id: string, width = 80, height = 30) => ({ id, width, height });
const overlap = (a: any, pa: any, b: any, pb: any) =>
  pa.x < pb.x + b.width && pb.x < pa.x + a.width && pa.y < pb.y + b.height && pb.y < pa.y + a.height;

describe('treeLayout', () => {
  const nodes = ['r', 'a', 'b', 'c', 'a1', 'a2', 'a3'].map(id => box(id));
  const hierarchy: [string, string][] = [['r', 'a'], ['r', 'b'], ['r', 'c'], ['a', 'a1'], ['a', 'a2'], ['a', 'a3']];

  it('centres a parent over its children', () => {
    const p = treeLayout(nodes, { hierarchy });
    const mid = (id: string) => p[id].x + 40;
    expect(mid('a')).toBeCloseTo((mid('a1') + mid('a3')) / 2);
    // the children's span runs from the left of the first subtree to the right of the last
    expect(mid('r')).toBeCloseTo((p.a1.x + p.c.x + 80) / 2);
  });

  it('never overlaps two nodes and keeps levels in order', () => {
    const p = treeLayout(nodes, { hierarchy });
    for (const a of nodes) for (const b of nodes) if (a.id < b.id) expect(overlap(a, p[a.id], b, p[b.id])).toBe(false);
    expect(p.a.y).toBeGreaterThan(p.r.y);
    expect(p.a1.y).toBeGreaterThan(p.a.y);
  });

  it('goes left to right with direction right', () => {
    const p = treeLayout(nodes, { hierarchy, direction: 'right' });
    expect(p.a.x).toBeGreaterThan(p.r.x);
    expect(p.a1.x).toBeGreaterThan(p.a.x);
  });

  it('goes bottom to top with direction up: the root under its children, the same shape', () => {
    const up = treeLayout(nodes, { hierarchy, direction: 'up' });
    const down = treeLayout(nodes, { hierarchy, direction: 'down' });
    expect(up.a.y).toBeLessThan(up.r.y);
    expect(up.a1.y).toBeLessThan(up.a.y);
    expect(up.a1.x).toBe(down.a1.x);
  });

  it('hides the descendants of a collapsed node', () => {
    const p = treeLayout(nodes, { hierarchy, collapsed: new Set(['a']) });
    expect(p.a).toBeDefined();
    expect(p.a1).toBeUndefined();
    expect(Object.keys(p)).toHaveLength(4);
  });

  it('survives cycles and puts unrelated nodes after the trees', () => {
    const p = treeLayout([...nodes, box('x')], { hierarchy: [...hierarchy, ['a1', 'r']] });
    expect(Object.keys(p)).toHaveLength(8);
    expect(p.x.y).toBeGreaterThan(p.a1.y);
  });

  it('counts descendants at every level', () => {
    const c = descendantCounts(nodes, hierarchy);
    expect(c.get('r')).toBe(6);
    expect(c.get('a')).toBe(3);
    expect(c.get('b')).toBe(0);
  });
});
