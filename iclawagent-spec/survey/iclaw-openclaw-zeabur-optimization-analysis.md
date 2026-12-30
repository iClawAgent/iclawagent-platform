# iclaw-openclaw Zeabur 優化分析 — 對照官方模板 VTZ4FX

**日期**：2026-04-13  
**狀態**：Draft  
**範圍**：比對 Zeabur 官方 OpenClaw 模板 (VTZ4FX `ghcr.io/openclaw/openclaw:2026.4.5`) 與 iClawAgent 系統的 `iclaw-openclaw` 複合映像建置方式，找出可以優化調整的部分。

---

## 目錄

1. [架構差異總覽](#1-架構差異總覽)
2. [映像版本與基底更新](#2-映像版本與基底更新)
3. [啟動流程差異與優化](#3-啟動流程差異與優化)
4. [環境變數與配置對齊](#4-環境變數與配置對齊)
5. [資源配置與記憶體管理](#5-資源配置與記憶體管理)
6. [模型配置與 AI Hub 整合](#6-模型配置與-ai-hub-整合)
7. [安全性配置比對](#7-安全性配置比對)
8. [Health Check 與容錯機制](#8-health-check-與容錯機制)
9. [Telegram Webhook 端口限制](#9-telegram-webhook-端口限制)
10. [備份與資料持久化](#10-備份與資料持久化)
11. [Tailscale 私有網路存取](#11-tailscale-私有網路存取)
12. [功能擴充：Browser 與 Devbox](#12-功能擴充browser-與-devbox)
13. [新版 OpenClaw 功能差距](#13-新版-openclaw-功能差距)
14. [優化建議摘要與優先順序](#14-優化建議摘要與優先順序)

---

## 1. 架構差異總覽

### 1.1 Zeabur 官方模板 (VTZ4FX)

Zeabur 官方模板是 **單一容器** 架構，直接使用上游 `ghcr.io/openclaw/openclaw:2026.4.5`：

- **單一 process**：OpenClaw Gateway 即是唯一 process
- **啟動指令**：`/opt/openclaw/startup.sh && /opt/openclaw/start_gateway.sh`
- **預設配置**：模板內已預設好可直接使用，不需執行 `openclaw onboard`
- **LLM 路由**：用戶直接設定 API Key (環境變數或 Control UI)，OpenClaw 原生 Provider 管理
- **Webhook**：Telegram/LINE/Slack 直接走 OpenClaw 原生 Gateway webhook 端口

### 1.2 iClawAgent iclaw-openclaw (複合映像)

iClawAgent 採用 **複合映像 + Sidecar** 架構：

- **雙 process**：OpenClaw Gateway (port 18789) + iClaw Sidecar (Bun, port 8080)
- **映像建置**：`Dockerfile.openclaw-sidecar` 在上游映像上疊加 Bun、pnpm、Sidecar 程式碼
- **啟動方式**：Fly.io 用 multi-process；Zeabur 用 inline `sh -c` 背景啟動 sidecar + gateway bootstrap
- **LLM 路由**：OpenClaw → localhost:8080 (Sidecar LLM Proxy) → upstream API（含 quota 管控）
- **Webhook**：Telegram webhook 走 Gatekeeper → Orchestrator exec → 容器內 localhost:8787
- **配置管理**：Orchestrator 透過 Sidecar `/admin/config-patch` 寫入

### 1.3 差異影響分析

| 面向 | 官方模板 | iclaw-openclaw | 影響 |
|------|---------|---------------|------|
| 映像大小 | ~1.2GB (原生) | ~1.5GB+ (加 Bun/pnpm/sidecar) | 拉取時間增加 |
| 啟動速度 | `/opt/openclaw/startup.sh` 原生腳本 | inline bootstrap + sidecar fork | 更慢、更脆弱 |
| 維護複雜度 | 追蹤上游版本即可 | 需同步上游 + 重建複合映像 | **高** |
| LLM quota | 無 (用戶自付) | Sidecar proxy 管控 | iClaw 核心功能 |
| 多租戶隔離 | 不適用 (單用戶) | Orchestrator + DB 管理 | iClaw 核心功能 |

---

## 2. 映像版本與基底更新

### 2.1 版本落差

| 項目 | 官方模板 | iclaw-openclaw |
|------|---------|---------------|
| OpenClaw 版本 | `2026.4.5` (2026/4/6 更新) | `2026.3.24` (Dockerfile ARG 預設) |
| 版本差距 | — | **落後 ~4 個版本** |

### 2.2 `2026.3.24` → `2026.4.5` 間的重要變更

根據 VTZ4FX 更新日誌，中間經歷了以下重要更新：

**2026.3.31 (v2026.3.31)**
- 背景任務流程控制平面 (SQLite 支援的任務帳本、`openclaw flows` CLI)
- QQ Bot 內建頻道插件
- Matrix 串流/代理/歷史/執行緒回覆
- **遠端 MCP HTTP/SSE 伺服器支援**
- LINE 外發媒體
- 可設定的過載容錯切換
- 60+ 修復

**2026.4.5 (v2026.4.5)**
- **影片/音樂生成工具** (`video_generate`、`music_generate`)
- ComfyUI workflow 插件
- 新增 Qwen/Fireworks AI/StepFun/Amazon Bedrock Mantle provider
- **Control UI 12 語言在地化**
- **Memory Dreaming** (實驗性背景記憶晉升)
- prompt cache 穩定性改善
- Claude CLI loopback MCP bridge
- ACPX 內嵌 runtime
- Control UI 內 ClawHub skill 安裝
- 結構化計畫進度事件
- ⚠️ **Breaking**：已移除 legacy config alias — 升級後需執行 `openclaw doctor --fix`

### 2.3 建議

| # | 優化項目 | 優先順序 | 說明 |
|---|---------|---------|------|
| 2.1 | 升級 `OPENCLAW_BASE_IMAGE` 至 `2026.4.5` | **P0** | 同步官方最新版本，獲得安全修復與新功能 |
| 2.2 | 升級後執行 `openclaw doctor --fix` | **P0** | v2026.4.5 移除了 legacy config alias，現有實例需遷移 |
| 2.3 | 建立映像版本追蹤機制 | P1 | 建立定期檢查上游版本的 CI/CD 或提醒機制 |

---

## 3. 啟動流程差異與優化

### 3.1 官方啟動腳本 vs iClawAgent inline bootstrap

> **⚠️ 2026-04-14 修正：** 經實際驗證，`startup.sh` 和 `start_gateway.sh` **不存在於上游 OpenClaw 映像中**。
> 它們是 Zeabur 團隊透過 Configs 掛載功能注入到容器 `/opt/openclaw/` 的檔案。
> 詳見 [`zeabur-openclaw-startup-scripts-analysis.md`](./zeabur-openclaw-startup-scripts-analysis.md)。
> 下方原文保留供參照，建議方案已在修正分析文件中更新。

**Zeabur 官方模板**使用兩個 **Zeabur Configs 掛載的腳本**（非上游映像內建）：

```
/opt/openclaw/startup.sh && /opt/openclaw/start_gateway.sh
```

這些腳本由 Zeabur 團隊維護，透過 Zeabur 平台 Config Editor 掛載到容器中。功能包括：
- 自動遷移設定 (trustedProxies、dangerouslyDisableDeviceAuth 等)
- 自動建立 symlinks (`openclaw`, `backup`, `restore` → `/usr/local/bin`)
- 環境偵測與條件配置
- Gateway 崩潰自動重啟 + 輔助頁面

**iClawAgent** 使用 `bootstrap-cmd.ts` 中的 inline shell：

```typescript
// bootstrap-cmd.ts — 當前實作
'CFG=${OPENCLAW_CONFIG_PATH:-/data/openclaw.json}',
'[ -f "$CFG" ] && [ ! -w "$CFG" ] && rm -f "$CFG"',
'[ -f "$CFG" ] || printf "{\\"discovery\\":{\\"mdns\\":{\\"mode\\":\\"off\\"}}}\n" > "$CFG"',
'chmod 666 "$CFG" 2>/dev/null || true',
// ... 手動設定各種 config
```

### 3.2 問題

1. **功能缺失**：iClawAgent 的 inline bootstrap 跳過了官方 `startup.sh` 中的設定自動遷移邏輯。每次上游版本引入新的必要設定欄位，iclaw-openclaw 都需要手動同步。
2. **重複維護**：官方腳本已經處理的 `dangerouslyAllowHostHeaderOriginFallback`、`trustedProxies` 等設定，iClawAgent 另外用 TypeScript inline 重做一次。
3. **Zeabur 的 sidecar 啟動**：使用 `setsid bun ... &` 背景啟動 sidecar，缺乏 process supervision (若 sidecar crash 不會自動重啟)。
4. **無輔助頁面**：官方模板在 Gateway 崩潰時會顯示輔助頁面 (含錯誤資訊與修復步驟)，iClawAgent 沒有利用此功能。

### 3.3 建議

| # | 優化項目 | 優先順序 | 說明 |
|---|---------|---------|------|
| 3.1 | ~~複用官方 `startup.sh`~~ → 自行實作 config migration | **P1** | 腳本不在映像中，需在 bootstrap-cmd.ts 補齊 `trustedProxies`、`auth.mode` 等設定 + `openclaw doctor --fix` |
| 3.2 | 加入 sidecar process supervision | P1 | 使用 `while true; do ... done` 包裝 sidecar，或引入輕量 process manager |
| 3.3 | ~~替換為 `start_gateway.sh`~~ → 自行加入 helper 頁面邏輯 | P2 | 腳本不在映像中，考慮在映像 entrypoint 中自行實作崩潰輔助頁面 |

---

## 4. 環境變數與配置對齊

### 4.1 官方模板使用但 iClawAgent 未設定的環境變數

| 環境變數 | 官方說明 | iClawAgent 現況 | 影響 |
|---------|---------|---------------|------|
| `OPENCLAW_DISABLE_BONJOUR=1` | 停用 mDNS/Bonjour，避免 DNS 標籤超過 63 bytes | bootstrap 用 `discovery.mdns.mode=off` 替代 | 功能等效，但 env 更可靠 |
| `OPENCLAW_TELEGRAM_DISABLE_AUTO_SELECT_FAMILY=true` | 修復容器環境中的 Telegram 連線問題 | **未設定** | **可能導致 Telegram 連線失敗** |
| `TZ` | 設定容器時區 | 未設定 (預設 UTC) | 日誌時間不直覺 |
| `NODE_OPTIONS=--max-old-space-size=2048` | 防止低記憶體伺服器 OOM | 設定 `--max-old-space-size=1024` | 官方建議 2048，iClaw 設為 1024 |
| `ENABLE_CONTROL_UI` | 控制 gateway 綁定模式 | 未使用 | 可用於安全性控制 |
| `OPENCLAW_GATEWAY_BIND=loopback` | 限制 Gateway 只接受本地連線 | 使用 `--bind lan` | 若不需 Control UI 可切為 loopback |

### 4.2 iClawAgent 特有但可精簡的變數

| 環境變數 | 現況 | 建議 |
|---------|------|------|
| `OPENCLAW_PREFER_PNPM=1` | 強制使用 pnpm | 保留 — Sidecar 需要 |
| `NODE_COMPILE_CACHE=/var/tmp/openclaw-compile-cache` | V8 compile cache 加速 | 保留 — 有效降低冷啟動 |
| `HOST=0.0.0.0` | 監聽所有介面 | 保留 |
| `HOSTNAME=openclaw-{slug}` | 容器 hostname | 保留 — 有助辨識 |

### 4.3 建議

| # | 優化項目 | 優先順序 | 說明 |
|---|---------|---------|------|
| 4.1 | 新增 `OPENCLAW_TELEGRAM_DISABLE_AUTO_SELECT_FAMILY=true` | **P0** | 官方 v2026.2.17+ 必需，修復 Telegram 連線問題 |
| 4.2 | 評估調整 `NODE_OPTIONS` 為 `--max-old-space-size=2048` | P1 | 官方建議值，降低 OOM 風險；但需評估 Zeabur VPS 記憶體容量 |
| 4.3 | 新增 `TZ` 環境變數 (由會員配置，預設 UTC) | P2 | 改善日誌可讀性 |

---

## 5. 資源配置與記憶體管理

### 5.1 官方建議 vs iClawAgent 配置

| 項目 | 官方建議 | iClawAgent (Fly.io) | iClawAgent (Zeabur) |
|------|---------|-------------------|-------------------|
| 最低配置 | 2 vCPU / 4 GB RAM | 1 shared vCPU / 2 GB RAM | 共用 VPS (2v/4GB 跑 3 實例) |
| 推薦配置 | 4 vCPU / 8 GB RAM | — | — |
| Node heap | `--max-old-space-size=2048` | `--max-old-space-size=1024` | 同左 |
| 額外 overhead | 無 (單一 process) | Sidecar ~50-80MB | 同左 + K3s ~600-800MB |

### 5.2 記憶體壓力分析

iClawAgent 在 Zeabur 上的記憶體佈局 (以 4GB VPS 為例)：

```
4096 MB (VPS Total)
 - 800 MB (K3s + OS overhead)
 = 3296 MB (可用)

每實例需求：
 - OpenClaw Gateway: 150-600 MB (閒置-活躍)
 - Sidecar: 50-80 MB
 - Node heap limit: 1024 MB
 = ~280-680 MB per instance (活躍)

maxInstances=3 → 最大 2040 MB，可行但緊迫
```

官方建議最低 4GB RAM 是為**單一實例**設計。iClawAgent 在 4GB VPS 上塞 3 個實例，在所有實例同時活躍時可能觸發 OOM。

### 5.3 建議

| # | 優化項目 | 優先順序 | 說明 |
|---|---------|---------|------|
| 5.1 | 降低 `maxInstances` 為 2 或升級 VPS | P1 | 4GB VPS 跑 3 個實例風險過高 |
| 5.2 | 為 Zeabur service 設定 resource limits | P1 | 透過 Zeabur Dashboard 設定 per-service CPU/Memory 上限，防止單一實例暴衝 |
| 5.3 | 監控實際記憶體使用量 | P2 | 部署 Zeabur Metrics 監控，收集真實數據後再決策 |

---

## 6. 模型配置與 AI Hub 整合

### 6.1 官方模板的模型策略

官方模板深度整合 **Zeabur AI Hub**：

- **預設模型**：`zeabur-ai/glm-4.7-flash` (極低成本)
- **Failover 鏈**：`glm-4.7-flash` → `grok-4-fast-non-reasoning` → `minimax-m2.5` → `kimi-k2.5` → `qwen-3-235b` → `gpt-5-mini`
- **模型配置檔**：`/opt/openclaw/providers/zeabur-ai-hub.json5`，每次啟動同步
- **Provider 設定**：支援多供應商 API Key (env 或 Control UI 設定)
- **模型清單包含**：GPT-5.2, GPT-5.1, GPT-5 Nano, GLM-4.7, GLM-4.7 Flash, Kimi K2.5, Claude Opus 4.6, MiniMax M2.5 等

### 6.2 iClawAgent 的模型策略

iClawAgent 使用 **Sidecar LLM Proxy** 架構：

- **預設模型**：由會員 `member_configs` 表決定 (通常 `gpt-4o`)
- **LLM 路由**：OpenClaw → `http://localhost:8080/v1` (Sidecar) → upstream API
- **Quota 管控**：Sidecar 計算 daily usage，依等級限制（等級由管理員指定）
- **Provider config**：寫入 `models.providers.{anthropic,openai,google}` = proxyConfig
- **API Key 管理**：Sidecar 持有實際 API Key，OpenClaw 收到 `proxy-managed`

### 6.3 缺失的機會

1. **Zeabur AI Hub 未被利用**：iClawAgent 的 Zeabur 實例完全沒有利用 Zeabur AI Hub 的低成本模型。對於 `free_trial` 等級用戶，使用 `glm-4.7-flash` (極低成本) 可顯著降低 API 費用。
2. **Failover 機制缺失**：官方模板內建 6 層模型 failover，iClawAgent 無此功能。若主模型 API 暫時不可用，用戶體驗直接中斷。
3. **Provider 設定檔同步**：官方模板每次啟動都會從 `/opt/openclaw/providers/` 同步最新模型清單。iClawAgent 未利用此機制，模型清單需手動維護。

### 6.4 建議

| # | 優化項目 | 優先順序 | 說明 |
|---|---------|---------|------|
| 6.1 | 評估為 Zeabur 實例啟用 AI Hub | P1 | `free_trial` 等級用戶可使用低成本 AI Hub 模型降低費用 |
| 6.2 | 在 config-patch 中加入 failover 配置 | P1 | 參考官方 failover 鏈，提升用戶體驗 |
| 6.3 | 利用啟動時的 provider 設定檔同步機制 | P2 | 讓新模型清單隨映像更新自動同步 |

---

## 7. 安全性配置比對

### 7.1 官方模板的安全設定

| 設定 | 值 | 說明 |
|------|---|------|
| `gateway.trustedProxies` | `["10.0.0.0/8", "172.16.0.0/12"]` | Zeabur 反向代理 IP 範圍 |
| `dangerouslyDisableDeviceAuth` | `true` | 雲端改用 Gateway Token 驗證 |
| `dangerouslyAllowHostHeaderOriginFallback` | `true` | 非 loopback 部署必需 |
| `gateway.auth.mode` | `token` | 明確指定 token 驗證模式 |
| Control UI 公開/loopback 切換 | `ENABLE_CONTROL_UI` 變數 | 安全性開關 |

### 7.2 iClawAgent 對應設定

| 設定 | 現況 | 差異 |
|------|------|------|
| `trustedProxies` | 未設定 | ⚠️ Zeabur 實例可能無法正確識別客戶端 IP |
| `dangerouslyDisableDeviceAuth` | 未設定 | ⚠️ 雲端部署應停用裝置配對 |
| `dangerouslyAllowHostHeaderOriginFallback` | ✅ bootstrap-cmd 中設定 | 已處理 |
| `gateway.auth.mode` | ✅ config-patch 中設定 `token` | 已處理 |

### 7.3 建議

| # | 優化項目 | 優先順序 | 說明 |
|---|---------|---------|------|
| 7.1 | config-patch 加入 `trustedProxies` | **P0** | Zeabur 反向代理 CIDR 需加入，否則 IP 辨識錯誤可能導致安全問題 |
| 7.2 | config-patch 加入 `dangerouslyDisableDeviceAuth: true` | P1 | 雲端部署不需要區域網路裝置配對 |

---

## 8. Health Check 與容錯機制

### 8.1 官方模板

- **Gateway 自動重啟**：`start_gateway.sh` 包含崩潰重啟機制 + 輔助頁面 (每 5 秒偵測恢復)
- **啟動指令同步設定遷移**：每次開機自動補上缺少的新設定
- **Health endpoint**：Gateway `/health` (port 18789) + Sidecar `/healthz`

### 8.2 iClawAgent

- **Gateway 重啟**：bootstrap-cmd 中有 `while true` 重啟迴圈 ✅
- **Sidecar 重啟**：Zeabur 上以 `setsid` 背景啟動，**無重啟機制** ⚠️
- **Health 監控**：Orchestrator 每 60 秒輪詢 (Fly: WS RPC + sidecar HTTP; Zeabur: `curl` via exec)

### 8.3 Zeabur Health Check 的效率問題

目前 Zeabur 實例的 health check 是透過 `executeCommand` GraphQL mutation 在容器內執行 `curl`：

```typescript
// health.ts — 每個 health check 都要一次 GraphQL API call + curl exec
const result = await provisioner.exec(
  inst.zeabur_service_id!, 
  ["curl", "-sf", "http://localhost:8080/health"], 
  10,
);
```

這比 Fly.io 的直接 HTTP 呼叫慢很多 (GraphQL overhead + exec startup)。

### 8.4 建議

| # | 優化項目 | 優先順序 | 說明 |
|---|---------|---------|------|
| 8.1 | Sidecar 啟動加入 restart loop | **P1** | 仿效 Gateway bootstrap，用 `while true` 包裝 sidecar 啟動 |
| 8.2 | Zeabur health check 改為 HTTPS 直接呼叫 | P1 | 既然 Zeabur 實例有公網 endpoint，可直接 `GET https://{domain}.zeabur.app/health` |
| 8.3 | 設定 Zeabur 原生 health check | P2 | 在 service schema 中啟用 `healthCheck` (port gateway, path /health) |

---

## 9. Telegram Webhook 端口限制

### 9.1 現況 (INC-2026-04-11)

Zeabur 每個 service 只能暴露一個 HTTP 端口。iClawAgent 選擇暴露 Gateway port (18789)，導致 Telegram 原生 webhook port (8787) 無法從外部存取。

**目前的 workaround**：
```
Gatekeeper → Orchestrator /instances/:id/telegram-webhook 
  → executeCommand (curl localhost:8787/telegram-webhook)
```

### 9.2 官方模板的做法

官方模板只有單一 process，Gateway 和 Telegram webhook listener 整合在同一個 port。Telegram webhook URL 直接指向 `https://<domain>/telegram-webhook`。

### 9.3 Sidecar webhook relay 的潛在解決方案

目前 iClawAgent Sidecar 的 `index.ts` 已經有 **catch-all webhook relay**：

```typescript
// sidecar/src/index.ts — 所有未匹配的請求轉發到 gateway webhook port
app.all("*", async (c) => {
  const gatewayUrl = `http://127.0.0.1:${OPENCLAW_DEFAULTS.webhookPort}${c.req.path}`;
  // ... relay logic
});
```

這表示如果 Zeabur 暴露的是 **Sidecar port (8080)** 而非 Gateway port (18789)，Telegram webhook 可以直接走：

```
Gatekeeper → https://{domain}.zeabur.app/telegram-webhook 
  → Sidecar catch-all → localhost:8787/telegram-webhook
```

但目前 Sidecar port 沒有暴露，是因為 Sidecar 啟動較慢會導致 health check 失敗。

### 9.4 建議

| # | 優化項目 | 優先順序 | 說明 |
|---|---------|---------|------|
| 9.1 | 評估改為暴露 Sidecar port 而非 Gateway port | P1 | 解決 Telegram webhook 端口限制問題，消除 exec workaround |
| 9.2 | 若切換為 Sidecar port，需解決 health check 順序問題 | P1 | 加入 startup grace period 或讓 Sidecar 在 Gateway ready 前回傳 degraded |
| 9.3 | 在 Sidecar 加入 Gateway 18789 port 的反向代理 | P2 | 讓 Control UI 也可透過同一 port 存取 |
| 9.4 | 長期：等控制面遷移到 Zeabur 同 project 後移除 exec workaround | P3 | 屆時可直接走內網 `*.zeabur.internal:8787` |

---

## 10. 備份與資料持久化

### 10.1 官方模板

- **資料路徑**：`/home/node/.openclaw` (設定、會話、裝置、憑證)
- **備份方式**：
  - Zeabur 內建備份 (推薦)
  - `openclaw backup create` CLI (v2026.3.8+)
  - 手動 `tar` 打包
- **還原方式**：`restore <備份檔名>` (自動偵測格式)

### 10.2 iClawAgent

- **資料路徑**：`/data` (`OPENCLAW_STATE_DIR`)
- **Volume mount**：Fly.io = Fly Volume 1GB; Zeabur = Volume mount `/data`
- **備份機制**：未實作自動備份

### 10.3 路徑差異的影響

官方模板使用 `/home/node/.openclaw`，iClawAgent 使用 `/data`。bootstrap-cmd 已設定 `OPENCLAW_CONFIG_PATH=/data/openclaw.json` 和 `rm -rf ~/.openclaw`，確保資料寫入 Volume。

但官方的備份/還原 CLI (`openclaw backup create`、`restore`) 預設操作 `/home/node/.openclaw`。若使用 `OPENCLAW_STATE_DIR=/data`，需確認 CLI 是否正確跟隨此環境變數。

### 10.4 建議

| # | 優化項目 | 優先順序 | 說明 |
|---|---------|---------|------|
| 10.1 | 驗證 `openclaw backup create` 是否支援 `OPENCLAW_STATE_DIR` | P2 | 確保備份 CLI 正確操作 `/data` 而非預設路徑 |
| 10.2 | 實作自動備份機制 | P3 | 定期透過 exec 執行 `openclaw backup create` |

---

## 11. Tailscale 私有網路存取

### 11.1 官方模板支援

官方模板提供 Tailscale 整合，用戶可切換至 `start_gateway_tailscale.sh`，透過 tailnet 私有 HTTPS 存取 Control UI，不需暴露到公網。

### 11.2 iClawAgent 適用性分析

iClawAgent 的 Zeabur 實例是**多租戶共用 VPS**，且 Telegram webhook 需要公網可達。Tailscale 私有存取對於：

- **Control UI**：不適用 — iClawAgent 不讓用戶直接存取個別實例的 Control UI
- **管理面**：可能有用 — 若需要安全地存取 Sidecar admin API 而非走公網

### 11.3 建議

| # | 優化項目 | 優先順序 | 說明 |
|---|---------|---------|------|
| 11.1 | 暫不整合 Tailscale | P4 | 等控制面遷移到 Zeabur 後再評估是否需要 |

---

## 12. 功能擴充：Browser 與 Devbox

### 12.1 官方模板

- **Browser**：可部署獨立 Browser 模板到同一專案，提供網頁瀏覽、截圖功能
- **Devbox**：可部署 Devbox 模板提供多語言程式執行 (Python、Go、Rust、C/C++)

### 12.2 iClawAgent 現況

- Dockerfile 已安裝 Chromium 依賴 (libnspr4, libnss3, libatk 等)，但**未安裝 Chromium 本身**
- 工具配置中只啟用 `web_fetch`，未啟用 `browser` 或 `exec`

### 12.3 建議

| # | 優化項目 | 優先順序 | 說明 |
|---|---------|---------|------|
| 12.1 | 評估是否需要內建 Browser 功能 | P3 | 可為特定等級啟用 browser 工具 |
| 12.2 | 清理 Dockerfile 中未使用的 Chromium 依賴 | P2 | 若不使用 browser，移除這些套件可縮小映像約 50MB |

---

## 13. 新版 OpenClaw 功能差距

### 13.1 v2026.4.5 的新功能與 iClawAgent 的利用情況

| 功能 | 說明 | iClawAgent 是否利用 | 建議 |
|------|------|-----------------|------|
| `openclaw doctor --fix` | 自動修復/遷移設定 | ❌ 未使用 | 升級映像後應在 provisioning 或 startup 中執行 |
| Memory Dreaming | 背景記憶晉升 | ❌ 未啟用 | 可為進階等級啟用 |
| ClawHub skill 安裝 | Control UI 內安裝 skill | ❌ 未利用 | 可透過 sidecar `/admin/skills/install` 操作 |
| 遠端 MCP HTTP/SSE | 連接外部 MCP server | ❌ 未配置 | 可作為進階功能開放 |
| 影片/音樂生成 | `video_generate`、`music_generate` | ❌ 未啟用 | 需額外 provider 支援 |
| 結構化計畫進度事件 | 改善任務追蹤 UI | ✅ 自動可用 | 升級映像即可 |
| 背景任務流程控制 | SQLite 任務帳本 | ✅ 自動可用 | 升級映像即可 |

---

## 14. 優化建議摘要與優先順序

### P0 — 立即處理 (安全性/相容性)

| # | 項目 | 影響 | 工作量 |
|---|------|------|-------|
| 2.1 | 升級 `OPENCLAW_BASE_IMAGE` 至 `2026.4.5` | 安全修復 + 新功能 | 低 — 改 Dockerfile ARG + rebuild |
| 2.2 | 現有實例執行 `openclaw doctor --fix` | v2026.4.5 breaking change | 低 — exec command |
| 4.1 | 新增 `OPENCLAW_TELEGRAM_DISABLE_AUTO_SELECT_FAMILY=true` | Telegram 連線穩定性 | 低 — env var |
| 7.1 | config-patch 加入 `gateway.trustedProxies` | IP 辨識 + 安全性 | 低 — config 修改 |

### P1 — 短期優化 (穩定性/效能)

| # | 項目 | 影響 | 工作量 |
|---|------|------|-------|
| 3.1 | 複用官方 `startup.sh` 自動遷移邏輯 | 降低維護成本 | 中 — 改 bootstrap-cmd |
| 3.2 | Sidecar 啟動加入 restart loop | 穩定性提升 | 低 — 修改 shell script |
| 4.2 | 評估 `NODE_OPTIONS` heap 調整 | OOM 風險 | 低 — 評估 + env var |
| 5.1 | 降低 maxInstances 或升級 VPS | 資源安全 | 低 — config 或購買 |
| 5.2 | 設定 Zeabur per-service resource limits | 資源隔離 | 低 — Zeabur Dashboard |
| 6.1 | 評估啟用 Zeabur AI Hub 模型 | 成本降低 | 中 — 模型配置整合 |
| 6.2 | 加入模型 failover 配置 | 可用性提升 | 中 — config-patch 修改 |
| 7.2 | 加入 `dangerouslyDisableDeviceAuth: true` | 安全性 | 低 — config 修改 |
| 8.1 | Sidecar restart loop | 容錯 | 低 — shell 修改 |
| 8.2 | Zeabur health check 改為 HTTPS 直接呼叫 | 效能 + 降低 API 壓力 | 中 — health.ts 修改 |
| 9.1 | 評估改為暴露 Sidecar port | 解決 Telegram workaround | 中 — 需測試 |

### P2 — 中期改善

| # | 項目 | 影響 | 工作量 |
|---|------|------|-------|
| 2.3 | 映像版本追蹤機制 | 避免版本落後 | 低 — CI/提醒 |
| 3.3 | 善用官方輔助頁面 | Debug 體驗 | 低 |
| 4.3 | TZ 環境變數 | 日誌可讀性 | 低 |
| 5.3 | 監控實際記憶體使用量 | 數據驅動決策 | 中 |
| 6.3 | 利用 provider 設定檔同步 | 自動化 | 中 |
| 8.3 | Zeabur 原生 health check | 平台整合 | 低 |
| 10.1 | 驗證 backup CLI 路徑行為 | 備份可靠性 | 低 |
| 12.2 | 清理 Dockerfile 未使用依賴 | 映像大小 | 低 |

### P3 — 長期規劃

| # | 項目 | 影響 | 工作量 |
|---|------|------|-------|
| 9.4 | 控制面遷移後移除 exec workaround | 架構簡化 | 大 — 依賴 Phase 3 |
| 10.2 | 自動備份機制 | 資料安全 | 中 |
| 12.1 | Browser 功能評估 | 功能擴充 | 大 |

---

## 參考資料

- [Zeabur OpenClaw 模板 VTZ4FX](https://zeabur.com/zh-TW/templates/VTZ4FX)
- [OpenClaw 官方文件](https://docs.openclaw.ai)
- [OpenClaw Releases](https://github.com/openclaw/openclaw/releases)
- [iClawAgent Zeabur 整合分析](./zeabur-integration-analysis.md)
- [INC-2026-04-11: Zeabur Telegram Webhook Port Limitation](../../docs/incidents/INC-2026-04-11-zeabur-telegram-webhook-port-limitation.md)
- iClawAgent 程式碼：
  - `Dockerfile.openclaw-sidecar` — 複合映像建置
  - `packages/orchestrator/src/lib/bootstrap-cmd.ts` — Gateway 啟動指令
  - `packages/orchestrator/src/providers/zeabur-provisioner.ts` — Zeabur 佈建器
  - `packages/orchestrator/src/services/provision.ts` — 佈建流程
  - `packages/orchestrator/src/services/health.ts` — 健康監控
  - `packages/shared/src/config.ts` — 共用常數
  - `packages/iclaw-openclaw-proxy/src/index.ts` — Sidecar 入口
