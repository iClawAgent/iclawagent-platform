# iClawAgent 測試策略

> **Snapshot notice (2026-12):** This project is paused and no backend environment is currently running. The Zeabur deployment described here has been shut down. See [`../README.md`](../README.md).

> Review timestamp: 2026-06-23
> Review result: Strategy still valid, but this doc mixes target/aspirational tooling with shipped reality. SHIPPED: split vitest configs (unit `vitest.config.ts` / integration / e2e), hermetic test-env (`compose.test.yaml` + `test:env:up`/`down` + `test:hermetic`), fake Telegram/LLM servers (`tests/fakes/*`), the `TELEGRAM_API_BASE` outbound seam, real-Redis/Supabase integration tests gated by `describe.skipIf`, and an SRH Lua-compat spike (no skipIf, fail-loud). STILL ASPIRATIONAL: the GitHub Actions test pipeline (§4 — only image-build workflows exist, no test job), Testcontainers (§2.1/§2.4 — never adopted), the OpenAPI/Prism/Spectral contract job (§2.2 — no OpenAPI spec), the §2.4 OpenClaw container contract suite, and all E2E cases (§2/§3 — telegram-flow/cold-start/quota-exhaustion are skipIf skeletons of `it.todo` placeholders).
> Primary code references: iclawagent-app/package.json:13-20 (test scripts); iclawagent-app/vitest.config.ts; iclawagent-app/vitest.config.integration.ts; iclawagent-app/vitest.config.e2e.ts; iclawagent-app/compose.test.yaml; iclawagent-app/tests/fakes/{telegram,llm}/server.js; iclawagent-app/tests/integration/{redis-quota,supabase-crud,srh-lua-compat}.test.ts; iclawagent-app/tests/e2e/{telegram-flow,cold-start,quota-exhaustion}.test.ts; packages/shared/src/config.ts (telegramApiBase seam); .github/workflows/build-and-push-backend-services.yml


> 文件日期：2026-02-28
> 狀態：Phase 1 前必須完成
> 關聯：[審查報告](../review/iClawAgent-review-report.md) §5.6

---

## 1. 測試金字塔

```
                    ╱╲
                   ╱  ╲
                  ╱ E2E╲          少量：關鍵用戶旅程
                 ╱──────╲
                ╱ 整合測試 ╲        中量：服務間交互
               ╱────────────╲
              ╱   單元測試     ╲     大量：業務邏輯
             ╱──────────────────╲
            ╱    靜態分析 / Lint   ╲   自動：型別、格式
           ╱────────────────────────╲
```

| 層級 | 佔比 | 執行時間目標 | 執行頻率 |
|:----:|:----:|:----------:|:-------:|
| 靜態分析 | — | < 30s | 每次 commit |
| 單元測試 | 60% | < 2min | 每次 commit |
| 整合測試 | 30% | < 10min | 每次 PR |
| E2E 測試 | 10% | < 20min | 每次 merge 至 main |

---

## 2. 各服務測試策略

### 2.1 Gatekeeper（Hono，Zeabur 主線）

| 測試類型 | 範圍 | 工具 |
|---------|------|------|
| 單元 | Webhook 驗證、路由邏輯、配額計算、去重邏輯 | Vitest |
| 整合 | Redis 互動（去重/配額）、HTTP 轉發 | Vitest + Testcontainers (Redis) |
| E2E | Telegram Update → 回覆完整流程 | Telegram Test Account + 自動化腳本 |

**關鍵測試案例**：

```typescript
describe('Gatekeeper Webhook Handler', () => {
  // 單元測試
  it('should reject updates with invalid webhook secret');
  it('should deduplicate repeated update_ids');
  it('should deny requests when quota exceeded');
  it('should allow requests when quota available');
  it('should route to correct OpenClaw instance by botId');
  
  // 整合測試
  it('should atomically check and decrement quota in Redis');
  it('should forward update to OpenClaw via the provider-specific relay path');
  it('should send cold-start message when machine is stopped');
  it('should gracefully handle Redis unavailability');
});
```

> 實作現況（2026-06-23）：Gatekeeper 單元測試已存在。整合測試以 `describe.skipIf` 守門真實 Redis（`iclawagent-app/tests/integration/redis-quota.test.ts:66`），另有 SRH Lua 相容性 spike（`iclawagent-app/tests/integration/srh-lua-compat.test.ts`，**無 skipIf、fail-loud**）。**Testcontainers 尚未採用**；hermetic 環境改以 `iclawagent-app/compose.test.yaml` + `iclawagent-app/tests/fakes/*` 提供。E2E 為 `describe.skipIf` 骨架（`iclawagent-app/tests/e2e/telegram-flow.test.ts`，內含 `it.todo` 佔位）。

| 測試類型 | 範圍 | 工具 |
|---------|------|------|
| 單元 | 業務邏輯、輸入驗證、權限檢查 | Vitest |
| 整合 | Supabase CRUD、Supabase Auth 認證 | Vitest + Supabase local |
| API 契約 | OpenAPI spec 一致性 | Prism / Spectral |

