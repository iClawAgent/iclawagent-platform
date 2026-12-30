# iClawAgent OpenClaw 備份與還原設計

> Review timestamp: 2026-06-04
> Review result: Archived during system-design/source review. This document is kept for history only because its core assumptions no longer match the current Zeabur-first implementation, native state root, Telegram relay, or implemented runtime APIs.
> Current references: iclawagent-spec/system-design/iClawAgent-c4-architecture.md, iclawagent-spec/system-design/network-contract.md, iclawagent-spec/system-design/iClawAgent-llm-integration-overview.md, iclawagent-spec/system-design/openclaw-native-skills-operation-design.md.


> 本文件分析在 iClawAgent 平台（Zeabur / Fly.io 雙 provider）環境下，為會員提供 OpenClaw 設定檔備份/還原功能的設計方案。
>
> 基線文件：[OpenClaw Docker 備份與遷移完整指南](../../survey/openclaw-research-docker-backup-migration.md)、[C4 架構](../iClawAgent-c4-architecture.md)、[Zeabur 整合分析](../../survey/zeabur-integration-analysis.md)。

---

## 目錄

- [1. 需求摘要](#1-需求摘要)
- [2. 備份範圍與檔案清單](#2-備份範圍與檔案清單)
- [3. 儲存層方案比較](#3-儲存層方案比較)
- [4. 系統架構](#4-系統架構)
- [5. DB Schema 擴展](#5-db-schema-擴展)
- [6. API 設計](#6-api-設計)
- [7. Provisioning 流程修改](#7-provisioning-流程修改)
- [8. 配額等級與備份配額](#8-配額等級與備份配額)
- [9. 安全性考量](#9-安全性考量)
- [10. 實作階段建議](#10-實作階段建議)

---

## 1. 需求摘要

| # | 需求 | 說明 |
|---|------|------|
| R1 | Portal 備份/還原 | 會員可在 Portal Website 手動觸發備份、瀏覽備份清單、選擇還原至指定備份 |
| R2 | 重建時附加備份 | Destroy container 後重新 provision 時，可選擇從已備份的 snapshot 還原 |
| R3 | 線上還原 | 執行中的 OpenClaw 實例可還原到之前的備份（需 Gateway 重啟） |
| R4 | 依等級限制份數 | 每位會員可保留的備份份數依配額等級而定，等級由管理員指定（`free_trial`: 1 份、`plus`: 3 份、`pro`: 10 份） |

### 設計約束

- 所有 iclaw-openclaw 容器內操作**統一透過 Sidecar Admin API**，Orchestrator 不直接 exec 容器
- 備份/還原功能需同時支援 **Fly.io** 和 **Zeabur** 兩個 provider
- 備份內容為 `/data` 目錄（`OPENCLAW_STATE_DIR`），即 OpenClaw 所有可變狀態

---

## 2. 備份範圍與檔案清單

依據 [OpenClaw Docker 備份與遷移完整指南](../../survey/openclaw-research-docker-backup-migration.md) 的分析，備份分為**必要**與**選擇性**兩類：

### 2.1 必要備份（核心設定 + 認證 + 狀態）

| 目錄/檔案 | 容器內路徑 | 用途 |
|-----------|-----------|------|
| `openclaw.json` | `/data/openclaw.json` | 主設定檔（gateway、model、channel、agent 行為） |
| `.env` | `/data/.env` | 機密環境變數 |
| `credentials/` | `/data/credentials/` | OAuth token、通道認證 |
| `agents/` | `/data/agents/` | 所有 agent 的認證、session、狀態 |
| `memory/` | `/data/memory/` | 記憶搜尋索引（SQLite） |
| `workspace/` | `/data/workspace/` | Agent workspace（MEMORY.md、USER.md、skills） |
| `identity/` | `/data/identity/` | 裝置身份 keys |
| `bindings/` | `/data/bindings/` | 通道對話綁定 |
| `node.json` | `/data/node.json` | Node host config |
| `cron/jobs.json` | `/data/cron/jobs.json` | Cron 排程定義 |
| `extensions/` | `/data/extensions/` | 第三方插件 |

### 2.2 選擇性備份

| 目錄/檔案 | 用途 | 備註 |
|-----------|------|------|
| `tasks/runs.sqlite` | Task run 歷史 | 可重建 |
| `flows/registry.sqlite` | Flow 狀態機 | 進行中 flow 需要 |
| `cron/runs/` | Cron 執行歷史 | 純歷史 |
| `logs/` | 設定稽核日誌 | 除錯用 |
| `plugin-runtimes/` | 插件 runtime 依賴 | 可重建但耗時 |
| `delivery-queue/` | 未送出訊息佇列 | 有未送出訊息時需要 |

### 2.3 不需備份

| 項目 | 原因 |
|------|------|
| `cache/` | 自動重建 |
| `completions/` | Shell 自動完成，自動重建 |
| `debug-proxy/` | 開發除錯用 |
| Gateway lock (`/tmp/openclaw/`) | Ephemeral，啟動時重建 |

### 2.4 備份策略：全量備份

採用**全量備份**策略 — 打包整個 `/data` 目錄（排除 `cache/`、`completions/`、`debug-proxy/`）。

理由：
- OpenClaw 各類資料之間有關聯性（如 `openclaw.json` 引用 `agents/` 下的設定），分類備份可能導致還原不一致
- `/data` 目錄預估大小 10–100 MB（主要是 SQLite 記憶庫），壓縮後約 5–50 MB，在可接受範圍
- 全量備份的實作和還原邏輯更簡單，降低出錯風險

**備份大小限制**：單一備份檔上限 **200 MB**（壓縮後）。超過此限制時 Sidecar 回傳錯誤，會員需先清理對話歷史或記憶資料庫。

---

## 3. 儲存層方案比較

### 3.1 方案一覽

| 維度 | 方案 A: Cloudflare R2 | 方案 B: Supabase Storage | 方案 C: Zeabur Backup API |
|------|----------------------|-------------------------|--------------------------|
| **類型** | S3-compatible Object Storage | PostgreSQL-backed Storage | 平台原生 Volume 備份 |
| **已整合** | 部分（Cloudflare Pages 已在用） | 完全（DB 已在用） | 僅 Zeabur provider |
| **跨 provider** | Fly.io + Zeabur 皆可 | Fly.io + Zeabur 皆可 | 僅 Zeabur |
| **egress 費用** | 零（R2 免 egress） | 依方案（Free: 2GB/月） | 包含在 Developer Plan |
| **儲存成本** | $0.015/GB/月 | $0.021/GB/月（Pro Plan） | 包含在 Developer Plan ($5/月) |
| **單檔上限** | 5 TB | 5 GB（Free）/ 50 GB（Pro） | 依 Volume 大小 |
| **API** | S3 API / Workers Binding | Supabase Storage SDK | Zeabur GraphQL（有限控制） |
| **精細控制** | 完全（lifecycle rules、presigned URL） | 中等（RLS policies） | 低（平台管理，不可選擇性還原） |
| **額外服務** | 需新增 R2 bucket | 無（已有 Supabase） | 無（已有 Zeabur） |
| **備份粒度** | 檔案級（tar.gz） | 檔案級（tar.gz） | Volume 級（整個 Volume snapshot） |
| **選擇性還原** | 支援（下載後解壓特定檔案） | 支援（下載後解壓特定檔案） | 不支援（全量 Volume 還原） |

### 3.2 方案分析

#### 方案 A: Cloudflare R2（推薦）

**優點**：
- 零 egress 費用，備份還原頻繁操作時成本最低
- S3-compatible API，生態成熟，SDK 豐富（`@aws-sdk/client-s3`）
- 支援 Presigned URL，Sidecar 可直接上傳/下載，不經 Orchestrator 中轉
- Lifecycle rules 可自動清理過期備份
- 已在使用 Cloudflare（Pages），管理面板統一

**缺點**：
- 需新增一個 R2 bucket 並設定 IAM
- Sidecar 需內建 S3 上傳邏輯或接受 presigned URL

**成本估算**（100 會員，每人平均 3 份備份、每份 30 MB）：
- 儲存：100 × 3 × 30 MB = 9 GB → $0.015 × 9 ≈ **$0.14/月**
- 操作：Class A (PUT) $4.50/百萬、Class B (GET) $0.36/百萬 → 每月數千次操作 ≈ **< $0.01**

#### 方案 B: Supabase Storage

**優點**：
- 無需新增服務，已有 Supabase
- 與現有 RLS 整合，天然的 member 級隔離
- Supabase Storage SDK 已在前端可用

**缺點**：
- Free Plan 僅 1 GB 儲存、2 GB egress/月，擴展後需升級
- 大檔案上傳穩定性不如專業 Object Storage
- 上傳需經 Orchestrator 中轉（Sidecar 無 Supabase SDK），增加延遲

**成本估算**（100 會員同上）：
- Supabase Pro Plan ($25/月) 含 100 GB 儲存，9 GB 綽綽有餘
- 但已為 DB 付費的 Pro Plan 含此額度，**邊際成本 $0**（若未超限）

#### 方案 C: Zeabur Backup API

**優點**：
- 平台原生功能，零開發成本（Zeabur Developer Plan 內建）
- 自動備份，無需 Sidecar 端點
- [Zeabur Backup & Restore 文件](https://zeabur.com/docs/en-US/operations/data/backup-restore)

**缺點**：
- **僅支援 Zeabur provider**，Fly.io 實例無法使用
- Volume 級備份，無法選擇性還原特定檔案
- 備份管理 API 有限，無法程式化控制備份數量和 lifecycle
- 無法整合進 Portal UI 做精細管理
- 備份時間點由平台決定，無法由會員按需觸發

### 3.3 推薦方案

**主方案：Cloudflare R2（方案 A）**

- 跨 provider 統一、成本最低、控制力最強
- Presigned URL 模式讓 Sidecar 直接與 R2 交互，不給 Orchestrator 增加流量壓力

**輔助：Zeabur Backup API（方案 C）作為 Zeabur provider 的底層安全網**

- Zeabur 自動備份作為災難復原的最後防線，不暴露在 Portal UI
- Portal 的備份/還原功能統一走 R2 路徑

---

## 4. 系統架構

### 4.1 備份資料流

```mermaid
sequenceDiagram
    participant Member as Member (Portal)
    participant PortalAPI as Portal API
    participant Orch as Orchestrator
    participant Sidecar as Sidecar
    participant R2 as Cloudflare R2
    participant DB as Supabase DB

    Note over Member,R2: ── 建立備份 ──

    Member->>PortalAPI: POST /backups (建立備份)
    PortalAPI->>DB: 檢查備份配額 (tier limits)
    PortalAPI->>Orch: POST /instances/{id}/backup
    Orch->>DB: 建立 member_backups 記錄 (status: creating)
    Orch->>R2: 產生 presigned PUT URL
    Orch->>Sidecar: POST /admin/backup {uploadUrl, backupId}
    Sidecar->>Sidecar: 停止 Gateway (SIGUSR2)
    Sidecar->>Sidecar: tar -czf /tmp/backup.tar.gz /data (排除 cache)
    Sidecar->>R2: PUT presigned URL (上傳 tar.gz)
    Sidecar->>Sidecar: 重啟 Gateway (SIGUSR1)
    Sidecar-->>Orch: {ok, sizeBytes, checksum}
    Orch->>DB: 更新 member_backups (status: completed, size, checksum)
    Orch-->>PortalAPI: {backupId, status: completed}
    PortalAPI-->>Member: 備份完成

    Note over Member,R2: ── 還原備份 ──

    Member->>PortalAPI: POST /backups/{id}/restore (還原)
    PortalAPI->>Orch: POST /instances/{id}/restore {backupId}
    Orch->>DB: 查詢 member_backups 取得 storage_key
    Orch->>R2: 產生 presigned GET URL
    Orch->>Sidecar: POST /admin/restore {downloadUrl, backupId}
    Sidecar->>Sidecar: 停止 Gateway (SIGUSR2)
    Sidecar->>R2: GET presigned URL (下載 tar.gz)
    Sidecar->>Sidecar: 清空 /data (保留 .env)
    Sidecar->>Sidecar: tar -xzf /tmp/backup.tar.gz -C /data
    Sidecar->>Sidecar: 重啟 Gateway (SIGUSR1)
    Sidecar-->>Orch: {ok, restoredAt}
    Orch->>DB: 更新 instances (last_restored_at, last_backup_id)
    Orch-->>PortalAPI: {ok}
    PortalAPI-->>Member: 還原完成
```

### 4.2 組件職責

```mermaid
C4Component
    title Backup & Restore — Component Overview

    Container_Boundary(portal, "Portal API") {
        Component(backupRoutes, "Backup Routes", "Hono", "REST endpoints: create, list, delete, restore backups")
    }

    Container_Boundary(orch, "Orchestrator") {
        Component(backupService, "Backup Service", "TypeScript", "Backup lifecycle: quota check, presigned URL, DB CRUD, Sidecar delegation")
    }

    Container_Boundary(sc, "Sidecar") {
        Component(backupAdmin, "Backup Admin", "Hono routes", "/admin/backup, /admin/restore: tar pack/unpack, Gateway stop/start, R2 upload/download")
    }

    ContainerDb(db, "Supabase", "PostgreSQL", "member_backups table")
    Container(r2, "Cloudflare R2", "S3-compatible", "Backup tar.gz storage")

    Rel(backupRoutes, backupService, "HTTP internal")
    Rel(backupService, db, "CRUD member_backups", "SQL")
    Rel(backupService, r2, "Generate presigned URLs", "S3 API")
    Rel(backupService, backupAdmin, "POST /admin/backup, /admin/restore", "via callSidecarApi")
    Rel(backupAdmin, r2, "Upload/download backup", "HTTPS presigned URL")

    UpdateLayoutConfig($c4ShapeInRow="3", $c4BoundaryInRow="1")
```

### 4.3 Presigned URL 模式

備份上傳/還原下載採用 **Presigned URL** 模式：

1. Orchestrator 使用 R2 的 Service Account 產生有時效的 presigned URL（PUT 或 GET）
2. 將 presigned URL 傳給 Sidecar
3. Sidecar 直接與 R2 互動（不經 Orchestrator 中轉）

優點：
- Orchestrator 不承受大檔案流量
- Sidecar 只需 `fetch` 即可操作，不需 S3 SDK
- Presigned URL 有 TTL（建議 15 分鐘），過期自動失效

---

## 5. DB Schema 擴展

### 5.1 新增 `member_backups` 表

```sql
CREATE TYPE backup_status AS ENUM ('creating', 'completed', 'failed', 'deleting');

CREATE TABLE member_backups (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    member_id       UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    instance_id     UUID REFERENCES instances(id) ON DELETE SET NULL,
    status          backup_status NOT NULL DEFAULT 'creating',
    label           TEXT,                              -- 會員自訂標籤（可選）
    storage_key     TEXT NOT NULL,                     -- R2 object key: backups/{memberId}/{backupId}.tar.gz
    size_bytes      BIGINT,                            -- 壓縮後大小
    checksum_sha256 TEXT,                              -- 完整性驗證
    file_count      INTEGER,                           -- 備份內檔案數量
    openclaw_version TEXT,                             -- 備份時的 OpenClaw image version
    error_message   TEXT,                              -- 失敗時的錯誤訊息
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at    TIMESTAMPTZ,
    expires_at      TIMESTAMPTZ,                       -- 自動過期時間（可選，配合 lifecycle）
    CONSTRAINT fk_member FOREIGN KEY (member_id) REFERENCES members(id)
);

CREATE INDEX idx_member_backups_member ON member_backups(member_id);
CREATE INDEX idx_member_backups_status ON member_backups(member_id, status);
```

### 5.2 `instances` 表擴展

```sql
ALTER TABLE instances
    ADD COLUMN last_restored_at  TIMESTAMPTZ,
    ADD COLUMN last_backup_id    UUID REFERENCES member_backups(id) ON DELETE SET NULL;
```

### 5.3 RLS Policies

```sql
-- 會員只能存取自己的備份
ALTER TABLE member_backups ENABLE ROW LEVEL SECURITY;

CREATE POLICY member_backups_select ON member_backups
    FOR SELECT USING (member_id = auth.uid());

CREATE POLICY member_backups_insert ON member_backups
    FOR INSERT WITH CHECK (member_id = auth.uid());

CREATE POLICY member_backups_delete ON member_backups
    FOR DELETE USING (member_id = auth.uid());

-- Service role (Orchestrator) bypass RLS for status updates
```

---

## 6. API 設計

### 6.1 Portal API — Backup Routes

| Method | Path | 說明 | 權限 |
|--------|------|------|------|
| POST | `/backups` | 建立新備份 | Member (JWT) |
| GET | `/backups` | 列出會員所有備份 | Member (JWT) |
| GET | `/backups/:id` | 查詢單一備份詳情 | Member (JWT) |
| DELETE | `/backups/:id` | 刪除備份（R2 + DB） | Member (JWT) |
| POST | `/backups/:id/restore` | 還原至指定備份 | Member (JWT) |

#### POST `/backups` — 建立備份

Request:
```json
{
  "label": "My settings before update"   // 可選
}
```

Response (202):
```json
{
  "id": "uuid",
  "status": "creating",
  "label": "My settings before update",
  "createdAt": "2026-04-14T10:00:00Z"
}
```

Flow:
1. 驗證 JWT → 取得 `memberId`
2. 查詢 `member_backups` 計算已完成備份數量
3. 對比 `members.plan` 的配額限制，若超出 → 403
4. 查詢 `instances` 取得執行中實例
5. 呼叫 Orchestrator `POST /instances/{id}/backup`
6. 回傳 202（備份為非同步操作）

#### GET `/backups` — 列出備份

Response:
```json
{
  "backups": [
    {
      "id": "uuid",
      "status": "completed",
      "label": "My settings before update",
      "sizeBytes": 15728640,
      "openclawVersion": "ghcr.io/iclawagent/iclaw-openclaw:v2026.4.1",
      "createdAt": "2026-04-14T10:00:00Z",
      "completedAt": "2026-04-14T10:01:30Z"
    }
  ],
  "quota": {
    "used": 1,
    "limit": 3
  }
}
```

#### POST `/backups/:id/restore` — 還原

Request:
```json
{}
```

Response (202):
```json
{
  "ok": true,
  "message": "Restore initiated. Gateway will restart."
}
```

前置條件：
- 實例必須為 `running` 狀態
- 備份必須為 `completed` 狀態
- 備份必須屬於該會員

### 6.2 Orchestrator — Instance Backup/Restore Routes

| Method | Path | 說明 |
|--------|------|------|
| POST | `/instances/:id/backup` | 觸發備份（via Sidecar） |
| POST | `/instances/:id/restore` | 觸發還原（via Sidecar） |

#### POST `/instances/:id/backup`

由 Portal API 呼叫，內部流程：

1. 查詢 instance 記錄
2. 建立 `member_backups` 記錄（status: `creating`）
3. 產生 R2 presigned PUT URL（key: `backups/{memberId}/{backupId}.tar.gz`，TTL: 15 min）
4. 呼叫 `callSidecarApi(instance, "POST", "/admin/backup", { uploadUrl, backupId })`
5. Sidecar 回傳後更新 `member_backups`（status: `completed`，填入 size/checksum）

#### POST `/instances/:id/restore`

1. 查詢 backup 記錄，驗證 `status === "completed"` 且 `member_id` 一致
2. 產生 R2 presigned GET URL（TTL: 15 min）
3. 呼叫 `callSidecarApi(instance, "POST", "/admin/restore", { downloadUrl, backupId })`
4. 更新 `instances.last_restored_at` 和 `last_backup_id`

### 6.3 Sidecar Admin API — Backup/Restore Endpoints

| Method | Path | 說明 |
|--------|------|------|
| POST | `/admin/backup` | 打包 `/data` 並上傳至 presigned URL |
| POST | `/admin/restore` | 從 presigned URL 下載並解壓至 `/data` |

#### POST `/admin/backup`

Request:
```json
{
  "uploadUrl": "https://r2-bucket.../backups/member-id/backup-id.tar.gz?X-Amz-...",
  "backupId": "uuid"
}
```

Response:
```json
{
  "ok": true,
  "sizeBytes": 15728640,
  "checksumSha256": "abc123...",
  "fileCount": 142,
  "durationMs": 8500
}
```

內部流程：
1. 停止 Gateway（`SIGUSR2` 或 `kill` + 等待退出）以確保檔案一致性
2. 執行打包：
   ```
   tar -czf /tmp/backup-{backupId}.tar.gz \
     --exclude='cache' \
     --exclude='completions' \
     --exclude='debug-proxy' \
     --exclude='*.sock' \
     -C /data .
   ```
3. 計算 SHA-256 checksum
4. 檢查檔案大小是否超過 200 MB 限制
5. 使用 `fetch(uploadUrl, { method: "PUT", body: fileStream })` 上傳至 R2
6. 清理暫存檔 `/tmp/backup-{backupId}.tar.gz`
7. 重啟 Gateway（`SIGUSR1` 或重新啟動 process）
8. 回傳 size、checksum、fileCount

#### POST `/admin/restore`

Request:
```json
{
  "downloadUrl": "https://r2-bucket.../backups/member-id/backup-id.tar.gz?X-Amz-...",
  "backupId": "uuid"
}
```

Response:
```json
{
  "ok": true,
  "restoredAt": "2026-04-14T10:05:00Z",
  "durationMs": 12000
}
```

內部流程：
1. 停止 Gateway
2. 使用 `fetch(downloadUrl)` 下載備份至 `/tmp/restore-{backupId}.tar.gz`
3. 驗證 checksum（可選，若 Orchestrator 傳入 `expectedChecksum`）
4. 備份當前 `/data/.env` 至 `/tmp/.env.bak`（`.env` 含運行時機密，可能不應被覆蓋）
5. 清空 `/data`（`rm -rf /data/*`）
6. 解壓：`tar -xzf /tmp/restore-{backupId}.tar.gz -C /data`
7. 還原 `/data/.env`（若備份中無 `.env`，則用暫存的版本）
8. 修正權限：`chown -R node:node /data`（若以 root 執行解壓）
9. 清理暫存檔
10. 重啟 Gateway
11. 回傳結果

### 6.4 Orchestrator Sidecar Client 擴展

在 `packages/orchestrator/src/clients/sidecar.ts` 新增：

```typescript
const BACKUP_TIMEOUT_MS = 300_000; // 5 min for large backups

export async function createBackup(
  machineId: string,
  sidecarAdminToken: string,
  payload: { uploadUrl: string; backupId: string },
  appName?: string,
): Promise<{ ok: boolean; sizeBytes: number; checksumSha256: string; fileCount: number }> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(`${base}/admin/backup`, {
    method: "POST",
    headers: adminHeaders(sidecarAdminToken),
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(BACKUP_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`sidecar backup failed: ${res.status} ${await res.text()}`);
  }
  return res.json();
}

export async function restoreBackup(
  machineId: string,
  sidecarAdminToken: string,
  payload: { downloadUrl: string; backupId: string; expectedChecksum?: string },
  appName?: string,
): Promise<{ ok: boolean; restoredAt: string }> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(`${base}/admin/restore`, {
    method: "POST",
    headers: adminHeaders(sidecarAdminToken),
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(BACKUP_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`sidecar restore failed: ${res.status} ${await res.text()}`);
  }
  return res.json();
}
```

Zeabur provider 走既有的 `callSidecarApi` 共用路徑（內部使用 `executeCommand` + `curl`），但因備份操作耗時較長，需調整 timeout。

---

## 7. Provisioning 流程修改

### 7.1 重建時從備份還原

`provisionInstance` 支援可選參數 `restoreFromBackupId`：

```mermaid
flowchart TD
    A[Portal: POST /instances] --> B{restoreFromBackupId?}
    B -->|No| C[標準 Provision 流程]
    B -->|Yes| D[驗證 backup 存在且屬於 member]
    D --> E[標準 Provision 流程]
    E --> F[completeProvision]
    F --> G[waitForReady]
    G --> H[config-patch]
    H --> I{有 restoreFromBackupId?}
    I -->|No| J[Onboard + quota-sync]
    I -->|Yes| K[產生 presigned GET URL]
    K --> L[Sidecar POST /admin/restore]
    L --> M[Sidecar POST /admin/config-patch 重新套用 channel/hook/model 設定]
    M --> N[更新 DB: last_restored_at]
    N --> O[status: running]
```

### 7.2 OrchestratorProvisionRequest 擴展

在 `@iclawagent/shared` 的 `OrchestratorProvisionRequest` type 新增：

```typescript
interface OrchestratorProvisionRequest {
  memberId: string;
  region?: string;
  provider?: InfraProvider;
  spec?: ProviderSpec;
  restoreFromBackupId?: string;  // 新增：從備份還原
}
```

### 7.3 completeProvision 修改

在 `completeProvision` 中，當 `restoreFromBackupId` 存在時：

1. 正常等待 Gateway ready 並執行 config-patch（建立基礎設定）
2. 呼叫 Sidecar `/admin/restore` 下載並解壓備份
3. 再次執行 config-patch（確保 channel token、webhook URL 等與新實例一致）
4. 跳過 onboard（備份已含設定）

重要：還原後需重新套用以下設定（因新實例的 token 不同）：
- `gateway.auth.token` → 新的 `gatewayToken`
- `hooks.token` → 新的 `hooksToken`
- `channels.telegram.webhookSecret` → 新的 `hooksToken`
- `channels.telegram.botToken` → 平台 bot token
- `channels.telegram.webhookUrl` → Gatekeeper 的 webhook URL

---

## 8. 配額等級與備份配額

### 8.1 等級配額定義

| 等級 | 備份上限 | 單檔大小限制 | 總儲存限制 | 自動過期 |
|------|---------|-------------|-----------|---------|
| `free_trial` | 1 份 | 50 MB | 50 MB | 30 天 |
| `plus` | 3 份 | 200 MB | 600 MB | 90 天 |
| `pro` | 10 份 | 200 MB | 2 GB | 無（手動管理） |

### 8.2 配額常數

在 `packages/shared/src/config.ts` 新增：

```typescript
export const BACKUP_DEFAULTS = {
  maxBackupSizeBytes: 200 * 1024 * 1024,          // 200 MB
  presignedUrlTtlSec: 900,                        // 15 min
  r2Bucket: "iclawagent-backups",
  r2KeyPrefix: "backups/",
  excludeDirs: ["cache", "completions", "debug-proxy"],
} as const;

export const BACKUP_QUOTAS: Record<MemberPlan, {
  maxBackups: number;
  maxSizePerBackupBytes: number;
  maxTotalStorageBytes: number;
  autoExpireDays: number | null;
}> = {
  free_trial: {
    maxBackups: 1,
    maxSizePerBackupBytes: 50 * 1024 * 1024,
    maxTotalStorageBytes: 50 * 1024 * 1024,
    autoExpireDays: 30,
  },
  plus: {
    maxBackups: 3,
    maxSizePerBackupBytes: 200 * 1024 * 1024,
    maxTotalStorageBytes: 600 * 1024 * 1024,
    autoExpireDays: 90,
  },
  pro: {
    maxBackups: 10,
    maxSizePerBackupBytes: 200 * 1024 * 1024,
    maxTotalStorageBytes: 2 * 1024 * 1024 * 1024,
    autoExpireDays: null,
  },
} as const;
```

### 8.3 配額執行邏輯

備份建立時的配額檢查（Portal API / Orchestrator）：

1. 查詢 `member_backups WHERE member_id = ? AND status = 'completed'`
2. 計算 `COUNT(*)` 與 `SUM(size_bytes)`
3. 若 `count >= plan.maxBackups` → 錯誤提示「已達備份上限，請刪除舊備份」
4. 若 `totalSize >= plan.maxTotalStorageBytes` → 錯誤提示「儲存空間不足」

超額備份自動處理：
- 會員等級調降時，已存在的備份不主動刪除，但不可建立新備份
- `autoExpireDays` 到期的備份由定期 cron job 標記為 `deleting` 並清理 R2

---

## 9. 安全性考量

### 9.1 資料隔離

- R2 object key 強制包含 `memberId`：`backups/{memberId}/{backupId}.tar.gz`
- Presigned URL 僅對特定 key 有效，無法存取其他會員的備份
- DB 層透過 RLS 確保會員只能操作自己的 `member_backups` 記錄
- Orchestrator 在產生 presigned URL 前驗證 `backup.member_id === instance.member_id`

### 9.2 Credential 保護

備份包含敏感資料（API keys、OAuth tokens、`.env`）：

- R2 bucket 啟用 **SSE-S3 加密**（Server-Side Encryption）
- R2 bucket 設為 **Private**（不開放 public access）
- Presigned URL 有 15 分鐘 TTL，過期後無法存取
- 備份檔名使用 UUID，不可預測

### 9.3 還原安全性

- 還原時保留當前 `.env`（含 runtime secrets），不被備份覆蓋
- 還原後強制重新套用 `gateway.auth.token` 和 `hooks.token`（使用新實例的 token）
- 還原操作會停止 Gateway，期間 Telegram 訊息會被 Gatekeeper 排隊或丟棄

### 9.4 完整性驗證

- 備份時計算 SHA-256 checksum 並存入 DB
- 還原時可選驗證 checksum（由 Orchestrator 傳入 `expectedChecksum`）
- 防止 R2 儲存層的資料損壞

### 9.5 操作限流

- 備份/還原操作加入 rate limit：每位會員每小時最多 3 次備份、1 次還原
- 防止濫用（頻繁備份佔用 Sidecar 資源和 R2 流量）

---

## 10. 實作階段建議

### Phase 1 — 核心備份/還原（MVP）

| # | 項目 | 工作量 | 說明 |
|---|------|--------|------|
| 1.1 | R2 bucket 建立與 IAM 設定 | 0.5 天 | Cloudflare Dashboard 設定 |
| 1.2 | DB migration: `member_backups` 表 + `instances` 擴展 | 0.5 天 | SQL migration |
| 1.3 | Shared: `BACKUP_DEFAULTS`、`BACKUP_QUOTAS` 常數 | 0.5 天 | `config.ts` |
| 1.4 | Sidecar: `/admin/backup` 端點 | 1.5 天 | tar 打包、upload、Gateway 停止/重啟 |
| 1.5 | Sidecar: `/admin/restore` 端點 | 1.5 天 | download、解壓、Gateway 停止/重啟 |
| 1.6 | Orchestrator: backup/restore service + routes | 2 天 | Presigned URL、DB CRUD、callSidecarApi |
| 1.7 | Portal API: `/backups` routes | 1 天 | 配額檢查、轉發 Orchestrator |
| 1.8 | Portal Web: 備份/還原 UI | 2 天 | 備份清單、建立/刪除/還原按鈕、進度顯示 |
| | **小計** | **~9.5 天** | |

### Phase 2 — 重建時還原 + 進階功能

| # | 項目 | 工作量 | 說明 |
|---|------|--------|------|
| 2.1 | Provision 流程支援 `restoreFromBackupId` | 1.5 天 | `provisionInstance` + `completeProvision` 修改 |
| 2.2 | Portal Web: 重建時選擇備份 UI | 1 天 | Provision 對話框中新增「從備份還原」選項 |
| 2.3 | 備份自動過期 cron job | 1 天 | 依 `autoExpireDays` 清理過期備份 + R2 object |
| 2.4 | Backoffice: 備份管理介面 | 1 天 | 管理員查看所有會員備份、手動刪除 |
| | **小計** | **~4.5 天** | |

### Phase 3 — 選擇性備份 + 自動備份（長期）

| # | 項目 | 說明 |
|---|------|------|
| 3.1 | 分類備份（僅設定 / 僅 workspace / 僅對話歷史） | 降低備份大小，加快速度 |
| 3.2 | 自動定期備份（`pro` 等級） | Cron job 定期觸發備份 |
| 3.3 | 備份差異比較 | 在還原前顯示備份與當前狀態的差異 |
| 3.4 | 跨實例還原 | 支援在不同 region/provider 的新實例還原舊備份 |
