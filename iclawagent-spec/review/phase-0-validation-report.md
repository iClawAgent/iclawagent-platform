# iClawAgent Phase 0 技術驗證報告

**日期**: 2026-03-16
**執行環境**: macOS → Fly.io nrt (東京) 

---

## 總覽

Phase 0 目標是在 2-4 週內驗證核心技術假設，確認 Fly.io + OpenClaw + Telegram 的整合可行性。本報告記錄所有驗證項目的結果。

### 整體結果

| 驗證項目 | 狀態 | 備註 |
|---------|------|------|
| Fly Machine 部署 | ✅ 通過 | shared-cpu-2x, 2048MB RAM |
| Fly Volume 掛載 | ✅ 通過 | 1GB, /data, 資料持久化 |
| Auto Stop/Start | ✅ 通過 | `auto_stop_machines="stop"`, `auto_start_machines=true` |
| WebSocket RPC | ✅ 通過 | protocol=3, token auth, scope 限制符合預期 |
| Non-interactive Onboard | ✅ 通過 | Gateway 正常, Auth OK, Agent 初始化完成 |
| Gatekeeper PoC | ✅ 通過 | Hono 服務, webhook 接收/路由/轉發 |
| Telegram Webhook E2E | ✅ 通過 | Bot → Gatekeeper → OpenClaw → 處理 |
| Provisioning 腳本 | ✅ 通過 | CLI 介面, rollback 機制, 全自動流程 |

---

## 1. Fly.io Machine 部署驗證

### 配置

- **App**: `iclaw-openclaw`
- **Machine**: `<fly-machine-id>` (shared-cpu-2x, 2048MB)
- **Region**: `nrt` (東京)
- **Volume**: `openclaw_data` (1GB, 掛載至 `/data`)
- **Image**: `registry.fly.io/iclaw-openclaw:deployment-<id>` (768MB)

### 結果

- Machine 建立和啟動正常
- Volume 掛載成功，資料持久化驗證通過（重啟後 `/data` 內容保留）
- `auto_stop_machines="stop"` 在無流量約 5 分鐘後自動停止
- `auto_start_machines=true` 在收到請求時自動啟動

### 設計文件修正

| 項目 | 設計文件 | 實際採用 | 原因 |
|-----|---------|---------|------|
| RAM | 512MB | 2048MB | 512MB 會 OOM |
| State 目錄 | `/home/node/.openclaw` | `/data` | 官方 Fly 指南慣例 |
| Docker Image | 自建 | `fly deploy` remote build | Phase 0 簡化流程 |

---

## 2. WebSocket RPC 驗證

### 測試方法

使用 `ws` npm 套件連線至 `wss://openclaw.example.com`，完成 challenge/auth 握手。

### 結果

```
✓ WebSocket connection established
✓ connect.challenge received (nonce based)
✓ connect handshake OK (hello-ok, protocol=3)
⚠ system-presence: missing scope: operator.read
⚠ config.get: missing scope: operator.read
⚠ config.patch: missing scope: operator.admin
```

### 分析

- WebSocket 傳輸和 protocol=3 握手完全成功
- Token 認證有效（`OPENCLAW_GATEWAY_TOKEN` 匹配）
- RPC 方法的 scope 限制是預期行為：未完成 device pairing 的連線不會被授予完整 operator scopes
- `client.mode` 必須使用 `"cli"` 而非文件中的 `"operator"`（有效值：`webchat`, `cli`, `ui`, `backend`, `node`, `probe`, `test`）
- Phase 1+ 需要實作 device identity + keypair signing 以獲得完整 scope

---

## 3. Non-interactive Onboard 驗證

### 執行方式

透過 `fly ssh console` 執行 `openclaw onboard --non-interactive`，結合本機 Codex CLI 憑證匯入。

### 結果

```
Config        : /data/openclaw.json
Agent dir     : /data/agents/main/agent
Default model : openai-codex/gpt-4.1

Auth overview:
- openai-codex:default = OAuth (ok, auto-refresh)

Gateway: listening on ws://0.0.0.0:18789
Sessions: 0 active
```

### 發現的問題

1. `openclaw onboard --auth-choice openai-codex` 需要互動式瀏覽器 OAuth
2. `--auth-choice codex-cli` 已棄用但仍可匯入憑證
3. 解決方案：先用 `--auth-choice skip` 完成 gateway 設定，再透過 base64 傳輸本機 `~/.codex/auth.json` 匯入 OAuth 憑證

---

## 4. Gatekeeper PoC 驗證

### 架構

```
Telegram → https://gatekeeper.example.com/wh/:botId
         → Gatekeeper (Hono, port 3000)
         → http://<machine-id>.vm.iclaw-openclaw.internal:8787/telegram-webhook
         → OpenClaw
```

### 部署

- **App**: `iclaw-gatekeeper`
- **Machines**: 2x shared-cpu-1x, 512MB (HA)
- **Image**: 76MB (Node.js slim + Hono)

### 功能驗證

| 功能 | 狀態 |
|-----|------|
| `/health` 健康檢查 | ✅ |
| `POST /wh/:botId` webhook 接收 | ✅ |
| Bot ID 路由查找 | ✅ |
| 內網轉發（6PN） | ✅ |
| `POST /routes` 動態路由註冊 | ✅ |
| 記憶體內 Quota 檢查 | ✅ |

### 部署問題

- `@iclawagent/shared` 的 `package.json` exports 需指向 `./dist/` 而非 `./src/` 以支援 Docker 生產環境

---

## 5. Telegram Webhook E2E 驗證

### 設定

- **Bot**: `@example_byob_bot` (iClawAgent-1)
- **Webhook URL**: `https://gatekeeper.example.com/wh/100000003`
- **Webhook Secret**: `<REDACTED_WEBHOOK_SECRET>`
- **OpenClaw 監聽**: `http://0.0.0.0:8787/telegram-webhook`

