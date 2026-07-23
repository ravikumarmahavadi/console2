"use strict";

const fs = require("fs");
const path = require("path");
const { validateK8sName, selectorMatches } = require("../../k8s-parser");

const DEPENDENCY_ANNOTATIONS = [
  "topoflow.io/dependencies",
  "architecture.k8s.io/dependencies",
  "app.kubernetes.io/dependencies",
  "dependencies"
];

function safeName(value, label = "name") {
  return validateK8sName(value, label);
}

function compactObject(value) {
  return Object.fromEntries(Object.entries(value || {}).filter(([, item]) => item !== undefined && item !== null && item !== ""));
}

function protocolForPort(port = {}) {
  const name = String(port.name || "").toLowerCase();
  if (name.includes("grpc")) return "gRPC";
  if (name.includes("https") || Number(port.port) === 443 || Number(port.containerPort) === 443) return "HTTPS";
  if (name.includes("http") || [80, 3000, 8080, 8081, 9080].includes(Number(port.port || port.containerPort))) return "HTTP";
  return String(port.protocol || "TCP").toUpperCase();
}

function parseDependencyToken(token, knownNames) {
  const raw = String(token || "").trim();
  if (!raw) return null;

  let protocol = "TCP";
  let port = null;
  let name = raw;
  try {
    const normalized = /^[a-z]+:\/\//i.test(raw) ? raw : null;
    if (normalized) {
      const url = new URL(normalized);
      name = url.hostname.split(".")[0];
      protocol = url.protocol.replace(":", "").toUpperCase();
      port = url.port ? Number(url.port) : protocol === "HTTPS" ? 443 : 80;
    }
  } catch { /* deterministic fallback below */ }

  if (name === raw) {
    const match = raw.match(/^([a-z0-9]([-a-z0-9]*[a-z0-9])?)(?::([a-zA-Z0-9_-]+))?(?::(\d+))?$/);
    if (match) {
      name = match[1];
      if (match[3]) protocol = match[3].toUpperCase();
      if (match[4]) port = Number(match[4]);
    } else {
      name = raw.split(/[./]/)[0].replace(/[^a-z0-9-]/gi, "").toLowerCase();
    }
  }

  if (!knownNames.has(name)) return null;
  return { name, protocol, port, raw };
}

