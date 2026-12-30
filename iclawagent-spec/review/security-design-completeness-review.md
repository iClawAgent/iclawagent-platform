# 安全設計完備度審查報告

> **審查日期**：2026-03-19 ｜ **更新**：2026-03-20（配額同步 §5.4 補充、文件一致性行動項目 A1-A10 已執行）
> **審查範圍**：交叉比對 iClawAgent 所有已識別的安全問題（18 個攻擊向量 + 6 條 Channel 繞過路徑 + 實機稽核 + 系統設計審查）與現有設計/解決方案文件，評估 Phase 1 安全設計是否完備、Phase 2 有哪些待補項目
> **結論**：**Phase 1 安全設計已完備。所有嚴重等級安全問題 100% 覆蓋，可進入實作階段。** 2026-03-20 更新：即時配額同步（write-through）設計已補充至 Phase 1，覆蓋率提升至 15/18 項（83%）。

---

## 1. 審查來源

### 1.1 安全問題識別文件

| 文件 | 路徑 | 內容 |
|------|------|------|
| 安全性弱點深度分析 | `security/iClawAgent-security-vulnerability-analysis.md` | 18 個攻擊向量，含嚴重度評級與修復建議 |
| 系統設計審查報告 | `review/iClawAgent-review-report.md` | 架構問題、安全缺口、營運風險 |
| Channel 繞過攻擊面分析 | `security/channel-bypass-attack-surface-analysis.md` | 6 條 Gatekeeper 配額繞過路徑 |
| OpenClaw 安全性自檢 | 安全性自檢紀錄（未公開） | 實機稽核 5 項發現 |

### 1.2 安全設計方案文件

| 文件 | 路徑 | 覆蓋的問題 |
|------|------|---------|
| Gatekeeper 安全強化設計 | `security/gatekeeper-security-hardening-design.md` | §4.1 Webhook 簽名 + §1.1 Reply Proxy + §2.4 Callback 配額 |
| Portal API 安全設計 | `security/portal-api-security-design.md` | §5.1 外部 Webhook（該節未收錄於此公開版本）+ §5.2 Supabase RLS + §5.3 Clerk JWT |
| Agent 沙箱強化設計 | `security/agent-sandbox-hardening-design.md` | §3.3 Agent 程式碼執行 + §1.2 橫向移動 + A1-A5 Channel 繞過 |
| Sidecar 配額閘道設計 | `security/sidecar-quota-gateway-design.md` | §2.1 配額 TOCTOU + §4.2 配額繞過 |
| Config 與 Channel 鎖定設計 | `security/config-channel-lockdown-design.md` | §3.1 Gateway 暴露 + §3.2 Hooks + A1-A5 Channel 繞過 |
| 金鑰與機密管理設計 | `security/security-key-management.md` | §5.4 OAuth Token 集中化 + MK 管理 |
| ADR-003 Agent 安全護欄 | `adr/ADR-003-agent-safety.md` | 審查 §4.5 Prompt Injection + 操作審計 + 內容審核 |
| 冪等與去重設計 | `system-design/idempotency-design.md` | §2.1 配額原子性 + Telegram 去重 |

---

## 2. 覆蓋率總覽

```
已有完整設計方案：  15/18 項 (83%)  ← 2026-03-20 更新：配額同步即時路徑移入 Phase 1
有修復建議待補設計：  1/18 項 (6%)
完全未處理：          2/18 項 (11%)
```

**按嚴重度**：

| 嚴重度 | 總數 | 已有設計 | 有建議待補 | 未處理 |
|:------:|:----:|:-------:|:---------:|:-----:|
| 嚴重 | 5 | **5 (100%)** | 0 | 0 |
| 中等 | 11 | 10 | 1 | 0 |
| 低 | 2 | 1 | 0 | 1（可忽略） |

---

## 3. Phase 1 安全設計：已完備 (14/18)

以下 14 項安全問題已有完整設計方案，Phase 1 實作可依據對應文件執行。

