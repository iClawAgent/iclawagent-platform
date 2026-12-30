# 認證供應商決策：Clerk → Supabase Auth

> 文件日期：2026-03-20
> 狀態：已決策（Decision Record）
> 關聯：[調查報告](../../survey/auth-provider-survey-clerk-vs-supabase-auth.md)、[C4 架構](../iClawAgent-c4-architecture.md)、[安全弱點分析](../../security/iClawAgent-security-vulnerability-analysis.md)

---

## 1. 決策摘要

**決策：Phase 1 起以 Supabase Auth（Free Plan 內建）取代 Clerk，作為 iClawAgent 的用戶認證方案。**

原因：
- Phase 1 使用 Supabase Free Plan，Auth 功能已包含在內（50,000 MAU），無額外成本
- 消除對 Clerk 的外部服務依賴，減少一個 SaaS 供應商
- 長期規模化時避免 Clerk 超量費（5,000+ 會員時約 $500/月）
- 認證與資料庫在同一 Supabase 專案中，RLS 原生整合，強化安全性

---

## 2. 方案比較

### 2.1 功能對比

| 功能 | Clerk Pro ($25/月) | Supabase Auth（Free Plan 內建） |
|------|:------------------:|:-------------------------------:|
| Google OAuth | ✅ | ✅ |
| GitHub OAuth | ✅ | ✅ |
| JWT 簽發與驗證 | ✅ SDK 提供 | ✅ Supabase JWT（自動簽發） |
| Session management | ✅ | ✅ |
| 用戶管理 Dashboard | ✅ | ✅（Supabase Dashboard 內建） |
| MFA (TOTP) | ✅ Pro 已含 | ✅ 支援 |
| SAML/OIDC SSO | ✅ Pro 已含 | ❌ 需 Pro Plan |
| Custom role / RBAC | ✅ Organization | ✅ 可用 `users` table `role` 欄位 + RLS |
| Branding 自訂 | ✅ Pro 可移除 | ✅ 自建 UI 無品牌限制 |
| RLS 原生整合 | ❌ 需額外整合 | ✅ 原生支援 |
| Pre-built UI components | ✅ `<SignIn />` 元件 | ⚠️ 需自建或用 `@supabase/auth-ui-react` |
| Webhook events | ✅ | ✅ Database webhooks / Triggers |

### 2.2 成本比較

| 規模 | Clerk Pro 月費 | Supabase Auth（Free Plan） |
|:----:|:-------------:|:-------------------------:|
| 0–10K MAU | $25 | **$0** |
| 10K–50K MAU | $25 + $0.02/MAU 超量 | **$0** |
| 50K+ MAU | $25 + $800+ 超量 | 需升級 Supabase Pro ($25) |

> Phase 1 目標用戶量遠低於 50K MAU，Supabase Auth 在 Free Plan 額度內完全免費。

### 2.3 SaaS 固定成本影響

| 方案 | Supabase | Clerk | Upstash | Vercel | 小計 |
|------|:--------:|:-----:|:-------:|:------:|:----:|
| **原方案** | Pro $25 | Pro $25 | ~$5-20 | Pro $20 | **$75-90** |
| **新方案（Phase 1）** | Free $0 | ❌ 移除 | ~$5-20 | Free/Pro $0-20 | **$5-40** |

Phase 1 固定 SaaS 成本從 $75-90 降至 $5-40，節省約 **$50/月**。

### 2.4 規模化成本影響

| 規模 | 原方案 Clerk 費用 | 新方案 Supabase Auth 費用 | 節省 |
|:----:|:-----------------:|:------------------------:|:----:|
| 100 會員 | $25 | $0 | $25/月 |
| 500 會員 | $25 | $0 | $25/月 |
| 1,000 會員 | $25（含小幅超量） | $0 | $25+/月 |
| 5,000 會員 | $525（$500 超量） | $0（或 $25 若升 Pro） | **$500+/月** |

---

## 3. 技術遷移影響

### 3.1 架構變更

| 元件 | 變更前 | 變更後 |
|------|--------|--------|
| Auth Module | Clerk SDK + JWT 驗證 | Supabase Auth + `supabase.auth` API |
| Portal Backend API | `Clerk Secret Key` 環境變數 | Supabase JWT 驗證（`SUPABASE_URL` + `SUPABASE_ANON_KEY`） |
| Web Portal 登入 | `<SignIn />` Clerk 元件 | 自建登入頁 + 自行處理 Google OAuth callback + `supabase.auth.signInWithIdToken()` |
| `users` table | `clerkUserId` 欄位 | `supabaseAuthId`（即 `auth.users.id`） |
| Admin role guard | Clerk Organization / metadata | `users.role` 欄位 + Supabase RLS Policy |
| 金鑰管理 | Fly Secrets: `CLERK_SECRET_KEY` | 移除（Supabase 已有 `SUPABASE_SERVICE_KEY`） |

### 3.2 安全性影響

