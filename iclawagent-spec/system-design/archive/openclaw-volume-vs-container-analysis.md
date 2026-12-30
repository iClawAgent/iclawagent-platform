# iClawAgent OpenClaw Container 檔案持久化分析

> Review timestamp: 2026-06-04
> Review result: Archived during system-design/source review. This document is kept for history only because its core assumptions no longer match the current Zeabur-first implementation, native state root, Telegram relay, or implemented runtime APIs.
> Current references: iclawagent-spec/system-design/iClawAgent-c4-architecture.md, iclawagent-spec/system-design/network-contract.md, iclawagent-spec/system-design/iClawAgent-llm-integration-overview.md, iclawagent-spec/system-design/openclaw-native-skills-operation-design.md.


> **分析日期：** 2026-03-26
> **Fly App：** `iclaw-openclaw`
> **Region：** iad
> **基礎：** [OpenClaw 深度研究報告](../../survey/openclaw-research-deep-dive-0326.md)

---

## 架構概述

```
┌─────────────────────────────────────────────────────┐
│  Fly Machine (iclaw-openclaw)                       │
│                                                     │
│  ┌──────────────────────┐  ┌──────────────────────┐ │
│  │  /app (Container)    │  │  /opt/iclaw-sidecar   │ │
│  │  OpenClaw Gateway    │  │  iClaw Sidecar        │ │
│  │  ❌ 重啟即消失       │  │  ❌ 重啟即消失        │ │
│  └──────────────────────┘  └──────────────────────┘ │
│                                                     │
│  ┌──────────────────────────────────────────────────┐│
│  │  /data (Fly Volume, 1GB)                        ││
│  │  ✅ 持久化保存                                  ││
│  │  OPENCLAW_STATE_DIR=/data                       ││
│  └──────────────────────────────────────────────────┘│
└─────────────────────────────────────────────────────┘
```

- **Volume 掛載**：Fly Volume（命名格式 `ocdata_<memberId>`，1GB）掛載到 `/data`
- **環境變數**：`OPENCLAW_STATE_DIR=/data`（由 orchestrator provision 時注入）
- **Container 映像**：基於 `openclaw/Dockerfile` + `Dockerfile.openclaw-sidecar` 疊加建構

---

## 一、Volume 持久化檔案（`/data`，重啟不消失）

| 路徑 | 檔案/目錄 | 用途 | 研究報告章節 |
|------|-----------|------|-------------|
| `/data/openclaw.json` | 主設定檔 | OpenClaw 核心設定（JSON5），包含 models、agents、channels、hooks、gateway 等所有設定 | §1 設定檔 |
| `/data/openclaw.json.bak*` | 設定檔備份（最多 4 份） | 設定變更前自動備份，可用於回滾 | §1 設定檔 |
| `/data/codex-oauth.json` | OAuth 憑證 | Codex/LLM 認證用的 OAuth token | §6 LLM 模型 |
| `/data/update-check.json` | 更新檢查狀態 | 記錄最後一次更新檢查時間與結果 | §1.2 `update` 參數 |
| `/data/agents/main/agent/auth-profiles.json` | Agent 認證設定 | 存放 agent 使用的認證 profile | §1.2 `agents` 參數 |
| `/data/agents/main/agent/models.json` | Agent 模型記錄 | 記錄 agent 使用過的模型資訊 | §6 LLM 模型選擇 |
| `/data/agents/main/sessions/*.jsonl` | 對話 Session 歷史 | 每個 session 的完整對話記錄（JSONL 格式），每次對話一個檔案 | §1.2 `session` 參數 |
| `/data/agents/main/sessions/sessions.json` | Session 索引 | 所有 session 的元資料索引（session key、建立時間、最後活動等） | §1.2 `session` 參數 |
| `/data/canvas/index.html` | Canvas UI | 內嵌式 Canvas 互動介面的 HTML 頁面 | §1.2 `canvasHost` 參數 |
| `/data/cron/jobs.json` | Cron 任務狀態 | 定時任務的執行狀態與排程記錄 | §1.2 `cron` 參數 |
| `/data/devices/paired.json` | 已配對裝置 | 已完成配對的裝置清單 | §4.1 `device-pair` plugin |
| `/data/devices/pending.json` | 待配對裝置 | 等待配對確認的裝置列表 | §4.1 `device-pair` plugin |
| `/data/identity/device.json` | 裝置身份 | 此 OpenClaw 實例的唯一身份標識 | — |
| `/data/identity/device-auth.json` | 裝置認證 | 裝置認證憑證（用於 Gateway RPC 認證） | — |
| `/data/logs/config-audit.jsonl` | 設定稽核日誌 | 記錄所有設定檔變更歷程（JSONL 格式） | §1.2 `logging` 參數 |
| `/data/media/` | 媒體檔案目錄 | 聊天中的圖片、影片、文件等（受 `media.ttlHours` 清理策略控制） | §1.2 `media` 參數 |
| `/data/telegram/update-offset-*.json` | Telegram 更新偏移量 | 記錄 Telegram Bot API 的 update offset，避免重複處理訊息 | §7.2 Telegram |
| `/data/telegram/command-hash-*.txt` | Telegram 指令快取 | 已註冊的 Bot Commands hash，避免每次啟動都重新設定指令 | §7.2 Telegram |

---

## 二、Container 暫存檔案（重啟/重部署會消失）

### OpenClaw Gateway（`/app`）

