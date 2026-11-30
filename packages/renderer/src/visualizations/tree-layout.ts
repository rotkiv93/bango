import type { BoxNode, LayoutPositions, TreeLayoutOptions } from './types.js';

const DEFAULT_NODE_GAP = 16;
const DEFAULT_LEVEL_GAP = 56;

/**
 * Lays out a forest as a tidy tree: every parent is centred over its children and subtrees never overlap.
 * `hierarchy` is `parent -> child` pairs (a node with several parents is placed under the first one; cycles are cut).
 * Nodes in `collapsed` hide their descendants (those get no position). Nodes that are not in the hierarchy
 * are put in a row after the trees. `down` puts levels top to bottom, `right` left to right.
 */
export function treeLayout(nodes: BoxNode[], options: TreeLayoutOptions = {}): LayoutPositions {
  const nodeGap = options.nodeGap ?? DEFAULT_NODE_GAP;
  const levelGap = options.levelGap ?? DEFAULT_LEVEL_GAP;
  // `up` is `down` turned over at the end: the root at the bottom, the leaves above it
  const flip = options.direction === 'up';
  const down = options.direction !== 'right';
  const collapsed = options.collapsed ?? new Set<string>();
  const byId = new Map(nodes.map(n => [n.id, n]));

  const parent = new Map<string, string>();
  const children = new Map<string, string[]>();
  for (const [p, c] of options.hierarchy ?? []) {
    if (p === c || !byId.has(p) || !byId.has(c) || parent.has(c)) continue;
    // a cycle would make the node its own ancestor
    let up: string | undefined = p;
    while (up && up !== c) up = parent.get(up);
    if (up === c) continue;
    parent.set(c, p);
    children.set(p, [...(children.get(p) ?? []), c]);
  }

  // size across the level (breadth) and along it (depth) of a node
  const breadth = (id: string) => (down ? byId.get(id)!.width : byId.get(id)!.height);
  const depthSize = (id: string) => (down ? byId.get(id)!.height : byId.get(id)!.width);
  const visibleChildren = (id: string) => (collapsed.has(id) ? [] : children.get(id) ?? []);

  // pass 1: the breadth each subtree needs
  const span = new Map<string, number>();
  const measure = (id: string): number => {
    const kids = visibleChildren(id);
    const kidsSpan = kids.reduce((sum, k) => sum + measure(k), 0) + Math.max(0, kids.length - 1) * nodeGap;
    const s = Math.max(breadth(id), kidsSpan);
    span.set(id, s);
    return s;
  };

  // the depth of each level is its tallest node, so that levels never overlap
  const levelDepth: number[] = [];
  const levelOf = new Map<string, number>();
  const assignLevels = (id: string, level: number) => {
    levelOf.set(id, level);
    levelDepth[level] = Math.max(levelDepth[level] ?? 0, depthSize(id));
    for (const k of visibleChildren(id)) assignLevels(k, level + 1);
  };

  const roots = nodes.filter(n => !parent.has(n.id)).map(n => n.id);
  const treeRoots = roots.filter(id => children.has(id));
  const loose = roots.filter(id => !children.has(id));
  for (const r of roots) { measure(r); assignLevels(r, 0); }

  const levelStart: number[] = [];
  let acc = 0;
  levelDepth.forEach((d, i) => { levelStart[i] = acc; acc += d + levelGap; });

  const positions: LayoutPositions = {};
  const place = (id: string, from: number) => {
    const level = levelOf.get(id)!;
    const centre = from + span.get(id)! / 2;
    const across = centre - breadth(id) / 2;
    // nodes shallower than their level are centred in it
    const along = levelStart[level] + (levelDepth[level] - depthSize(id)) / 2;
    positions[id] = down ? { x: across, y: along } : { x: along, y: across };
    let cursor = from + (span.get(id)! - kidsSpan(id)) / 2;
    for (const k of visibleChildren(id)) {
      place(k, cursor);
      cursor += span.get(k)! + nodeGap;
    }
  };
  const kidsSpan = (id: string) => {
    const kids = visibleChildren(id);
    return kids.reduce((sum, k) => sum + span.get(k)!, 0) + Math.max(0, kids.length - 1) * nodeGap;
  };

  let cursor = 0;
  for (const r of treeRoots) {
    place(r, cursor);
    cursor += span.get(r)! + nodeGap * 3;
  }
  // nodes with no relation: one row (or column) after the trees, wrapped so that it does not run away
  const wrap = options.looseWrap ?? 1200;
  let along = 0, line = 0, lineDepth = 0;
  const base = acc;
  for (const id of loose) {
    const b = breadth(id), d = depthSize(id);
    if (along > 0 && along + b > wrap) { line += lineDepth + nodeGap; along = 0; lineDepth = 0; }
    const x = along, y = base + line;
    positions[id] = down ? { x, y } : { x: y, y: x };
    along += b + nodeGap;
    lineDepth = Math.max(lineDepth, d);
  }
  if (flip) {
    const bottom = Math.max(...nodes.filter(n => positions[n.id]).map(n => positions[n.id].y + n.height));
    for (const n of nodes) if (positions[n.id]) positions[n.id] = { x: positions[n.id].x, y: bottom - positions[n.id].y - n.height };
  }
  return positions;
}

/** How many descendants hide behind each node (all levels), for the `+N` badge of a collapsed node. */
export function descendantCounts(nodes: BoxNode[], hierarchy: [string, string][]): Map<string, number> {
  const ids = new Set(nodes.map(n => n.id));
  const kids = new Map<string, string[]>();
  const seenChild = new Set<string>();
  for (const [p, c] of hierarchy) {
    if (p === c || !ids.has(p) || !ids.has(c) || seenChild.has(c)) continue;
    seenChild.add(c);
    kids.set(p, [...(kids.get(p) ?? []), c]);
  }
  const counts = new Map<string, number>();
  const count = (id: string, trail: Set<string>): number => {
    if (counts.has(id)) return counts.get(id)!;
    if (trail.has(id)) return 0;
    trail.add(id);
    const n = (kids.get(id) ?? []).reduce((s, k) => s + 1 + count(k, trail), 0);
    trail.delete(id);
    counts.set(id, n);
    return n;
  };
  for (const n of nodes) count(n.id, new Set());
  return counts;
}