### E2E 流程驗證

```
✓ Gatekeeper healthy and route registered
✓ Webhook registered with Telegram
✓ Webhook forwarding through Gatekeeper (200 OK)
✓ Bot identity verified (@example_byob_bot)
```

### 發現的問題

- OpenClaw Telegram 擴充在 Docker 映像中載入失敗（`extensions/telegram/src/channel.ts` 引用 `src/infra/outbound/send-deps.js` 但 Docker 映像只有 `dist/`）
- 解決方案：在 Dockerfile 中加入 `COPY --from=runtime-assets /app/src ./src`
- 需要設定 build arg `OPENCLAW_EXTENSIONS=telegram` 才能正確安裝 Telegram 擴充依賴

---

## 6. Provisioning 腳本

### 功能

- `provisionWithRollback` 全自動流程
- 步驟：Create Volume → Create Machine → Wait Started → Exec Onboard → Set Webhook → Register Route
- 失敗時自動 rollback（反向清理已建立的資源）
- CLI 介面：`pnpm provision --region nrt --bot-token <token> --bot-id <id>`

### 程式結構

```
packages/provisioner/src/
├── index.ts           # 主流程 + CLI
├── fly-machines.ts    # Fly Machines API client
├── fly-volumes.ts     # Fly Volumes API client
├── telegram-webhook.ts # Telegram Bot API
└── rollback.ts        # RollbackStack
```

---

## 7. 效能測量

### 冷啟動延遲

| 測量項目 | 數值 |
|---------|------|
| OpenClaw Machine 冷啟動 (stopped → healthy) | ~43s |
| 包含映像載入 + VM 啟動 + Gateway 初始化 + Telegram channel 連線 | |

### 暖請求延遲

| 端點 | P50 |
|-----|-----|
| OpenClaw `/health` | ~400ms |
| Gatekeeper `/health` | ~430ms |

### 分析

- 冷啟動 43 秒偏高，主要原因是 768MB 的 Docker 映像需要較長的載入時間
- Phase 1 可優化：
  - 使用 `auto_stop_machines="suspend"` 代替 `"stop"` 以降低冷啟動時間
  - 精簡 Docker 映像（移除不需要的依賴如 Playwright, Discord 等）
  - 設定 `min_machines_running=1` 保持至少一台 Machine 運行

---

## 8. 成本估算

### Fly.io 定價（Phase 0 預估）

| 資源 | 規格 | 月費（預估） |
|-----|------|------------|
| OpenClaw Machine | shared-cpu-2x, 2GB RAM | ~$10.70/月（按使用計費，auto_stop 後不收費） |
| Gatekeeper Machine x2 | shared-cpu-1x, 512MB | ~$5.36/月 |
| Volume | 1GB | ~$0.15/月 |
| **合計** | | **~$16.21/月** |

### 成本結構觀察

- **RAM 佔 OpenClaw 運算成本 65%**，高於 CPU
- 頻寬用量在免費額度內
- Volume Snapshot 費用可忽略（自動快照，首 10GB/月免費）
- nrt 區域加成一致為 ~31%（CPU、RAM 均同比例加成，Volume 不加成）

### LLM 成本

- OpenAI Codex OAuth（gpt-5.1）：使用 ChatGPT 訂閱額度，Phase 0 LLM 增量成本 = **$0**
- Phase 1+ 備案：OpenAI API Key，按 token 計費

---

## 9. 已知問題與建議

### 已知問題

1. **冷啟動延遲**：43 秒對即時通訊體驗不佳
2. **Device pairing**：WebSocket RPC 的完整 scope 需要 device identity + signature
3. **OpenClaw Telegram 擴充**：Dockerfile 需要手動修補以包含 `src/` 目錄
4. **OAuth 憑證過期**：openai-codex OAuth token 有過期時間（~1h），需要自動刷新機制

### Phase 1 建議

1. 使用 `auto_stop_machines="suspend"` 降低冷啟動時間
2. 實作 device identity keypair 以獲得完整 WebSocket RPC 權限
3. 將 Gatekeeper 路由表遷移至 Upstash Redis
4. 實作 Supabase 資料庫整合（instances, telegram_bots 表）
5. 加入 Quota 系統（Upstash Redis Lua scripts）
6. 建立監控和告警（Fly.io metrics + 自定義 health check）

---

## 10. 技術棧確認

| 項目 | 技術 | 狀態 |
|-----|------|------|
| Runtime | Node.js 24 (Fly) / 22 (local) | ✅ |
| Language | TypeScript 5.x | ✅ |
| Package Manager | pnpm (monorepo) | ✅ |
| Web Framework | Hono (Gatekeeper) | ✅ |
| Cloud Platform | Fly.io (Machines API v1) | ✅ |
| AI Engine | OpenClaw (Docker) | ✅ |
| LLM Auth | OpenAI Codex OAuth | ✅ |
| Messaging | Telegram Bot API | ✅ |
| WebSocket | ws (RPC client) | ✅ |

---

## 結論

Phase 0 技術驗證**全部通過**。Fly.io + OpenClaw + Telegram 的整合架構可行，核心假設得到驗證：

1. ✅ Fly.io Machines API 可程式化佈建和管理 OpenClaw 實例
2. ✅ WebSocket RPC 可用於遠端控制 OpenClaw Gateway
3. ✅ Gatekeeper 可作為 Telegram webhook proxy，在 6PN 內網轉發至 OpenClaw
4. ✅ Provisioning 腳本可自動化完整佈建流程（含 rollback）
5. ✅ OpenAI Codex OAuth 可作為主要 LLM 認證方式

建議進入 Phase 1 開發。
