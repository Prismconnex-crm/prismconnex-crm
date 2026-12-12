import type { GraphLike } from './graph';

const ROW = 140;
const COL = 280;

/**
 * Pure top-down layout for an acyclic workflow graph: each step sits one row
 * below its deepest parent; siblings spread left to right ("yes" before "no").
 * Unreachable steps are placed in a row underneath so nothing is lost.
 */
export function layoutGraph(graph: GraphLike, isStart: (type: string) => boolean): Record<string, { x: number; y: number }> {
  const out = new Map<string, { target: string; handle: string | null }[]>();
  const indegree = new Map<string, number>(graph.nodes.map((n) => [n.id, 0]));
  for (const e of graph.edges) {
    if (!indegree.has(e.source) || !indegree.has(e.target)) continue;
    const list = out.get(e.source) ?? [];
    list.push({ target: e.target, handle: e.branch ?? null });
    out.set(e.source, list);
    indegree.set(e.target, (indegree.get(e.target) ?? 0) + 1);
  }
  const order = (h: string | null) => (h === 'yes' ? 0 : h === 'no' ? 2 : 1);
  out.forEach((list) => list.sort((a, b) => order(a.handle) - order(b.handle)));

  // Longest-path depth via Kahn's algorithm (cycles, if any, are left unplaced and handled below).
  const depth = new Map<string, number>();
  const remaining = new Map(indegree);
  const queue = graph.nodes.filter((n) => (remaining.get(n.id) ?? 0) === 0 && isStart(n.type)).map((n) => n.id);
  for (const id of queue) depth.set(id, 0);
  while (queue.length) {
    const id = queue.shift()!;
    for (const { target } of out.get(id) ?? []) {
      depth.set(target, Math.max(depth.get(target) ?? 0, (depth.get(id) ?? 0) + 1));
      remaining.set(target, (remaining.get(target) ?? 1) - 1);
      if (remaining.get(target) === 0) queue.push(target);
    }
  }

  // Column order: depth-first from the start so branches stay together.
  const seen = new Set<string>();
  const sequence: string[] = [];
  const visit = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    sequence.push(id);
    for (const { target } of out.get(id) ?? []) visit(target);
  };
  graph.nodes.filter((n) => isStart(n.type)).forEach((n) => visit(n.id));

  const rows = new Map<number, string[]>();
  for (const id of sequence) {
    if (!depth.has(id)) continue;
    const d = depth.get(id)!;
    rows.set(d, [...(rows.get(d) ?? []), id]);
  }
  const positions: Record<string, { x: number; y: number }> = {};
  const widest = Math.max(1, ...Array.from(rows.values(), (r) => r.length));
  rows.forEach((ids, d) => {
    const offset = ((widest - ids.length) * COL) / 2;
    ids.forEach((id, i) => { positions[id] = { x: offset + i * COL, y: d * ROW }; });
  });
  const lastRow = rows.size ? Math.max(...Array.from(rows.keys())) + 1 : 0;
  graph.nodes.filter((n) => !positions[n.id]).forEach((n, i) => { positions[n.id] = { x: i * COL, y: (lastRow + 1) * ROW }; });
  return positions;
}