| # | 問題 | 嚴重度 | 對應設計文件 |
|---|------|:------:|------------|
| 4.1 | Gatekeeper 未驗證 Webhook 簽名 | 嚴重 | `gatekeeper-security-hardening-design` §2 — timing-safe 驗證 + Secret 管理 + 遷移計畫 |
| 1.1 | Platform Bot Token 注入所有 Machine | 嚴重 | `gatekeeper-security-hardening-design` §3 — Reply Proxy 架構 + Method 白名單 + chat_id 範圍驗證 + grammY 整合 |
| 5.1 | 外部 Webhook 簽名驗證缺失 | 嚴重 | `portal-api-security-design` §2（該節未收錄於此公開版本）|
| 2.1 | 配額檢查 TOCTOU 競爭條件 | 嚴重 | `sidecar-quota-gateway-design` — Redis Lua 原子腳本 + `idempotency-design` §7 |
| 3.1 | OpenClaw Gateway 公開暴露 | 嚴重 | `config-channel-lockdown-design` §5.3 — 移除公開端口映射 |
| 5.2 | Supabase 未啟用 RLS | 中等 | `portal-api-security-design` §3 — 7 張表 RLS policy + 管理員 policy + JWT 整合 + 敏感欄位 View |
| 5.3 | Clerk JWT 驗證細節不足 | 中等 | `portal-api-security-design` §4 — 驗證矩陣 + `@clerk/backend` SDK + Admin 角色 + Session 撤銷 |
| 2.4 | Callback Query 配額計算不明確 | 低-中 | `gatekeeper-security-hardening-design` §4 — Update 類型分類 + 配額權重 0.5 + Lua Script |
| 3.3 | Agent 任意程式碼執行風險 | 中等 | `agent-sandbox-hardening-design` — sandbox + exec 白名單 + fs 限制 + env 保護 |
| 4.2 | Machine 內部繞過配額系統 | 中等 | 三層防禦：`sidecar-quota-gateway-design` + `channel-bypass-attack-surface-analysis` + `config-channel-lockdown-design` |
| 5.4 | OAuth Token 集中化風險 + MK 管理 | 中等 | `security-key-management` — Envelope Encryption + KMS 選型 + 輪替策略 + 審計 |
| 3.2 | Hooks API Token 暴力攻擊 | 中等 | `agent-sandbox-hardening-design` + `config-channel-lockdown-design` — hooks rate limit + allowedAgentIds |
| A1-A5 | Channel 繞過攻擊面 | 嚴重 | 三層防禦：Agent sandbox (L1) + Sidecar 配額 (L2) + Config 鎖定 (L3) |
| 審查4.5 | Agent 安全護欄 | 高 | `adr-003-agent-safety` — 四層護欄（輸入過濾 + 操作分級 + 確認閘道 + 審計追蹤） |

### Phase 1 實作清單（按元件分組）

**Gatekeeper 元件**（依據 `gatekeeper-security-hardening-design`）：
- Webhook Secret 驗證中間件（timing-safe 比較 + Platform/BYOB Secret 解析）
- Reply Proxy 端點（`POST /reply/{botId}` + Method 白名單 + chat_id 範圍驗證）
- Reply Token 管理（生成、Redis 儲存、Orchestrator 注入）
- Callback Query 配額策略（Update 類型分類 + 0.5 權重 + Lua Script）
- 6PN 內網限制中間件（Reply Proxy 僅接受內網請求）

**Portal Backend API 元件**（依據 `portal-api-security-design`）：
- 外部 Webhook 簽名驗證（raw body）
- Clerk JWT 中間件（`@clerk/backend` SDK + issuer/exp/sub 驗證）
- Admin 角色驗證（Redis 快取 + `requireAdmin` 中間件）
- Supabase RLS 啟用（7 張表 + 管理員 policy + JWT 代換）
- Zod 輸入驗證（所有 PATCH/POST 端點）
- API Rate Limiting

**OpenClaw 實例元件**（依據 `agent-sandbox-hardening-design` + `config-channel-lockdown-design`）：
- Sandbox 模式設定（`sandbox: "all"` 或 host fallback）
- Tool deny list 注入（Channel 工具全部拒絕）
- `fs.workspaceOnly: true` + 檔案系統限制
- Control UI 停用 + Gateway auth rate limit
- Config 漂移監控 + 自動修復

**Sidecar 元件**（依據 `sidecar-quota-gateway-design`）：
- QuotaGate 模組（Redis Lua 原子檢查 + 本地計數器降級）
- `/admin/quota-sync` 端點
- `/v1/*` proxy 配額 middleware
- 429 回應格式（`quota_exceeded` error code）

**Orchestrator 元件**：
- 佈建流程安全設定注入（sandbox + tool deny + security config）
- Reply Token 生成與注入（Platform Bot 走 Reply Proxy）
- `setWebhook` 注入 `secret_token`
- Sidecar 配額初始化（`POST /admin/quota-sync`）
- 安全稽核 Baseline 驗證

---

## 4. Phase 2 待補設計（4 項）

以下問題的設計方案需在 Phase 2 開始前完成：

### 4.1 [中等] Gatekeeper DDoS 防護與降級策略（§5.5）

**現狀**：僅有概念描述（「多 Region + 多實例」），無具體降級切換設計。

