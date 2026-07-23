# Integrations Roadmap

This folder is intentionally kept for future evidence connectors.

Planned connectors:

- `github/` or `ghe/` — read manifests, PRs, commits, branch deployments, and change history.
- `cicd/` — Harness/Jenkins/GitHub Actions deployment evidence, failed pipeline RCA, rollback context.
- `monitoring/` — Prometheus/Dynatrace/Splunk/Loki events, metrics, logs, alerts.
- `runbooks/` — internal SRE runbooks and approved remediation playbooks.

Design rule:

Connectors should collect evidence only. The healing execution path must remain controlled by deterministic policy, approval, and audit.