| 項目 | Clerk | Supabase Auth |
|------|-------|---------------|
| JWT 驗證 | 需 Clerk SDK middleware | Supabase JWT 自動驗證（`aud`, `iss`, `exp` 均內建） |
| RLS 整合 | 需額外設定 | ✅ `auth.uid()` 原生可用於 RLS Policy |
| Admin guard | Clerk metadata | `users.role` + RLS / middleware |
| 安全弱點 §5.3 | 「Clerk JWT 驗證細節不足」 | **已解決**：Supabase Auth JWT 內建完整驗證 |

> 切換至 Supabase Auth 同時解決了安全分析文件 §5.3 的「Clerk JWT 驗證細節不足」問題，因為 Supabase Auth 的 JWT 內建完整的 `aud`、`iss`、`exp` 驗證。

### 3.3 Supabase Free Plan 限制與注意事項

| 限制 | 說明 | 對 Phase 1 的影響 |
|------|------|:----------------:|
| 50,000 MAU | Auth 用戶上限 | ✅ 遠超 Phase 1 需求 |
| 500 MB DB | 資料庫儲存上限 | ⚠️ 需監控，超過時升 Pro |
| 1 GB File Storage | 檔案儲存 | ✅ 不影響（檔案存 Fly Volume） |
| 7 天無活躍暫停 | 無活動的專案會暫停 | ⚠️ 僅影響開發/測試；Production 有用量不受影響 |
| 2 個 Project | 免費方案最多 2 個專案 | ✅ 足夠（Production + Staging） |

---

## 4. 決策理由

1. **成本最優**：Phase 1 使用 Supabase Free Plan，Auth 為內建功能，省下 Clerk $25/月，規模化後更省 $500+/月
2. **架構簡化**：減少一個外部 SaaS 依賴，認證與資料庫同一服務，降低整合複雜度
3. **安全強化**：Supabase Auth JWT 內建完整驗證，解決原 §5.3 安全弱點；RLS 原生整合加強資料隔離
4. **功能充足**：Google OAuth、JWT、MFA、Session 等 iClawAgent 所需功能均已支援
5. **遷移成本低**：Supabase Auth API 成熟，Google OAuth 設定簡單，開發者已有 Google OAuth 實作經驗
6. **原本已規劃**：「自建認證取代 Clerk」原列為 Phase 2+ 優化項，此決策將其提前至 Phase 1

---

## 5. 受影響文件清單

以下文件已同步更新：

| 文件 | 變更內容 |
|------|---------|
| `system-design/iClawAgent-c4-architecture.md` | C4 圖表與說明中 Clerk → Supabase Auth |
| `system-design/iClawAgent-system-design-feasibility.md` | 架構圖、DB schema、Portal 功能、路線圖 |
| `survey/archive/iClawAgent-cloud-docker-platform-comparison.md` | 架構圖與技術選型表 |
| `system-design/network-contract.md` | 網路拓撲圖移除 Clerk 節點 |
| `system-design/security-key-management.md` | 移除 Clerk Secret Key |
| `system-design/testing-strategy.md` | 整合測試工具更新 |
| `security/iClawAgent-security-vulnerability-analysis.md` | §5.3 Clerk JWT → Supabase Auth JWT |
| `review/iClawAgent-review-report.md` | 費用表格更新 |
| `requirement/iClawAgent-business-analysis.md` | 技術選型更新 |
| `legal/privacy-policy-draft.md` | 第三方服務與跨境傳輸更新 |

---

## 6. Addendum：OAuth 流程變更（2026-03-21）

### 6.1 變更摘要

- **移除 GitHub OAuth**：僅保留 Google 作為單一登入方式
- **自行處理 Google OAuth callback**：不再經由 Supabase OAuth 代理流程（`signInWithOAuth`），改為前端 `/auth/google` route 直接導向 Google，callback 後以 `signInWithIdToken` 建立 Supabase session

### 6.2 變更原因

使用 Supabase OAuth 代理時，Google 同意畫面顯示的是 Supabase 子網域（`your-project-ref.supabase.co`）而非自家品牌網域。自行處理 callback 後，Google 同意畫面顯示 `www.iclawagent.com` / `bo.iclawagent.com`。

### 6.3 技術實作

| 元件 | 變更 |
|------|------|
| `/auth/google` route（新增） | Server-side 生成 CSRF state cookie，302 redirect 到 Google OAuth |
| `/auth/callback` route（改寫） | 驗證 state → POST Google token endpoint 交換 id_token → `supabase.auth.signInWithIdToken()` |
| Login page | Google 按鈕改為導向 `/auth/google`，移除 GitHub 按鈕和 Supabase client import |
| Cloudflare Pages env | 新增 `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`（server-side only） |

### 6.4 安全性

- CSRF 防護：httpOnly cookie 儲存 state，callback 時驗證一致性
- Secret 不外洩：`GOOGLE_CLIENT_SECRET` 僅在 Edge Route Handler 中使用
- Session 管理不變：仍使用 Supabase `@supabase/ssr` 管理 session cookies
