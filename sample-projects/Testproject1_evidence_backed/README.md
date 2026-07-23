# Testproject1 — Evidence-Backed Order API

This is the recreated controlled test project for the K8SAI V25.1 evidence-backed path:

```text
GitHub commit → Jenkins build → immutable image digest → Kubernetes deployment revision → application health → K8SAI delivery evidence
```

## Safety scope

- Namespace: `demo-selfheal`
- Deployment/Service: `order-api`
- Production use: disabled/not intended
- Controlled pipeline failure: Jenkins parameter `SIMULATE_PIPELINE_FAILURE=true`
- Controlled runtime tests: scale to zero or set an invalid image only in `demo-selfheal`

## Local application test

```bash
npm test
npm start
curl http://127.0.0.1:3000/health
```

## Initial Kubernetes deployment

Update `IMAGE_REPOSITORY` first, then:

```bash
export IMAGE_REPOSITORY="yourdockerhubuser/order-api"
./scripts/deploy-local.sh
```

## Jenkins configuration

Create a Pipeline job named `Testproject1` using this repository's `Jenkinsfile`.

Optional Jenkins credentials:

- Registry username/password credential ID, supplied through `DOCKER_CREDENTIALS_ID`
- K8SAI secret-text credential ID, supplied through `K8SAI_EVIDENCE_TOKEN_CREDENTIAL_ID`

The secret-text value must match `DELIVERY_EVIDENCE_TOKEN` in the K8SAI `.env` file.

## Verify

```bash
kubectl get deployment,pod,service,endpoints -n demo-selfheal -o wide
kubectl rollout history deployment/order-api -n demo-selfheal
kubectl get deployment/order-api -n demo-selfheal -o jsonpath='{.metadata.annotations}'
```

K8SAI evidence endpoints:

```bash
curl http://127.0.0.1:3001/api/enterprise/services/order-api/flow
curl http://127.0.0.1:3001/api/enterprise/delivery-evidence/order-api
curl http://127.0.0.1:3001/api/enterprise/delivery-evidence/verify
curl http://127.0.0.1:3001/api/enterprise/audit/verify
```