function dependenciesFromText(text, knownNames) {
  const value = String(text || "");
  const results = [];
  const seen = new Set();

  const urlPattern = /\b(https?|grpc):\/\/([a-z0-9]([-a-z0-9]*[a-z0-9])?)(?:\.[a-z0-9.-]+)?(?::(\d+))?/gi;
  let match;
  while ((match = urlPattern.exec(value))) {
    const name = match[2];
    if (!knownNames.has(name)) continue;
    const key = `${name}|${match[1]}|${match[4] || ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({ name, protocol: match[1].toUpperCase(), port: match[4] ? Number(match[4]) : match[1].toLowerCase() === "https" ? 443 : 80, raw: match[0] });
  }

  for (const name of knownNames) {
    if (new RegExp(`\\b${name}(?:\\.[a-z0-9.-]+)?(?::(\\d+))?\\b`, "i").test(value)) {
      const key = `${name}|TCP|`;
      if (!seen.has(key)) {
        seen.add(key);
        results.push({ name, protocol: "TCP", port: null, raw: name });
      }
    }
  }
  return results;
}

function collectResilienceEvidence(workload) {
  const annotations = workload.metadata?.annotations || {};
  const text = JSON.stringify({
    annotations,
    containers: workload.spec?.template?.spec?.containers || []
  }).toLowerCase();
  const indicators = [
    "timeout", "circuitbreaker", "circuit-breaker", "retry", "retries",
    "resilience4j", "istio.io", "linkerd.io", "outlierdetection"
  ].filter(item => text.includes(item));
  return { present: indicators.length > 0, indicators };
}

function workloadReplicas(item) {
  if (item.kind === "DaemonSet") return item.status?.desiredNumberScheduled ?? 1;
  return item.spec?.replicas ?? 1;
}

function collectContainerFacts(item) {
  const containers = item.spec?.template?.spec?.containers || [];
  const ports = containers.flatMap(container => (container.ports || []).map(port => ({
    name: port.name || null,
    port: port.containerPort,
    protocol: protocolForPort(port)
  })));
  return {
    containers: containers.map(container => ({
      name: container.name,
      image: container.image,
      imagePullPolicy: container.imagePullPolicy || null,
      ports: (container.ports || []).map(port => ({ name: port.name || null, port: port.containerPort, protocol: protocolForPort(port) })),
      resources: container.resources || {},
      readinessProbe: Boolean(container.readinessProbe),
      livenessProbe: Boolean(container.livenessProbe)
    })),
    ports,
    images: containers.map(container => container.image).filter(Boolean),
    hasResourceRequests: containers.length > 0 && containers.every(container => Boolean(container.resources?.requests)),
    hasResourceLimits: containers.length > 0 && containers.every(container => Boolean(container.resources?.limits)),
    hasReadinessProbe: containers.length > 0 && containers.every(container => Boolean(container.readinessProbe)),
    hasLivenessProbe: containers.length > 0 && containers.every(container => Boolean(container.livenessProbe))
  };
}


function referencedConfigMaps(workload = {}) {
  const names = new Set();
  const podSpec = workload.spec?.template?.spec || {};
  for (const container of podSpec.containers || []) {
    for (const env of container.env || []) {
      if (env.valueFrom?.configMapKeyRef?.name) names.add(env.valueFrom.configMapKeyRef.name);
    }
    for (const envFrom of container.envFrom || []) {
      if (envFrom.configMapRef?.name) names.add(envFrom.configMapRef.name);
    }
  }
  for (const volume of podSpec.volumes || []) {
    if (volume.configMap?.name) names.add(volume.configMap.name);
  }
  return [...names];
}

function parseTopPodMetrics(result = {}) {
  const metrics = new Map();
  if (!result.success) return metrics;
  for (const line of String(result.stdout || "").split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 3 || /^NAME$/i.test(parts[0])) continue;
    metrics.set(parts[0], { cpu: parts[1], memory: parts[2], source: "kubectl top pods" });
  }
  return metrics;
}

function podReady(pod = {}) {
  const statuses = pod.status?.containerStatuses || [];
  return pod.status?.phase === "Running" && statuses.length > 0 && statuses.every(item => item.ready === true);
}

function podRestarts(pod = {}) {
  return (pod.status?.containerStatuses || []).reduce((sum, item) => sum + Number(item.restartCount || 0), 0);
}

function imageName(value) {
  return String(value || "").split("@")[0];
}

function buildArchitectureInventory({ namespace, workloads, services, pods, replicaSets, ingresses, networkPolicies, configMaps, nodes, podMetrics, metricsStatus }) {
  const rsOwner = new Map();
  for (const rs of replicaSets) {
    const owner = (rs.metadata?.ownerReferences || []).find(item => item.controller) || (rs.metadata?.ownerReferences || [])[0];
    rsOwner.set(rs.metadata?.name, owner?.name || null);
  }

  const workloadFacts = workloads.map(workload => {
    const name = workload.metadata?.name;
    const node = nodes.find(item => item.id === name) || {};
    return {
      id: name, name, namespace, kind: workload.kind, labels: workload.spec?.template?.metadata?.labels || workload.metadata?.labels || {},
      selector: workload.spec?.selector?.matchLabels || {}, replicas: workloadReplicas(workload),
      readyReplicas: workload.status?.readyReplicas || 0, availableReplicas: workload.status?.availableReplicas || 0,
      updatedReplicas: workload.status?.updatedReplicas || 0, statusKnown: Boolean(workload.status && Object.keys(workload.status).length), generation: workload.metadata?.generation || null,
      observedGeneration: workload.status?.observedGeneration || null, images: node.images || [], services: node.services || [],
      ports: node.ports || [], containers: node.containers || [], configMaps: referencedConfigMaps(workload),
      missingConfigMaps: node.missingConfigMaps || [], resources: node.resources || {}, probes: node.probes || {},
      hpa: node.hpa || { present: false }, pdb: node.pdb || { present: false }, networkPolicy: node.networkPolicy || { present: false },
      resilience: node.resilience || { present: false, indicators: [] }, scheduling: node.scheduling || {}, podPlacement: node.podPlacement || { nodes: [], podCount: 0 }
    };
  }).filter(item => item.name);

  const serviceFacts = services.filter(service => service.metadata?.name && service.metadata.name !== "kubernetes").map(service => {
    const selector = service.spec?.selector || {};
    const matchedWorkloads = workloadFacts.filter(workload => selectorMatches(selector, workload.labels)).map(item => item.name);
    return {
      id: service.metadata.name, name: service.metadata.name, namespace, type: service.spec?.type || "ClusterIP",
      clusterIP: service.spec?.clusterIP || null, externalIPs: service.spec?.externalIPs || [], selector, matchedWorkloads,
      ports: (service.spec?.ports || []).map(port => ({ name: port.name || null, port: port.port, targetPort: port.targetPort || null, protocol: protocolForPort(port) }))
    };
  });

  const podFacts = pods.map(pod => {
    const directOwner = (pod.metadata?.ownerReferences || []).find(item => item.controller) || (pod.metadata?.ownerReferences || [])[0];
    const workloadName = directOwner?.kind === "ReplicaSet" ? rsOwner.get(directOwner.name) : directOwner?.name || null;
    const labels = pod.metadata?.labels || {};
    const matchedServices = serviceFacts.filter(service => selectorMatches(service.selector, labels)).map(item => item.name);
    const containers = pod.spec?.containers || [];
    const statuses = pod.status?.containerStatuses || [];
    return {
      id: pod.metadata?.name, name: pod.metadata?.name, namespace, phase: pod.status?.phase || "Unknown", ready: podReady(pod),
      restarts: podRestarts(pod), nodeName: pod.spec?.nodeName || null, labels, ownerKind: directOwner?.kind || null,
      ownerName: directOwner?.name || null, workloadName, matchedServices, images: containers.map(item => item.image).filter(Boolean),
      imageIDs: statuses.map(item => item.imageID).filter(Boolean), metrics: podMetrics.get(pod.metadata?.name) || null,
      resources: containers.map(container => ({ name: container.name, requests: container.resources?.requests || {}, limits: container.resources?.limits || {} }))
    };
  }).filter(item => item.name);

  for (const service of serviceFacts) {
    service.matchedPods = podFacts.filter(pod => selectorMatches(service.selector, pod.labels)).map(item => item.name);
    service.readyPods = podFacts.filter(pod => pod.ready && selectorMatches(service.selector, pod.labels)).map(item => item.name);
  }

  const replicaSetFacts = replicaSets.map(rs => ({
    id: rs.metadata?.name, name: rs.metadata?.name, namespace, ownerName: rsOwner.get(rs.metadata?.name) || null,
    replicas: rs.spec?.replicas ?? 0, readyReplicas: rs.status?.readyReplicas || 0, availableReplicas: rs.status?.availableReplicas || 0,
    images: (rs.spec?.template?.spec?.containers || []).map(item => item.image).filter(Boolean)
  })).filter(item => item.name);

  const ingressFacts = ingresses.map(ingress => ({
    id: ingress.metadata?.name, name: ingress.metadata?.name, namespace, hosts: (ingress.spec?.rules || []).map(rule => rule.host).filter(Boolean),
    backends: (ingress.spec?.rules || []).flatMap(rule => (rule.http?.paths || []).map(route => ({
      service: route.backend?.service?.name || null, port: route.backend?.service?.port?.number || route.backend?.service?.port?.name || null, path: route.path || "/"
    }))).filter(item => item.service)
  })).filter(item => item.name);

  const networkPolicyFacts = networkPolicies.map(policy => ({
    id: policy.metadata?.name, name: policy.metadata?.name, namespace, podSelector: policy.spec?.podSelector?.matchLabels || {},
    policyTypes: policy.spec?.policyTypes || [], matchedPods: podFacts.filter(pod => selectorMatches(policy.spec?.podSelector?.matchLabels || {}, pod.labels)).map(item => item.name)
  })).filter(item => item.name);

  const configMapFacts = [...configMaps.entries()].map(([name, data]) => ({
    id: name, name, namespace, keys: Object.keys(data || {}), usedBy: workloadFacts.filter(item => item.configMaps.includes(name)).map(item => item.name)
  }));

  const imageFacts = [];
  const seenImages = new Set();
  for (const workload of workloadFacts) {
    for (const image of workload.images || []) {
      const normalized = imageName(image);
      if (!normalized || seenImages.has(normalized)) continue;
      seenImages.add(normalized);
      imageFacts.push({ id: normalized, name: normalized, namespace: "registry", tag: String(image).includes(":") ? String(image).split(":").pop() : "latest" });
    }
  }

  return {
    workloads: workloadFacts, services: serviceFacts, pods: podFacts, replicaSets: replicaSetFacts, ingresses: ingressFacts,
    networkPolicies: networkPolicyFacts, configMaps: configMapFacts, images: imageFacts,
    metrics: { available: metricsStatus.success, source: metricsStatus.success ? "kubectl top pods" : "Unavailable", reason: metricsStatus.success ? null : metricsStatus.error || metricsStatus.stderr || "Metrics API unavailable" }
  };
}

function loadExternalEdges(namespace, knownNames) {
  const file = path.join(__dirname, "..", "..", "external-dependencies.json");
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return (parsed.dependencies || [])
      .filter(dep => (!dep.namespace || dep.namespace === namespace) && knownNames.has(String(dep.from || "").replace(/-(service|deployment)$/i, "")))
      .map(dep => ({
        from: String(dep.from || "").replace(/-(service|deployment)$/i, ""),
        to: String(dep.to || "").replace(/-(service|deployment)$/i, ""),
        protocol: dep.protocol || "TCP",
        port: dep.port || null,
        source: "external-dependencies.json",
        evidence: `Declared external dependency: ${dep.from} -> ${dep.to}`,
        confidence: 0.95,
        external: !knownNames.has(String(dep.to || "").replace(/-(service|deployment)$/i, ""))
      }));
  } catch { return []; }
}

function addEdge(edges, edge) {
  if (!edge.from || !edge.to || edge.from === edge.to) return;
  const id = `${edge.from}->${edge.to}:${edge.protocol || "TCP"}:${edge.port || ""}`;
  if (edges.some(item => item.id === id)) return;
  edges.push({ id, synchronous: /HTTP|HTTPS|GRPC/i.test(edge.protocol || ""), ...edge });
}

function computeGraphMetrics(nodes, edges) {
  const nodeIds = new Set(nodes.map(node => node.id));
  for (const node of nodes) {
    const inbound = edges.filter(edge => edge.to === node.id && nodeIds.has(edge.from));
    const outbound = edges.filter(edge => edge.from === node.id && nodeIds.has(edge.to));
    node.metrics = {
      fanIn: inbound.length,
      fanOut: outbound.length,
      upstream: inbound.map(edge => edge.from),
      downstream: outbound.map(edge => edge.to),
      centrality: Number(((inbound.length + outbound.length) / Math.max(1, nodes.length - 1)).toFixed(2))
    };
  }
}

async function collect(context = {}, registry) {
  const namespace = safeName(context.namespace || "dev", "namespace");
  const connector = registry?.get?.("KUBERNETES");
  if (!connector || typeof connector.json !== "function") throw new Error("KUBERNETES connector with JSON capability is required");

  const resourceQueries = {
    deployments: ["get", "deployments", "-n", namespace, "-o", "json"],
    statefulsets: ["get", "statefulsets", "-n", namespace, "-o", "json"],
    daemonsets: ["get", "daemonsets", "-n", namespace, "-o", "json"],
    services: ["get", "services", "-n", namespace, "-o", "json"],
    ingresses: ["get", "ingresses", "-n", namespace, "-o", "json"],
    pdbs: ["get", "poddisruptionbudgets", "-n", namespace, "-o", "json"],
    hpas: ["get", "horizontalpodautoscalers", "-n", namespace, "-o", "json"],
    networkPolicies: ["get", "networkpolicies", "-n", namespace, "-o", "json"],
    configMaps: ["get", "configmaps", "-n", namespace, "-o", "json"],
    pods: ["get", "pods", "-n", namespace, "-o", "json"],
    replicaSets: ["get", "replicasets", "-n", namespace, "-o", "json"]
  };

  const entries = await Promise.all(Object.entries(resourceQueries).map(async ([key, args]) => [key, await connector.json(args)]));
  const responses = Object.fromEntries(entries);
  const metricsStatus = typeof connector.kubectl === "function"
    ? await connector.kubectl(["top", "pods", "-n", namespace, "--no-headers"])
    : { success: false, error: "Kubernetes connector does not expose metrics command support" };
  const podMetrics = parseTopPodMetrics(metricsStatus);
  if (!["deployments", "statefulsets", "daemonsets", "services"].some(key => responses[key]?.success)) {
    throw new Error("Unable to collect Kubernetes architecture evidence");
  }

  const items = key => responses[key]?.data?.items || [];
  const workloads = [...items("deployments"), ...items("statefulsets"), ...items("daemonsets")];
  const services = items("services");
  const pdbs = items("pdbs");
  const hpas = items("hpas");
  const networkPolicies = items("networkPolicies");
  const pods = items("pods");
  const replicaSets = items("replicaSets");
  const ingresses = items("ingresses");
  const configMaps = new Map(items("configMaps").map(item => [item.metadata?.name, item.data || {}]));

  const nodes = [];
  const workloadByName = new Map();
  for (const workload of workloads) {
    const name = workload.metadata?.name;
    if (!name) continue;
    const labels = workload.spec?.template?.metadata?.labels || workload.metadata?.labels || {};
    const containerFacts = collectContainerFacts(workload);
    const matchingServices = services.filter(service => selectorMatches(service.spec?.selector, labels));
    const matchingPdbs = pdbs.filter(pdb => selectorMatches(pdb.spec?.selector?.matchLabels, labels));
    const matchingHpa = hpas.find(hpa => hpa.spec?.scaleTargetRef?.name === name && String(hpa.spec?.scaleTargetRef?.kind || "").toLowerCase() === workload.kind.toLowerCase());
    const matchingPolicies = networkPolicies.filter(policy => selectorMatches(policy.spec?.podSelector?.matchLabels || {}, labels));
    const servicePorts = matchingServices.flatMap(service => (service.spec?.ports || []).map(port => ({
      service: service.metadata?.name,
      name: port.name || null,
      port: port.port,
      targetPort: port.targetPort || null,
      protocol: protocolForPort(port)
    })));
    const publicServices = matchingServices.filter(service => ["LoadBalancer", "NodePort"].includes(service.spec?.type));
    const resilience = collectResilienceEvidence(workload);

    const node = {
      id: name,
      name,
      namespace,
      kind: workload.kind,
      type: workload.kind,
      labels,
      annotations: workload.metadata?.annotations || {},
      ownerReferences: workload.metadata?.ownerReferences || [],
      replicas: workloadReplicas(workload),
      stateful: workload.kind === "StatefulSet",
      selector: workload.spec?.selector?.matchLabels || {},
      services: matchingServices.map(service => service.metadata?.name).filter(Boolean),
      serviceType: publicServices[0]?.spec?.type || matchingServices[0]?.spec?.type || null,
      publicExposure: publicServices.map(service => ({ name: service.metadata?.name, type: service.spec?.type, ports: service.spec?.ports || [] })),
      ports: servicePorts.length ? servicePorts : containerFacts.ports,
      images: containerFacts.images,
      containers: containerFacts.containers,
      resources: { requests: containerFacts.hasResourceRequests, limits: containerFacts.hasResourceLimits },
      probes: { readiness: containerFacts.hasReadinessProbe, liveness: containerFacts.hasLivenessProbe },
      pdb: { present: matchingPdbs.length > 0, names: matchingPdbs.map(item => item.metadata?.name) },
      hpa: { present: Boolean(matchingHpa), name: matchingHpa?.metadata?.name || null, minReplicas: matchingHpa?.spec?.minReplicas || null, maxReplicas: matchingHpa?.spec?.maxReplicas || null },
      networkPolicy: { present: matchingPolicies.length > 0, names: matchingPolicies.map(item => item.metadata?.name) },
      configMaps: referencedConfigMaps(workload),
      missingConfigMaps: referencedConfigMaps(workload).filter(configMapName => !configMaps.has(configMapName)),
      scheduling: {
        topologySpreadConstraints: workload.spec?.template?.spec?.topologySpreadConstraints || [],
        podAntiAffinity: workload.spec?.template?.spec?.affinity?.podAntiAffinity || null,
        nodeSelector: workload.spec?.template?.spec?.nodeSelector || {}
      },
      podPlacement: { nodes: [], podCount: 0 },
      rollout: {
        statusKnown: Boolean(workload.status && Object.keys(workload.status).length),
        readyReplicas: workload.status?.readyReplicas || 0,
        availableReplicas: workload.status?.availableReplicas || 0,
        updatedReplicas: workload.status?.updatedReplicas || 0,
        generation: workload.metadata?.generation || null,
        observedGeneration: workload.status?.observedGeneration || null
      },
      resilience,
      evidence: compactObject({ workloadUid: workload.metadata?.uid, generation: workload.metadata?.generation })
    };
    nodes.push(node);
    workloadByName.set(name, { workload, node });
  }

  for (const service of services) {
    const name = service.metadata?.name;
    if (!name || name === "kubernetes") continue;
    const matched = nodes.some(node => node.services.includes(name) || node.id === name);
    if (matched) continue;
    nodes.push({
      id: name,
      name,
      namespace,
      kind: "Service",
      type: "Service",
      labels: service.metadata?.labels || {},
      annotations: service.metadata?.annotations || {},
      ownerReferences: service.metadata?.ownerReferences || [],
      replicas: null,
      stateful: false,
      selector: service.spec?.selector || {},
      services: [name],
      serviceType: service.spec?.type || "ClusterIP",
      publicExposure: ["LoadBalancer", "NodePort"].includes(service.spec?.type) ? [{ name, type: service.spec?.type, ports: service.spec?.ports || [] }] : [],
      ports: (service.spec?.ports || []).map(port => ({ service: name, name: port.name || null, port: port.port, targetPort: port.targetPort || null, protocol: protocolForPort(port) })),
      images: [], containers: [], resources: { requests: false, limits: false }, probes: { readiness: false, liveness: false },
      pdb: { present: false, names: [] }, hpa: { present: false, name: null },
      networkPolicy: { present: false, names: [] }, resilience: { present: false, indicators: [] },
      configMaps: [], missingConfigMaps: [], scheduling: { topologySpreadConstraints: [], podAntiAffinity: null, nodeSelector: {} },
      podPlacement: { nodes: [], podCount: 0 }, evidence: { serviceUid: service.metadata?.uid }
    });
  }

  for (const ingress of ingresses) {
    const name = ingress.metadata?.name;
    if (!name) continue;
    nodes.push({
      id: `ingress:${name}`,
      name,
      namespace,
      kind: "Ingress",
      type: "Ingress",
      labels: ingress.metadata?.labels || {},
      annotations: ingress.metadata?.annotations || {},
      ports: [{ port: 443, protocol: "HTTPS" }],
      services: [], publicExposure: [{ name, type: "Ingress" }],
      replicas: null, stateful: false, pdb: { present: false, names: [] }, hpa: { present: false },
      networkPolicy: { present: false, names: [] }, resilience: { present: true, indicators: ["ingress"] }
    });
  }

  const knownNames = new Set(nodes.map(node => node.id).filter(id => !id.startsWith("ingress:")));
  const serviceToNode = new Map();
  for (const node of nodes) {
    for (const serviceName of node.services || []) serviceToNode.set(serviceName, node.id);
    if (!node.id.startsWith("ingress:")) serviceToNode.set(node.id, node.id);
  }
  const edges = [];

  for (const ingress of ingresses) {
    const source = `ingress:${ingress.metadata?.name}`;
    for (const rule of ingress.spec?.rules || []) {
      for (const route of rule.http?.paths || []) {
        const serviceName = route.backend?.service?.name;
        const target = serviceToNode.get(serviceName) || serviceName;
        if (target) addEdge(edges, { from: source, to: target, protocol: "HTTPS", port: route.backend?.service?.port?.number || route.backend?.service?.port?.name || null, source: "Ingress manifest", evidence: `${ingress.metadata?.name} routes to Service/${serviceName}`, confidence: 1 });
      }
    }
  }

  for (const { workload, node } of workloadByName.values()) {
    const annotations = { ...(workload.metadata?.annotations || {}), ...(workload.spec?.template?.metadata?.annotations || {}) };
    for (const key of DEPENDENCY_ANNOTATIONS) {
      const declared = annotations[key];
      if (!declared) continue;
      for (const token of String(declared).split(/[;,\s]+/)) {
        const dep = parseDependencyToken(token, knownNames);
        if (dep) addEdge(edges, { from: node.id, to: serviceToNode.get(dep.name) || dep.name, protocol: dep.protocol, port: dep.port, source: `Annotation ${key}`, evidence: dep.raw, confidence: 1 });
      }
    }

    const podSpec = workload.spec?.template?.spec || {};
    const referencedConfigMaps = new Set();
    for (const container of podSpec.containers || []) {
      for (const env of container.env || []) {
        for (const dep of dependenciesFromText(env.value, knownNames)) addEdge(edges, { from: node.id, to: serviceToNode.get(dep.name) || dep.name, protocol: dep.protocol, port: dep.port, source: `Environment ${container.name}/${env.name}`, evidence: dep.raw, confidence: 0.9 });
        const configMapName = env.valueFrom?.configMapKeyRef?.name;
        if (configMapName) referencedConfigMaps.add(configMapName);
      }
      for (const envFrom of container.envFrom || []) if (envFrom.configMapRef?.name) referencedConfigMaps.add(envFrom.configMapRef.name);
      for (const text of [...(container.command || []), ...(container.args || [])]) {
        for (const dep of dependenciesFromText(text, knownNames)) addEdge(edges, { from: node.id, to: serviceToNode.get(dep.name) || dep.name, protocol: dep.protocol, port: dep.port, source: `Container command ${container.name}`, evidence: dep.raw, confidence: 0.8 });
      }
    }
    for (const volume of podSpec.volumes || []) if (volume.configMap?.name) referencedConfigMaps.add(volume.configMap.name);
    for (const configMapName of referencedConfigMaps) {
      for (const [key, value] of Object.entries(configMaps.get(configMapName) || {})) {
        for (const dep of dependenciesFromText(value, knownNames)) addEdge(edges, { from: node.id, to: serviceToNode.get(dep.name) || dep.name, protocol: dep.protocol, port: dep.port, source: `ConfigMap ${configMapName}/${key}`, evidence: dep.raw, confidence: 0.75 });
      }
    }
  }

  for (const edge of loadExternalEdges(namespace, knownNames)) {
    if (edge.external && !nodes.some(node => node.id === edge.to)) {
      nodes.push({ id: edge.to, name: edge.to, namespace: "external", kind: "ExternalDependency", type: "ExternalDependency", labels: {}, annotations: {}, ports: edge.port ? [{ port: edge.port, protocol: edge.protocol }] : [], services: [], publicExposure: [], replicas: null, stateful: false, pdb: { present: false, names: [] }, hpa: { present: false }, networkPolicy: { present: false, names: [] }, resilience: { present: false, indicators: [] } });
    }
    addEdge(edges, edge);
  }

  for (const node of nodes) {
    if (["Ingress", "ExternalDependency", "Service"].includes(node.kind)) continue;
    const workloadPods = pods.filter(pod => {
      const labels = pod.metadata?.labels || {};
      return selectorMatches(node.selector || {}, labels);
    });
    node.podPlacement = {
      nodes: [...new Set(workloadPods.map(pod => pod.spec?.nodeName).filter(Boolean))],
      podCount: workloadPods.length,
      readyPods: workloadPods.filter(podReady).map(pod => pod.metadata?.name).filter(Boolean)
    };
  }

  computeGraphMetrics(nodes, edges);
  const inventory = buildArchitectureInventory({ namespace, workloads, services, pods, replicaSets, ingresses, networkPolicies, configMaps, nodes, podMetrics, metricsStatus });
  return {
    namespace,
    collectedAt: new Date().toISOString(),
    graph: { namespace, nodes, edges },
    nodesById: Object.fromEntries(nodes.map(node => [node.id, node])),
    inventory,
    namespaceFacts: {
      workloadCount: workloads.length,
      serviceCount: services.filter(item => item.metadata?.name !== "kubernetes").length,
      ingressCount: ingresses.length,
      pdbCount: pdbs.length,
      hpaCount: hpas.length,
      networkPolicyCount: networkPolicies.length,
      podCount: pods.length,
      replicaSetCount: replicaSets.length,
      metricsAvailable: metricsStatus.success,
      sourceStatus: Object.fromEntries(Object.entries(responses).map(([key, result]) => [key, { success: result.success, error: result.success ? null : result.error }]))
    }
  };
}

module.exports = { collect };
