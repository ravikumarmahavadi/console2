#!/usr/bin/env bash
set -euo pipefail

IMAGE_REPOSITORY="${IMAGE_REPOSITORY:-yourdockerhubuser/order-api}"
GIT_COMMIT_FULL="${GIT_COMMIT_FULL:-$(git rev-parse HEAD 2>/dev/null || echo local-demo)}"
IMAGE_REFERENCE="${IMAGE_REPOSITORY}:${GIT_COMMIT_FULL}"

docker build --build-arg GIT_COMMIT="$GIT_COMMIT_FULL" --build-arg BUILD_URL="local" -t "$IMAGE_REFERENCE" .
docker push "$IMAGE_REFERENCE"
IMAGE_DIGEST="$(docker inspect --format='{{index .RepoDigests 0}}' "$IMAGE_REFERENCE" | sed 's/.*@//')"
IMMUTABLE_IMAGE="${IMAGE_REPOSITORY}@${IMAGE_DIGEST}"

kubectl apply -f k8s/namespace.yaml
kubectl apply -f k8s/service.yaml
sed -e "s|__IMAGE_REFERENCE__|$IMMUTABLE_IMAGE|g" -e "s|__GIT_COMMIT__|$GIT_COMMIT_FULL|g" -e "s|__IMAGE_DIGEST__|$IMAGE_DIGEST|g" k8s/deployment.yaml | kubectl apply -f -
kubectl annotate deployment/order-api -n demo-selfheal --overwrite topoflow.io/service-id=order-api topoflow.io/commit-sha="$GIT_COMMIT_FULL" topoflow.io/image-digest="$IMAGE_DIGEST" topoflow.io/pipeline-provider=local topoflow.io/pipeline-run-id=local
kubectl rollout status deployment/order-api -n demo-selfheal --timeout=120s
kubectl get deployment,pod,service,endpoints -n demo-selfheal -o wide