| 路徑 | 大小 | 用途 | 研究報告章節 |
|------|------|------|-------------|
| `/app/dist/` | ~55 MB | 編譯後的 JavaScript（Gateway 核心邏輯） | — |
| `/app/node_modules/` | ~1.4 GB | Node.js 相依套件 | — |
| `/app/extensions/` | ~23 MB | 內建 Plugin 原始碼（telegram, discord, slack, whatsapp, memory-core 等 41+ 個） | §4 Plugin 系統 |
| `/app/skills/` | ~728 KB | 內建 Skills（github, summarize, mcporter 等） | §2 Skill 系統 |
| `/app/docs/` | ~18 MB | OpenClaw 文件（Markdown） | — |
| `/app/src/` | ~38 MB | TypeScript 原始碼（注意：production image 不應包含，但目前存在） | — |
| `/app/openclaw.mjs` | 2.3 KB | CLI 入口腳本（symlink 到 `/usr/local/bin/openclaw`） | — |
| `/app/package.json` | 24 KB | 套件定義與 metadata | — |

### iClaw Sidecar（`/opt/iclaw-sidecar`）

| 路徑 | 大小 | 用途 |
|------|------|------|
| `/opt/iclaw-sidecar/` | ~103 MB | iClawAgent Sidecar 完整安裝 |
| `/opt/iclaw-sidecar/packages/shared/` | — | @iclawagent/shared 共用套件 |
| `/opt/iclaw-sidecar/packages/iclaw-openclaw-proxy/` | — | @iclawagent/sidecar 主程式（config patch、health check、proxy 等） |
| `/opt/iclaw-sidecar/node_modules/` | — | Sidecar 相依套件 |

---

## 三、分類總覽

| 類別 | 存放位置 | 持久化？ | 說明 |
|------|---------|---------|------|
| **主設定檔** (`openclaw.json`) | `/data` (Volume) | ✅ 持久 | 由 sidecar config.patch 寫入，Gateway file watcher 偵測變更 |
| **對話歷史** (sessions) | `/data` (Volume) | ✅ 持久 | 每個 session 獨立 `.jsonl`，隨使用量持續增長 |
| **Telegram 狀態** | `/data` (Volume) | ✅ 持久 | update offset 確保訊息不重複處理 |
| **裝置身份與配對** | `/data` (Volume) | ✅ 持久 | 實例唯一身份、已配對裝置清單 |
| **OAuth / 認證憑證** | `/data` (Volume) | ✅ 持久 | codex-oauth、device-auth、gateway auth token |
| **媒體檔案** | `/data` (Volume) | ✅ 持久 | 受 `media.ttlHours` TTL 策略管控 |
| **稽核日誌** | `/data` (Volume) | ✅ 持久 | 設定變更歷史記錄 |
| **程式碼 & 套件** | `/app` (Container) | ❌ 暫存 | 重部署時隨新映像更新，符合預期 |
| **Sidecar** | `/opt` (Container) | ❌ 暫存 | 重部署時隨新映像更新，符合預期 |

---

## 四、注意事項與風險

### 空間管理

| 項目 | 目前使用量 | Volume 大小 | 風險等級 |
|------|-----------|------------|---------|
| `/data` 總計 | ~368 KB | 1 GB | 🟢 低風險（目前僅用 0.04%） |
| Session 歷史 | ~248 KB（12 個 session） | — | 🟡 中風險（會隨使用持續增長） |
| 媒體檔案 | 極少 | — | 🟡 中風險（圖片/影片可能快速佔滿空間） |

### 潛在問題

1. **Session 歷史無上限**：對話 session `.jsonl` 檔案會持續增長，目前單一 session 已達 ~488KB。需要考慮 session 清理或歸檔策略。

2. **媒體檔案清理**：依賴 `media.ttlHours` 設定。若未設定或設定過長，媒體可能佔滿 1GB volume。

3. **`/app/src/` 不應存在**：Production image 中包含 TypeScript 原始碼（~38MB），不影響功能但增加映像大小與潛在安全風險。

4. **Volume 大小固定 1GB**：Fly Volume 大小由 orchestrator provision 時設定（`OPENCLAW_DEFAULTS.volumeSizeGb`），擴充需要 migration。

### 尚未啟用但會使用 Volume 的功能

| 功能 | 預期儲存位置 | 目前狀態 | 啟用時影響 |
|------|------------|---------|-----------|
| WhatsApp Auth Session | `/data`（Baileys multi-file auth） | `enabled: false` | 會新增 auth 目錄，需持久化 |
| Memory/QMD | `/data`（向量資料庫） | 未啟用 | 可能佔用大量空間 |
| 自訂 Skills | `/data` 下 workspace skills 目錄 | 未使用 | 小量空間 |
| Gmail Watcher | `/data`（gog 狀態） | 未啟用 | 小量空間 |

---

## 五、Volume 掛載配置來源

Volume 掛載並非定義在 `fly.openclaw-sidecar.toml` 中（該檔案只定義 app name 和 Dockerfile），而是由 **orchestrator `provision.ts`** 在建立 Fly Machine 時透過 Machines API 動態設定：

```typescript
// packages/shared/src/config.ts
export const OPENCLAW_DEFAULTS = {
  stateDir: "/data",
  volumeMountPath: "/data",
  volumeSizeGb: 1,
  // ...
};

// provision.ts — Machines API call
mounts: [{ volume: volumeId, path: "/data" }],
env: { OPENCLAW_STATE_DIR: "/data", /* ... */ },
```

每位會員的 machine 都會分配獨立的 Fly Volume（命名格式 `ocdata_<memberId>`），確保資料隔離。
