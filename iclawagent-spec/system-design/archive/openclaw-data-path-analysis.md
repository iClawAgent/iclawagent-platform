# iClawAgent OpenClaw 資料路徑與備份遷移分析

> Review timestamp: 2026-06-04
> Review result: Archived during system-design/source review. This document is kept for history only because its core assumptions no longer match the current Zeabur-first implementation, native state root, Telegram relay, or implemented runtime APIs.
> Current references: iclawagent-spec/system-design/iClawAgent-c4-architecture.md, iclawagent-spec/system-design/network-contract.md, iclawagent-spec/system-design/iClawAgent-llm-integration-overview.md, iclawagent-spec/system-design/openclaw-native-skills-operation-design.md.


> 本文件分析 iClawAgent 平台中 OpenClaw 容器的資料儲存路徑設定機制，以及在 Zeabur Provider 環境下的備份遷移方案。
>
> 基線文件：[OpenClaw Docker 備份與遷移完整指南](../../survey/openclaw-research-docker-backup-migration.md)、[C4 架構](../iClawAgent-c4-architecture.md)、[備份還原設計](iClawAgent-openclaw-backup-restore-design.md)。
>
> 現行 Provider：**Zeabur Dedicated Server**（已取代 Fly.io Machines）

---

## 目錄

- [1. 路徑對映總覽](#1-路徑對映總覽)
- [2. 路徑覆寫機制詳解](#2-路徑覆寫機制詳解)
- [3. Zeabur Provider 架構](#3-zeabur-provider-架構)
- [4. 備份檔案清單（Zeabur 環境）](#4-備份檔案清單zeabur-環境)
- [5. Zeabur 環境下的備份方案比較](#5-zeabur-環境下的備份方案比較)
- [6. 遷移考量](#6-遷移考量)

---

## 1. 路徑對映總覽

OpenClaw 原生 Docker Image 預設將所有可變狀態存放於 `/home/node/.openclaw`。iClawAgent 透過環境變數和 Volume 掛載將其覆寫至 `/data`。


| 維度              | OpenClaw 原生預設                                | iClawAgent 實際設定       | 設定來源                                                                    |
| --------------- | -------------------------------------------- | --------------------- | ----------------------------------------------------------------------- |
| **State 目錄**    | `/home/node/.openclaw`                       | `/data`               | 環境變數 `OPENCLAW_STATE_DIR`                                               |
| **主設定檔**        | `/home/node/.openclaw/openclaw.json`         | `/data/openclaw.json` | `OPENCLAW_CONFIG_PATH`（bootstrap-cmd 預設值）                               |
| **Credentials** | `/home/node/.openclaw/credentials/`          | `/data/credentials/`  | bootstrap-cmd `mkdir -p`                                                |
| **Workspace**   | `/home/node/.openclaw/workspace/`            | `/data/workspace/`    | 隨 `OPENCLAW_STATE_DIR`                                                  |
| **Memory**      | `/home/node/.openclaw/memory/`               | `/data/memory/`       | 隨 `OPENCLAW_STATE_DIR`                                                  |
| **Skills**      | `/home/node/.openclaw/skills/`               | `/data/skills/`       | Sidecar `OPENCLAW_DEFAULTS.stateDir`                                    |
| **Volume 掛載路徑** | N/A（原生為 bind mount 至 `/home/node/.openclaw`） | `/data`               | `ZEABUR_DEFAULTS.volumeMountPath` / `OPENCLAW_DEFAULTS.volumeMountPath` |


---

## 2. 路徑覆寫機制詳解

### 2.1 `shared/config.ts` — 中心化常數定義

所有路徑相關常數定義於 `packages/shared/src/config.ts`：

```typescript
// OpenClaw Instance Defaults
export const OPENCLAW_DEFAULTS = {
  stateDir: "/data",              // OPENCLAW_STATE_DIR 環境變數值
  volumeMountPath: "/data",       // Fly.io Volume 掛載路徑
  // ...
} as const;

// Zeabur Defaults
export const ZEABUR_DEFAULTS = {
  volumeMountPath: "/data",       // Zeabur Volume 掛載路徑
  // ...
} as const;
```

`stateDir` 與 `volumeMountPath` 皆設為 `/data`，確保 Volume 掛載目錄即為 OpenClaw 的 state 目錄。

### 2.2 環境變數注入 — `provision.ts`

Orchestrator 佈建實例時，透過 `commonEnv` 將 `OPENCLAW_STATE_DIR` 注入容器環境：

```typescript
const commonEnv: Record<string, string> = {
  OPENCLAW_STATE_DIR: OPENCLAW_DEFAULTS.stateDir,  // "/data"
  // ...
};
```

OpenClaw 內部會讀取 `OPENCLAW_STATE_DIR` 環境變數，以此取代預設的 `~/.openclaw` 路徑。

### 2.3 Bootstrap 命令 — `bootstrap-cmd.ts`

容器啟動時，`OPENCLAW_STATE_ROOT_PREP_SNIPPET` 在 Sidecar 和 Gateway 啟動前執行，採用「belt-and-suspenders」雙重保護方案：

1. **Env on every exec**：`OPENCLAW_STATE_DIR` + `OPENCLAW_CONFIG_PATH` 注入每一次 CLI `execFileAsync` 呼叫，確保即使 `$HOME` 漂移也能正確定位 state root。
2. **Symlink**：`$HOME/.openclaw -> /data`，確保任何直接讀取 `$HOME/.openclaw/...` 的 CLI code path（如 `skills install`）也寫入 volume。

```shell
STATE=${OPENCLAW_STATE_DIR:-/data}
mkdir -p "$STATE" "$STATE/workspace" "$STATE/credentials"
chmod 700 "$STATE/credentials"
HOME_OPENCLAW="$HOME/.openclaw"
# 短路：若 symlink 已正確，跳過 rm
([ -L "$HOME_OPENCLAW" ] && [ "$(readlink "$HOME_OPENCLAW")" = "$STATE" ]) || \
  { [ -e "$HOME_OPENCLAW" ] && rm -rf "$HOME_OPENCLAW"; ln -sfn "$STATE" "$HOME_OPENCLAW"; }
test -L "$HOME_OPENCLAW" && test -d "$HOME_OPENCLAW/workspace"   # sanity check
```

Zeabur 容器的啟動順序：prep snippet → sidecar background → gateway loop。
Fly.io 兩個 process 啟動順序不確定，因此 prep snippet 在 sidecar 和 gateway process 中均執行（idempotent）。

注意：舊版 `rm -rf ~/.openclaw` 已移除；取而代之的是上述冪等 symlink 建立邏輯。

### 2.4 Sidecar 引用 — `gateway-rpc.ts` / `workspace-files.ts` / `codex-oauth.ts`

Sidecar 各模組均透過 `OPENCLAW_DEFAULTS.stateDir` 引用 `/data`：


| Sidecar 模組           | 用途                    | 路徑引用                                                 |
| -------------------- | --------------------- | ---------------------------------------------------- |
| `gateway-rpc.ts`     | 設定檔讀寫、CLI 呼叫          | `${OPENCLAW_DEFAULTS.stateDir}/openclaw.json`        |
| `workspace-files.ts` | Workspace 檔案管理        | `path.join(OPENCLAW_DEFAULTS.stateDir, "workspace")` |
| `workspace-files.ts` | Skills 目錄管理           | `path.join(OPENCLAW_DEFAULTS.stateDir, "skills")`    |
| `codex-oauth.ts`     | Codex OAuth token 持久化 | `process.env.OPENCLAW_STATE_DIR ?? "/data"`          |


### 2.5 Zeabur Volume 掛載 — `zeabur-provisioner.ts`

Zeabur Provisioner 在建立 service schema 時，定義 Volume 掛載：

```typescript
volumes: [{ id: "data", dir: ZEABUR_DEFAULTS.volumeMountPath }],  // "/data"
```

Zeabur 平台會自動建立並管理此 Volume，將持久化儲存掛載至容器內的 `/data` 路徑。

---

## 3. Zeabur Provider 架構

### 3.1 與 Fly.io 的關鍵差異


| 維度               | Fly.io（已淘汰）                                   | Zeabur（現行）                                                 |
| ---------------- | --------------------------------------------- | ---------------------------------------------------------- |
| **運行環境**         | Firecracker Micro VM（Multi-Container Machine） | Dedicated Server（Docker Container）                         |
| **容器模式**         | 主容器 + Sidecar 各自獨立 process                    | 單一容器內以 shell `setsid` 啟動 Sidecar background process        |
| **Volume 建立**    | 需透過 Fly Volumes API 單獨建立 → 再掛載至 Machine       | Schema 定義中直接聲明 Volume，Zeabur 自動建立與管理                       |
| **Volume ID**    | 回傳 `volumeId`，存入 DB `fly_volume_id` 欄位        | `volumeId: null`（Zeabur 平台管理，不暴露 ID）                       |
| **內部網路**         | Fly 6PN 私網（`{machine}.vm.{app}.internal`）     | 無私網；Orchestrator/Gatekeeper 透過公開域名 `*.zeabur.app` 存取       |
| **Sidecar 存取**   | HTTP via 6PN（直接連 Sidecar port）                | `executeCommand` API 在容器內執行 `curl localhost:8080`（Sidecar） |
| **Provision 回滾** | 刪除 Volume + 刪除 Machine                        | 刪除 Service（soft-delete → SUSPENDED）                        |


### 3.2 Zeabur 容器啟動流程

```
┌─────────────────────────────────────────────────────┐
│  Zeabur Container                                   │
│                                                     │
│  1. state-root prep (OPENCLAW_STATE_ROOT_PREP_SNIPPET)│
│     ├─ mkdir -p /data/workspace /data/credentials   │
│     ├─ idempotent: ln -sfn /data ~/.openclaw         │
│     │   (short-circuits if symlink already correct) │
│     └─ sanity: test -L ~/.openclaw && test -d        │
│               ~/.openclaw/workspace                  │
│                                                     │
│  2. setsid /usr/local/bin/bun run sidecar/index.ts  │
│     └─ Background process (Sidecar @ :8080)         │
│                                                     │
│  3. sleep 2 (等待 Sidecar 啟動)                      │
│                                                     │
│  4. gateway bootstrap loop (OPENCLAW_GATEWAY_BOOTSTRAP_CMD)│
│     ├─ prep re-run defensively (idempotent)         │
│     ├─ 初始化 /data/openclaw.json                    │
│     └─ node openclaw.mjs gateway (前台 loop)         │
│                                                     │
│  Volume: /data (Zeabur managed)                     │
└─────────────────────────────────────────────────────┘
```

### 3.3 Zeabur Sidecar 通訊模式

由於 Zeabur 容器無法從外部直接連接 Sidecar HTTP port，Orchestrator 透過 `executeCommand` GraphQL mutation 在容器內執行 `curl` 指令呼叫 Sidecar：

```
Orchestrator → Zeabur GraphQL API (executeCommand)
  → 容器內: curl -sf http://localhost:8080/admin/config-patch ...
    → Sidecar 處理並回傳結果
```

此模式適用於 config-patch、quota-sync、codex-oauth 等所有 Sidecar Admin API 操作。

---

## 4. 備份檔案清單（Zeabur 環境）

以下清單基於 [OpenClaw 備份研究](../../survey/openclaw-research-docker-backup-migration.md) 的分析，已將路徑對映至 iClawAgent 的 `/data` 目錄。

### 4.1 必要備份


| 目錄/檔案              | 容器內路徑                    | 用途                                               |
| ------------------ | ------------------------ | ------------------------------------------------ |
| `openclaw.json`    | `/data/openclaw.json`    | 主設定檔（gateway、model、channel、agent 行為）             |
| `.env`             | `/data/.env`             | 機密環境變數（`OPENCLAW_GATEWAY_TOKEN`、API keys）        |
| `credentials/`     | `/data/credentials/`     | OAuth token、通道認證（WhatsApp session、Matrix）        |
| `agents/`          | `/data/agents/`          | 所有 agent 的認證設定、session、狀態                        |
| `memory/`          | `/data/memory/`          | 記憶搜尋索引（SQLite + embedding 快取）                    |
| `workspace/`       | `/data/workspace/`       | Agent workspace（MEMORY.md、USER.md、skills、prompt） |
| `identity/`        | `/data/identity/`        | 裝置身份 keys（device.json、device-auth.json）          |
| `bindings/`        | `/data/bindings/`        | 通道對話綁定（current-conversations.json）               |
| `node.json`        | `/data/node.json`        | Node host config（gateway pairing）                |
| `cron/jobs.json`   | `/data/cron/jobs.json`   | Cron 排程定義                                        |
| `extensions/`      | `/data/extensions/`      | 使用者安裝的第三方插件                                      |
| `skills/`          | `/data/skills/`          | 已安裝的 Skills（透過 ClawHub 安裝）                       |
| `codex-oauth.json` | `/data/codex-oauth.json` | Codex OAuth token 持久化（若使用 Codex OAuth）           |


### 4.2 選擇性備份


| 目錄/檔案                   | 用途                         | 備註          |
| ----------------------- | -------------------------- | ----------- |
| `tasks/runs.sqlite`     | Task run 歷史                | 可重建         |
| `flows/registry.sqlite` | Flow 狀態機                   | 進行中 flow 需要 |
| `cron/runs/`            | Cron 執行歷史（`.jsonl`）        | 純歷史紀錄       |
| `logs/`                 | 設定稽核、Anthropic payload 等日誌 | 除錯用         |
| `plugin-runtimes/`      | 插件 runtime 依賴（LanceDB 等）   | 可重建但耗時      |
| `delivery-queue/`       | 未送出訊息遞送佇列                  | 有未送出訊息時需要   |
| `subagents/runs.json`   | Subagent run registry      | 歷史紀錄        |
| `media/`                | 媒體檔案                       | 選擇性         |
| `canvas/`               | Canvas 文件與 host 檔案         | 選擇性         |


### 4.3 不需備份


| 項目                      | 容器內路徑                         | 原因                |
| ----------------------- | ----------------------------- | ----------------- |
| `cache/`                | `/data/cache/`                | 模型目錄快取，自動重建       |
| `completions/`          | `/data/completions/`          | Shell 自動完成快取，自動重建 |
| `debug-proxy/`          | `/data/debug-proxy/`          | 開發除錯用 capture DB  |
| Gateway lock            | `/tmp/openclaw/`              | Ephemeral，每次啟動時重建 |
| `update-check.json`     | `/data/update-check.json`     | 更新檢查時間戳，自動重建      |
| `restart-sentinel.json` | `/data/restart-sentinel.json` | 重啟 sentinel，啟動時重建 |


### 4.4 備份策略

採用**全量備份**（打包整個 `/data` 目錄，排除 `cache/`、`completions/`、`debug-proxy/`）。


| 屬性   | 值                      |
| ---- | ---------------------- |
| 備份範圍 | `/data` 全目錄（排除不需備份項目）  |
| 預估大小 | 10–100 MB（壓縮後 5–50 MB） |
| 單檔上限 | 200 MB（壓縮後）            |
| 格式   | `tar.gz`               |


---

## 5. Zeabur 環境下的備份方案比較

### 5.1 可用方案


| 維度               | 方案 A: Cloudflare R2                                     | 方案 B: Supabase Storage    | 方案 C: Zeabur Backup API      |
| ---------------- | ------------------------------------------------------- | ------------------------- | ---------------------------- |
| **類型**           | S3-compatible Object Storage                            | PostgreSQL-backed Storage | 平台原生 Volume 備份               |
| **Zeabur 支援**    | 完全支援（Sidecar 透過 presigned URL 操作）                       | 完全支援（經 Orchestrator 中轉）   | 原生支援                         |
| **Sidecar 存取方式** | Orchestrator 產生 presigned URL → Sidecar 以 `fetch` 上傳/下載 | Orchestrator 中轉           | Zeabur 平台自動管理                |
| **egress 費用**    | 零（R2 免 egress）                                          | 依 Supabase 方案             | 包含在 Dedicated Server 方案      |
| **精細控制**         | 完全（lifecycle rules、presigned URL）                       | 中等（RLS policies）          | 低（平台管理，不可選擇性還原）              |
| **備份觸發**         | 按需（Portal 觸發）                                           | 按需（Portal 觸發）             | 平台排程或手動觸發（API 有限控制）          |
| **備份粒度**         | 檔案級（tar.gz）                                             | 檔案級（tar.gz）               | Volume 級（整個 Volume snapshot） |
| **選擇性還原**        | 支援（下載後解壓特定檔案）                                           | 支援（下載後解壓特定檔案）             | 不支援（全量 Volume 還原）            |


### 5.2 Zeabur 環境下的特殊考量

**Sidecar 通訊限制**：Zeabur 容器的 Sidecar 無法從外部直接連接，所有操作需透過 `executeCommand` API。備份/還原若需 Sidecar 直接上傳至 R2（presigned URL 模式），需在 `executeCommand` 中執行 `curl`：

```shell
# 備份上傳
tar -czf /tmp/backup.tar.gz --exclude='cache' --exclude='completions' --exclude='debug-proxy' -C /data .
curl -sf -X PUT "<presigned-url>" -H "Content-Type: application/gzip" --data-binary @/tmp/backup.tar.gz

# 還原下載
curl -sf -o /tmp/restore.tar.gz "<presigned-url>"
tar -xzf /tmp/restore.tar.gz -C /data
```

由於 `executeCommand` 為同步 API（等待命令完成），大型備份檔案上傳可能耗時較長，需注意 timeout 設定。

**Zeabur Backup API 作為底層安全網**：即使主方案選用 R2，Zeabur 平台自帶的 Volume Backup 功能仍可作為災難復原的最後防線（不暴露在 Portal UI）。

### 5.3 推薦方案


| 層級      | 方案                      | 用途                           |
| ------- | ----------------------- | ---------------------------- |
| **主方案** | Cloudflare R2（方案 A）     | Portal 按需備份/還原，跨 provider 統一 |
| **安全網** | Zeabur Backup API（方案 C） | 平台級災難復原，不在 Portal 暴露         |


詳細設計見 [備份還原設計文件](iClawAgent-openclaw-backup-restore-design.md)。

---

## 6. 遷移考量

### 6.1 從 Fly.io 遷移至 Zeabur 的路徑差異

路徑層面無影響 — 兩者的 Volume 掛載路徑皆為 `/data`，`OPENCLAW_STATE_DIR` 環境變數值相同。


| 差異點       | Fly.io                | Zeabur                  | 遷移影響           |
| --------- | --------------------- | ----------------------- | -------------- |
| Volume 管理 | 獨立 Volume ID，需手動建立/刪除 | Schema 聲明式，平台自動管理       | 無影響（路徑相同）      |
| Volume 備份 | 無原生備份（需自行處理）          | 內建 Backup & Restore API | Zeabur 多一層安全網  |
| DB 欄位     | `fly_volume_id` 有值    | `fly_volume_id: null`   | DB schema 已處理  |
| 資料遷移      | `tar -czf` 打包 `/data` | `tar -xzf` 解壓至 `/data`  | 標準 tar 操作，路徑一致 |


### 6.2 Zeabur 實例間遷移

若需將 OpenClaw 實例從一個 Zeabur Service 遷移至另一個（例如更換 Server / Region）：

1. 使用 R2 備份（主方案）或 `executeCommand` 手動打包 `/data`
2. 在新 Service 中 provision 時傳入 `restoreFromBackupId`
3. Orchestrator 自動在新實例建立後執行還原流程

### 6.3 還原後需重新套用的設定

無論備份來源為何，還原後以下設定需由 Orchestrator 重新 config-patch（因新實例的 token 不同）：


| 設定項                               | 原因                                                   |
| --------------------------------- | ---------------------------------------------------- |
| `gateway.auth.token`              | 新實例使用新的 `gatewayToken`                               |
| `hooks.token`                     | 新實例使用新的 `hooksToken`                                 |
| `channels.telegram.webhookSecret` | 綁定至新的 `hooksToken`                                   |
| `channels.telegram.botToken`      | 平台 Bot Token                                         |
| `channels.telegram.webhookUrl`    | Gatekeeper 的 Webhook URL                             |
| Sidecar 環境變數                      | `SIDECAR_ADMIN_TOKEN`、`LLM_API_KEY` 等由 Zeabur env 管理 |


