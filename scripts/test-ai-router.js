const { classifyQuestion } = require('../agents/questionUnderstandingAgent');

const cases = [
  ['hi', 'GREETING'],
  ['hi how are you', 'GREETING'],
  ['hey k8s ai', 'GREETING'],
  ['are you working?', 'SYSTEM_STATUS'],
  ['what can you do?', 'CAPABILITY_EXPLANATION'],
  ['who are you?', 'CAPABILITY_EXPLANATION'],
  ['what is your purpose?', 'CAPABILITY_EXPLANATION'],
  ['thanks', 'THANKS'],
  ['how many projects are available', 'PROJECT_COUNT'],
  ['list projects', 'PROJECT_LIST'],
  ['show me environments', 'ENVIRONMENT_LIST'],
  ['how many clusters do we have', 'CLUSTER_LIST'],
  ['give me current platform summary', 'PLATFORM_SUMMARY'],
  ['which project has more services?', 'PROJECT_SERVICE_COMPARISON'],
  ['give me project wise summary', 'PROJECT_LIST'],
  ['what are the unhealthy pods', 'POD_HEALTH'],
  ['are all pods healthy?', 'POD_HEALTH'],
  ['list failing pods', 'POD_HEALTH'],
  ['any pods not running', 'POD_HEALTH'],
  ['do we have any failed pods', 'POD_HEALTH'],
  ['show pods not ready', 'POD_HEALTH'],
  ['pods down?', 'POD_HEALTH'],
  ['show problm pods', 'POD_HEALTH'],
  ['faild pods?', 'POD_HEALTH'],
  ['any unhelthy pods', 'POD_HEALTH'],
  ['show faild pods', 'POD_HEALTH'],
  ['pod not redy', 'POD_HEALTH'],
  ['which workloads are unhealthy', 'DEPLOYMENT_HEALTH'],
  ['is api healthy', 'RESOURCE_HEALTH'],
  ['is frontend ok', 'RESOURCE_HEALTH'],
  ['why payment-api is not working', 'ROOT_CAUSE'],
  ['show deployment status', 'DEPLOYMENT_LIST'],
  ['any deployment down', 'DEPLOYMENT_HEALTH'],
  ['deplyment issue', 'DEPLOYMENT_HEALTH'],
  ['deplymnt down?', 'DEPLOYMENT_HEALTH'],
  ['are all deployments healthy?', 'DEPLOYMENT_HEALTH'],
  ['list services', 'SERVICE_LIST'],
  ['which services have no endpoints', 'SERVICE_ENDPOINT_HEALTH'],
  ['are all services healthy?', 'SERVICE_ENDPOINT_HEALTH'],
  ['is redis service healthy', 'SERVICE_ENDPOINT_HEALTH'],
  ['show service issues', 'SERVICE_ENDPOINT_HEALTH'],
  ['is payment-api service routing correctly', 'SERVICE_ENDPOINT_HEALTH'],
  ['servce endpoint issue', 'SERVICE_ENDPOINT_HEALTH'],
  ['servce not routing?', 'SERVICE_ENDPOINT_HEALTH'],
  ['api down?', 'RESOURCE_HEALTH'],
  ['pod issue?', 'POD_HEALTH'],
  ['service issue?', 'SERVICE_ENDPOINT_HEALTH'],
  ['prod ok?', 'PLATFORM_SUMMARY'],
  ['payment problem?', 'RESOURCE_HEALTH'],
  ['any risk?', 'RESOURCE_HEALTH'],
  ['can you analyze self healing for api', 'SELF_HEALING_ANALYSIS'],
  ['what is the root cause of api issue', 'ROOT_CAUSE'],
  ['can this issue be auto healed', 'SELF_HEALING_ANALYSIS'],
  ['what action is safe for api', 'SAFE_ACTION_RECOMMENDATION'],
  ['should I approve healing', 'APPROVAL_GUIDANCE'],
  ['what did I ask earlier', 'MEMORY_RECALL'],
  ['show my previous questions', 'MEMORY_RECALL'],
  ['what was your last answer', 'MEMORY_RECALL'],
  ['do you find any challenges in existing architecture in project 1', 'ARCHITECTURE_FINDINGS'],
  ['analyze service flow architecture in project 1', 'ARCHITECTURE_FLOW_ANALYSIS'],
  ['why is the architecture risky in project 1', 'ARCHITECTURE_ROOT_CAUSE'],
  ['suggest best architecture for project 1', 'ARCHITECTURE_RECOMMENDATION'],
  ['fix architecture issues in project 1', 'ARCHITECTURE_FIX'],
  ['architecture health project 1', 'ARCHITECTURE_HEALTH'],
  ['pods helthy?', 'POD_HEALTH'],
  ['r all pds hlthy', 'POD_HEALTH'],
  ['deplymnt dwn?', 'DEPLOYMENT_HEALTH'],
  ['any servce isue?', 'SERVICE_ENDPOINT_HEALTH'],
  ['wht went wrong with crash-api?', 'ROOT_CAUSE'],
  ['how to fix bad-image-api', 'SELF_HEALING_ANALYSIS'],
  ['is everything ok in prod?', 'PLATFORM_SUMMARY'],
  ['issue?', 'UNKNOWN_CLARIFY']
];

let failed = 0;
for (const [question, expectedIntent] of cases) {
  const result = classifyQuestion(question, { knownResourceNames: ['api', 'frontend', 'payment-api', 'redis'] });
  const ok = result.intent === expectedIntent;
  console.log(`${ok ? '✅' : '❌'} ${question} -> ${result.intent} expected ${expectedIntent} (${result.confidence})`);
  if (!ok) failed += 1;
}
if (failed) {
  console.error(`\n${failed} router test(s) failed.`);
  process.exit(1);
}
console.log(`\nAll ${cases.length} router tests passed.`);