> 實作現況：Supabase CRUD 整合測試以 `describe.skipIf` 守門真實 DB（`iclawagent-app/tests/integration/supabase-crud.test.ts:33`）。**OpenAPI 契約測試（Prism / Spectral）為目標項**：目前無產生的 OpenAPI spec（服務契約以 `network-contract.md` 為準），故該 row 尚未落地。

| 測試類型 | 範圍 | 工具 |
|---------|------|------|
| 單元 | Machine 生命週期邏輯、config 組裝、冪等檢查 | Vitest |
| 整合 | Provider API / runtime relay 交互（Zeabur） | Vitest + provider-specific mocks |
| 混沌 | Machine 建立/銷毀的故障注入 | 自製腳本 |

**Provider API Mock 策略**：

```typescript
interface ProviderApiMock {
  createMachine(config: MachineConfig): Promise<Machine>;
  getMachine(id: string): Promise<Machine>;
  destroyMachine(id: string): Promise<void>;
  
  // 故障注入
  injectLatency(ms: number): void;
  injectError(status: number, count: number): void;
  getCallLog(): ApiCall[];
}
```

### 2.4 OpenClaw 整合測試

OpenClaw 為外部依賴，測試重點在於介面相容性：

| 測試類型 | 範圍 | 方法 |
|---------|------|------|
| 契約 | WebSocket RPC 方法回應格式 | 啟動 OpenClaw Docker 容器 + 自動化 RPC 呼叫 |
| 契約 | HTTP Hooks API 請求/回應 | HTTP 請求自動化 |
| 相容性 | OpenClaw 版本升級後回歸 | 固定測試套件對新版 OpenClaw 映像執行 |

```typescript
describe('OpenClaw Integration Contract', () => {
  let ocContainer: StartedTestContainer;

  beforeAll(async () => {
    ocContainer = await new GenericContainer('openclaw/openclaw:latest')
      .withExposedPorts(18789)
      .start();
  });

  it('should connect via WebSocket and complete auth challenge');
  it('should execute config.patch and receive success response');
  it('should execute skills.update without gateway restart');
  it('should receive webhook POSTs on port 8787');
  it('should return health check on GET /health');
});
```

> 實作現況：本節 OpenClaw 容器契約測試（Testcontainers / `GenericContainer`）為**目標設計，尚未實作**。另需更新前提：`config.patch` 與 `skills.update` 已改由 sidecar admin API（`/admin/config-patch`、`/admin/skills/update`）執行，**不再走 WebSocket RPC**；WS RPC（`packages/orchestrator/src/clients/ws-rpc.ts`）目前僅用於健康檢查（`packages/orchestrator/src/routes/health.ts`）。詳見 `iClawAgent-c4-architecture.md`。

### 3.1 Telegram Test Environment

Telegram 提供 Test Environment（`149.154.167.40:443`），用於開發測試：

| 環境 | 用途 | Bot 建立 |
|------|------|---------|
| Production | 正式用戶 | @BotFather |
| Test | 開發測試 | @BotFather (test env) |

**設定步驟**：
1. 在 Telegram Test Environment 建立測試帳號（需獨立手機號碼或 DC2 test number）
2. 在 Test Environment 的 BotFather 建立測試 Bot
3. Gatekeeper 測試實例指向 Test Environment API

> 實作現況：除官方 Test Environment 外，已提供 **hermetic 假伺服器路線**——`iclawagent-app/tests/fakes/telegram/server.js`（fake Bot API）搭配 `TELEGRAM_API_BASE` seam（`packages/shared/src/config.ts` 的 `telegramApiBase()`）可將所有對外 Telegram 呼叫導向本地假端點，無需真實帳號或網路。詳見 `integration-test-environment-design.md`。

### 3.2 自動化 Telegram 測試

```typescript
import { Telegraf } from 'telegraf';

class TelegramTestClient {
  private bot: Telegraf;
  private chatId: string;
  
  async sendAndWaitForReply(
    message: string, 
    timeoutMs: number = 30000
  ): Promise<string> {
    // 發送訊息至 Bot
    // 等待 Bot 回覆
    // 返回回覆內容
  }

  async sendAndExpectButtons(
    message: string
  ): Promise<InlineKeyboardButton[][]> {
    // 發送訊息
    // 等待含 Inline Keyboard 的回覆
    // 返回按鈕配置
  }

  async clickButton(callbackData: string): Promise<string> {
    // 模擬按鈕點擊
    // 返回更新後的訊息
  }
}
```

### 3.3 Telegram E2E 測試案例

| 測試案例 | 驗證內容 |
|---------|---------|
| 基本對話 | 發送文字 → 收到 AI 回覆 |
| Cold Start | 停止 Machine → 發送文字 → 收到啟動提示 → 收到回覆 |
| 配額耗盡 | 連續發送至配額用盡 → 收到配額用盡提示 |
| Gmail 發送確認 | 要求發郵件 → 收到確認按鈕 → 點確認 → 收到成功訊息 |
| 確認超時 | 要求發郵件 → 收到確認按鈕 → 不操作 → 5 分鐘後收到取消通知 |
| OAuth 過期 | 使 Token 失效 → 要求操作 → 收到重新授權提示 |

