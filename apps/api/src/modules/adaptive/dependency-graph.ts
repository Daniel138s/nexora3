export type DependencyEdge = { taskId: string; dependsOnId: string };

/** Returns true when replacing `taskId` prerequisites with `dependencyIds` introduces a cycle. */
export function createsDependencyCycle(
  taskId: string,
  dependencyIds: string[],
  edges: DependencyEdge[],
): boolean {
  const graph = new Map<string, Set<string>>();
  for (const edge of edges) {
    if (edge.taskId === taskId) continue;
    const deps = graph.get(edge.taskId) ?? new Set<string>();
    deps.add(edge.dependsOnId);
    graph.set(edge.taskId, deps);
  }
  graph.set(taskId, new Set(dependencyIds));

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (node: string): boolean => {
    if (visiting.has(node)) return true;
    if (visited.has(node)) return false;
    visiting.add(node);
    for (const dependency of graph.get(node) ?? []) {
      if (visit(dependency)) return true;
    }
    visiting.delete(node);
    visited.add(node);
    return false;
  };
  return visit(taskId);
}
