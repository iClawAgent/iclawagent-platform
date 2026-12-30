# Portal API 安全設計

> **文件日期**：2026-03-19
> **最後更新**：2026-03-20（Supabase Auth 取代 Clerk、Backoffice API 獨立服務、Phase 1 Backoffice 功能範圍更新）
> **設計目標**：補齊 Portal API 與 Backoffice API 的安全缺口 — Supabase Row Level Security、JWT 完整驗證規範 — 確保 Phase 1 上線的 API 安全基線
> **設計基線**：Portal API（Hono / TypeScript on Fly.io, `api.iclawagent.com`）+ Backoffice API（Hono / TypeScript on Fly.io, `bo-api.iclawagent.com`）、Supabase Cloud PostgreSQL、Supabase Auth
>
> §4 的 Clerk JWT 驗證已替換為 **Supabase Auth JWT 驗證**，詳見 [認證供應商決策](../system-design/archive/auth-provider-decision-clerk-to-supabase-auth.md)
>
> 相關文件：
> - [安全性弱點分析 §5.2](./iClawAgent-security-vulnerability-analysis.md)（Supabase 未提及 RLS）
> - [安全性弱點分析 §5.3](./iClawAgent-security-vulnerability-analysis.md)（JWT 驗證細節不足）
> - [系統設計可行性分析 §4.2](../system-design/archive/iClawAgent-system-design-feasibility.md)（Portal 資料模型）
> - [金鑰與機密管理設計](../system-design/security-key-management.md)（Envelope Encryption）
> - [網路合約](../system-design/network-contract.md)（Portal API 端口與端點）

## 目錄

