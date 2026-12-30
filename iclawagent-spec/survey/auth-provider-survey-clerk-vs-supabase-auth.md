# 認證供應商調查：Clerk vs Supabase Auth vs 自建 Google OAuth

> **調查日期**：2026-03-20
> **狀態**：已完成 — 決策採用 Supabase Auth（Free Plan 內建）
> **關聯文件**：
> - `system-design/auth-provider-decision-clerk-to-supabase-auth.md` — 正式決策紀錄
> - `system-design/iClawAgent-c4-architecture.md` — C4 架構圖（已更新）
> - `security/iClawAgent-security-vulnerability-analysis.md` — 安全弱點分析（§5.3 已緩解）

---

## 目錄

1. [調查背景](#1-調查背景)
2. [Clerk 在 iClawAgent 中的現有角色](#2-clerk-在-iclawagent-中的現有角色)
3. [替代方案分析](#3-替代方案分析)
4. [Supabase Auth 深度調查](#4-supabase-auth-深度調查)
5. [成本影響分析](#5-成本影響分析)
6. [安全性比較](#6-安全性比較)
7. [遷移複雜度評估](#7-遷移複雜度評估)
8. [結論與決策](#8-結論與決策)
9. [參考來源](#9-參考來源)

---

## 1. 調查背景

### 1.1 調查動機

iClawAgent 原有架構選用 Clerk 作為用戶認證供應商（Google / GitHub OAuth + JWT），但在進入 Phase 1 開發前產生以下疑慮：

| 疑慮 | 說明 |
|------|------|
| **成本** | Clerk Pro $25/月固定費用，Phase 1 階段希望最小化 SaaS 支出 |
| **規模化超量費** | MAU 超過內含額度後需付超量費 |
| **外部依賴** | 多一個外部 SaaS 供應商增加系統複雜度與故障面 |
| **功能過剩** | Clerk 的 Organization、SAML SSO 等企業功能在本專案不需要 |

### 1.2 Phase 1 約束條件

- Supabase 計畫使用 **Free Plan**（非 Pro），以降低 Phase 1 固定成本
- 用戶量預估：Phase 1 為小規模試行
- 認證需求：Google OAuth（必須）、GitHub OAuth（可選）、JWT、Admin role guard

---

## 2. Clerk 在 iClawAgent 中的現有角色

根據架構文件分析，Clerk 在 iClawAgent 中承擔三項職責：

### 2.1 功能清單

| 功能 | 使用方式 | 依賴程度 |
|------|---------|:--------:|
| Google / GitHub OAuth 登入 | Clerk SDK `<SignIn />` + OAuth callback | 高 |
| JWT 簽發與驗證 | Portal Backend API 的 Auth Module middleware | 高 |
| Admin role guard | Clerk metadata + role 檢查 | 中 |

### 2.2 架構觸及範圍

Clerk 涉及以下架構元件（變更前）：

| 元件 | 整合方式 |
|------|---------|
| C4 Level 1 — System Context | 獨立外部系統 `Clerk` |
| C4 Level 2 — Container | `Portal API → Clerk`（Verify auth tokens） |
| C4 Level 3 — Portal API Component | Auth Module 使用 `Clerk SDK` |
| Network Contract | 網路拓撲圖中 `Portal API → Clerk`（HTTPS） |
| Security Key Management | `Clerk Secret Key` 為平台級機密 |
| DB Schema | `users.clerkUserId` 欄位 |
| Testing Strategy | Portal API 整合測試涵蓋 Clerk 認證 |

### 2.3 成本影響

Clerk Pro 固定 $25/月，超量 $0.02/MAU。

---

## 3. 替代方案分析

### 3.1 方案一覽

| 方案 | 月費（Phase 1） | 開發成本 | 維護成本 | 功能完整度 |
|------|:--------------:|:-------:|:-------:|:---------:|
| **A. 維持 Clerk Pro** | $25 | 零 | 低 | ⭐⭐⭐⭐⭐ |
| **B. Supabase Auth（Free Plan 內建）** | $0 | 低 | 低 | ⭐⭐⭐⭐ |
| **C. 自建 Google OAuth + jose JWT** | $0 | 中 | 高 | ⭐⭐⭐ |
| **D. Auth.js (NextAuth)** | $0 | 中 | 中 | ⭐⭐⭐⭐ |

### 3.2 方案 A — 維持 Clerk Pro

**優勢**：
- 零遷移成本
- Pre-built UI 元件（`<SignIn />`、`<UserButton />`）
- Organization / Team 功能（未來可能需要）
- 完善的 SDK 與文件

**劣勢**：
- 固定 $25/月，Phase 1 Supabase Free Plan 下形成不必要的成本
- 規模化後需付超量費
- 額外外部依賴
- SAML SSO 等功能對本專案無用

**結論**：功能過剩且成本不合理，排除。

### 3.3 方案 B — Supabase Auth（Free Plan 內建）

**優勢**：
- Phase 1 使用 Supabase Free Plan，Auth 為 **零額外成本**
- 50,000 MAU 額度遠超 Phase 1 需求
- 與 Supabase Database 原生整合（RLS `auth.uid()` 直接可用）
- Google / GitHub OAuth 開箱即用
- JWT 自動簽發，內建 `aud`、`iss`、`exp` 完整驗證
- 消除一個外部 SaaS 依賴
- 解決安全分析 §5.3「Clerk JWT 驗證細節不足」問題

**劣勢**：
- 無 Pre-built UI 元件（需自建登入頁或用 `@supabase/auth-ui-react`）
- 無 Organization / Team 功能
- Supabase Free Plan 7 天無活躍暫停風險（僅影響開發環境）
- SAML SSO 需 Supabase Pro Plan

**結論**：最佳平衡 — 功能滿足、成本最低、架構最簡。

### 3.4 方案 C — 自建 Google OAuth + jose JWT

**優勢**：
- 完全零依賴
- 最大控制力

**劣勢**：
- 需自行管理 JWT 簽發/驗證/刷新邏輯
- 需自建 Session 管理
- 需自行實作 CSRF 防護
- 無法享受 Supabase RLS 原生整合
- 若後續加 GitHub OAuth 或其他 Provider，每個都要自建
- 長期維護成本高

**結論**：Supabase Auth 已封裝相同能力且免費，無需自建。

### 3.5 方案 D — Auth.js (NextAuth)

**優勢**：
- 開源免費
- Next.js 生態系原生支援
- 多 Provider 支援

**劣勢**：
- 需自行管理 Session 儲存（DB adapter）
- 與 Supabase RLS 無原生整合
- Portal Backend API 使用 Hono 而非 Next.js API routes，整合不直觀
- 仍需額外的 JWT middleware

**結論**：與 Hono backend 架構不匹配，且 Supabase Auth 已涵蓋同樣功能。

---

## 4. Supabase Auth 深度調查

### 4.1 Free Plan Auth 規格

> 來源：https://supabase.com/docs/guides/platform/manage-your-usage/monthly-active-users
> 查驗日期：2026-03-20

| 項目 | Free Plan | Pro Plan ($25/月) |
|------|:---------:|:-----------------:|
| Auth MAU 上限 | **50,000** | 100,000 |
| Third-Party Auth MAU | **50,000**（2025-03 更新後對齊） | 100,000 |
| 超量處理 | Grace period + 通知 | $0.00325/MAU |
| Social OAuth Providers | ✅ Google、GitHub、等 20+ | ✅ 同左 |
| Email/Password | ✅ | ✅ |
| Magic Link | ✅ | ✅ |
| Phone Auth (SMS) | ✅ | ✅ |
| MFA (TOTP) | ✅ | ✅ |
| Custom SMTP | ✅ | ✅ |
| SAML SSO | ❌ | ✅ |

> **關鍵發現**：2025-03-03 Supabase 大幅提升 Free Plan Third-Party Auth MAU 配額（從 50 → 50,000），使 Free Plan 的 OAuth 認證能力與 Pro Plan 幾乎等同。

### 4.2 Supabase Auth 技術特性

#### JWT 結構

Supabase Auth 簽發的 JWT 包含：

```json
{
  "aud": "authenticated",
  "exp": 1742500000,
  "iat": 1742496400,
  "iss": "https://<project-ref>.supabase.co/auth/v1",
  "sub": "user-uuid",
  "email": "user@example.com",
  "role": "authenticated",
  "app_metadata": { "provider": "google" },
  "user_metadata": { "full_name": "..." }
}
```

- `aud`：固定為 `"authenticated"`（已登入用戶）
- `iss`：Supabase 專案 URL，可驗證 token 來源
- `exp`：預設 3600 秒（1 小時），可設定
- `sub`：用戶 UUID，對應 `auth.users.id`

#### RLS 整合

```sql
-- 範例：用戶只能讀取自己的資料
CREATE POLICY "Users can read own data" ON users
  FOR SELECT USING (auth.uid() = id);

-- 範例：Admin 可讀取所有用戶
CREATE POLICY "Admins can read all" ON users
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM users WHERE id = auth.uid() AND role = 'admin')
  );
```

`auth.uid()` 直接從 JWT 的 `sub` claim 取得，無需額外查詢。

#### Hono 整合方式

```typescript
import { createClient } from '@supabase/supabase-js';

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// Hono middleware 範例
async function authMiddleware(c, next) {
  const token = c.req.header('Authorization')?.replace('Bearer ', '');
  if (!token) return c.json({ error: 'Unauthorized' }, 401);

  const { data: { user }, error } = await supabase.auth.getUser(token);
  if (error || !user) return c.json({ error: 'Invalid token' }, 401);

  c.set('user', user);
  await next();
}

// Admin guard
async function adminGuard(c, next) {
  const user = c.get('user');
  const { data } = await supabase
    .from('users')
    .select('role')
    .eq('supabaseAuthId', user.id)
    .single();

  if (data?.role !== 'admin') return c.json({ error: 'Forbidden' }, 403);
  await next();
}
```

### 4.3 Google OAuth 設定流程

1. Google Cloud Console → 建立 OAuth 2.0 Client ID（Web application）
2. Authorized redirect URI 設定為 `https://<project-ref>.supabase.co/auth/v1/callback`
3. Supabase Dashboard → Authentication → Providers → Google → 填入 Client ID / Secret
4. 前端呼叫 `supabase.auth.signInWithOAuth({ provider: 'google' })`

整個流程約 15 分鐘可完成。

### 4.4 Free Plan 限制與風險

| 限制 | 影響 | 緩解措施 |
|------|------|---------|
| **7 天無活躍暫停** | 僅影響開發/測試專案 | Production 有持續用量不受影響；開發環境設 cron 定期 ping |
| **500 MB DB 儲存** | Phase 1 可能觸及 | 監控用量，超過時升級 Pro ($25) |
| **2 個 Project** | 限制 Production + Staging | 足夠 Phase 1 使用 |
| **無 Point-in-time Recovery** | 資料恢復能力有限 | 搭配自建備份機制 |
| **無 Email Support** | 僅社群支援 | Phase 1 可接受 |

---

## 5. 成本影響分析

### 5.1 Phase 1 SaaS 固定成本對比

| 服務 | 原方案（含 Clerk） | 新方案（Supabase Auth） | 差額 |
|------|:-----------------:|:----------------------:|:----:|
| Supabase | Pro $25 | **Free $0** | -$25 |
| Clerk | Pro $25 | **$0（移除）** | -$25 |
| Upstash Redis | ~$5-20 | ~$5-20 | $0 |
| Vercel | Pro $20 | Free/Pro $0-20 | $0 ~ -$20 |
| **小計** | **$75-90** | **$5-40** | **-$50 ~ -$70** |

---

## 6. 安全性比較

### 6.1 JWT 驗證完整度

| 驗證項目 | Clerk SDK | Supabase Auth | 自建 OAuth |
|---------|:---------:|:-------------:|:---------:|
| JWT 簽名驗證 | ✅ | ✅ 自動 | ⚠️ 需手動（jose） |
| `audience` 檢查 | ⚠️ 需手動設定 | ✅ 內建 `"authenticated"` | ⚠️ 需手動 |
| `issuer` 檢查 | ⚠️ 需手動設定 | ✅ 內建專案 URL | ⚠️ 需手動 |
| `exp` 過期檢查 | ✅ | ✅ | ⚠️ 需手動 |
| Token 刷新 | ✅ SDK 自動 | ✅ SDK 自動 | ⚠️ 需手動 |

> 安全分析 §5.3 原指出「Clerk JWT 驗證細節不足」（文件未詳述 `aud`、`iss` 檢查）。
> 切換至 Supabase Auth 後，JWT 驗證由 Supabase SDK 的 `getUser()` 方法自動完成，包含完整的簽名、audience、issuer、expiry 驗證，此弱點標記為已緩解。

### 6.2 RLS 整合

| 特性 | Clerk | Supabase Auth |
|------|:-----:|:-------------:|
| 原生 RLS 整合 | ❌ 需額外 middleware | ✅ `auth.uid()` 原生可用 |
| 資料庫層級防護 | ❌ 依賴 API 層 | ✅ DB 層級強制執行 |
| 防 SQL 注入縱深防禦 | ⚠️ 僅 API 層 | ✅ API 層 + DB RLS 雙層 |

> Supabase Auth + RLS 同時解決安全分析 §5.2「Supabase 未啟用 RLS」的建議修復方向——Auth 與 RLS 的原生整合使其更容易正確啟用 RLS。

### 6.3 平台級機密管理

| 機密 | Clerk 方案 | Supabase Auth 方案 |
|------|----------|------------------|
| Clerk Secret Key | Fly Secrets（需管理） | **移除** |
| Supabase Service Key | Fly Secrets | Fly Secrets（已存在） |
| OAuth Client Secret | Clerk 管理 | Supabase Dashboard 管理 |

切換後減少一個需要管理和輪替的平台級機密。

---

## 7. 遷移複雜度評估

### 7.1 需要變更的架構元件

| 元件 | 工作量 | 說明 |
|------|:------:|------|
| Auth Module（Hono middleware） | **低** | 將 Clerk SDK 驗證改為 `supabase.auth.getUser()` |
| Web Portal 登入頁 | **中** | Clerk `<SignIn />` 改為自建 UI + `supabase.auth.signInWithOAuth()` |
| Admin role guard | **低** | 從 Clerk metadata 改為 `users.role` 欄位查詢 |
| DB Schema | **低** | `clerkUserId` → `supabaseAuthId`（或直接用 `auth.users.id`） |
| 環境變數 | **低** | 移除 `CLERK_SECRET_KEY`，`SUPABASE_URL` + `SUPABASE_ANON_KEY` 已存在 |
| Google OAuth 設定 | **低** | Supabase Dashboard 填入 Google OAuth Client ID/Secret |

### 7.2 預估工時

| 項目 | 工時 |
|------|:----:|
| Supabase Auth 設定 + Google OAuth | 1-2 小時 |
| Auth middleware 重寫 | 2-4 小時 |
| 登入 / 註冊頁面 UI | 4-8 小時 |
| Admin guard 實作 | 1-2 小時 |
| DB migration | 1 小時 |
| 測試 | 2-4 小時 |
| **合計** | **~11-21 小時（1.5-3 天）** |

### 7.3 風險評估

| 風險 | 可能性 | 影響 | 緩解 |
|------|:------:|:----:|------|
| Supabase Free Plan 暫停 | 低 | 中 | Production 有持續用量；設 health check cron |
| 500MB DB 超限 | 中 | 低 | 監控 + 隨時可升 Pro |
| Auth UI 開發超時 | 低 | 低 | 可先用 `@supabase/auth-ui-react`，後期美化 |
| JWT 驗證遺漏 | 極低 | 高 | Supabase SDK `getUser()` 已內建完整驗證 |

---

## 8. 結論與決策

### 8.1 方案評估矩陣

| 評估維度 | 權重 | Clerk Pro | Supabase Auth | 自建 OAuth | Auth.js |
|---------|:----:|:---------:|:-------------:|:---------:|:-------:|
| Phase 1 成本 | 30% | ⭐⭐ ($25) | ⭐⭐⭐⭐⭐ ($0) | ⭐⭐⭐⭐⭐ ($0) | ⭐⭐⭐⭐⭐ ($0) |
| 規模化成本 | 15% | ⭐⭐ (超量計費) | ⭐⭐⭐⭐⭐ ($0) | ⭐⭐⭐⭐⭐ ($0) | ⭐⭐⭐⭐⭐ ($0) |
| 功能完整度 | 15% | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐ | ⭐⭐⭐ | ⭐⭐⭐⭐ |
| 開發速度 | 15% | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐ | ⭐⭐⭐ | ⭐⭐⭐ |
| 安全性 | 15% | ⭐⭐⭐ | ⭐⭐⭐⭐⭐ | ⭐⭐⭐ | ⭐⭐⭐ |
| 架構簡潔度 | 10% | ⭐⭐⭐ | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐ | ⭐⭐⭐ |
| **加權總分** | | **3.15** | **4.55** | **3.85** | **3.85** |

### 8.2 最終決策

**採用方案 B：Supabase Auth（Free Plan 內建）**

決策理由：

1. **成本最優**：Phase 1 零額外成本，規模化後持續免費（Supabase Pro 100K MAU 內建）
2. **安全最強**：JWT 內建完整驗證 + RLS 原生整合，解決兩項安全弱點（§5.2、§5.3）
3. **架構最簡**：減少一個外部 SaaS 依賴，認證與資料庫同服務
4. **遷移成本低**：預估 1.5-3 天工時，風險可控
5. **功能充足**：Google/GitHub OAuth、JWT、MFA、Session 等均已支援
6. **提前實現優化**：原排在 Phase 2+ 的「自建認證取代 Clerk」優化項，提前至 Phase 1

### 8.3 受影響文件

此決策已同步更新至 12 個 spec 文件，詳見 [決策紀錄](../system-design/archive/auth-provider-decision-clerk-to-supabase-auth.md) §5。

---

## 9. 參考來源

| 來源 | URL | 查驗日期 |
|------|-----|:-------:|
| Supabase Auth MAU 用量管理 | https://supabase.com/docs/guides/platform/manage-your-usage/monthly-active-users | 2026-03-20 |
| Supabase Third-Party Auth MAU 配額提升公告 | https://github.com/orgs/supabase/discussions/33959 | 2026-03-20 |
| Supabase Pricing | https://supabase.com/pricing | 2026-03-20 |
| Supabase Auth 文件 | https://supabase.com/docs/guides/auth | 2026-03-20 |
| Clerk Pricing | https://clerk.com/pricing | 2026-03-09 |
| Clerk 2026-02 定價更新 | https://clerk.com/changelog/2026-02-05-new-plans-more-value | 2026-03-09 |
| Supabase Auth UI React | https://supabase.com/docs/guides/auth/auth-helpers/auth-ui | 2026-03-20 |
