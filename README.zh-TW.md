# iClawAgent

> **專案已暫停 · 2026 年 12 月的快照。** 後端沒有在運行。程式碼、設計文件與事故報告公開作為參考。

[English](README.md)

在組織內部代管多台 [OpenClaw](https://github.com/openclaw/openclaw) AI agent 的平台。每位成員各有一台互相隔離的 agent 實例，IT 從同一個後台佈建、管理與稽核。模型的 API 金鑰由各實例旁的 sidecar 程序保管，不寫進 agent 的設定。

**展示站（假資料、不用登入、不能修改）：**

- 成員端：<https://iclawagent-demo.pages.dev>
- 管理端：<https://iclawagent-admin-demo.pages.dev>

| 管理端：全部實例 | 成員端：主控台 |
|---|---|
| ![管理端實例清單](docs/screenshots/admin/instances.png) | ![成員端主控台](docs/screenshots/portal/dashboard.png) |

## 功能

- **一人一台，互相隔離。** orchestrator 為每位成員佈建一個 OpenClaw 容器，並處理啟動、停止、重啟與刪除。
- **金鑰隔離。** 成員自備模型金鑰（OpenAI、Anthropic、OpenRouter；Google Gemini 與 DeepSeek 已定義但沒有啟用）。金鑰加密儲存，只有控制面在下發時，以及各實例的 sidecar 會用到明文，模型呼叫由 sidecar 代轉。OpenClaw 的設定裡只有佔位值。最後一次部署時，sidecar 與 OpenClaw 是同一個容器裡的兩個程序，所以這是程序層的隔離，不是容器層的隔離。
- **管理後台。** 列出成員與實例、顯示健康狀態，管理員可以停止、刪除或升級實例。
- **稽核紀錄。** 成員端與管理端的多數寫入動作都留紀錄，可以查詢。
- **存取申請**（可選，預設關閉）。成員提出申請，管理員核准後才佈建實例。
- **每台實例的訊息配額**，在 Telegram 閘道執行。
- **備份與還原**，把實例的狀態存到物件儲存。
- **Telegram。** 共用 bot 依成員分流，或由成員自帶 bot。
- **手機 app 配對**，搭配 OpenClaw 手機 app。
- **Skills。** 成員從入口安裝 OpenClaw skill，包含 Google Workspace 與 X 的 skill。
- **工作區編輯器**，編輯 agent 的指示檔與設定。

## 架構

```mermaid
flowchart LR
  member([成員]) --> pw[portal-web<br/>Next.js]
  admin([IT 管理員]) --> bw[backoffice-web<br/>Next.js]
  tg([Telegram]) --> gk[gatekeeper<br/>webhook、配額、分流]

  pw --> pa[portal-api<br/>登入、金鑰、實例]
  bw --> ba[backoffice-api<br/>成員、實例、稽核]

  pa --> orch[orchestrator<br/>佈建、生命週期、設定同步]
  ba --> orch
  gk --> orch

  subgraph inst [每位成員一組，互相隔離]
    oc[OpenClaw 實例]
    sc[sidecar<br/>模型金鑰只放這裡]
    oc <--> sc
  end

  orch --> inst
  sc --> llm([模型供應商])

  pa -.-> db[(Supabase<br/>Postgres 與登入)]
  ba -.-> db
  orch -.-> db
  gk -.-> redis[(Redis)]
  orch -.-> r2[(物件儲存<br/>備份)]
```

| 套件 | 職責 |
|---|---|
| `apps/portal-web` | 成員入口 |
| `apps/backoffice-web` | 管理後台 |
| `packages/portal-api` | 成員端 API：登入、金鑰、實例申請 |
| `packages/backoffice-api` | 管理端 API：成員、實例、稽核紀錄 |
| `packages/orchestrator` | 實例生命週期、佈建、設定同步、代管平台的轉接層（Fly.io、Zeabur） |
| `packages/gatekeeper` | Telegram 入口、webhook 驗證、配額、回覆代轉 |
| `packages/shared` | 共用型別、契約與工具 |
| `packages/iclaw-openclaw-proxy` | 每台實例的 sidecar（[獨立的 repo](https://github.com/iClawAgent/iclaw-openclaw-proxy)，MIT） |

細節見：[C4 架構](iclawagent-spec/system-design/iClawAgent-c4-architecture.md)、[網路契約](iclawagent-spec/system-design/network-contract.md)、[測試策略](iclawagent-spec/system-design/testing-strategy.md)。

## 數字

這個 repo 從單一的快照 commit 開始，所以把開發歷程摘要在這裡。數字是 2026-12-30 重新數的。

| | |
|---|---|
| 開發期間 | 2026-02-28 到 2026-12-29，一個人用業餘時間 |
| 原始 repo 的 commit 數 | 509 |
| TypeScript 原始碼 | 約 4.3 萬行，另有約 1.9 萬行測試（不含 sidecar） |
| 測試檔 | 93 個 |
| 資料庫 migration | 16 個 |
| 後端套件與前端 | 5 + 2，另加 sidecar |
| 事故報告 | 12 份 |

## 實際代管時出過的問題

建置與運行這個平台期間發生了十二起事故。每份報告都記錄當時的發現、根因，以及修正或擬定的修正。

| 日期 | 事故 |
|---|---|
| 2026-03-22 | [設定同步在私有 IPv6 網路上失敗](docs/incidents/INC-2026-03-22-config-sync-6pn-ipv6.md) |
| 2026-03-23 | [Telegram webhook 監聽器啟動失敗，閘道卡住](docs/incidents/INC-2026-03-23-telegram-webhook-gateway-hang.md) |
| 2026-04-11 | [代管平台只開放一個連接埠，Telegram webhook 連不到](docs/incidents/INC-2026-04-11-zeabur-telegram-webhook-port-limitation.md) |
| 2026-04-14 | [用 ChatGPT 帳號登入後，模型呼叫失敗](docs/incidents/INC-2026-04-14-codex-oauth-llm-api-issue/README.md) |
| 2026-04-30 | [Google skill 裝好了，bot 卻不能用](docs/incidents/INC-2026-04-30-gog-skill-not-visible-invalid-client.md) |
| 2026-05-19 | [清理排程誤刪了一台長期運行的健康實例](docs/incidents/INC-2026-05-19-onboarding-cleanup-destroyed-healthy-instance.md) |
| 2026-05-20 | [token 交換成功後，登入輪詢卻回報「驗證碼過期」](docs/incidents/INC-2026-05-20-codex-oauth-poll-throws-after-redis-del.md) |
| 2026-05-28 | [同樣的清理問題再次發生：刪除失敗被吞掉，資料庫與代管平台的狀態不一致](docs/incidents/INC-2026-05-28-onboarding-cleanup-recurrence.md) |
| 2026-06-13 | [OpenClaw 升級移除了一個模型命名空間，ChatGPT 帳號登入失效](docs/incidents/INC-2026-06-13-openclaw-2026.6.6-codex-oauth-namespace-removed.md) |
| 2026-06-23 | [登入檢查失敗時，主控台顯示為空](docs/incidents/INC-2026-06-23-portal-dashboard-blank-on-auth-me-failure.md) |
| 2026-06-28 | [升級後 ChatGPT 帳號登入仍然失敗：憑證改存到 SQLite](docs/incidents/INC-2026-06-28-codex-oauth-sqlite-auth-store.md) |
| 2026-07-09 | [Cloudflare Pages 建置失敗，路徑被重複串接](docs/incidents/INC-2026-07-09-backoffice-web-cloudflare-pages-build-enoent-doubled-path.md) |

## 在本機執行

需要 Node.js 22 以上與 pnpm 10。

```bash
git clone --recurse-submodules https://github.com/iClawAgent/iclawagent-platform.git
cd iclawagent-platform/iclawagent-app
pnpm install
pnpm --filter @iclawagent/shared build
pnpm typecheck
pnpm test
```

不接任何後端就打開兩個前端，用展示模式：

```bash
# 成員端，http://localhost:3000
NEXT_PUBLIC_DEMO_MODE=1 pnpm --filter @iclawagent/portal-web dev

# 管理端，http://localhost:3001
NEXT_PUBLIC_DEMO_MODE=1 pnpm --filter @iclawagent/backoffice-web dev
```

展示模式只提供固定的假資料，不用登入，所有寫入都會被拒絕。沒設這個變數時，前端會連真正的 API、Supabase，以及 `iclawagent-app/.env.example` 列出的其他服務。

### 測試狀態

`pnpm typecheck` 通過。`pnpm test` 最後一次是 2026-12-30 在 Windows 上執行：1,108 個測試中 1,094 個通過、4 個略過、10 個失敗。其中 7 個在 sidecar submodule 的路徑處理測試；另外 3 個是 orchestrator 的測試，預期值和現在的程式不一致（`lifecycle.test.ts` 與 `provision-zeabur-env.test.ts`）。原始 repo 也是同樣這 10 個失敗，這裡照原樣保留。

## 重用之前要知道的事

- **這是快照。** 程式最後一次部署時搭配 OpenClaw 2026.6.6，沒有持續維護，不保證能在新版 OpenClaw 上執行。
- **沒有部署任何後端。** 最後一次部署在 Zeabur，2026 年 12 月已關閉。文件裡寫 Zeabur 或 Fly.io 是目前平台的地方，描述的是撰寫當時的狀態。維運文件與事故報告裡的主機名稱、ID 與帳號都換成了範例值。
- **用 ChatGPT 帳號登入。** repo 裡有一段程式，讓成員用自己的 ChatGPT 帳號（Codex OAuth）連接實例，不用 API 金鑰。這段保留下來當作紀錄。OpenAI 的文件要使用者不要分享這類 token，替別人代管這些 token 也沒有明確的授權。提供成服務之前請自行確認條款。展示站不展示這個功能。
- **X 的 skill。** 它用的是成員瀏覽器的登入 cookie，不是官方 API。使用前請確認 X 的條款。
- **有些被引用的文件不在這裡。** 內部規劃筆記與特定工作用的 agent skill 沒有公開。文件裡原本連到它們的連結，已改成說明文字。
- **`.github/workflows` 底下有四個流程只供參考。** 它們負責建置並部署到已經關閉或不再維護的環境，自動觸發條件已拿掉，請不要執行。只有 `build-demo-sites.yml` 是要執行的：它建置兩個展示站，不需要任何密鑰。

## 目錄

| 路徑 | 內容 |
|---|---|
| `iclawagent-app/` | pnpm monorepo：前端、後端套件、migration、測試 |
| `iclawagent-spec/` | 系統設計、調查、安全設計、審查與 ADR |
| `docs/incidents/` | 事故報告 |
| `docs/environment/`、`docs/deployment/` | 環境的配置方式與部署步驟 |
| `scripts/poc-0/` | 自管主機的概念驗證腳本 |
| `design/` | UI 設計套件與預覽 |
| `AGENTS.md`、`CLAUDE.md`、`.claude/`、`docs/ai-agent/` | AI 協作開發用的規則與角色定義 |

## 授權

[GNU Affero General Public License v3.0](LICENSE)。如果你把修改過的版本當成網路服務提供，AGPL 要求你向該服務的使用者提供原始碼。

需要商業授權可以洽談：請在這個 repo 開 issue。

sidecar [`iclaw-openclaw-proxy`](https://github.com/iClawAgent/iclaw-openclaw-proxy) 是獨立的 repo，採 MIT 授權。