**Phase 2 需設計**：
- L1 自動降級：多實例 + Fly anycast 自動路由
- L2 配額寬鬆：Redis 不可達時允許有限免配額請求
- L3 直連 Bypass：手動切換 Webhook 直指 OpenClaw（犧牲配額保可用）
- DDoS 防護：Cloudflare 或 Fly.io 前端防護

### 4.2 [中等] 配額對帳 Job（§2.2）

**現狀（2026-03-20 更新）**：
- ✅ **Phase 1 即時 write-through 同步已設計**：見 `sidecar-quota-gateway-design` §5.4。會員等級變更時（等級由管理員指定），Portal API 同時寫 Supabase + Redis + 通知 Sidecar，確保配額即時生效。
- ⏳ **Phase 2 cron 對帳 Job 待設計**：

**Phase 2 需設計**：
- 每小時對帳 Job：比對 Redis `quota:{userId}` 與 Supabase `quotas` 表
- 不一致告警與自動修復邏輯
- 覆蓋 write-through 失敗的邊角案例（如 Redis 短暫不可用期間的等級變更）

### 4.3 [中等] Per-user Fly App 網路隔離（§1.2）

**現狀**：Phase 0-1 使用 `sandbox network:none` 部分覆蓋，但同 App 6PN 內網仍可達。

**Phase 2 需設計**：
- 每個使用者部署到獨立 Fly App 的 Orchestrator 改造
- 或在 Machine 內加入防火牆規則（僅允許 Gatekeeper/Orchestrator 入站）
- 成本 vs 安全的取捨分析

### 4.4 [中等] BYOB 註冊安全強化（§4.3）

**現狀**：漏洞分析建議二次確認 + 風險警告，但無 UX 設計。

**Phase 2 需設計**：
- BYOB 註冊時的「覆蓋現有 Webhook」風險警告 UX
- 可選的二次驗證機制（如傳送驗證碼到 Bot 的已有 Webhook）
- Portal 中明確的 BYOB 風險告知

---

## 5. 安全稽核現場問題對照

OpenClaw 實機稽核（`self-sec-check`）發現的 5 個問題，**全部已有對應設計方案**：

| 稽核發現 | 對應設計方案 | 修復階段 |
|---------|------------|:--------:|
| `dangerouslyDisableDeviceAuth=true` | `config-channel-lockdown-design` §5.1（停用 Control UI） | Phase 0 |
| `gateway.auth_no_rate_limit` | `agent-sandbox-hardening-design` §4（auth.rateLimit 設定） | Phase 0 |
| `sandbox=off` + 危險工具暴露 | `agent-sandbox-hardening-design`（完整 sandbox 策略） | Phase 1 |
| `fs.workspaceOnly=false` | `agent-sandbox-hardening-design` §3.5（fs 路徑限制） | Phase 0 |
| 公開端口 18789, 8787 | `config-channel-lockdown-design` §5.3（移除公開端口映射） | Phase 0 |

---

## 6. 來自審查報告的治理議題

以下來自 `review-report`，屬於治理/產品/法律面向而非直接安全漏洞。部分已有對應設計文件：

| 問題 | 嚴重度 | 現狀 | 目標 Phase |
|------|:------:|------|:---------:|
| 法律框架（ToS、Privacy Policy、DPA） | 高 | 已有 `legal/` 目錄下的文件基礎 | 1 |
| Google OAuth 敏感 scope 審核 | 高 | 已有 `oauth-compliance-plan` | 1 |
| SLO/SLI 與可觀測性策略 | 中 | 已有 `system-design/slo-sli-baseline.md` | 1 |
| 測試策略與 CI/CD Pipeline | 中 | 已有 `system-design/testing-strategy.md` | 1 |
| 災難恢復策略（RTO/RPO） | 中 | 未設計 | 2 |
| config.patch restart 期間訊息遺失 | 中 | 未設計 | 2 |
| 共用 Bot 安全邊界（非註冊用戶、群組、轉發訊息） | 中 | 未設計 | 2 |
| Deep Link Token 攔截風險 | 中 | 漏洞分析 §1.3 有建議（TTL 縮短到 1-2 小時） | 2 |

---

## 7. 結語

**Phase 1 安全設計已完備。** 所有 5 項嚴重等級安全問題（Webhook 簽名、Bot Token 隔離、外部 Webhook 簽名、配額 TOCTOU、Gateway 暴露）均已有完整設計方案，含具體的 TypeScript 實作程式碼、Redis Lua Script、SQL Schema 與架構圖。

Phase 1 實作團隊可依據 §3 列出的 8 份設計文件與元件清單開始開發，不存在安全設計缺口阻塞上線。

Phase 2 開始前需完成 §4 列出的 4 項待補設計。建議在 Phase 1 MVP 上線後、Phase 2 規劃階段時回顧本文件。
