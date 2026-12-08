#!/bin/sh
# ComfyUI on loopback, then the runner contract on loopback; only the runner
# port leaves the container. The parent stops both children together.
set -eu
cd /comfy
python main.py --listen 127.0.0.1 --port 8188 >/tmp/comfy.log 2>&1 &
comfy=$!
ready=0
for _ in $(seq 1 180); do
  if curl -sf http://127.0.0.1:8188/system_stats >/dev/null 2>&1; then ready=1; break; fi
  kill -0 "$comfy" 2>/dev/null || break
  sleep 1
done
if [ "$ready" -ne 1 ]; then
  echo "ComfyUI 没起来" >&2
  tail -50 /tmp/comfy.log >&2 || true
  kill "$comfy" 2>/dev/null || true
  exit 1
fi
cd /runner
python app/main.py &
runner=$!
trap 'kill -TERM "$runner" "$comfy" 2>/dev/null || true; wait || true' INT TERM
while kill -0 "$comfy" 2>/dev/null && kill -0 "$runner" 2>/dev/null; do
  sleep 1
done
kill -TERM "$runner" "$comfy" 2>/dev/null || true
wait || true
echo "ComfyUI 或 runner 退出了" >&2
exit 1
