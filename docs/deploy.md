# 部署

推荐拆开：控制面和工坊放普通机器，GPU 机只跑 worker 和 runner。

```text
                      ┌─────────────────────────────┐
 浏览器 ── HTTPS ───▶ │ 反代（Caddy/nginx）          │
                      │  /apps/gen → gen-studio:80  │
                      │  /dispatch → dispatch:3730  │
                      └──────────────┬──────────────┘
                                     │
                    ┌────────────────┴────────────────┐
                    │ 控制面机                          │
                    │  vram-dispatch-control          │
                    │  gen-studio（api + web）          │
                    │  SeaweedFS（多机产物，可选）       │
                    └────────────────┬────────────────┘
                                     │ worker 上报 / 领单
                    ┌────────────────┴────────────────┐
                    │ GPU 机（5090 32 GB）              │
                    │  vram-dispatch-worker           │
                    │  runner-h3-image / h3-video     │
                    │  runner-music3 / runner-seedvr2 │
                    │  其他进程（worker 会避让）        │
                    └─────────────────────────────────┘
```

## 端口

本仓库占 3720–3739：

| 端口 | 用途 |
|---|---|
| 3720 | API |
| 3721 | 网页 |
| 3722 / 3723 / 3725 / 3726 | h3-image / h3-video / music3 / seedvr2 runner |
| 3730 / 3731 | 假调度器 / 假 worker 的管理口（只在 fake 档） |

## 要点

- **只暴露 80/443。** runner 和 API 放在内网；网页容器的 nginx 已经反代 `/api`、`/v1`、`/internal`。
- `PUBLIC_BASE_URL` 是浏览器访问的地址，`INTERNAL_BASE_URL` 是 GPU 机能访问的地址。签发的素材链接由 GPU 机去取，别填成 `localhost`。
- 同一个 worker 可以用 `--runner` 挂多个 runner；`need_mib` 不同的模型会按显存准入公式排队，不用手工分卡。
- seedvr2 用 `ephemeral` 策略，跑完立即还显存；H3 和 Music3 默认 `on_demand`，空闲 10 分钟后释放。
- 产物默认留在 `data` 卷上，`RETENTION_DAYS` 天后自动清。多机或大文件请给控制面配 S3 兼容存储（SeaweedFS），只把少量缩略图留在本地。
- 备份 `SIGN_SECRET` 和 `.env`；丢了签名密钥，旧链接就全失效。

## 该和谁放一起

- GPU 机上一台只挂一个模型族时，直接 `docker compose --profile <模型> up -d`；同一张卡挂多个 runner 也可以，worker 按显存挑。
- ComfyUI 是 GPL-3.0，独立容器跑，不链接进本仓库代码。
- 权重体积大，放在宿主盘上做只读挂载，不进镜像、不进 git。
