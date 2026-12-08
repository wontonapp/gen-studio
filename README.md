# 工坊（gen-studio）

用一句话或一张图，生成图片、带声音的短视频、音乐，或者把画面放大。一个网页工作台，加一套 OpenAI 兼容的接口，背后由 [vram-dispatch](https://github.com/wontonapp/vram-dispatch) 在 GPU 机上排队调度。

- OpenAI 形态的 `/v1/images/generations`、`/v1/images/edits`，现有 SDK 只改 `base_url` 就能接。
- 视频、音乐、放大是异步任务：提交后拿到排队位次和进度，完成后取成品。
- 自带网页工作台（手机优先、亮暗两套），历史按时间排。
- 不共享数据库，只经 HTTP 和短签名 JWT/令牌和外部系统对接，可以单独装、单独用。

> **模型权重不在本仓库。**
> - MiniMax-H3 / H3-Image / Music3 是 **MiniMax H3 / Music3 Community License**（不是 OSI 开源），有地区、托管服务和营收门槛。落地到美国、欧盟、英国、韩国或年营收超过门槛的，商业使用要自己向 MiniMax 拿授权；本地生成的商业授权可经 [Comfy](https://comfy.org/minimax/license) 购买。
> - SeedVR2 代码和权重是 Apache-2.0。
> - Music3 生成内容对外发布时，按 MiniMax 条款要标明由 AI 生成。
> - 本仓库只有调用代码、ComfyUI 工作流和界面；权重按下面「模型目录」自己放。

## 怎么装

需要 Docker Compose 和一块能跑 20 GB 以上权重的 NVIDIA 卡（H3 系列）。只想先看看界面，可以走假数据模式，不需要显卡。

### 1. 起配置

```bash
git clone --recurse-submodules https://github.com/wontonapp/gen-studio.git
cd gen-studio
cp .env.example .env
```

`.env.example` 里都是 `change-me` 占位值，不换会启动失败。至少换掉：

- `AUTH_TOKENS`：访问令牌，`openssl rand -hex 16` 生成；多个用逗号分开，写成 `名字:令牌` 可以区分人。
- `SIGN_SECRET`：签名文件链接的密钥，`openssl rand -hex 32`。
- `DISPATCH_TOKEN`、`WORKER_TOKEN`：和控制面约定的服务令牌、worker 令牌，各 `openssl rand -hex 16`。

`SERVICE_TOKENS` 默认关；打开后这个令牌能带 `X-On-Behalf-Of` 替任意用户读写、取消和删除，正式部署也要换掉示例值。

### 2. 先看假栈

```bash
docker compose --profile fake up -d --build
```

打开 `http://localhost:3721`，用 `AUTH_TOKENS` 里的令牌登录（`http://localhost:3720` 是 API，反代由网页容器做）。假调度器和它自带的假 worker 会走真实协议，产出是带任务号的文本文件，用来走通提交→排队→进度→成品→历史整条路。

### 3. 接真调度器和 GPU

1. 在一台没有 GPU 的机器上按 [vram-dispatch](https://github.com/wontonapp/vram-dispatch) 的说明起控制面，拿到它的地址和 `WORKER_TOKEN`。
2. 在 GPU 机上起 worker，把本仓库的 runner 地址告诉它：

   ```yaml
   # worker 的 compose 里
   environment:
     CONTROL_PLANE_URL: https://dispatch.example.com
     WORKER_TOKEN: <vram-dispatch 给的>
   # runner 用同一份 args 声明，比如
   command: ["--runner", "http://runner-h3-image:3722"]
   ```

3. 本仓库用 `.env` 里的 `DISPATCH_URL` 指向控制面，按需起 runner：

   ```bash
   docker compose --profile h3-image --profile h3-video --profile music3 --profile seedvr2 up -d --build
   ```

4. `.env` 的 `PUBLIC_BASE_URL` 填浏览器访问这个工坊的地址，`INTERNAL_BASE_URL` 填 GPU 机上的 worker 能访问到的地址（同一 compose 网络里就是 `http://api:3720`）。worker 按这个地址回来取参考图。

单机全家桶（一台 5090 同时跑所有服务）的示意和端口分配见 [`docs/deploy.md`](docs/deploy.md)。

## 怎么用

打开工作台，选图片 / 视频 / 音乐 / 放大，写一句话（图片和视频可以再传参考图、首尾帧），点生成。任务会排在页面上，显示第几位、大概多久、跑到哪一步；成品可以看、下载、再来一版、直接送去放大或当首帧。

网页之外的调用：

```bash
# 文生图，同步返回
curl http://localhost:3720/v1/images/generations \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"prompt":"雨后街角的橘猫，胶片质感","size":"1024x1024"}'

# 请求异步、马上返回任务，自己看进度
curl http://localhost:3720/v1/images/generations \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -H 'Prefer: respond-async' \
  -d '{"prompt":"雪山下的木屋"}'

# 视频（先上传首帧，拿 asset_id）
curl http://localhost:3720/api/assets -H "Authorization: Bearer $TOKEN" -F file=@frame.png
curl http://localhost:3720/v1/videos/generations \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"model":"minimax-h3-fl2va","prompt":"她抬头看向镜头","first_frame_asset_id":"ast_...","duration_sec":6}'

curl http://localhost:3720/api/jobs/$JOB_ID -H "Authorization: Bearer $TOKEN"
```

完整接口、错误码和返回形状见 [`docs/api.md`](docs/api.md)。服务间调用可以带 `X-On-Behalf-Of: <用户 id>`，让调度按人公平排队。

## 模型目录

权重不进仓库，按 runner 分目录挂在宿主上，由 `MODELS_DIR` 指过去（默认 `./models`）。文件名要和 `runners/*/workflows/` 里的工作流一致：

```text
models/
├── h3-image/
│   ├── diffusion_models/minimax_h3_image_pruned_int8_convrot.safetensors
│   ├── text_encoders/{qwen3vl_32b_minimax_h3_int8_convrot,qwen3.5_9b_w4a8_gptq}.safetensors
│   └── vae/minimax_h3_image_vae_fp16.safetensors
├── h3-video/
│   ├── diffusion_models/{minimax_h3_fl2va_pruned_int8_convrot,minimax_h3_ref2va_pruned_int8_convrot}.safetensors
│   ├── text_encoders/qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors
│   ├── vae/{minimax_h3_video_vae_int8_convrot,minimax_h3_audio_vae_fp32}.safetensors
│   └── loras/{minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16,minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16}.safetensors
├── music3/
│   ├── diffusion_models/minimax_music3_dit_fp16.safetensors
│   ├── text_encoders/minimax_music3_text_encoder_pruned_int8_convrot.safetensors
│   └── vae/minimax_music3_dav.safetensors
└── seedvr2/
    ├── diffusion_models/seedvr2_3b_int8_convrot.safetensors
    └── vae/seedvr2_ema_vae_fp16.safetensors
```

权重来源和下载页见 [`docs/runners.md`](docs/runners.md)。机器内存小于 128 GB 时请选 INT8 检查点；H3-Image 一些构建要 INT8 才放得下 32 GB 卡。

## 错误怎么分

工作台和接口按同一套类别报错，前端会把它们翻成人话：

| 类别 | HTTP | 什么情况 |
|---|---|---|
| `queue_full` | 429 | 调度器配额满，或你自己的任务排到了 5 个 |
| `model_offline` | 503 | 没有在线 worker 能跑这个模型 |
| `content_rejected` | 422 | 模型/审核拒绝了内容，失败任务上带 |
| `invalid_params` | 422 | 参数不合规范 |
| `upstream_error` | 502 | 调度器挂了、worker 掉了、产物取不回来 |
| `timeout` | 504 | 超过模型的时间上限 |

任务失败时 `GET /api/jobs/:id` 里的 `error.code` 是上表的子集，`message` 是可以给人看的一句。接口错误在 `/v1/*` 用 OpenAI 的 `{error:{message,type,code}}` 形状，在 `/api/*` 用 `{error:{code,message}}`。

## 开发

```bash
git submodule update --init --recursive
npm install
npm ci --prefix vendor/vram-dispatch/control-plane
npm run build --prefix vendor/vram-dispatch/control-plane
python3 -m venv .cache/py
.cache/py/bin/pip install -r vendor/vram-dispatch/fake-worker/requirements.txt
# 三个终端：
scripts/dev-dispatch.sh
cd apps/api && AUTH_MODE=none HOST=127.0.0.1 SIGN_SECRET=3f8a1c6e9b4d7f2a5c0e8d3b6a1f9c4e7d2b5a8f0c3e6b9d1a4f7c2e5b8d0a3f DISPATCH_TOKEN=6b2e9f4a7c1d8e5b3a0f6c9d2e7b4a1f DATA_DIR=/tmp/studio npx tsx src/server.ts
cd apps/web && GEN_STUDIO_API=http://127.0.0.1:3720 npx vite
```

- `npm run typecheck`、`npm run lint`、`npm test`（API 用 `node:test` 起真的 vram-dispatch 控制面和它自带的假 worker，网页用 Vitest）。
- runner 测试：`pip install -r runners/common/requirements.txt pytest pytest-asyncio aiohttp pillow && python -m pytest runners/tests`，用一个假 ComfyUI 验证协议和参数注入。
- 端到端：`npx playwright test`，要一个起了假栈的地址。
- 目录：`apps/api` 网关、`apps/web` 工作台、`runners/` 各模型 runner 与共享协议、`vendor/vram-dispatch` 固定提交的联调控制面。

源码要求 TypeScript strict、单文件 ≤ 800 行、函数 ≤ 100 行；新增依赖写许可证；测试只测行为和契约，不做快照。

## 许可证

本仓库代码的许可证待定；模型权重各自的许可见上。运行期依赖：

- ComfyUI 容器（GPL-3.0，独立进程，只走 HTTP/WS）
- FFmpeg（LGPL-2.1，独立进程调用）
- Fastify（MIT）、@fastify/multipart（MIT）、React（MIT）、React Router（MIT）、Vite（MIT）、vite-plugin-pwa（MIT）、Tailwind CSS（MIT）、kubai-icons-react（MIT）、clsx（MIT）、tailwind-merge（MIT）、@fontsource-variable/geist（OFL-1.1）
- Python: FastAPI（MIT）、httpx（BSD-3）、websockets（BSD-3）、pydantic（MIT）、uvicorn（BSD-3）

[SethRobinson/comfyui-workflow-to-api-converter-endpoint](https://github.com/SethRobinson/comfyui-workflow-to-api-converter-endpoint)（MIT）

ComfyUI 工作流来自 [Comfy-Org/workflow_templates](https://github.com/Comfy-Org/workflow_templates)（MIT）。
