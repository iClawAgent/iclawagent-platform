# OpenClaw 備份範圍精準化分析（Backups 功能現況與改進方向）

> **文件版本：** v1.0
> **建立日期：** 2026-07-05
> **分析範圍：** portal-web Backups 頁面 → portal-api → orchestrator → iclaw-openclaw-proxy(sidecar) 備份/還原全流程
> **關聯文件：**
> - `iclawagent-spec/survey/openclaw-research-docker-backup-migration.md`（state 目錄完整清單）
> - `iclawagent-spec/survey/openclaw-user-md-files-analysis.md`（workspace MD 檔案分析）

---

## 1. 現況：備份功能實際流程

### 1.1 呼叫鏈

```
portal-web  BackupsPage（apps/portal-web/src/app/(dashboard)/backups/page.tsx）
   │  POST /backups、POST /backups/:id/restore、DELETE /backups/:id
   ▼
portal-api  backupRouter（packages/portal-api/src/routes/backups.ts）
   │  取得 running instance + member plan，轉呼叫 orchestrator
   ▼
orchestrator  services/backup.ts
   │  配額檢查（BACKUP_QUOTAS[plan]）→ 寫入 member_backups（status=creating）
   │  → 產生 R2 presigned PUT/GET URL → callSidecar
   ▼
sidecar  POST /admin/backup | /admin/restore
   │  packages/iclaw-openclaw-proxy/src/services/backup.ts
   │  createBackupTarball() / restoreFromTarball()
   ▼
tar.gz  上傳/下載 Cloudflare R2（key: {r2KeyPrefix}{memberId}/{backupId}.tar.gz）
```

### 1.2 備份實際執行內容（`createBackupTarball`，backup.ts:64-108）

```bash
nice -n 19 tar -czf .backup-<id>.tar.gz \
  --exclude=cache --exclude=completions --exclude=debug-proxy \
  --exclude='*.sock' --exclude='.backup-*.tar.gz' \
  -C $OPENCLAW_STATE_DIR .
```

- 備份根目錄 = `OPENCLAW_STATE_DIR`（預設 `/root/.openclaw`，見 `lib/state-dir.ts`）。
- **整包全量備份**：除了 3 個排除目錄與 socket/暫存檔之外，state 目錄下所有東西都進 tarball。
- 上限 200 MB（`BACKUP_DEFAULTS.maxBackupSizeBytes`），超過即失敗。
- 記錄 sha256、fileCount、metadata（stateRootVersion v0/v1）。
- `member_backups.openclaw_version` 寫入當時的 `instance.image_version`（orchestrator/services/backup.ts:78）。

### 1.3 還原實際執行內容（`restoreFromTarball`，backup.ts:133-181）

1. 先把現存 `.env` 複製為 `.env.bak`（保留「現在的」環境機密，**不採用備份裡的 .env**）。
2. **刪除 state 目錄下所有檔案**（除 `.restore-*` 與 `.env.bak`）。
3. 解壓 tarball 覆蓋整個 state 目錄。
4. 還原 `.env.bak` → `.env`，`chown -R node:node`，最後 `restartGateway()`（SIGUSR1）。

### 1.4 現況的關鍵事實與問題

| # | 事實 | 影響 |
|---|------|------|
| F1 | 備份是「全量 state 目錄」，不是精準備份 | 舊版產物（sqlite schema、plugin runtime、設定檔）全部進備份 |
| F2 | 還原是「全刪 + 全覆蓋」 | 舊備份還原到新版 OpenClaw 時，新版初始化過的檔案被舊版檔案整批取代 |
| F3 | `openclaw_version` 有記錄、UI 有顯示，但 **restore 完全不做版本比對**（orchestrator/services/backup.ts:127-172 無任何檢查） | 使用者可把 vX 備份還原到 vY instance，無警告 |
| F4 | tarball **包含 `.env`**（排除清單沒有它），但 restore 又永遠丟棄備份裡的 `.env` | 純風險無收益：機密（gateway token 等）多存一份在 R2 |
| F5 | UI 文案「This will stop your OpenClaw gateway temporarily」，但備份程式碼從未停止 gateway（只是 `nice -19` 低優先跑 tar） | 文案不實；且 gateway 執行中 tar sqlite 檔有一致性風險 |
| F6 | 200 MB 上限 | sessions/media/plugin-runtimes 成長後全量備份會開始失敗 |

