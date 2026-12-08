# Runner

每个模型族一个容器，里面是固定版本的上游 ComfyUI（GPL-3.0，独立进程）和一个薄 HTTP runner。runner 在容器里听 `RUNNER_HOST`（默认 `0.0.0.0`），compose 宿主端口绑回环；由同一台的 vram-dispatch worker 调。它不懂队列和显存，只负责把一次任务翻译成 ComfyUI 工作流、回传进度、把成品写进共享产物目录。设置 `RUNNER_TOKEN` 时所有 `/runner/*` 要带 `X-Runner-Token`。

## 协议（worker → runner）

五个端点，全部 JSON：

```http
GET  /runner/info
# 200 {"models":[{"modelKey","needMib","runtimeHeadroomMib","loadSecEst","policy"}]}

POST /runner/load       {"modelKey": "minimax-h3-image"}   # 确认 ComfyUI 在、模型名认识
POST /runner/unload     {"modelKey": "..."}                # POST /free，卸权重、清显存

POST /runner/run
{
  "jobId": "job_...",
  "modelKey": "minimax-h3-image",
  "input": {
    "prompt": "...",
    "width": 1024, "height": 1024, "seed": 42, "steps": 6,
    "images": ["https://gen.example.com/api/assets/ast_...?exp=...&sig=..."]
  }
}
# 200 text/event-stream：
# event: progress  data: {"stage":"running","progress":0.4,"step":2,"totalSteps":6,"message":"第 2 / 6 步"}
# event: artifact  data: {"name":"out.png","mime":"image/png","path":"/runner-artifacts/<jobId>/out.png"}
# event: done      data: {}
# event: error     data: {"code":"runner_crashed","retryable":true,"message":"..."}

POST /runner/interrupt {"jobId": "job_..."}
```

`jobId` 只允许 `A-Za-z0-9._-`。产物写到 `RUNNER_ARTIFACT_DIR`（compose 里是宿主机 `data/runner-artifacts`），worker 必须挂同一个目录，按 `artifact` 事件的 `path` 取文件再上传控制面。

输入里的素材是 gen-studio 签发的短期 URL，runner 自己下载后交给 ComfyUI；`ALLOWED_ASSET_ORIGINS` 限制允许的素材源，`MAX_ASSET_BYTES` 限制单个下载大小。

## 模型

| model_key | 工作流 | 显存（声明） | 权重 |
|---|---|---|---|
| `minimax-h3-image` | 文生图 / 参考图编辑 | 23500 MiB | [Hugging Face](https://huggingface.co/MiniMaxAI/MiniMax-H3-Image) 或 Comfy-Org 镜像 |
| `minimax-h3-fl2va` | 首尾帧带声视频 | 27500 MiB | [Comfy-Org/MiniMax-H3](https://huggingface.co/Comfy-Org/MiniMax-H3) |
| `minimax-h3-ref2va` | 参考图带声视频 | 27500 MiB | 同上 |
| `minimax-music3` | 词曲生成 | 23500 MiB | [Comfy-Org/MiniMax-Music-3](https://huggingface.co/Comfy-Org/MiniMax-Music-3) |
| `seedvr2` | 图/视频放大 | 9000 MiB | [Comfy-Org/SeedVR2](https://huggingface.co/Comfy-Org/SeedVR2) |

需要的文件名和目录在 README 的「模型目录」；工作流文件在 `runners/*/workflows/`。权重许可：

- **MiniMax-H3 / H3-Image / Music3**：MiniMax Community License，非 OSI。地区（美国、欧盟、英国、韩国）、第三方托管和营收超过门槛都要商业授权；本地生成的商业授权经 Comfy 购买。
- **SeedVR2**：Apache-2.0。

## 起 runner

```bash
docker compose --profile h3-image up -d --build
```

镜像内会先起 ComfyUI（127.0.0.1:8188），再起 runner。ComfyUI 固定在 [comfyanonymous/ComfyUI@237920d](https://github.com/comfyanonymous/ComfyUI/commit/237920dcce5b5c100e91789f9058c486ceeb60cc)，工作流由 [workflow-to-api-converter](https://github.com/SethRobinson/comfyui-workflow-to-api-converter-endpoint) 在 runner 启动后第一次用到时转换并缓存，节点结构跟着 ComfyUI 版本走。

单个 runner 的端口：h3-image 3722、h3-video 3723、music3 3725、seedvr2 3726；compose 只绑宿主机 `127.0.0.1`。

## 加一个模型

1. 在 `runners/<名字>/workflows/` 放上游 UI 格式工作流。
2. 新建 `main.py`：继承 `runner.base.ComfyRunner`，实现 `pick_workflow` 和 `patch`（按 `class_type` 找节点，只改参数）。
3. 起应用：`serve(你的类, 端口)`；Dockerfile 照抄现有 runner，改目录和 `RUNNER_PORT`。
4. 在 `apps/api/src/config.ts` 的 `MODELS` 里登记 `model_key`，接口按 `kind` 走 `prepare()` 映射。
