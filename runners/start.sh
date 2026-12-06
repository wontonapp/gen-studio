#!/bin/sh
# ComfyUI on loopback, then the runner contract on loopback; only the runner
# port leaves the container.
set -eu
cd /comfy
python main.py --listen 127.0.0.1 --port 8188 >/tmp/comfy.log 2>&1 &
for _ in $(seq 1 180); do
  if curl -sf http://127.0.0.1:8188/system_stats >/dev/null 2>&1; then break; fi
  sleep 1
done
cd /runner
exec python app/main.py