---

## 4. CI/CD Pipeline

### 4.1 Pipeline 架構

```mermaid
flowchart LR
    subgraph trigger ["觸發"]
        Push["git push"]
        PR["Pull Request"]
        Merge["Merge to main"]
    end

    subgraph ci ["CI（GitHub Actions）"]
        Lint["Lint + Type Check"]
        Unit["單元測試"]
        Integ["整合測試"]
        Build["Docker Build"]
        E2E["E2E 測試"]
    end

    subgraph cd ["CD"]
        Staging["部署 Staging"]
        Smoke["Smoke Test"]
        Canary["Canary 部署 (5%)"]
        Monitor["監控 15min"]
        Rollout["全量部署"]
    end

    Push --> Lint --> Unit
    PR --> Lint --> Unit --> Integ
    Merge --> Lint --> Unit --> Integ --> Build --> E2E --> Staging --> Smoke --> Canary --> Monitor --> Rollout
```

### 4.2 GitHub Actions 配置（主要 Job）

> ⚠️ 目標設計，尚未落地：目前 `.github/workflows/` 只有兩個映像建置流程（`build-and-push-backend-services.yml`、`build-and-push-iclaw-openclaw-image.yml`），**沒有 lint / test / integration / e2e 的 CI job**。下方 YAML 為建議配置。對應的 npm 腳本已存在（`iclawagent-app/package.json:13-20`：`test`、`test:coverage`、`test:integration`、`test:e2e`、`test:hermetic`、`test:env:up`/`down`），可直接接上 CI。

```yaml
name: CI/CD Pipeline

on:
  push:
    branches: [main, 'feature/**']
  pull_request:
    branches: [main]

jobs:
  lint-and-type-check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '22'
          cache: 'pnpm'
      - run: pnpm install --frozen-lockfile
      - run: pnpm typecheck
      # No workspace-level lint script exists in the current repo.

  unit-test:
    needs: lint-and-type-check
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
      - run: pnpm install --frozen-lockfile
      - run: pnpm test:coverage
      - uses: codecov/codecov-action@v4

  integration-test:
    needs: unit-test
    if: github.event_name == 'pull_request'
    runs-on: ubuntu-latest
    services:
      redis:
        image: redis:7
        ports: ['6379:6379']
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
      - run: pnpm install --frozen-lockfile
      - run: pnpm test:integration
    env:
      REDIS_URL: redis://localhost:6379

  e2e-test:
    needs: integration-test
    if: github.ref == 'refs/heads/main'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
      - run: pnpm install --frozen-lockfile
      - run: pnpm test:e2e
    env:
      TELEGRAM_TEST_BOT_TOKEN: ${{ secrets.TELEGRAM_TEST_BOT_TOKEN }}
      TELEGRAM_TEST_CHAT_ID: ${{ secrets.TELEGRAM_TEST_CHAT_ID }}
```

### 4.3 部署策略

| 服務 | 部署方式 | 回滾策略 |
|------|---------|---------|
| Gatekeeper | Zeabur deploy | 平台回滾 / 重新部署 |
| Portal API | Zeabur deploy | 平台回滾 / 重新部署 |
| Orchestrator | Zeabur deploy | 平台回滾 / 重新部署 |
| OpenClaw Instances | 灰度升級（Orchestrator 控制） | 5% → 25% → 100%，各階段監控 |
| Portal Frontend | Cloudflare Pages 自動部署 | Cloudflare Pages rollback / 重新部署 |

---

## 5. 測試覆蓋率目標

| 服務 | 行覆蓋率目標 | 分支覆蓋率目標 | Phase |
|------|:----------:|:----------:|:-----:|
| Gatekeeper | 80% | 70% | 0 |
| Portal API | 75% | 65% | 0 |
| Orchestrator | 80% | 70% | 0 |
| Portal Frontend | 60% | 50% | 1 |

**不追求 100%**：測試重點在業務邏輯與邊界條件，不為覆蓋率數字而寫無意義測試。

---

## 6. 測試資料管理

| 環境 | 資料來源 | 清理策略 |
|------|---------|---------|
| 單元測試 | In-memory mock / fixture | 每次測試自動清理 |
| 整合測試 | Testcontainers（Redis）+ Supabase Local | 每次 Job 重建容器 |
| E2E (Staging) | Seed script 產生測試用戶 | 每週重置 |
| Telegram 測試 | 固定測試帳號 + 測試 Bot | 不清理（Test Environment 隔離） |

---

## 7. 非功能測試

| 測試類型 | 頻率 | 工具 | Phase |
|---------|:----:|------|:-----:|
| 負載測試 | 每月 | k6 / Artillery | 1 |
| 安全掃描 | 每週 | Snyk / npm audit | 0 |
| 相依性檢查 | 每天（Dependabot） | GitHub Dependabot | 0 |
| 容器安全掃描 | 每次 build | Trivy | 1 |
| API 模糊測試 | 每月 | RESTler / custom | 2 |
