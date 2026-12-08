# ComfyUI runs as a separate GPL-3.0 process; this image only talks HTTP/WS.
FROM python:3.12-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends git curl ffmpeg libgl1 libglib2.0-0 \
  && rm -rf /var/lib/apt/lists/*
RUN git clone https://github.com/comfyanonymous/ComfyUI.git /comfy \
  && git -C /comfy checkout 237920dcce5b5c100e91789f9058c486ceeb60cc
RUN git clone https://github.com/SethRobinson/comfyui-workflow-to-api-converter-endpoint.git /comfy/custom_nodes/workflow-converter \
  && git -C /comfy/custom_nodes/workflow-converter checkout bc8538278f82053b3ca10a44d62d02596f8e1a37 \
  && rm -rf /comfy/custom_nodes/workflow-converter/.git
RUN pip install --no-cache-dir -r /comfy/requirements.txt
COPY runners/common/requirements.txt /tmp/runner-requirements.txt
RUN pip install --no-cache-dir -r /tmp/runner-requirements.txt
COPY runners/common/runner /runner/common/runner
COPY runners/h3-image/main.py /runner/app/main.py
COPY runners/h3-image/workflows /runner/workflows
COPY runners/start.sh /runner/start.sh
ENV PYTHONPATH=/runner/common
ENV RUNNER_PORT=3722
EXPOSE 3722
CMD ["/runner/start.sh"]
