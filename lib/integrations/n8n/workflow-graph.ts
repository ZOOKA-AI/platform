/** No provider parameters, credentials, user-defined node names, URLs or payloads leave this file. */
export interface WorkflowNode {
  index: number;
  kind: string;
  disabled: boolean;
  next: number[];
}
export interface WorkflowGraph {
  nodes: WorkflowNode[];
  truncated: boolean;
}
function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
const limit = 80;
export function workflowGraph(
  row: Record<string, unknown>
): WorkflowGraph | null {
  if (!Array.isArray(row.nodes) || !row.nodes.length) {
    return null;
  }
  const connections = record(row.connections);
  if (!connections) {
    return null;
  }
  const byName = new Map<string, number>();
  const nodes: WorkflowNode[] = [];
  for (const entry of row.nodes.slice(0, limit)) {
    const data = record(entry);
    if (
      !data ||
      typeof data.name !== "string" ||
      !data.name ||
      byName.has(data.name)
    ) {
      return null;
    }
    const kind =
      typeof data.type === "string"
        ? /^(?:n8n-nodes-base|@n8n\/n8n-nodes-langchain)\.([a-zA-Z][a-zA-Z0-9]{0,55})$/.exec(
            data.type
          )?.[1]
        : null;
    byName.set(data.name, nodes.length);
    nodes.push({
      index: nodes.length,
      kind: kind ?? "custom",
      disabled: data.disabled === true,
      next: [],
    });
  }
  let truncated = row.nodes.length > limit;
  for (const [name, index] of byName) {
    if (!Object.hasOwn(connections, name)) {
      continue;
    }
    const links = record(connections[name]);
    if (!links) {
      truncated = true;
      continue;
    }
    const targets = new Set<number>();
    for (const output of Object.values(links)) {
      if (!Array.isArray(output)) {
        truncated = true;
        continue;
      }
      for (const branch of output) {
        if (!Array.isArray(branch)) {
          continue;
        }
        for (const edge of branch) {
          const target = record(edge)?.node;
          const to =
            typeof target === "string" ? byName.get(target) : undefined;
          if (to === undefined) {
            truncated = true;
          } else {
            targets.add(to);
          }
        }
      }
    }
    nodes[index].next = Array.from(targets);
  }
  return { nodes, truncated };
}
