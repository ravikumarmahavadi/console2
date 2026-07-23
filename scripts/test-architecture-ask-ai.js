"use strict";

const assert = require("assert");
const architectureAskAiAgent = require("../shared-intelligence/agents/architectureAskAiAgent");
const { classifyQuestion } = require("../agents/questionUnderstandingAgent");
const { classifyIntentWithLlm } = require("../agents/llmIntentClassifier");

const platformInventory = {
  projects: [
    {
      name: "Project 1",
      environments: [
        { name: "INT", clusters: [{ name: "Cluster 1", namespace: "project1-int-cluster1" }] },
        { name: "PROD", clusters: [{ name: "Cluster 2", namespace: "project1-prod-cluster2" }] }
      ]
    },
    {
      name: "Project 2",
      environments: [
        { name: "INT", clusters: [{ name: "Cluster 1", namespace: "project2-int-cluster1" }] }
      ]
    }
  ]
};

function analysis(namespace) {
  return {
    graph: { nodes: [{ id: `${namespace}-api` }], edges: [{ from: "caller", to: `${namespace}-api` }] },
    architectureHealth: { score: 72, level: "WATCH" },
    findings: [{
      id: `ARCH-${namespace}`,
      ruleIds: ["ARCH_SPOF_NO_REDUNDANCY"],
      nodeId: "coreapi",
      severity: "HIGH",
      evidence: { replicas: 1, pdbPresent: false, upstreamCallers: ["frontend", "orders"] },
      rootCause: "coreapi has one replica and no PodDisruptionBudget while serving dependent services.",
      impact: { blastRadius: "MULTI_SERVICE", affected: ["coreapi", "frontend", "orders"] },
      recommendation: {
        summary: "Scale coreapi to two replicas and add a PodDisruptionBudget.",
        exactFix: `kubectl scale deployment/coreapi -n ${namespace} --replicas=2`
      },
      risk: { score: 78, level: "HIGH" },
      targetArchitecture: { recommendedFlow: ["callers -> redundant coreapi replicas protected by PDB"] },
      remediationPlan: { steps: [{ action: "SCALE_DEPLOYMENT" }] },
      policy: { canExecute: false, reasons: ["Human approval is required."] }
    }]
  };
}

(async () => {
  const calls = [];
  const orchestrator = {
    async analyzeArchitecture(context) {
      calls.push(context);
      return analysis(context.namespace);
    }
  };

  const question = "do you find any challenges in existing architecture in project 1";
  const classifier = classifyQuestion(question);
  assert.strictEqual(classifier.intent, "ARCHITECTURE_FINDINGS");

  const response = await architectureAskAiAgent.answerArchitectureQuestion({
    question,
    classifier: { ...classifier, source: "regex-fallback" },
    platformInventory,
    // Simulates the currently selected UI namespace. Explicit Project 1 in the question
    // must broaden the analysis to all Project 1 namespaces instead of staying on dev.
    requestedScope: { namespace: "dev", projectName: "Project 2", envName: "INT", clusterName: "Cluster 1" },
    orchestrator
  });

  assert.strictEqual(response.built.intent, "ARCHITECTURE_FINDINGS");
  assert.strictEqual(response.architecture.namespaceCount, 2);
  assert.strictEqual(response.architecture.findingCount, 2);
  assert.deepStrictEqual(calls.map(item => item.namespace).sort(), ["project1-int-cluster1", "project1-prod-cluster2"]);
  assert(response.built.answer.includes("Architecture analysis for Project 1"));
  assert(response.built.answer.includes("coreapi has one replica"));
  assert(response.built.answer.includes("Human approval is required"));
  assert(response.built.answer.includes("existing Kubernetes connector"));

  const flowClassifier = classifyQuestion("analyze network flow architecture in project 1 prod");
  assert.strictEqual(flowClassifier.intent, "ARCHITECTURE_FLOW_ANALYSIS");
  const flowScope = architectureAskAiAgent.resolveScope(
    "analyze network flow architecture in project 1 prod",
    flowClassifier,
    platformInventory,
    { namespace: "dev" }
  );
  const flowTargets = architectureAskAiAgent.filterTargets(
    platformInventory.projects.flatMap(project => project.environments.flatMap(environment => environment.clusters.map(cluster => ({ project, environment, cluster })))),
    flowScope
  );
  assert.deepStrictEqual(flowTargets.map(item => item.cluster.namespace), ["project1-prod-cluster2"]);

  const llmResult = await classifyIntentWithLlm(question, {
    callChatCompletion: async () => JSON.stringify({
      intent: "ARCHITECTURE_FINDINGS",
      resourceName: null,
      resourceType: null,
      namespace: null,
      envName: null,
      projectName: "Project 1",
      clusterName: null,
      confidence: 0.98,
      needsClarification: false,
      clarificationQuestion: ""
    })
  });
  assert.strictEqual(llmResult.intent, "ARCHITECTURE_FINDINGS");
  assert.strictEqual(llmResult.scope.projectName, "Project 1");
  assert.strictEqual(llmResult.flags.asksArchitecture, true);

  console.log("Architecture Ask AI integration test passed: deterministic and LLM intent routing, Project scope aggregation, architecture evidence answer, approval reason, and UI-scope override behavior verified.");
})().catch(error => {
  console.error(error);
  process.exit(1);
});