1. [設計動機與範圍](#1-設計動機與範圍)
2. [外部 Webhook 安全設計](#2-外部-webhook-安全設計)
3. [Supabase Row Level Security 設計](#3-supabase-row-level-security-設計)
4. [Supabase Auth JWT 驗證規範](#4-supabase-auth-jwt-驗證規範)
5. [API 存取控制矩陣（Portal API + Backoffice API）](#5-api-存取控制矩陣)
6. [Phase 分期路線圖](#6-phase-分期路線圖)

---

## 1. 設計動機與範圍

### 1.1 解決的安全問題

| 問題編號 | 問題 | 嚴重度 | 本文件的解決方案 |
|:--------:|------|:------:|---------------|
| §5.2 | Supabase 未啟用 RLS — SQL 注入防禦不足 | 中等 | §3 Supabase RLS |
| §5.3 | JWT 驗證細節不足 — 偽造 Token、權限提升（原 Clerk，現 Supabase Auth） | 中等 | §4 JWT 驗證 |

### 1.2 設計邊界

本文件聚焦 Portal Backend API 層（`api.iclawagent.com`, Port 8080）及其直接依賴（Supabase、Supabase Auth）。不涵蓋：
- Gatekeeper 層安全（見 [gatekeeper-security-hardening-design.md](./gatekeeper-security-hardening-design.md)）
- OpenClaw 實例層安全（見 [agent-sandbox-hardening-design.md](./agent-sandbox-hardening-design.md)）
- 金鑰管理（見 [security-key-management.md](../system-design/security-key-management.md)）

---

## 2. 外部 Webhook 安全設計

（本節未收錄於此公開版本。）

---

## 3. Supabase Row Level Security 設計

### 3.1 問題

Portal Backend API 使用 Supabase service role key 直接存取資料庫。即使 ORM/SDK 使用參數化查詢防禦 SQL 注入，若應用層邏輯存在漏洞（如參數遺漏、錯誤的 WHERE 條件），仍可能存取到其他使用者的資料。RLS 作為縱深防禦的額外保護層。

### 3.2 RLS 啟用策略

Portal Backend API 使用兩種 Supabase client：

| Client | Role | 用途 | RLS 影響 |
|--------|------|------|---------|
| `supabase.service` | `service_role` | 管理員操作、Orchestrator 呼叫 | **繞過 RLS** |
| `supabase.user` | `authenticated` | 一般使用者的 CRUD | **受 RLS 約束** |

**設計原則**：API handler 使用 `supabase.user` client 搭配使用者的 JWT 進行查詢。只有以下場景使用 `service_role` client：
- Orchestrator 內部呼叫
- 管理員操作
- Cron Job（Token 續期等）

### 3.3 RLS Policy 設計

#### 3.3.1 `users` 表

```sql
ALTER TABLE users ENABLE ROW LEVEL SECURITY;

CREATE POLICY "users_select_own"
  ON users FOR SELECT
  USING (clerk_user_id = auth.jwt() ->> 'sub');

CREATE POLICY "users_update_own"
  ON users FOR UPDATE
  USING (clerk_user_id = auth.jwt() ->> 'sub')
  WITH CHECK (clerk_user_id = auth.jwt() ->> 'sub');

-- 禁止使用者刪除自己的帳號（透過 API 走停用流程）
-- INSERT 由 service_role 在註冊流程中執行
```

#### 3.3.2 `instances` 表

```sql
ALTER TABLE instances ENABLE ROW LEVEL SECURITY;

CREATE POLICY "instances_select_own"
  ON instances FOR SELECT
  USING (
    user_id IN (
      SELECT id FROM users WHERE clerk_user_id = auth.jwt() ->> 'sub'
    )
  );

-- INSERT/UPDATE/DELETE 僅限 service_role（Orchestrator 操作）
```

#### 3.3.3 `user_configs` 表

```sql
ALTER TABLE user_configs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "user_configs_select_own"
  ON user_configs FOR SELECT
  USING (
    user_id IN (
      SELECT id FROM users WHERE clerk_user_id = auth.jwt() ->> 'sub'
    )
  );

CREATE POLICY "user_configs_update_own"
  ON user_configs FOR UPDATE
  USING (
    user_id IN (
      SELECT id FROM users WHERE clerk_user_id = auth.jwt() ->> 'sub'
    )
  )
  WITH CHECK (
    user_id IN (
      SELECT id FROM users WHERE clerk_user_id = auth.jwt() ->> 'sub'
    )
  );

-- INSERT 由 service_role 在註冊流程中執行
```

#### 3.3.4 `user_telegram_bots` 表

```sql
ALTER TABLE user_telegram_bots ENABLE ROW LEVEL SECURITY;

CREATE POLICY "user_telegram_bots_select_own"
  ON user_telegram_bots FOR SELECT
  USING (
    user_id IN (
      SELECT id FROM users WHERE clerk_user_id = auth.jwt() ->> 'sub'
    )
  );

CREATE POLICY "user_telegram_bots_insert_own"
  ON user_telegram_bots FOR INSERT
  WITH CHECK (
    user_id IN (
      SELECT id FROM users WHERE clerk_user_id = auth.jwt() ->> 'sub'
    )
  );

CREATE POLICY "user_telegram_bots_update_own"
  ON user_telegram_bots FOR UPDATE
  USING (
    user_id IN (
      SELECT id FROM users WHERE clerk_user_id = auth.jwt() ->> 'sub'
    )
  )
  WITH CHECK (
    user_id IN (
      SELECT id FROM users WHERE clerk_user_id = auth.jwt() ->> 'sub'
    )
  );

CREATE POLICY "user_telegram_bots_delete_own"
  ON user_telegram_bots FOR DELETE
  USING (
    user_id IN (
      SELECT id FROM users WHERE clerk_user_id = auth.jwt() ->> 'sub'
    )
  );
```

#### 3.3.5 `quotas` 表

```sql
ALTER TABLE quotas ENABLE ROW LEVEL SECURITY;

CREATE POLICY "quotas_select_own"
  ON quotas FOR SELECT
  USING (
    user_id IN (
      SELECT id FROM users WHERE clerk_user_id = auth.jwt() ->> 'sub'
    )
  );

-- INSERT/UPDATE/DELETE 僅限 service_role（Gatekeeper、Orchestrator）
```

#### 3.3.6 `telegram_link_tokens` 表

```sql
ALTER TABLE telegram_link_tokens ENABLE ROW LEVEL SECURITY;

CREATE POLICY "telegram_link_tokens_select_own"
  ON telegram_link_tokens FOR SELECT
  USING (
    user_id IN (
      SELECT id FROM users WHERE clerk_user_id = auth.jwt() ->> 'sub'
    )
  );

-- INSERT/DELETE 僅限 service_role（Orchestrator、Gatekeeper）
```

#### 3.3.7 `secret_audit_logs` 表

```sql
ALTER TABLE secret_audit_logs ENABLE ROW LEVEL SECURITY;

-- 審計日誌：使用者可查看自己的，管理員可查看全部
CREATE POLICY "audit_logs_select_own"
  ON secret_audit_logs FOR SELECT
  USING (
    user_id IN (
      SELECT id FROM users WHERE clerk_user_id = auth.jwt() ->> 'sub'
    )
  );

-- INSERT 僅限 service_role
```

### 3.4 管理員 RLS Policy

管理員需要跨使用者查詢的能力：

```sql
CREATE POLICY "admin_select_all_users"
  ON users FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM users
      WHERE clerk_user_id = auth.jwt() ->> 'sub'
      AND role = 'admin'
    )
  );

CREATE POLICY "admin_update_all_users"
  ON users FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM users
      WHERE clerk_user_id = auth.jwt() ->> 'sub'
      AND role = 'admin'
    )
  );
```

需在 `users` 表新增 `role` 欄位：

```sql
ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user';
-- 可選值：'user', 'admin'
```

### 3.5 Supabase JWT 整合

Portal Backend API 需要將 Clerk JWT 轉換為 Supabase 可識別的 JWT：

**方案 A：Clerk JWT 直接用於 Supabase（推薦）**

Supabase 支援自訂 JWT secret。將 Clerk 的 JWT signing key 設定為 Supabase 的 JWT secret：

1. 在 Clerk Dashboard 取得 JWKS endpoint
2. 在 Supabase Dashboard → Settings → API → JWT Settings → 設定自訂 JWT secret 或 JWKS URL
3. RLS policy 中 `auth.jwt() ->> 'sub'` 直接對應 Clerk 的 `userId`

**方案 B：API 層代換 JWT**

Portal Backend API 驗證 Clerk JWT 後，簽發 Supabase-specific JWT：

```typescript
import { SignJWT } from "jose";

async function createSupabaseJwt(clerkUserId: string): Promise<string> {
  return new SignJWT({ sub: clerkUserId, role: "authenticated" })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(new TextEncoder().encode(env.SUPABASE_JWT_SECRET));
}
```

**建議**：Phase 1 使用方案 B（API 層代換），因為不需要修改 Supabase 的全域 JWT 設定，且可在 API 層注入額外 claims（如 `role`）。

### 3.6 使用者查詢 Supabase Client 的建立

```typescript
import { createClient } from "@supabase/supabase-js";

function createUserClient(clerkUserId: string) {
  const jwt = await createSupabaseJwt(clerkUserId);

  return createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    global: {
      headers: {
        Authorization: `Bearer ${jwt}`,
      },
    },
  });
}
```

API handler 使用方式：

```typescript
app.get("/api/user/profile", clerkAuth, async (c) => {
  const clerkUserId = c.get("clerkUserId");
  const supabase = createUserClient(clerkUserId);

  const { data, error } = await supabase
    .from("users")
    .select("id, email, plan, trialExpiresAt, createdAt")
    .single();

  if (error) return c.json({ error: error.message }, 500);
  return c.json(data);
});
```

### 3.7 敏感欄位保護

RLS 限制行級存取，但使用者仍可能讀到自己行中不應直接暴露的欄位（如加密的 Token）。透過 Supabase view 限制欄位：

```sql
CREATE VIEW user_configs_safe AS
SELECT
  user_id,
  llm_provider,
  llm_auth_mode,
  CASE WHEN llm_api_key IS NOT NULL THEN '***' ELSE NULL END AS llm_api_key_status,
  CASE WHEN google_oauth_token IS NOT NULL THEN 'connected' ELSE 'disconnected' END AS google_status,
  CASE WHEN openai_oauth_refresh_token IS NOT NULL THEN 'connected' ELSE 'disconnected' END AS openai_oauth_status,
  preferred_model,
  preferred_language,
  timezone
FROM user_configs;

ALTER VIEW user_configs_safe OWNER TO authenticated;
```

API handler 查詢 `user_configs_safe` view 而非直接查詢 `user_configs` 表。需要操作敏感欄位（寫入 API Key、OAuth Token）時，使用 `service_role` client。

### 3.8 SQL 注入防禦

即使啟用 RLS，仍應在應用層防禦 SQL 注入：

| 措施 | 說明 | 狀態 |
|------|------|:----:|
| Supabase SDK 參數化查詢 | `supabase.from("users").select(...).eq("id", userId)` | SDK 自動參數化 |
| 禁止拼接 SQL | 不使用 `rpc()` 執行動態 SQL 字串 | 程式碼審查 |
| 輸入驗證 | 所有使用者輸入使用 Zod schema 驗證 | 需實作 |
| UUID 格式驗證 | 所有 ID 參數驗證 UUID 格式 | 需實作 |

輸入驗證範例（Zod）：

```typescript
import { z } from "zod";

const updateConfigSchema = z.object({
  llmProvider: z.enum(["anthropic", "openai", "openrouter", "minimax"]).optional(),
  llmApiKey: z.string().min(10).max(200).optional(),
  preferredModel: z.string().max(100).optional(),
  preferredLanguage: z.string().max(10).optional(),
  timezone: z.string().max(50).optional(),
});
```

---

## 4. Supabase Auth JWT 驗證規範

> ⚠️ **遷移說明**：本節原設計以 Clerk 為基礎。根據 [認證供應商決策](../system-design/archive/auth-provider-decision-clerk-to-supabase-auth.md)，身份驗證已改為 **Supabase Auth**，本節已完整更新為 Supabase Auth 實作。

### 4.1 問題

Portal API 與 Backoffice API 需要嚴格驗證 JWT，確保：
1. Token 由 Supabase Auth 簽發（防偽造）
2. Token 未過期（防重播）
3. 管理員路由只允許 `users` 表中 `role = 'admin'` 的帳號存取（防提權）

### 4.2 JWT 驗證矩陣

| 驗證項目 | 要求 | 說明 |
|---------|------|------|
| **簽名驗證** | HS256 / RS256，由 Supabase Auth 內建 | 使用 `supabase.auth.getUser(token)` 驗證，不需手動解析 |
| **issuer (`iss`)** | 自動驗證（Supabase SDK 處理） | 防止跨專案 Token 濫用 |
| **expiration (`exp`)** | 必須驗證，拒絕過期 Token | Supabase 預設 Token 有效期 1 小時，可調整 |
| **subject (`sub`)** | 必須存在，格式為 UUID | 對應 `auth.users.id`，亦作為 Portal `members.id` / Backoffice `users.id` 的外鍵 |
| **時鐘偏差容忍** | Supabase SDK 內建處理 | — |

### 4.3 Supabase Auth 中間件實作

使用 `@supabase/supabase-js` Admin Client 驗證 JWT：

```typescript
import { createClient } from "@supabase/supabase-js";
import { createMiddleware } from "hono/factory";

const supabaseAdmin = createClient(
  env.SUPABASE_URL,
  env.SUPABASE_SERVICE_ROLE_KEY
);

const supabaseAuth = createMiddleware(async (c, next) => {
  const authHeader = c.req.header("Authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return c.json({ error: "missing_authorization" }, 401);
  }

  const token = authHeader.slice(7);

  const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !user) {
    console.error("Supabase Auth JWT verification failed:", error?.message);
    return c.json({ error: "invalid_token" }, 401);
  }

  c.set("userId", user.id);       // UUID，對應 members.id / users.id
  c.set("userEmail", user.email);
  await next();
});
```

### 4.4 Admin 角色驗證

管理員角色記錄於 Backoffice `users` 表的 `role` 欄位（`'admin'`）。驗證時直接查詢 DB，並以 Redis 快取結果（TTL 5 分鐘）避免頻繁 DB 查詢：

```typescript
const ADMIN_CACHE_TTL = 300; // 5 分鐘

const requireAdmin = createMiddleware(async (c, next) => {
  const userId = c.get("userId");

  const cacheKey = `admin:${userId}`;
  const cached = await redis.get(cacheKey);

  if (cached === "true") {
    c.set("isAdmin", true);
    return next();
  }
  if (cached === "false") {
    return c.json({ error: "forbidden" }, 403);
  }

  const { data: adminUser } = await supabaseAdmin
    .from("users")
    .select("role")
    .eq("id", userId)
    .single();

  const isAdmin = adminUser?.role === "admin";
  await redis.set(cacheKey, String(isAdmin), { EX: ADMIN_CACHE_TTL });

  if (!isAdmin) {
    return c.json({ error: "forbidden" }, 403);
  }

  c.set("isAdmin", true);
  await next();
});
```

### 4.5 Admin Bootstrap — 管理員帳號初始化

Phase 1 **不提供 UI 新增管理員功能**，透過部署 DB Script 寫入。

**步驟：**

1. 在 Supabase Dashboard → Authentication → Users 手動新增帳號，或使用 service role API：

```typescript
await supabaseAdmin.auth.admin.createUser({
  email: "member-a@example.com",
  password: "<強密碼>",
  email_confirm: true,
});
```

2. 取得 `auth.users.id` 後寫入 `users` 表並設定 `role = 'admin'`：

```sql
-- 首次部署後執行一次（idempotent）
INSERT INTO users (id, email, role, created_at)
SELECT id, email, 'admin', NOW()
FROM auth.users
WHERE email = 'member-a@example.com'
ON CONFLICT (id) DO UPDATE SET role = 'admin';
```

| 屬性 | 值 |
|------|---|
| 初始管理員 email | `member-a@example.com` |
| 執行時機 | 首次部署 Backoffice API 後執行一次 |
| 新增更多管理員 | 重複上述步驟，替換 email |

### 4.6 Session 撤銷處理（即時停用）

Supabase Auth Token 有效期預設 1 小時。對於即時撤銷（如管理員停用會員），在 Portal API 層加入額外的 Redis 快取檢查：

```typescript
const checkBanned = createMiddleware(async (c, next) => {
  const userId = c.get("userId");

  const status = await redis.get(`member:status:${userId}`);
  if (status === "banned") {
    return c.json({ error: "account_suspended" }, 403);
  }

  // 未命中快取時回查 DB
  const { data: member } = await supabaseAdmin
    .from("members")
    .select("status")
    .eq("id", userId)
    .single();

  if (member?.status === "disabled") {
    await redis.set(`member:status:${userId}`, "banned", { EX: 3600 });
    return c.json({ error: "account_suspended" }, 403);
  }

  await next();
});
```

---

## 5. API 存取控制矩陣

> **服務說明**：Portal API（`api.iclawagent.com`）服務會員端；Backoffice API（`bo-api.iclawagent.com`）服務管理端。以下分兩表列出，Auth 欄位均已更新為 Supabase Auth JWT。

### 5.1 端點分類

**Portal API（`api.iclawagent.com`）— 會員端**

| 端點 | 方法 | Auth | Role | 說明 |
|------|------|:----:|:----:|------|
| `GET /api/user/profile` | GET | Supabase Auth JWT | member | 取得自己的資料 |
| `PATCH /api/user/profile` | PATCH | Supabase Auth JWT | member | 更新自己的資料 |
| `GET /api/user/config` | GET | Supabase Auth JWT | member | 取得 LLM 設定（脫敏） |
| `PATCH /api/user/config` | PATCH | Supabase Auth JWT | member | 更新 LLM 設定 |
| `GET /api/user/instance` | GET | Supabase Auth JWT | member | 取得實例狀態 |
| `POST /api/user/telegram-bot` | POST | Supabase Auth JWT | member | 設定 BYOB Bot |
| `DELETE /api/user/telegram-bot` | DELETE | Supabase Auth JWT | member | 移除 BYOB Bot |
| `GET /api/user/quota` | GET | Supabase Auth JWT | member | 查看配額使用量 |
| `GET /api/user/telegram-link` | GET | Supabase Auth JWT | member | 取得 Deep Link |
| `POST /api/auth/google/callback` | POST | Supabase Auth JWT | member | Google OAuth callback |
| `POST /api/auth/openai/callback` | POST | Supabase Auth JWT | member | OpenAI OAuth callback |
| `GET /healthz` | GET | 無 | — | 存活檢查 |
| `GET /readyz` | GET | 無 | — | 就緒檢查 |

**Backoffice API（`bo-api.iclawagent.com`）— 管理端**

| 端點 | 方法 | Auth | Role | Phase | 說明 |
|------|------|:----:|:----:|:-----:|------|
| `GET /api/admin/bindings` | GET | Supabase Auth JWT | admin | 1 | BYOB / Deep Link 綁定總覽 |
| `DELETE /api/admin/bindings/:memberId` | DELETE | Supabase Auth JWT | admin | 1 | 手動撤銷會員綁定 |
| `GET /api/admin/instances` | GET | Supabase Auth JWT | admin | 1 | 列出所有實例健康狀態 |
| `POST /api/admin/instances/:id/restart` | POST | Supabase Auth JWT | admin | 1 | 重啟指定實例 |
| `GET /api/admin/members` | GET | Supabase Auth JWT | admin | 1 | 搜尋 / 列出會員 |
| `GET /api/admin/members/:id` | GET | Supabase Auth JWT | admin | 1 | 查看單一會員詳情與使用歷史 |
| `PATCH /api/admin/members/:id` | PATCH | Supabase Auth JWT | admin | 1 | 修改會員（停用 / 啟用 / 配額覆寫） |
| `GET /api/admin/analytics/summary` | GET | Supabase Auth JWT | admin | 1 | 用量統計摘要（DAU / 等級分佈，等級由管理員指定） |
| `GET /api/admin/alert-rules` | GET | Supabase Auth JWT | admin | 2 | 查看告警規則 |
| `POST /api/admin/alert-rules` | POST | Supabase Auth JWT | admin | 2 | 新增告警規則 |
| `GET /healthz` | GET | 無 | — | 1 | 存活檢查 |
| `GET /readyz` | GET | 無 | — | 1 | 就緒檢查 |

### 5.2 Hono 路由結構

**Portal API（`api.iclawagent.com`）：**

```typescript
// Portal API — 會員端
const app = new Hono();

app.get("/healthz", (c) => c.text("ok"));
app.get("/readyz", readinessCheck);

// Payment Webhooks（不需要 member auth，各自驗簽名）

const memberApi = new Hono();
memberApi.use("*", supabaseAuth, checkBanned);
memberApi.get("/profile", getMemberProfile);
memberApi.patch("/profile", updateMemberProfile);
memberApi.get("/config", getMemberConfig);
memberApi.patch("/config", updateMemberConfig);
memberApi.get("/instance", getMemberInstance);
memberApi.post("/telegram-bot", setupByobBot);
memberApi.delete("/telegram-bot", removeByobBot);
memberApi.get("/quota", getMemberQuota);
memberApi.get("/telegram-link", getTelegramLink);
memberApi.post("/auth/google/callback", handleGoogleOAuthCallback);
memberApi.post("/auth/openai/callback", handleOpenAIOAuthCallback);

app.route("/api/user", memberApi);
```

**Backoffice API（`bo-api.iclawagent.com`）：**

```typescript
// Backoffice API — 管理端
const boApp = new Hono();

boApp.get("/healthz", (c) => c.text("ok"));
boApp.get("/readyz", readinessCheck);

const adminApi = new Hono();
adminApi.use("*", supabaseAuth, requireAdmin);

// Phase 1: BYOB 與綁定管理
adminApi.get("/bindings", listBindings);
adminApi.delete("/bindings/:memberId", revokeBinding);

// Phase 1: 實例監控
adminApi.get("/instances", listInstances);
adminApi.post("/instances/:id/restart", restartInstance);

// Phase 1: 會員管理
adminApi.get("/members", listMembers);
adminApi.get("/members/:id", getMemberDetail);
adminApi.patch("/members/:id", updateMember);    // 停用 / 啟用 / 配額覆寫

// Phase 1: 用量統計（簡化版）
adminApi.get("/analytics/summary", getAnalyticsSummary);

// Phase 2: 告警規則
adminApi.get("/alert-rules", listAlertRules);
adminApi.post("/alert-rules", createAlertRule);

boApp.route("/api/admin", adminApi);
```

### 5.3 Rate Limiting

| 服務 | 端點群組 | 限制 | 說明 |
|------|---------|------|------|
| Portal API | `/api/user/*` | 60 req/min per member | 一般會員操作 |
| Portal API | `/api/auth/*/callback` | 10 req/min per member | OAuth callback（防暴力攻擊） |
| Backoffice API | `/api/admin/*` | 30 req/min per admin | 管理員操作 |

---

## 6. Phase 分期路線圖

### Phase 1-A：核心安全（MVP 阻塞條件）

| 項目 | 說明 | 估時 |
|------|------|:----:|
| Supabase Auth JWT 中間件 | `supabaseAuth` 使用 `supabase.auth.getUser(token)` | 0.5d |
| Admin 角色驗證 | `requireAdmin` 查詢 `users.role` + Redis 快取（5 min TTL） | 0.5d |
| Admin Bootstrap DB Script | 寫入初始管理員（`member-a@example.com`）至 `auth.users` + `users` 表 | 0.5d |
| Zod 輸入驗證 | 所有 PATCH/POST 端點 | 1d |
| 存取控制路由結構 | Portal API `memberApi` + Backoffice API `adminApi` 分離路由 + 中間件鏈 | 0.5d |
| Supabase RLS 啟用 | 所有表啟用 RLS + 基礎 policy（見 §3） | 1d |
| API Rate Limiting | Hono rate limit 中間件（Portal / Backoffice 分別設定） | 0.5d |

### Phase 1-B：強化

| 項目 | 說明 | 估時 |
|------|------|:----:|
| 敏感欄位 View | `user_configs_safe` + 審計日誌 view | 0.5d |
| Session 即時撤銷 | `checkBanned` 中間件（Redis 快取 + Supabase 回查） | 0.5d |
| 安全日誌 | 認證失敗的結構化日誌 | 0.5d |
| Supabase 管理員 RLS | admin role 跨使用者查詢 policy（§3.4） | 0.5d |
| Backoffice API — 實例監控端點 | `GET /api/admin/instances`、`POST /api/admin/instances/:id/restart` | 1d |
| Backoffice API — 會員管理端點 | `GET/PATCH /api/admin/members`（搜尋、停用、配額覆寫） | 1.5d |
| Backoffice API — 用量統計（簡化版） | `GET /api/admin/analytics/summary`（DAU / 等級分佈） | 0.5d |

### Phase 2：進階

| 項目 | 說明 |
|------|------|
| Supabase JWT Audience 檢查 | 啟用 `aud` claim 驗證，防跨專案 Token 濫用 |
| API 存取審計日誌 | 記錄所有 API 呼叫的 who/what/when |
| 細粒度權限 | 管理員子角色（viewer、editor、superadmin） |
| 告警規則端點 | `GET/POST /api/admin/alert-rules`（含通知派發 Email / Slack） |
