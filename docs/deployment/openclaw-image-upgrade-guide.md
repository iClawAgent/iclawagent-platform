# iclaw-openclaw Image 升級指南

> **Snapshot notice (2026-12):** This project is paused and no backend environment is currently running. The Fly.io deployment described here was replaced by a Zeabur deployment, which has since been shut down. Hostnames, IDs and accounts have been replaced with example values.

> 建立日期：2026-03-29
> 適用範圍：建置 iclaw-openclaw 複合映像、推送至 Fly Registry、升級會員 Fly Machine instance
>
> ⚠️ **LEGACY（Fly 時代）**：本文的 flyctl / Fly Registry / Fly Machine 流程已不適用。
> 現行流程為 GHCR 複合映像 + Zeabur instance 升級，見 `.claude/skills/iclaw-openclaw-image-ghcr` (not included in this public snapshot)。
> 保留本文僅供映像兩層結構與 tag 規範的歷史參考。

---

## 目錄

1. [映像架構概述](#1-映像架構概述)
2. [Tag 命名規範](#2-tag-命名規範)
3. [前置條件](#3-前置條件)
4. [建置與推送流程](#4-建置與推送流程)
5. [升級單一 Instance](#5-升級單一-instance)
6. [批次升級（Backoffice）](#6-批次升級backoffice)
7. [驗證檢查清單](#7-驗證檢查清單)
8. [回滾程序](#8-回滾程序)
9. [版本歷史](#9-版本歷史)

---

## 1. 映像架構概述

iclaw-openclaw 映像採用**兩層複合結構**：

```
┌─────────────────────────────────────────────────────┐
│  Sidecar Layer (Dockerfile.openclaw-sidecar)         │
│  ├── Bun runtime                                     │
│  ├── pnpm                                            │
│  ├── /opt/iclaw-sidecar/ (Hono HTTP + gateway RPC)   │
│  └── @iclawagent/shared (built)                      │
├─────────────────────────────────────────────────────┤
│  Base Layer (GHCR upstream)                           │
│  ├── Node 24 bookworm-slim                           │
│  ├── openclaw.mjs + dist/ (CLI + Gateway)            │
│  ├── Built-in skills/                                │
│  └── extensions/ (Telegram, etc.)                    │
└─────────────────────────────────────────────────────┘
```

| 元件 | 來源 | 位置 |
|------|------|------|
| OpenClaw 核心 | `ghcr.io/openclaw/openclaw:<version>` | GHCR (公開) |
| Sidecar 程式碼 | `iclawagent-app/packages/iclaw-openclaw-proxy/` | 本地 monorepo |
| Shared 型別 | `iclawagent-app/packages/shared/` | 本地 monorepo |
| 建置定義 | `iclawagent-app/Dockerfile.openclaw-sidecar` | 本地 monorepo |
| Fly 設定 | `iclawagent-app/fly.openclaw-sidecar.toml` | 本地 monorepo |

---

## 2. Tag 命名規範

### 格式

```
iclaw-openclaw:oc.MMDD.sidecar.MMDD
```

| 區段 | 說明 | 來源 |
|------|------|------|
| `oc.MMDD` | OpenClaw 上游版本，取月日 | 版本號 `2026.M.DD` → `oc.MMDD` |
| `sidecar.MMDD` | Sidecar 建置日期 | 建置當天的月日 |

### 範例

| OpenClaw 版本 | 建置日期 | 完整 Tag |
|---------------|---------|----------|
| 2026.3.24 | 2026-03-29 | `oc.0324.sidecar.0329` |
| 2026.4.5 | 2026-04-05 | `oc.0405.sidecar.0405` |
| 2026.3.24 | 2026-04-10 | `oc.0324.sidecar.0410` |

### 完整 Registry 路徑

```
registry.fly.io/iclaw-openclaw:oc.0324.sidecar.0329
```

### 設計原則

- 同一 OpenClaw 版本搭配不同 Sidecar 修訂版可產生不同 tag
- MMDD 格式在一年內唯一，足夠區分版本
- 可一眼辨識 OpenClaw 核心版本與 Sidecar 更新時間

---

## 3. 前置條件

### 工具需求

| 工具 | 用途 | 安裝方式 |
|------|------|----------|
| `flyctl` | Fly.io CLI（建置、推送、管理 Machine） | `brew install flyctl` |
| `pnpm` | Monorepo 套件管理（Sidecar 建置用） | `corepack enable && corepack prepare pnpm@latest` |

### 權限需求

- `flyctl auth login` 已完成，或環境變數 `FLY_API_TOKEN` 已設定
- 有 `iclaw-openclaw` Fly app 的 deploy 權限

### 確認 OpenClaw 版本可用

```bash
# 確認 GHCR 上有對應的 Docker image
TOKEN=$(curl -s "https://ghcr.io/token?scope=repository:openclaw/openclaw:pull" | grep -o '"token":"[^"]*"' | cut -d'"' -f4)
curl -sI -H "Authorization: Bearer $TOKEN" \
  "https://ghcr.io/v2/openclaw/openclaw/manifests/<VERSION>" | head -1
# 預期回應: HTTP/2 200
```

---

## 4. 建置與推送流程

### 4.1 使用 Fly Remote Builder（推薦，無需本地 Docker）

```bash
cd iclawagent-app

flyctl deploy --config fly.openclaw-sidecar.toml \
  --build-only --remote-only \
  --build-arg OPENCLAW_BASE_IMAGE=ghcr.io/openclaw/openclaw:2026.3.24 \
  --image-label oc.0324.sidecar.0329
```

| Flag | 說明 |
|------|------|
| `--build-only` | 僅建置並推送至 Fly Registry，**不部署**到任何 Machine |
| `--remote-only` | 使用 Fly/Depot remote builder，不需要本地 Docker |
| `--build-arg OPENCLAW_BASE_IMAGE=...` | 指定 OpenClaw base image 版本 |
| `--image-label` | 設定 Fly Registry 中的 tag（取代預設的 `deployment-<id>`） |

建置完成後，映像將位於：
```
registry.fly.io/iclaw-openclaw:oc.0324.sidecar.0329
```

### 4.2 使用本地 Docker（適合有 Docker Desktop 的環境）

```bash
cd iclawagent-app

# 認證 Docker 至 Fly Registry
flyctl auth docker

# 建置
docker build -f Dockerfile.openclaw-sidecar \
  --build-arg OPENCLAW_BASE_IMAGE=ghcr.io/openclaw/openclaw:2026.3.24 \
  -t registry.fly.io/iclaw-openclaw:oc.0324.sidecar.0329 .

# 推送
docker push registry.fly.io/iclaw-openclaw:oc.0324.sidecar.0329
```

### 4.3 更新 Dockerfile 預設值

每次升級 OpenClaw 版本後，更新 `Dockerfile.openclaw-sidecar` 第 1 行：

```dockerfile
ARG OPENCLAW_BASE_IMAGE=ghcr.io/openclaw/openclaw:<NEW_VERSION>
```

同時更新 Orchestrator 的 `OPENCLAW_IMAGE_REF` secret：

```bash
fly secrets set OPENCLAW_IMAGE_REF=registry.fly.io/iclaw-openclaw:oc.<MMDD>.sidecar.<MMDD> \
  --app iclaw-orchestrator
```

---

## 5. 升級單一 Instance

### 5.1 透過 Orchestrator API

Orchestrator 已有 `POST /instances/:id/upgrade` 端點。

```bash
# 1. 查找 instanceId（從 Supabase 或 Fly machine list）
fly machine list --app iclaw-openclaw

# 2. 透過 Backoffice API 呼叫升級（需 admin JWT）
curl -X POST https://bo-api.example.com/instances/<INSTANCE_ID>/upgrade \
  -H "Authorization: Bearer <ADMIN_JWT>" \
  -H "Content-Type: application/json" \
  -d '{"imageRef": "registry.fly.io/iclaw-openclaw:oc.0324.sidecar.0329"}'
```

### 5.2 透過 Fly CLI（直接操作 Machine）

```bash
fly machine update <MACHINE_ID> --app iclaw-openclaw \
  --image registry.fly.io/iclaw-openclaw:oc.0324.sidecar.0329 --yes
```

### 升級流程說明

Orchestrator `upgradeInstance()` 執行順序：
1. 取得 Machine 目前 config
2. 合併新的 image ref
3. 呼叫 Fly Machines API update
4. 等待 Machine 進入 `started` 狀態（90 秒超時）
5. 更新 DB 中的 `image_version` 欄位

---

## 6. 批次升級（Backoffice）

Backoffice Instance 頁面支援批次選擇 Instance 並升級至指定映像版本。

### API 端點

| 端點 | 方法 | 說明 |
|------|------|------|
| `POST /instances/:id/upgrade` | POST | 單一 instance 升級 |
| `POST /instances/batch-upgrade` | POST | 批次升級 |

### 批次升級 Request

```json
{
  "instanceIds": ["inst-1", "inst-2", "inst-3"],
  "imageRef": "registry.fly.io/iclaw-openclaw:oc.0324.sidecar.0329"
}
```

### 批次升級 Response

```json
{
  "results": [
    { "instanceId": "inst-1", "ok": true },
    { "instanceId": "inst-2", "ok": true },
    { "instanceId": "inst-3", "ok": false, "error": "instance_not_running" }
  ]
}
```

---

## 7. 驗證檢查清單

升級完成後，依序檢查：

- [ ] Machine 狀態為 `started`
  ```bash
  fly machine status <MACHINE_ID> --app iclaw-openclaw
  ```

- [ ] Gateway 健康檢查通過
  ```bash
  fly ssh console --app iclaw-openclaw --machine <MACHINE_ID> \
    -C "curl -sf http://localhost:18789/health"
  ```

- [ ] OpenClaw 版本正確
  ```bash
  fly ssh console --app iclaw-openclaw --machine <MACHINE_ID> \
    -C "node openclaw.mjs --version"
  ```

- [ ] Sidecar 回應正常
  ```bash
  fly ssh console --app iclaw-openclaw --machine <MACHINE_ID> \
    -C "curl -sf http://localhost:8080/healthz"
  ```

- [ ] Skills Install 功能正常（見 §7.1）

### 7.1 Skills Install 驗證

```bash
# 安裝測試技能
fly ssh console --app iclaw-openclaw --machine <MACHINE_ID> \
  -C "su -s /bin/sh node -c 'OPENCLAW_STATE_DIR=/data node openclaw.mjs skills install agent-browser'"

# 確認技能檔案已安裝
fly ssh console --app iclaw-openclaw --machine <MACHINE_ID> \
  -C "ls -la /data/skills/agent-browser/"

# 確認技能出現在 list 中
fly ssh console --app iclaw-openclaw --machine <MACHINE_ID> \
  -C "su -s /bin/sh node -c 'OPENCLAW_STATE_DIR=/data node openclaw.mjs skills list'"
```

---

## 8. 回滾程序

如果升級後發現問題，可以回滾至前一版本：

### 透過 Fly CLI

```bash
fly machine update <MACHINE_ID> --app iclaw-openclaw \
  --image <PREVIOUS_IMAGE_REF> --yes
```

### 透過 Orchestrator API

```bash
curl -X POST <ORCHESTRATOR_URL>/instances/<INSTANCE_ID>/upgrade \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"imageRef": "<PREVIOUS_IMAGE_REF>"}'
```

### 查找前一版本 Image Ref

```bash
# 從 Fly Registry 列出所有 tag
fly releases --app iclaw-openclaw

# 或從 DB 查詢
# instances 表的 image_version 欄位記錄了每次升級的 image ref
```

---

## 9. 版本歷史

| 日期 | Tag | OpenClaw 版本 | Sidecar 版本 | 備註 |
|------|-----|--------------|-------------|------|
| 2026-03-29 | `oc.0324.sidecar.0329` | 2026.3.24 | 2026-03-29 | 首次採用 GHCR base + 新 tag 格式 |
| _(舊格式)_ | `deployment-<id>` | 不明 | 不明 | Phase 0 部署，Fly 自動產生 tag |
| _(舊格式)_ | `deployment-<id>` | 不明 | 不明 | Phase 0 驗證 |
