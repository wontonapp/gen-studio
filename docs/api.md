# API

所有 `/api/*`、`/v1/*` 都要 `Authorization: Bearer <AUTH_TOKENS 里的令牌>`。文件链接可以改用签名查询参数（`?exp=&sig=`），这样 `<img>`、`<video>` 不带头也能读。

服务间调用加 `X-On-Behalf-Of: <用户 id>`，任务和配额按这个人算；不带就是令牌自己的用户。

`AUTH_MODE=none` 时免令牌，只适合本机单人。

## OpenAI 兼容

### `POST /v1/images/generations`

```json
{
  "model": "minimax-h3-image",
  "prompt": "雨后街角的橘猫，胶片质感",
  "size": "1024x1024",
  "n": 1,
  "response_format": "url",
  "seed": 42,
  "steps": 6
}
```

- `size`：`auto` 或 `宽x高`，宽高是 32 的倍数，256–4096。
- `n`：1–4。
- `response_format`：`url`（默认）或 `b64_json`。
- 默认同步等到出图；带 `Prefer: respond-async` 立即返回 `202` 和任务对象（`n>1` 时逐个任务跑，返回第一个任务）。

成功（同步）：

```json
{
  "created": 1796355600,
  "data": [{ "url": "https://gen.example.com/api/assets/ast_...?exp=...&sig=...", "asset_id": "ast_..." }],
  "size": "1024x1024",
  "seed": 42,
  "job_id": "job_..."
}
```

### `POST /v1/images/edits`

`multipart/form-data`：

- `image[]`：1–16 张，单张 ≤ `MAX_IMAGE_MB`。
- `prompt`：用 `<Picture 1>` 指第几张图。
- 其它字段和文生图相同。

响应同上。

## 异步生成

视频、音乐、放大都立刻返回 `202` 和任务对象，`Location` 指向任务详情。

```http
POST /v1/videos/generations
{
  "model": "minimax-h3-fl2va",              // 或 minimax-h3-ref2va
  "prompt": "她抬头看向镜头，风把头发吹起来",
  "first_frame_asset_id": "ast_...",        // fl2va 必填
  "last_frame_asset_id": "ast_...",         // 可选，不填就用首帧收尾
  "reference_asset_ids": ["ast_..."],       // ref2va 必填 1–4 张
  "duration_sec": 6,                        // 3 | 6 | 10
  "resolution": "720p",                     // 720p | 1080p
  "with_audio": true,
  "seed": 42
}
```

```http
POST /v1/music/generations
{
  "model": "minimax-music3",
  "prompt": "温暖民谣吉他，女声轻唱，BPM 92",
  "lyrics": "[Verse]\n...",                 // 可选
  "instrumental": false,
  "reference_audio_asset_id": "ast_...",    // 可选，工作流暂未消费
  "duration_sec": 60,                       // 10–300
  "output_format": "mp3",                   // mp3 | wav
  "seed": 42
}
```

```http
POST /v1/upscale
{
  "model": "seedvr2",
  "input_asset_id": "ast_...",              // 图片或视频
  "scale": 2,                               // 2 | 4
  "target_resolution": "4k"                 // 可选
}
```

## 任务

```ts
interface GenJob {
  id: string
  kind: 'image' | 'video' | 'music' | 'upscale'
  model: string
  status: 'queued' | 'loading_model' | 'running' | 'succeeded' | 'failed' | 'cancelled'
  queuePosition?: number
  estimatedWaitSec?: number
  progress: number                 // 0..1
  stageMessage?: string
  params: Record<string, unknown>
  inputs: { assetId: string; url: string; role: string; mime: string }[]
  outputs: {
    assetId: string
    url: string                    // 签名链接，1 小时
    posterUrl?: string
    mime: string
    bytes: number
    width?: number
    height?: number
    durationSec?: number
  }[]
  error?: { code: string; message: string }
  createdAt: number
  finishedAt?: number
}
```

| 接口 | 说明 |
|---|---|
| `GET /api/jobs?kind=&status=&q=&before=&beforeId=&limit=` | 自己的历史，`q` 搜提示词，翻页带上一页的 `nextBefore` 和 `nextId`；响应同时返回这两个字段 |
| `GET /api/jobs/:id` | 任务详情 |
| `GET /api/jobs/:id/events` | SSE，`event: job` 推完整任务；结束就关 |
| `POST /api/jobs/:id/cancel` | 取消（排队中直接取消，跑着的通知 worker 中断） |
| `DELETE /api/jobs/:id` | 删任务和成品文件 |

每个人同时最多 5 个未完成任务，超了返回 `429 queue_full`。

## 文件

| 接口 | 说明 |
|---|---|
| `POST /api/assets` | `multipart/form-data`，字段 `file`；返回 `{assetId,url,mime,bytes,width?,height?,durationSec?}` |
| `GET /api/assets/:id` | 读文件，支持 `Range`；`?download=1` 带下载名 |

识别的类型：PNG / JPEG / WebP，MP3 / WAV / M4A / OGG / FLAC，MP4 / WebM / MOV，以及模型产出的 `text/plain`。单图上限 `MAX_IMAGE_MB`，其它 `MAX_MEDIA_MB`。

## 其它

- `GET /api/config`：`{authMode}`，公开。
- `GET /api/models`：各模型在线 worker 数、队列深度；`dispatchOk=false` 表示调度器连不上。
- `GET /v1/models`：OpenAI 形态的模型列表。
- `GET /healthz`：存活。
- `POST /internal/webhooks/dispatch`：调度器回调，头 `X-Dispatch-Signature: sha256=<HMAC-SHA256(rawBody)>`。

## 错误

`/v1/*` 返回：

```json
{ "error": { "message": "排队满了", "type": "insufficient_quota", "code": "queue_full" } }
```

`/api/*` 返回 `{ "error": { "code": "queue_full", "message": "排队满了" } }`。

类别见 README 的表格。签名链接过期是 `403 url_expired`，重新 `GET /api/jobs/:id` 会拿到新链接。
