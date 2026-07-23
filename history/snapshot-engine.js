const fs = require("fs");
const path = require("path");

const snapshotsFile = path.join(__dirname, "snapshots.json");

function loadSnapshots() {
  if (!fs.existsSync(snapshotsFile)) {
    return [];
  }

  try {
    const data = fs.readFileSync(snapshotsFile, "utf8");
    return JSON.parse(data || "[]");
  } catch (err) {
    console.error("Error loading snapshots:", err.message);
    return [];
  }
}

function saveSnapshot(namespace, topology) {
  const snapshots = loadSnapshots();

  const snapshot = {
    id: `snapshot-${Date.now()}`,
    timestamp: new Date().toISOString(),
    namespace,
    nodeCount: topology.nodes?.length || 0,
    edgeCount: topology.edges?.length || 0,
    riskCount: topology.risks?.length || 0,
    highRiskCount: (topology.risks || []).filter(r => r.severity === "HIGH").length,
    mediumRiskCount: (topology.risks || []).filter(r => r.severity === "MEDIUM").length,
    infoRiskCount: (topology.risks || []).filter(r => r.severity === "INFO").length,
    nodes: topology.nodes || [],
    edges: topology.edges || [],
    risks: topology.risks || []
  };

  snapshots.push(snapshot);

  fs.writeFileSync(snapshotsFile, JSON.stringify(snapshots, null, 2));

  return snapshot;
}

function getSnapshots(namespace) {
  const snapshots = loadSnapshots();

  if (!namespace) {
    return snapshots;
  }

  return snapshots.filter(s => s.namespace === namespace);
}

function getLatestSnapshot(namespace) {
  const snapshots = getSnapshots(namespace);

  if (!snapshots.length) {
    return null;
  }

  return snapshots[snapshots.length - 1];
}

function getPreviousSnapshot(namespace) {
  const snapshots = getSnapshots(namespace);

  if (snapshots.length < 2) {
    return null;
  }

  return snapshots[snapshots.length - 2];
}

function compareSnapshots(previous, latest) {
  if (!previous || !latest) {
    return {
      hasPreviousSnapshot: false,
      changes: [],
      summary: "Not enough history available yet. Generate at least two topology snapshots."
    };
  }

  const changes = [];

  const previousNodes = previous.nodes || [];
  const latestNodes = latest.nodes || [];

  const previousNodeMap = new Map(previousNodes.map(n => [n.id, n]));
  const latestNodeMap = new Map(latestNodes.map(n => [n.id, n]));

  latestNodes.forEach(node => {
    if (!previousNodeMap.has(node.id)) {
      changes.push({
        type: "NODE_ADDED",
        severity: "INFO",
        resource: node.id,
        message: `New ${node.type} added: ${node.label || node.id}`
      });
    }
  });

  previousNodes.forEach(node => {
    if (!latestNodeMap.has(node.id)) {
      changes.push({
        type: "NODE_DELETED",
        severity: "MEDIUM",
        resource: node.id,
        message: `${node.type} deleted: ${node.label || node.id}`
      });
    }
  });

  latestNodes.forEach(node => {
    const oldNode = previousNodeMap.get(node.id);

    if (!oldNode) return;

    if (oldNode.image !== node.image) {
      changes.push({
        type: "IMAGE_CHANGED",
        severity: "HIGH",
        resource: node.id,
        message: `${node.id} image changed from ${oldNode.image || "N/A"} to ${node.image || "N/A"}`
      });
    }

    if (oldNode.replicas !== node.replicas) {
      changes.push({
        type: "REPLICA_CHANGED",
        severity: "HIGH",
        resource: node.id,
        message: `${node.id} replicas changed from ${oldNode.replicas || 0} to ${node.replicas || 0}`
      });
    }

    if (oldNode.status !== node.status) {
      changes.push({
        type: "STATUS_CHANGED",
        severity: "MEDIUM",
        resource: node.id,
        message: `${node.id} status changed from ${oldNode.status || "N/A"} to ${node.status || "N/A"}`
      });
    }

    if (oldNode.ready !== node.ready) {
      changes.push({
        type: "READINESS_CHANGED",
        severity: "MEDIUM",
        resource: node.id,
        message: `${node.id} readiness changed from ${oldNode.ready} to ${node.ready}`
      });
    }

    if (oldNode.restartCount !== node.restartCount) {
      changes.push({
        type: "RESTART_COUNT_CHANGED",
        severity: "MEDIUM",
        resource: node.id,
        message: `${node.id} restart count changed from ${oldNode.restartCount || 0} to ${node.restartCount || 0}`
      });
    }
  });

  if (previous.riskCount !== latest.riskCount) {
    changes.push({
      type: "RISK_COUNT_CHANGED",
      severity: "MEDIUM",
      resource: latest.namespace,
      message: `Total risks changed from ${previous.riskCount} to ${latest.riskCount}`
    });
  }

  if (previous.highRiskCount !== latest.highRiskCount) {
    changes.push({
      type: "HIGH_RISK_CHANGED",
      severity: "HIGH",
      resource: latest.namespace,
      message: `High risks changed from ${previous.highRiskCount} to ${latest.highRiskCount}`
    });
  }

  return {
    hasPreviousSnapshot: true,
    previousSnapshotId: previous.id,
    latestSnapshotId: latest.id,
    previousTimestamp: previous.timestamp,
    latestTimestamp: latest.timestamp,
    changeCount: changes.length,
    changes,
    summary:
      changes.length === 0
        ? "No architecture changes detected between the last two snapshots."
        : `${changes.length} architecture change(s) detected between the last two snapshots.`
  };
}

function getLatestChanges(namespace) {
  const previous = getPreviousSnapshot(namespace);
  const latest = getLatestSnapshot(namespace);

  return compareSnapshots(previous, latest);
}

module.exports = {
  saveSnapshot,
  getSnapshots,
  getLatestSnapshot,
  getPreviousSnapshot,
  compareSnapshots,
  getLatestChanges
};