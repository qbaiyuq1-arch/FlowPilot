import type { Edge } from "@xyflow/react";
import type { Card } from "./model";

// Longest-path columns keep every upstream node to the left of a join.
export function arrange(nodes: Card[], edges: Edge[]) {
  const incoming = new Map(
    nodes.map((n) => [n.id, edges.filter((e) => e.target === n.id)]),
  );
  const rank = new Map<string, number>();
  const columns: string[][] = [];
  let remaining = nodes.map((n) => n.id);
  while (remaining.length) {
    const layer = remaining.filter((id) =>
      incoming.get(id)!.every((e) => rank.has(e.source)),
    );
    if (!layer.length) return;
    function center(id: string) {
      const parents = incoming.get(id)!;
      return (
        parents.reduce(
          (sum, e) =>
            sum +
            rank.get(e.source)! +
            (e.sourceHandle === "true"
              ? -0.25
              : e.sourceHandle === "false"
                ? 0.25
                : 0),
          0,
        ) / Math.max(parents.length, 1)
      );
    }
    layer.sort((a, b) => center(a) - center(b));
    layer.forEach((id, i) => rank.set(id, i - (layer.length - 1) / 2));
    columns.push(layer);
    remaining = remaining.filter((id) => !rank.has(id));
  }
  return nodes.map((n) => ({
    ...n,
    position: {
      x: columns.findIndex((layer) => layer.includes(n.id)) * 306,
      y: rank.get(n.id)! * 186,
    },
  }));
}
