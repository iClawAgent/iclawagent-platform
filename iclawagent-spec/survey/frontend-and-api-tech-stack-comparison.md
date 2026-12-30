# 前端框架與 API 技術棧比較：Next.js / Vite、Hono / Express、Cloudflare Pages / Fly.io / Render

> **調查日期**：2026-03-20
> **狀態**：已完成 — 維持現行架構選型
> **關聯文件**：
> - `system-design/iClawAgent-c4-architecture.md` — C4 架構圖（Container 層級）

---

## 目錄

1. [調查背景](#1-調查背景)
2. [Website 框架比較：Next.js vs React + Vite](#2-website-框架比較nextjs-vs-react--vite)
3. [Website 部署位置比較：Cloudflare Pages vs Fly.io](#3-website-部署位置比較cloudflare-pages-vs-flyio)
4. [API 框架比較：Hono vs Express](#4-api-框架比較hono-vs-express)
5. [API 部署平台比較：Fly.io vs Render Free Plan](#5-api-部署平台比較flyio-vs-render-free-plan)
6. [結論與決策](#6-結論與決策)

---

## 1. 調查背景

### 1.1 調查動機

iClawAgent 平台包含四個主要應用服務：

| 服務 | 現行技術棧 | 現行部署位置 |
|------|-----------|-------------|
| Portal Website（`www.iclawagent.com`） | Next.js | Cloudflare Pages |
| Backoffice Website（`bo.iclawagent.com`） | Next.js | Cloudflare Pages |
| Portal API（`api.iclawagent.com`） | Hono + TypeScript | Fly.io |
| Backoffice API（`bo-api.iclawagent.com`） | Hono + TypeScript | Fly.io |

本文件針對以下四個決策點進行技術比較與評估：

1. Website 框架是否需要 Next.js，還是純前端 SPA（React + Vite）即可？
2. Website 部署在 Cloudflare Pages 是否比放在 Fly.io 更合適？
3. API 為何選擇 Hono 而非 Express？
4. API 是否能搬到 Render Free Plan 以降低費用？

### 1.2 架構約束

以下約束來自 C4 架構圖中的關鍵通訊路徑，直接影響部署位置的可選範圍：

- **Gatekeeper → OpenClaw**：Fly 6PN 內網轉發，延遲 < 1ms
- **Orchestrator → OpenClaw**：WebSocket RPC via 6PN + Sidecar HTTP via 6PN
- **Orchestrator → Fly Machines API**：HTTPS（管理容器生命週期）
- **Portal API → Orchestrator**：HTTP 內部通訊
- **Backoffice API → Orchestrator**：HTTP 內部通訊

Gatekeeper、Orchestrator 與 OpenClaw Instances 因依賴 Fly.io 6PN 私有網路與 Machines API，**不可能搬離 Fly.io**。

---

## 2. Website 框架比較：Next.js vs React + Vite

### 2.1 比較矩陣

| 維度 | Next.js | React + Vite |
|------|---------|-------------|
| **SSG / SSR** | 內建 SSG、SSR、ISR | 無（純 CSR，需額外工具如 vite-plugin-ssr） |
| **SEO** | SSG 頁面可被搜尋引擎索引 | CSR 頁面 SEO 差（需 prerender 方案） |
| **Routing** | File-based routing，自動 code splitting | 需手動設定（React Router / TanStack Router） |
| **開發體驗（HMR）** | 較慢（Webpack / Turbopack） | 極快（原生 ESM） |
| **建置速度** | 較慢（需處理 SSG/SSR） | 極快 |
| **Cloudflare Pages 支援** | 透過 `@cloudflare/next-on-pages` 或 OpenNext，有部分功能限制（Middleware、ISR） | 原生支援，零配置 |
| **Bundle 大小** | 較大（含 Next.js runtime） | 較小（純 React） |
| **學習曲線** | 中等（Next.js 特有概念：App Router、Server Components） | 低（標準 React） |

### 2.2 依服務分析

**Portal Website（`www.iclawagent.com`）**

Portal Website 同時承擔兩個角色：
- **公開首頁 / 註冊頁**：面向公開訪客，需要 SEO → **SSG 有價值**
- **會員儀表板（登入後）**：純 SPA，所有資料透過 Portal API 取得 → **CSR 即可**

Next.js 的混合模式（SSG + CSR）正好適合這種場景。

**Backoffice Website（`bo.iclawagent.com`）**

- 純後台管理介面，所有頁面皆需登入
- 無 SEO 需求
- 無公開訪客頁面

從技術角度，React + Vite 即可滿足所有需求，Next.js 的 SSG/SSR 優勢在此場景無法發揮。

### 2.3 統一框架的維護考量

雖然 Backoffice Website 不需要 Next.js，但統一使用 Next.js 有以下維護優勢：

- **共享元件庫**：兩個 Website 可共用 UI 元件（Button、Modal、Table 等），框架統一減少相容性問題
- **統一部署流程**：CI/CD pipeline 只需一套 Next.js 建置設定
- **降低認知負擔**：不需在兩套框架之間切換思維

### 2.4 結論

| 網站 | 推薦 | 理由 |
|------|------|------|
| Portal Website | **Next.js** | 首頁需要 SSG（SEO），混合模式是 Next.js 強項 |
| Backoffice Website | **Next.js（維持統一）** | 技術上 React + Vite 即可，但統一框架降低維護成本，更務實 |

---

## 3. Website 部署位置比較：Cloudflare Pages vs Fly.io

### 3.1 比較矩陣

| 維度 | Cloudflare Pages | Fly.io |
|------|-----------------|--------|
| **費用** | Free Plan 即可涵蓋 Phase 0-1 流量 | 每個容器 ~$3.58/月（shared-cpu-1x 256MB） |
| **全球 CDN** | 內建，自動分發至全球 edge | 無內建 CDN，需多 region 部署 |
| **HTTPS** | 自動配置 | 自動配置 |
| **自訂域名** | 一鍵設定 | 需手動設定 Certificate |
| **部署方式** | Git push → 自動建置部署 | 需 Dockerfile + `fly deploy` |
| **Preview Deployments** | 每個 PR 自動產生預覽 URL | 無內建（需自行設定） |
| **Container 管理** | 無（Serverless） | 需管理 Container 健康、重啟、日誌 |
| **靜態資源效能** | 極佳（CDN edge 直出） | 較差（從單一 region 的容器回應） |

### 3.2 費用影響

若將兩個 Website 搬至 Fly.io：

- Phase 1 的 Fly.io 平台容器從 **5 個增至 7 個**
- 超出 Fly.io 免費額度（3 個 VM），額外容器費用增加 ~$7-14/月
- 失去 Cloudflare Pages 的免費 CDN 分發

### 3.3 結論

**維持 Cloudflare Pages。** 前後端分離部署讓前端享受免費 CDN 與零運維，將 Website 搬至 Fly.io 只增加成本和複雜度，無實質收益。

---

## 4. API 框架比較：Hono vs Express

### 4.1 比較矩陣

| 維度 | Hono | Express |
|------|------|---------|
| **TypeScript 支援** | 原生 TypeScript-first；路由參數、middleware context 自動型別推導 | 需額外 `@types/express`；型別體驗較差 |
| **效能** | 基於 Web Standard API（Request/Response），benchmark 快 Express 3-5x | Node.js 專屬 API（req/res），效能足夠但較慢 |
| **Bundle 大小** | ~14KB，極輕量 | 較大，含歷史包袱 |
| **Multi-Runtime** | Node.js、Bun、Deno、Cloudflare Workers 皆可執行 | 僅 Node.js |
| **冷啟動時間** | ~50ms | ~200-500ms |
| **Middleware 生態** | 涵蓋常見需求（CORS、JWT、OpenAPI、Zod Validator），持續成長中 | 最豐富的 middleware 生態，十年以上歷史 |
| **社群規模** | 快速成長中，文件清晰但規模較小 | 最大的 Node.js 框架社群 |
| **RPC Client** | 內建 `hc` 可從路由定義產出型別安全的 client | 無內建，需手動或第三方工具 |

### 4.2 在 iClawAgent 情境下的考量

**Hono 的優勢在此情境特別突出：**

1. **全棧統一**：iClawAgent 有 4 個 Hono 服務（Portal API、Backoffice API、Orchestrator、Gatekeeper），統一框架意味著共享 middleware（auth、error handling、logging）、統一型別、統一部署流程。

2. **Fly.io auto_stop 友好**：Hono 冷啟動 ~50ms，配合 Fly.io auto_stop/auto_start，低流量時停機省費、收到請求秒醒。Express 的 200-500ms 冷啟動在此場景差距明顯。

3. **TypeScript 型別安全的內部通訊**：Hono RPC client 可直接從路由定義產出型別安全的 client，Portal API → Orchestrator 的內部 HTTP 通訊可獲得端到端型別檢查，減少整合錯誤。

4. **未來可移植性**：若需將 Gatekeeper 或部分邏輯移至 Cloudflare Workers（edge），Hono 程式碼無需修改。Express 則需大幅重構。

5. **Gatekeeper 效能需求**：Gatekeeper 是所有 Telegram Webhook 的入口（高頻、低延遲），Hono 的路由匹配與 middleware 執行效能有實質差異。

**Express 的優勢在此情境無法發揮：**

- 認證走 Supabase Auth（JWT 驗證），不需 Passport.js
- 無需 Express 生態中的大量第三方 middleware

### 4.3 結論

**維持 Hono。** 在 iClawAgent 的技術情境下（TypeScript 全棧、Fly.io auto_stop、多服務統一框架、Gatekeeper 效能需求），Hono 是比 Express 更合適的選擇。

---

## 5. API 部署平台比較：Fly.io vs Render Free Plan

### 5.1 可搬遷性分析

基於架構約束（§1.2），並非所有服務都能搬離 Fly.io：

| 服務 | 能否搬至 Render | 原因 |
|------|:--------------:|------|
| Gatekeeper | **不能** | 需 Fly 6PN 內網轉發至 OpenClaw |
| Orchestrator | **不能** | 需 6PN 連接 OpenClaw WebSocket RPC / Sidecar；需 Fly Machines API |
| Portal API | 理論上可 | 對 Orchestrator 為 HTTP 通訊，可跨平台 |
| Backoffice API | 理論上可 | 對 Orchestrator 為 HTTP 通訊，可跨平台 |

即使搬遷，也僅 Portal API 和 Backoffice API 兩個服務可移至 Render。

### 5.2 Render Free Plan 限制

| 限制 | 數值 | 對 iClawAgent 的影響 |
|------|------|---------------------|
| **休眠機制** | 15 分鐘無流量即休眠 | 會員開啟 Portal 時第一次 API 呼叫需等 **30-50 秒冷啟動**，體驗不可接受 |
| **月時數上限** | 750 小時（所有 free 服務共用） | 2 個服務最多各 375 小時，無法同時 24/7 運行（一個月 ~720 小時） |
| **RAM** | 512MB | 對 Hono 足夠 |
| **私有網路** | 無 | Portal API → Orchestrator 需走公網，需額外加 API Key / mTLS 保護 |
| **IP** | 無固定 IP | 無法在 Fly.io 側設 IP allowlist |

### 5.3 冷啟動體驗問題

典型使用場景——會員開啟 `www.iclawagent.com` 並進入儀表板：

| 步驟 | Cloudflare Pages（現行） | Portal API on Fly.io（現行） | Portal API on Render Free |
|------|------------------------|---------------------------|--------------------------|
| 載入首頁 | 秒開（CDN edge） | — | — |
| 第一次 API 呼叫 | — | ~50ms（Hono 冷啟動，auto_start） | **30-50 秒**（Render 休眠喚醒） |
| 後續 API 呼叫 | — | ~5-20ms | ~5-20ms |
| 15 分鐘無操作後 | — | auto_stop（不計費） | 休眠（再次 30-50 秒冷啟動） |

對會員而言，30-50 秒的首次載入延遲是不可接受的體驗。

### 5.4 實際費用節省

Fly.io Phase 1 平台服務費用估算：

| 服務 | 規格 | 月費 |
|------|------|------|
| Gatekeeper | shared-cpu-1x 256MB | 免費（Fly 免費額度 1/3） |
| Orchestrator | shared-cpu-1x 256MB | 免費（Fly 免費額度 2/3） |
| Backoffice API | shared-cpu-1x 256MB | 免費（Fly 免費額度 3/3） |
| Portal API × 2（HA） | shared-cpu-1x 256MB × 2 | **~$7.16/月** |
| **合計** | | **~$7.16/月** |

搬遷 Portal API + Backoffice API 至 Render Free，最多省 ~$7/月，但代價：

| 代價 | 說明 |
|------|------|
| 冷啟動 30-50 秒 | 會員體驗崩壞 |
| 跨平台通訊安全 | Portal API → Orchestrator 走公網，需額外認證機制 |
| 750 小時限制 | 兩個服務無法同時 24/7 運行 |
| 多平台維運 | 同時維護 Fly.io + Render 兩套部署流程、監控、日誌 |
| 除錯困難 | 問題跨平台排查，增加 MTTR |

### 5.5 更好的省費策略

與其搬平台，善用 Fly.io 內建的 **auto_stop / auto_start** 更有效：

- **Backoffice API**：管理員不在線時自動停機，不計費 CPU/RAM；管理員存取時 Hono 冷啟動 ~50ms，幾乎無感
- **Portal API**：低流量時段（深夜）自動停機，有請求時秒醒
- **效果**：無需搬平台即可降低實際計費時數，且體驗無損

### 5.6 結論

**不建議搬至 Render Free Plan。** 每月省 ~$7 的代價是冷啟動體驗崩壞、跨平台複雜度大增、以及多平台維運負擔。iClawAgent 的核心架構已綁定 Fly.io 的 6PN 內網和 Machines API，將少數服務搬出反而讓整體架構更脆弱。

---

## 6. 結論與決策

### 6.1 決策總覽

| 決策點 | 現行選擇 | 評估結果 | 決策 |
|--------|---------|---------|------|
| Portal Website 框架 | Next.js | 合理 — 首頁需 SSG（SEO），混合 SSG + CSR 是 Next.js 強項 | **維持 Next.js** |
| Backoffice Website 框架 | Next.js | 可商榷 — 純後台不需 SSG/SSR，React + Vite 足矣 | **維持 Next.js**（統一框架降低維護成本） |
| Website 部署位置 | Cloudflare Pages | 正確 — 免費 CDN、零運維、Preview Deployments | **維持 Cloudflare Pages** |
| API 框架 | Hono | 正確 — TypeScript-first、輕量冷啟動、auto_stop 友好、全棧統一 | **維持 Hono** |
| API 部署位置 | Fly.io | 正確 — 6PN 內網依賴、免費額度涵蓋多數服務 | **維持 Fly.io** |

### 6.2 未來可重新評估的時機

- **Backoffice Website 框架**：若未來團隊擴大且前後台開發完全分離，可考慮 Backoffice 獨立遷移至 React + Vite
- **API 部署位置**：若 Fly.io 費用隨 OpenClaw 實例數大幅增長（Phase 1+），可評估將 Portal API / Backoffice API 移至其他平台（但前提是 Render 或其他平台已解決冷啟動問題，例如付費方案）