---

## 2. 備份內容逐項分析（保留 / 略過建議）

依據 `openclaw-research-docker-backup-migration.md` 的目錄清單，逐項標註：**用途、版本敏感度、建議**。
「版本敏感」= 舊版檔案在新版 OpenClaw 下可能無法運作或需要遷移。

### 2.1 建議「必備份」— 記憶與人格（版本穩定，純文字）

| 路徑 | 用途 | 版本敏感度 | 說明 |
|------|------|-----------|------|
| `workspace/` 全部 MD（`MEMORY.md`、`USER.md`、`SOUL.md`、`IDENTITY.md`、`AGENTS.md`、`TOOLS.md`、`HEARTBEAT.md`） | Agent 人格、長期記憶、操作規則 | **低**（純 Markdown） | 這是使用者真正不可再生的資產，任何版本都能讀 |
| `workspace/memory/YYYY-MM-DD.md` | 每日記憶日誌 | **低** | 同上，記憶系統的原始資料 |
| `workspace/skills/` | 使用者自建技能 | 低～中 | SKILL.md 格式穩定；個別技能若依賴特定版本行為才有風險 |
| `workspace/.openclaw/workspace-state.json` | workspace 狀態（bootstrapSeededAt 等） | 低 | 小檔，避免還原後重跑 BOOTSTRAP 儀式 |

### 2.2 建議「備份，但還原需遷移處理」— 設定與身份

| 路徑 | 用途 | 版本敏感度 | 說明 |
|------|------|-----------|------|
| `openclaw.json` | 主設定（gateway、channels、models、agents） | **高** | schema 隨版本演進；官方以 `openclaw doctor` 做遷移。舊設定直接覆蓋新版可能造成啟動失敗。在 iClawAgent 中此檔另受 config sync / `/admin/config-patch` 管理，還原後可能與 DB 期望狀態不一致 |
| `credentials/` | 通道認證（WhatsApp session、OAuth bundle 等） | 中 | 不備份則需重新配對；注意 iClawAgent 的真實 LLM 金鑰在 sidecar，不在此處 |
| `identity/device.json`、`identity/device-auth.json` | 裝置身份/授權 | 中 | 影響 gateway pairing |
| `bindings/current-conversations.json` | 通道對話綁定 | 低～中 | 小檔，維持對話連續性 |
| `node.json` | Node host 設定 | 中 | gateway pairing 相關 |
| `cron/jobs.json` | 排程定義 | 低 | 使用者設定的排程，應保留 |
| `agents/<id>/agent/auth-profiles.json`、`auth-state.json` | 各 agent 的 provider 認證設定 | 中 | 在 iClawAgent 架構下指向 sidecar proxy，內容可由 provisioning 重建，但備份成本極低 |

### 2.3 「選擇性」層級 — 大但有價值

| 路徑 | 用途 | 版本敏感度 | 說明 |
|------|------|-----------|------|
| `agents/<id>/sessions/*.jsonl` + `sessions.json` | 對話逐字稿與索引 | 低～中（append-only JSONL 格式相對穩定） | 是「記憶」的一部分但體積成長最快；建議做成可勾選項或單獨層級 |
| `memory/<agentId>.sqlite` | 記憶搜尋索引（含 embedding 快取） | **中～高**（sqlite schema 可能隨版本變） | 理論上可由 `workspace/memory/*.md` 重建索引，只是重建耗時/耗 token。跨版本還原時建議「略過並重建」而非還原舊 sqlite |
| `extensions/` | 使用者安裝的第三方插件 | **高**（依附特定 OpenClaw API 版本） | 跨版本還原時還原舊插件反而可能弄壞新版；建議記錄清單、還原後重新安裝 |
| `delivery-queue/` | 未送出訊息佇列 | 中 | 只有存在未送訊息時有意義 |
| `canvas/`、`media/` | Canvas 文件、媒體檔 | 低 | 體積考量列為選擇性 |

### 2.4 建議「一律略過」— 可重建或版本綁定的產物

