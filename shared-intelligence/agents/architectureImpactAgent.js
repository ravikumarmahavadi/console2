"use strict";

function traverse(start, adjacency) {
  const visited = new Set();
  const queue = [...(adjacency.get(start) || [])];
  while (queue.length) {
    const current = queue.shift();
    if (visited.has(current)) continue;
    visited.add(current);
    queue.push(...(adjacency.get(current) || []));
  }
  return [...visited];
}

function assess(context, finding, evidence) {
  const edges = evidence.graph?.edges || [];
  const reverse = new Map();
  const forward = new Map();
  for (const edge of edges) {
    (forward.get(edge.from) || forward.set(edge.from, []).get(edge.from)).push(edge.to);
    (reverse.get(edge.to) || reverse.set(edge.to, []).get(edge.to)).push(edge.from);
  }
  const nodeId = finding.nodeId;
  const node = evidence.nodesById[nodeId] || {};
  const affectedUpstream = nodeId?.startsWith("namespace:") ? (evidence.graph?.nodes || []).filter(item => !["Ingress", "ExternalDependency"].includes(item.kind)).map(item => item.id) : traverse(nodeId, reverse);
  const downstream = nodeId?.startsWith("namespace:") ? [] : traverse(nodeId, forward);
  const affected = [...new Set([nodeId, ...affectedUpstream].filter(Boolean))];
  const blastRadius = nodeId?.startsWith("namespace:") ? "NAMESPACE" : affected.length >= 4 ? "MULTI_SERVICE" : affected.length >= 2 ? "SERVICE_CHAIN" : "RESOURCE";
  const centrality = node.metrics?.centrality || 0;
  return {
    blastRadius,
    affected,
    upstreamCallers: affectedUpstream,
    downstreamDependencies: downstream,
    pathCentrality: centrality,
    criticalPath: (node.metrics?.fanIn || 0) >= 2 || (node.metrics?.fanOut || 0) >= 2,
    rationale: nodeId?.startsWith("namespace:") ? `The design gap applies to all ${affected.length} workloads in namespace ${context.namespace}.` : `${nodeId} has ${node.metrics?.fanIn || 0} direct caller(s), ${node.metrics?.fanOut || 0} direct dependency(ies), and ${affected.length} potentially affected node(s).`
  };
}

module.exports = { assess };
