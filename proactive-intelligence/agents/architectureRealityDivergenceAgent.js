"use strict";
const { result } = require("../core/agentUtils");

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  if (!value || typeof value !== "object") return value;
  return Object.keys(value).sort().reduce((out, key) => { out[key] = canonical(value[key]); return out; }, {});
}

function normalize(value) { return JSON.stringify(canonical(value || {})); }
function nodeSignature(node = {}) { return `${node.type || "UNKNOWN"}:${node.id || node.name || "unknown"}`.toLowerCase(); }
function edgeSignature(edge = {}) { return `${edge.from || "unknown"}|${edge.type || "RELATED_TO"}|${edge.to || "unknown"}`.toLowerCase(); }

function semanticSet(architecture = {}) {
  if (!Array.isArray(architecture.nodes) && !Array.isArray(architecture.edges)) return null;
  return {
    nodes: new Set((architecture.nodes || []).map(nodeSignature)),
    edges: new Set((architecture.edges || []).map(edgeSignature))
  };
}

function difference(left = new Set(), right = new Set()) { return [...left].filter(value => !right.has(value)); }

function compare(left, right) {
  const leftSemantic = semanticSet(left);
  const rightSemantic = semanticSet(right);
  if (!leftSemantic || !rightSemantic) return { different: normalize(left) !== normalize(right), missingNodes: [], extraNodes: [], missingEdges: [], extraEdges: [], mode: "OBJECT" };
  const missingNodes = difference(leftSemantic.nodes, rightSemantic.nodes);
  const extraNodes = difference(rightSemantic.nodes, leftSemantic.nodes);
  const missingEdges = difference(leftSemantic.edges, rightSemantic.edges);
  const extraEdges = difference(rightSemantic.edges, leftSemantic.edges);
  return { different: Boolean(missingNodes.length || extraNodes.length || missingEdges.length || extraEdges.length), missingNodes, extraNodes, missingEdges, extraEdges, mode: "GRAPH" };
}

function analyze(input = {}) {
  const documented = input.documentedArchitecture || {};
  const declared = input.declaredArchitecture || {};
  const observed = input.observedArchitecture || {};
  const documentationComparison = compare(documented, observed);
  const declarationComparison = compare(declared, observed);
  const docVsObserved = documentationComparison.different;
  const declaredVsObserved = declarationComparison.different;
  const type = docVsObserved && declaredVsObserved ? "DOCUMENTATION_AND_RUNTIME_DIVERGENCE"
    : docVsObserved ? "DOCUMENTATION_STALE"
      : declaredVsObserved ? "RUNTIME_OR_IAC_DRIFT"
        : "ALIGNED";
  return result("ArchitectureRealityDivergenceAgent", input, {
    divergenceDetected: type !== "ALIGNED",
    divergenceType: type,
    documented,
    declared,
    observed,
    comparisons: { documentedVsObserved: documentationComparison, declaredVsObserved: declarationComparison },
    recommendation: type === "ALIGNED" ? "No reconciliation required" : "Review evidence and update documentation or restore approved runtime architecture"
  });
}
module.exports = { analyze, compare, semanticSet };