| 路徑 | 用途 | 為何略過 |
|------|------|---------|
| `cache/`、`completions/`、`debug-proxy/` | 各式快取 | **現況已排除** ✅ |
| `plugin-runtimes/`（含 lancedb） | 插件 runtime 依賴 | **強烈建議加入排除**：二進位/版本綁定產物，跨版本還原的主要地雷之一；可重建 |
| `logs/` | 稽核與除錯日誌 | 非狀態資料，佔空間 |
| `tasks/runs.sqlite`、`flows/registry.sqlite`、`subagents/runs.json`、`cron/runs/` | 執行歷史 registry | sqlite schema 版本敏感 + 純歷史紀錄；還原舊 schema 到新版風險大於價值 |
| `.env` | 環境機密 | **建議加入排除**：restore 本來就永遠丟棄備份中的 `.env`（見 F4），備進 R2 只是機密外洩面 |
| `update-check.json`、`restart-sentinel.json` 等暫存 | 自動重建 | 無意義 |

### 2.5 小結：精準備份白名單（建議的目標形態）

```
必備（Tier 1 — 記憶/人格，永遠安全）:
  workspace/**（含 memory/*.md、skills/、workspace-state.json）

設定/身份（Tier 2 — 還原時需 doctor/遷移意識）:
  openclaw.json, credentials/**, identity/**, bindings/**, node.json,
  cron/jobs.json, agents/*/agent/**

選擇性（Tier 3 — 體積大或跨版本需重建）:
  agents/*/sessions/**, canvas/**, media/**, delivery-queue/**
  （memory/*.sqlite、extensions/ 建議跨版本時重建而非還原）

一律排除:
  cache/, completions/, debug-proxy/, plugin-runtimes/, logs/,
  tasks/, flows/, subagents/, cron/runs/, .env, *.sock, 暫存檔
```

實作上不必真做三層 UI；最小改動是把 `BACKUP_DEFAULTS.excludeDirs` 從 3 項擴充為「一律排除」清單（黑名單加強版），即可去掉大部分版本地雷與體積來源，同時維持現有 tar 流程不變。白名單制（只收 Tier 1+2）是更徹底的第二步。

---

## 3. 跨版本還原風險與緩解

### 3.1 風險場景

```
t0: instance 跑 image vX → 建立備份（全量，含 vX 的 sqlite/plugin-runtimes/openclaw.json）
t1: instance 升級到 image vY
t2: 使用者還原 t0 備份 → 全刪 + 舊檔全覆蓋 → 新版 OpenClaw 讀到舊版產物
     可能結果：gateway 啟動失敗、記憶索引壞掉、插件 crash、設定被 doctor 強制遷移
```

### 3.2 緩解措施（建議優先順序）

1. **縮小備份面**（§2.5 排除清單）：不備份版本綁定產物，舊備份的「危險成分」直接消失。純文字的記憶/設定跨版本相容性極高。
2. **還原時版本比對**：restore 前比對 `member_backups.openclaw_version` vs `instance.image_version`，不一致時在 portal-web 顯示明確警告（資料都已存在，只差一個 if + UI 文案）。
3. **還原後跑 `openclaw doctor`**：官方遷移機制，sidecar restore 完成、restartGateway 前透過 exec 執行，自動套用設定遷移。
4. **（可選）restore metadata 擴充**：`.iclaw-backup-meta.json` 已有 stateRootVersion，可加記 openclaw 版本字串供 sidecar 端自我防護。

---

## 4. 替代方向：整個 Docker image 備份？

**結論：不建議，且在 iClawAgent 架構下其實已有等價且更便宜的機制。**

| 面向 | 全量 image 備份 | 現行 tarball（改良後） |
|------|---------------|----------------------|
| 還原一致性 | 100%（版本+資料一起凍結） | 高（純文字資產跨版本穩定） |
| 體積/成本 | 每會員每備份數 GB，R2 成本爆炸；200MB 上限完全不適用 | 精準化後預期 < 數十 MB |
| 版本綁定 | **綁死舊版**：還原 = 回到舊版 OpenClaw，放棄安全修補與新功能 | 資料與版本解耦 |
| Zeabur 操作 | 需 export/import image、改 service image 來源，流程複雜 | 現有 presigned URL 流程不變 |
| 關鍵事實 | **iClawAgent 的 image 本來就是 GHCR 上的共用版本化 tag**，`member_backups.openclaw_version` 已記錄當時 image 版本 | — |

