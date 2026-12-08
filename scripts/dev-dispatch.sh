#!/usr/bin/env bash
# 本地开发用：起固定提交的 vram-dispatch 控制面和它自带的假 worker（3730）。
set -euo pipefail
cd "$(dirname "$0")/.."
root=$PWD
py=${PYTHON:-$root/.cache/py/bin/python}
[ -x "$py" ] || { echo "先按 README 的开发一节装 .cache/py"; exit 1; }
[ -f vendor/vram-dispatch/control-plane/dist/index.js ] || { echo "先按 README 的开发一节构建控制面"; exit 1; }
dir=$(mktemp -d)
trap 'kill ${worker:-} ${control:-} 2>/dev/null || true; rm -rf "$dir"' EXIT
env \
  HOST=127.0.0.1 PORT=3730 \
  API_TOKEN=6b2e9f4a7c1d8e5b3a0f6c9d2e7b4a1f \
  WORKER_TOKEN=4a8f2c6e9d1b7f3a5c0e8d2b6a4f9c1e \
  DB_PATH="$dir/dispatch.db" ARTIFACTS_DIR="$dir/artifacts" \
  SCHEDULER_TICK_MS=200 LOG_LEVEL=warn \
  node --disable-warning=ExperimentalWarning vendor/vram-dispatch/control-plane/dist/index.js &
control=$!
for _ in $(seq 1 100); do curl -sf http://127.0.0.1:3730/healthz >/dev/null && break; sleep 0.1; done
env \
  CONTROL_PLANE_URL=http://127.0.0.1:3730 \
  WORKER_TOKEN=4a8f2c6e9d1b7f3a5c0e8d2b6a4f9c1e \
  FAKE_NAME=dev-worker FAKE_JOB_SEC=1.5 FAKE_ADMIN_PORT=3719 \
  FAKE_MODELS='[{"modelKey":"minimax-h3-image","needMib":1000,"policy":"ephemeral"},{"modelKey":"minimax-h3-fl2va","needMib":1000,"policy":"ephemeral"},{"modelKey":"minimax-h3-ref2va","needMib":1000,"policy":"ephemeral"},{"modelKey":"minimax-music3","needMib":1000,"policy":"ephemeral"},{"modelKey":"seedvr2","needMib":1000,"policy":"ephemeral"}]' \
  "$py" vendor/vram-dispatch/fake-worker/fake_worker.py &
worker=$!
echo "控制面 http://127.0.0.1:3730，假 worker 已起；Ctrl-C 停止。"
wait