也就是說：「image 備份」想要的效果 =「資料 tarball + 記錄的 image tag」。若某次還原真的需要完全一致的舊環境，正確做法是**把該 instance 暫時重新部署為備份記錄的 image tag，再還原 tarball**（GHCR 已保存所有歷史 tag，不需要每會員各存一份 image）。這可以做為極端情況的手動 runbook，而不是產品功能。

---

## 5. 待查證問題

以下問題是本文件無法從 iClawAgent 側驗證、需要 OpenClaw 原始碼確認的部分：

```text
Questions to verify against the OpenClaw source. Context: OpenClaw runs in Docker
(state dir = ~/.openclaw); the state dir is backed up and restored as a tarball,
possibly onto a NEWER OpenClaw version than the one that created it.

1. Version sensitivity of state files:
   For each of these, does the on-disk format have a schema/version, and does
   OpenClaw auto-migrate older formats on startup — or fail?
   a) openclaw.json (config schema migrations; exactly what does `openclaw doctor` migrate?)
   b) memory/<agentId>.sqlite (memory index schema; is it rebuilt automatically
      if deleted? Is it fully rebuildable from workspace/memory/*.md?)
   c) agents/<id>/sessions/*.jsonl + sessions.json (transcript format stability
      across versions; what breaks if sessions.json is missing but *.jsonl exist?)
   d) tasks/runs.sqlite, flows/registry.sqlite, subagents/runs.json
   e) plugin-runtimes/ (safe to delete and let it re-materialize?)
   f) extensions/ (are user-installed extensions version-locked to the OpenClaw
      version that installed them?)

2. Minimal "memory + personality" restore set:
   If I restore ONLY workspace/** (all MD files, memory/*.md, skills/,
   .openclaw/workspace-state.json) onto a fresh newer-version instance, will the
   agent fully recover its persona and long-term memory? What is lost exactly?

3. Missing-directory behavior:
   On startup, which of these does OpenClaw recreate cleanly if absent:
   memory/, tasks/, flows/, cron/, subagents/, plugin-runtimes/, logs/,
   delivery-queue/, identity/, bindings/? Any that cause startup failure?

4. Consistency:
   Is it safe to tar the state dir while the gateway is running (sqlite WAL
   files, partial writes)? Does the built-in `openclaw backup create` command
   quiesce anything, and what does its default include/exclude list look like?

5. Official upgrade path:
   What is the officially supported procedure for "restore old state dir into
   newer version" — is running `openclaw doctor` after extraction sufficient,
   and are there version gaps where migration is NOT supported?
```

---

## 6. 建議後續行動（供決策）

| # | 行動 | 成本 | 效益 |
|---|------|------|------|
| A1 | 擴充 sidecar `BACKUP_DEFAULTS.excludeDirs`：加入 `plugin-runtimes`、`logs`、`tasks`、`flows`、`subagents`、`cron/runs`，並排除 `.env` | 極低（常數 + 測試） | 移除主要版本地雷與機密外洩面、縮小體積 |
| A2 | restore 前版本比對 + portal-web 警告文案 | 低 | 使用者明確知情跨版本還原 |
| A3 | restore 後自動執行 `openclaw doctor` | 低～中（需 exec 通道確認） | 官方遷移機制兜底 |
| A4 | 修正 Create Backup 對話框文案（gateway 並不會停止）；或依 OpenClaw agent 對 Q4 的回答決定是否真的要 quiesce | 極低 | 文案與行為一致 |
| A5 | （第二步）白名單制精準備份（§2.5 Tier 1+2） | 中 | 徹底解耦資料與版本 |
| A6 | 極端還原 runbook：redeploy 舊 image tag + 還原 tarball（取代「image 備份」構想） | 文件工作 | 覆蓋 100% 一致性需求，零額外儲存成本 |

> 註：A1/A5 落地前建議先依 §5 的問題對照 OpenClaw 原始碼查證 Q1–Q3，確認 sqlite 重建行為與缺目錄啟動行為，再定案排除清單。
