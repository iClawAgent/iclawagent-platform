# iClawAgent 各模組 Rust 遷移可行性分析

> 日期：2026-04-13  
> 分析範圍：iclawagent-app 下 9 個模組  
> 方法：深入審查每個模組的程式碼結構、依賴、技術棧，對照 Rust 生態系對應方案  

---

## 目錄

1. [總覽：各模組 TypeScript vs Rust 快速比較表](#1-總覽各模組-typescript-vs-rust-快速比較表)
2. [Rust 生態系對應方案速查](#2-rust-生態系對應方案速查)
3. [各模組深入分析](#3-各模組深入分析)
   - [3.1 portal-web（前端）](#31-portal-web前端)
   - [3.2 backoffice-web（前端）](#32-backoffice-web前端)
   - [3.3 portal-api（後端 API）](#33-portal-api後端-api)
   - [3.4 backoffice-api（後端 API）](#34-backoffice-api後端-api)
   - [3.5 gatekeeper（Telegram 入口閘道）](#35-gatekeepertelegram-入口閘道)
   - [3.6 orchestrator（生命週期管理）](#36-orchestrator生命週期管理)
   - [3.7 sidecar（Member 機器伴隨程序）](#37-sidecarmember-機器伴隨程序)
   - [3.8 shared（跨模組共用型別與常數）](#38-shared跨模組共用型別與常數)
   - [3.9 provisioner（Phase 0 CLI 工具）](#39-provisionerphase-0-cli-工具)
4. [綜合建議與遷移優先順序](#4-綜合建議與遷移優先順序)
5. [風險評估](#5-風險評估)
6. [結論](#6-結論)

---

## 1. 總覽：各模組 TypeScript vs Rust 快速比較表

| 模組 | 類型 | 規模 (TS 檔/LOC) | 框架 | Runtime | 部署 | Rust 對應框架 | 遷移建議 | 優先度 |
|------|------|------------------|------|---------|------|--------------|---------|--------|
| **portal-web** | 前端 SPA/SSR | 52 檔 / ~8,200 行 | Next.js 15 + React 19 | Node/Edge | Cloudflare Pages | Leptos / Dioxus | **不建議** | — |
| **backoffice-web** | 前端 SPA/SSR | 37 檔 / ~3,800 行 | Next.js 15 + React 19 | Node/Edge | Cloudflare Pages | Leptos / Dioxus | **不建議** | — |
| **portal-api** | 後端 API | ~35 檔 / ~4,000 行 | Hono 4 | Node | Fly.io | Axum + SQLx | **可考慮** | 中 |
| **backoffice-api** | 後端 API | 12 檔 / ~1,100 行 | Hono 4 | Node | Fly.io | Axum + SQLx | **可考慮** | 低 |
| **gatekeeper** | Telegram 閘道 | 19 檔 / ~2,570 行 | Hono 4 | Node | Fly.io | Axum + Teloxide | **最適合** | 高 |
| **orchestrator** | 生命週期控制 | 27 檔 / ~6,000 行 | Hono 4 + WS | Node | Fly.io | Axum + Tokio WS | **可考慮** | 中 |
| **sidecar** | 伴隨程序/代理 | 16 檔 / ~2,440 行 | Hono 4 | Bun | Docker (Fly/Zeabur) | Axum + Tokio | **最適合** | 高 |
| **shared** | 型別庫 | 3 檔 / ~1,275 行 | 純 TS | — | 編譯期 | Rust crate (serde) | **隨後端遷移** | — |
| **provisioner** | CLI (已棄用) | 5 檔 / ~605 行 | 純 Node CLI | Node | 本地 | clap + reqwest | **不建議** | — |

### 圖例
- **最適合**：Rust 帶來顯著效能/安全優勢，生態系成熟度足夠
- **可考慮**：技術可行但 ROI 需評估
- **不建議**：目前 TypeScript 生態系優勢明顯或遷移成本過高

---

## 2. Rust 生態系對應方案速查

| TypeScript 技術 | 用途 | Rust 對應方案 | 成熟度 | 說明 |
|----------------|------|--------------|--------|------|
| **Hono** | Web 框架 | **Axum** (tokio-rs) | ★★★★★ | Tower 生態系、型別安全的 extractor/middleware、效能優異 |
| **Hono** | Web 框架 | **Actix-web** | ★★★★★ | 成熟穩定、Benchmark 常勝 |
| **@supabase/supabase-js** | DB + Auth | **supabase-rs** (社群) / **SQLx** (直連 PG) | ★★★☆☆ / ★★★★★ | 社群 Supabase SDK 尚非官方；SQLx 原生 PG 非常成熟 |
| **@upstash/redis** | Redis (HTTP) | **redis-rs** / **deadpool-redis** | ★★★★★ | 原生 TCP 連線效能更好；或 reqwest 呼叫 Upstash REST |
| **ws** | WebSocket | **tokio-tungstenite** | ★★★★★ | Tokio 生態原生 WS 支援 |
| **Next.js + React** | 前端 SSR/SPA | **Leptos** / **Dioxus** | ★★★☆☆ | 快速成長但元件生態系遠不及 React |
| **Tailwind CSS** | CSS 框架 | **Tailwind CSS** (WASM 中可用) | ★★★★☆ | Leptos/Dioxus 皆可搭配 Tailwind |
| **shadcn/ui + Radix** | UI 元件庫 | 無直接對應 | ★☆☆☆☆ | 需自行實作或使用少量社群元件 |
| **node-telegram-bot-api** | Telegram Bot | **Teloxide** | ★★★★★ | 功能完整、型別安全、活躍維護 |
| **fetch** | HTTP 客戶端 | **reqwest** | ★★★★★ | async/blocking 雙模式、功能齊全 |
| **tsx** | TS 直接執行 | **cargo run** | ★★★★★ | Cargo 原生 |
| **Bun** | JS Runtime | 無需對應 | — | Rust 直接編譯為原生二進制 |
| **Zod** | Schema 驗證 | **serde** + **validator** | ★★★★★ | 編譯期型別檢查 + 執行期驗證 |
| **crypto (Node)** | 加解密 | **ring** / **rust-crypto** | ★★★★★ | 成熟安全 |
| **Vitest** | 測試框架 | **cargo test** + **mockall** | ★★★★★ | 內建測試框架、mock 生態成熟 |
| **Cloudflare Workers** | Edge Runtime | **workers-rs** | ★★★★☆ | 官方 Rust SDK，WASM 編譯 |

---

## 3. 各模組深入分析

### 3.1 portal-web（前端）

**現況**
- Next.js 15 App Router + React 19 + Tailwind CSS v4 + shadcn/ui
- Supabase Auth（Google OAuth）、ClawHub 整合
- 部署於 Cloudflare Pages（@cloudflare/next-on-pages）
- ~52 檔、~8,200 行 TypeScript/TSX

**Rust 替代方案**
- **Leptos**：full-stack SSR + CSR，類似 Next.js 概念，編譯至 WASM
- **Dioxus**：React-like API，跨平台（Web/Desktop/Mobile）
- **Yew**：較早期的 Rust WASM 前端框架

**TypeScript vs Rust 比較**

| 面向 | TypeScript (Next.js) | Rust (Leptos/Dioxus) |
|------|---------------------|---------------------|
| 元件生態系 | ★★★★★ shadcn/ui、Radix、數千套 npm 元件 | ★★☆☆☆ 元件庫極少 |
| 開發速度 | ★★★★★ HMR 毫秒級熱重載 | ★★☆☆☆ WASM 編譯較慢 |
| SSR 支援 | ★★★★★ 原生 App Router | ★★★☆☆ Leptos SSR 可用但部署受限 |
| Cloudflare Pages | ★★★★★ 官方 adapter | ★★☆☆☆ workers-rs 可行但非主流 |
| 型別安全 | ★★★★☆ TypeScript 足夠 | ★★★★★ 編譯期保證 |
| 團隊學習成本 | ★★★★★ 前端工程師熟悉 | ★★☆☆☆ 需學 Rust + WASM 除錯 |
| WASM Bundle 大小 | N/A (JS) | ★★★☆☆ 初始載入較大 |

**建議：不建議遷移**

> **理由**：前端開發的核心競爭力在於**元件生態系**和**開發迭代速度**。Next.js + React 的 shadcn/ui、Radix、Tailwind 生態系遠超過任何 Rust 前端框架。Leptos 和 Dioxus 雖然技術上可行，但：
> 1. UI 元件庫幾乎需要從零開始建構
> 2. WASM 編譯速度影響開發體驗（HMR 對比秒級重編譯）
> 3. Cloudflare Pages 部署路徑不成熟
> 4. 招募前端 Rust 工程師極度困難
> 5. Supabase Auth SSR 整合缺乏官方 Rust 支援

---

### 3.2 backoffice-web（前端）

**現況**
- 與 portal-web 相同技術棧：Next.js 15 + React 19 + Tailwind + shadcn/ui
- ~37 檔、~3,800 行
- 管理介面：Members、Instances、Bots、Analytics

**建議：不建議遷移**（理由同 portal-web）

> 額外考量：backoffice 為內部管理工具，使用者量少且非效能敏感。TypeScript 的快速迭代能力更為重要。

---

### 3.3 portal-api（後端 API）

**現況**
- Hono 4 + @hono/node-server + Supabase + Upstash Redis
- ~35 檔、~4,000 行
- 功能：Member 認證、Config 管理、Instance 生命週期代理、Telegram 綁定、Skills/Workspace CRUD
- 主要作為 Orchestrator 的前端代理層
- 部署於 Fly.io

**Rust 替代方案**
- **Axum** + **SQLx**（直連 PG） + **redis-rs** + **reqwest**（呼叫 Orchestrator）

**TypeScript vs Rust 比較**

| 面向 | TypeScript (Hono) | Rust (Axum) |
|------|------------------|-------------|
| 請求延遲 | ★★★★☆ ~5-20ms 處理時間 | ★★★★★ ~1-5ms 處理時間 |
| 記憶體用量 | ★★★☆☆ Node ~50-100MB 基礎 | ★★★★★ ~5-15MB 基礎 |
| 型別安全 | ★★★★☆ 執行期可能 null/undefined | ★★★★★ 編譯期完全保證 |
| Supabase 整合 | ★★★★★ 官方 SDK，Auth+DB 一體 | ★★★☆☆ 社群 SDK 或 SQLx 直連 |
| 開發速度 | ★★★★★ tsx watch 即改即測 | ★★★☆☆ 編譯等待 |
| 部署大小 | ★★★☆☆ Node + 依賴 ~100MB+ | ★★★★★ 單一二進制 ~10-20MB |
| Fly.io 冷啟動 | ★★★☆☆ Node 需要 ~500ms-1s | ★★★★★ ~50-100ms |

**建議：可考慮，但非優先**

> **理由**：portal-api 大部分是代理邏輯（轉發到 Orchestrator），業務邏輯集中在會員管理。Rust 帶來的效能優勢在此場景不是瓶頸（latency 主要來自 Supabase 和 Orchestrator 呼叫）。但若需要減少 Fly.io 資源用量（記憶體），Rust 有明顯優勢。
> 
> **主要障礙**：Supabase Auth JWT 驗證在 Rust 中需自行實作（社群 SDK 不成熟）。

---

### 3.4 backoffice-api（後端 API）

**現況**
- Hono 4 + Supabase + Upstash Redis
- 12 檔、~1,100 行（最小的後端服務）
- 純 CRUD + Orchestrator 代理

**建議：可考慮，但優先度最低**

> **理由**：程式碼量極小（~1,100 行），遷移 ROI 低。且為內部管理 API，流量極低，效能優化無意義。若整體架構決定往 Rust 走，可作為**練手專案**先行遷移。

---

### 3.5 gatekeeper（Telegram 入口閘道）

**現況**
- Hono 4 + Node + Supabase + Upstash Redis + 原生 Telegram Bot API
- 19 檔、~2,570 行
- 功能：Webhook 接收、路由解析、配額檢查（Redis Lua）、Deep Link 處理、Reply Proxy、Webhook Guard
- 高頻呼叫：每則 Telegram 訊息都經過此服務
- 安全關鍵：webhook secret 驗證、timing-safe compare、rate limiting
- 部署於 Fly.io

**Rust 替代方案**
- **Axum** + **Teloxide**（Telegram 型別 + Bot API） + **redis-rs** + **reqwest**

**TypeScript vs Rust 比較**

| 面向 | TypeScript (Hono) | Rust (Axum + Teloxide) |
|------|------------------|----------------------|
| 請求延遲 | ★★★★☆ 每訊息 10-30ms | ★★★★★ 每訊息 1-5ms |
| 記憶體 | ★★★☆☆ ~50MB+ 基礎 | ★★★★★ ~5MB 基礎 |
| 吞吐量 | ★★★★☆ 數千 req/s | ★★★★★ 數萬 req/s |
| Telegram 型別 | ★★★☆☆ 手動 JSON 解析 | ★★★★★ Teloxide 完整型別定義 |
| 加密安全 | ★★★★☆ Node crypto | ★★★★★ ring/constant_time |
| Redis Lua | ★★★★☆ Upstash HTTP REST | ★★★★★ redis-rs 原生 TCP |
| 冷啟動 | ★★★☆☆ Node ~500ms | ★★★★★ ~50ms |
| Webhook Guard | ★★★★☆ setInterval | ★★★★★ tokio::interval |
| 併發安全 | ★★★☆☆ 單執行緒事件迴圈 | ★★★★★ Send+Sync 編譯期保證 |

**建議：最適合遷移至 Rust**

> **理由**：
> 1. **效能關鍵路徑**：每個 Telegram 訊息的第一站，延遲直接影響使用者體驗
> 2. **高頻呼叫**：所有 Member 的訊息都匯聚於此，吞吐量需求最高
> 3. **安全敏感**：webhook secret 驗證、rate limiting、quota Lua scripts — Rust 的記憶體安全和 constant-time 比較提供更強保障
> 4. **Teloxide 生態成熟**：Rust 的 Telegram Bot 框架 Teloxide 功能完整（Benchmark Score 92.05），提供完整型別定義，比目前手動 fetch Telegram API 更安全
> 5. **Fly.io 資源節省**：記憶體從 ~50MB 降至 ~5MB，可用更小的 VM
> 6. **冷啟動優化**：auto_stop/auto_start 場景下 Rust 的 ~50ms 啟動遠優於 Node 的 ~500ms
> 7. **業務邏輯清晰**：無複雜 Supabase Auth 整合（用 service-role key 直連），遷移複雜度可控
>
> **遷移挑戰**：
> - Supabase 查詢需改用 SQLx 直連 PG 或封裝 REST
> - Upstash Redis HTTP REST 需改為 redis-rs TCP 或自行封裝 HTTP
> - 現有 Lua scripts 需移植（Redis Lua 本身語言無關，腳本可複用）

---

### 3.6 orchestrator（生命週期管理）

**現況**
- Hono 4 + Node + Supabase + Upstash Redis + WebSocket（ws 套件）+ Fly Machines API + Zeabur GraphQL
- 27 檔、~6,000 行（最大的後端服務）
- 功能：Instance 佈建/銷毀/升級、Health Monitor（60s 輪詢 + WS RPC）、Onboarding Cleanup（1hr 排程）、Sidecar 控制
- 背景任務：Health Monitor + Onboarding Cleanup
- 部署於 Fly.io（內部服務，僅 6PN 存取）

**Rust 替代方案**
- **Axum** + **tokio** (async runtime + timers) + **tokio-tungstenite** (WS) + **reqwest** (Fly/Zeabur API) + **SQLx** (PG)

**TypeScript vs Rust 比較**

| 面向 | TypeScript (Hono + ws) | Rust (Axum + Tokio) |
|------|----------------------|---------------------|
| 背景任務 | ★★★☆☆ setInterval + fire-and-forget | ★★★★★ tokio::spawn + 結構化併發 |
| WS 健康檢查 | ★★★★☆ ws 套件 | ★★★★★ tokio-tungstenite |
| 記憶體（長時運行） | ★★★☆☆ GC 壓力隨時間增長 | ★★★★★ 零 GC、記憶體穩定 |
| 併發 Instance 管理 | ★★★☆☆ Promise.all | ★★★★★ tokio::JoinSet |
| Fly Machines API | ★★★★☆ fetch | ★★★★★ reqwest |
| Zeabur GraphQL | ★★★★☆ fetch | ★★★★☆ reqwest + graphql_client |
| 可靠性 | ★★★★☆ | ★★★★★ 無 null/undefined 意外 |
| 程式碼量 | ★★★★★ ~6k LoC | ★★★☆☆ 預估 ~9-12k LoC（Rust 較冗長） |
| 開發速度 | ★★★★★ | ★★★☆☆ |

**建議：可考慮，中等優先**

> **理由**：Orchestrator 是系統核心，長時間運行且管理大量 Instance 的生命週期。Rust 的結構化併發（tokio::spawn + JoinSet）、零 GC、穩定記憶體表現在此場景有明確優勢。但：
> 1. 程式碼量最大（~6k LoC），遷移工期最長
> 2. Fly Machines API + Zeabur GraphQL 整合需大量 reqwest 封裝
> 3. 佈建邏輯複雜（Rollback Stack、多步驟 provision），遷移風險較高
> 4. 作為內部服務不直接面對使用者，延遲非首要瓶頸
>
> **建議路徑**：先遷移 gatekeeper/sidecar 驗證 Rust 架構，再評估 orchestrator。

---

### 3.7 sidecar（Member 機器伴隨程序）

**現況**
- Hono 4 + **Bun** runtime + Upstash Redis
- 16 檔、~2,440 行
- 功能：LLM Reverse Proxy（配額 + key 注入）、Admin API（config/quota/key rotation/skills/workspace）、Gateway RPC（execFile openclaw CLI）、Webhook Relay
- 運行在每個 Member 的 Docker 容器內
- 每個 Member 一個 Instance，規模 = Member 數

**Rust 替代方案**
- **Axum** + **tokio** + **reqwest** + **redis-rs**（或 Upstash HTTP）

**TypeScript vs Rust 比較**

| 面向 | TypeScript (Hono/Bun) | Rust (Axum/Tokio) |
|------|----------------------|-------------------|
| 記憶體佔用 | ★★★☆☆ Bun ~30-50MB per instance | ★★★★★ ~3-8MB per instance |
| 啟動速度 | ★★★★☆ Bun ~100-200ms | ★★★★★ ~10-50ms |
| LLM Proxy 延遲 | ★★★★☆ | ★★★★★ 更低 overhead |
| 二進制大小 | ★★★☆☆ Bun runtime + deps | ★★★★★ 單一靜態二進制 ~10MB |
| Docker Image | ★★★☆☆ oven/bun:1-slim ~150MB | ★★★★★ scratch/distroless ~15MB |
| 資源乘數效應 | ★★★☆☆ N 個 Member × 30-50MB | ★★★★★ N 個 Member × 3-8MB |
| execFile 呼叫 | ★★★★★ Node child_process | ★★★★☆ std::process::Command |
| 檔案系統操作 | ★★★★★ fs/promises | ★★★★★ tokio::fs |

**建議：最適合遷移至 Rust**

> **理由**：
> 1. **資源乘數效應**：sidecar 運行在**每個 Member 的容器**內。若有 100 個 Member，記憶體差異 = 100 × (40MB - 5MB) = **3.5 GB 節省**。這是最直接的成本節省。
> 2. **Docker Image 瘦身**：從 ~150MB (Bun) 到 ~15MB (distroless)，加速拉取和部署
> 3. **LLM Proxy 效能**：作為 LLM API 的反向代理，每個 token 串流都經過 sidecar，低 overhead 直接影響對話回應速度
> 4. **啟動速度**：Member Instance 冷啟動時 sidecar 需要最快就緒
> 5. **功能相對單純**：主要是 HTTP 代理 + 檔案操作 + Redis 配額，無複雜 ORM 或第三方 SDK 依賴
> 6. **無 Supabase SDK 依賴**：sidecar 不直接使用 Supabase，降低遷移複雜度
>
> **遷移挑戰**：
> - `execFile` 呼叫 `openclaw` CLI 需改為 `std::process::Command`（直接對應）
> - Gateway WS RPC 需用 `tokio-tungstenite`
> - Codex OAuth token 刷新邏輯需移植
> - 需確認 Rust 二進制能在 OpenClaw 的 Docker Image 中正常運行

---

### 3.8 shared（跨模組共用型別與常數）

**現況**
- 純 TypeScript（無 runtime 依賴）
- 3 檔、~1,275 行
- 內容：Supabase Database 型別、API DTO、Redis 合約型別、常數、URL Builder、Env Helper

**Rust 替代方案**
- Cargo workspace 中的 shared crate
- `serde` + `serde_json` 做 JSON 序列化
- 以 Rust `struct` + `enum` 定義所有型別

**建議：隨後端模組遷移**

> shared 不需要獨立遷移。當有任何後端模組遷移至 Rust 時，會自然產生對應的 Rust shared crate。初期可維持 TypeScript 和 Rust 雙版本（TypeScript 服務於前端和未遷移的後端，Rust crate 服務於已遷移的後端）。
>
> **重要考量**：shared 中的 `Database` interface（Supabase 型別）在 Rust 中需改為 SQLx 的型別映射，這是一個大的架構決策點。

---

### 3.9 provisioner（Phase 0 CLI 工具）

**現況**
- 純 Node CLI、5 檔、~605 行
- **已被 Orchestrator 取代**，僅作為 legacy 備用

**建議：不建議遷移**

> 已棄用的模組不值得投入遷移成本。若需要 Rust CLI 工具，直接在新的 Rust workspace 中實作即可（使用 `clap` + `reqwest`），但目前無此需求。

---

## 4. 綜合建議與遷移優先順序

### 分級建議

#### 第一梯隊：建議遷移（效益明確）

| 模組 | 關鍵驅動力 | 預估工期 | 預估效益 |
|------|-----------|---------|---------|
| **sidecar** | 記憶體乘數效應、Docker Image 瘦身、LLM Proxy 效能 | 3-4 週 | 每 100 Member 省 ~3.5GB RAM + Image 縮小 90% |
| **gatekeeper** | 延遲敏感、高吞吐、安全關鍵、Teloxide 生態 | 4-5 週 | 每訊息延遲降 60-80%、冷啟動降 90% |

#### 第二梯隊：可考慮（需評估 ROI）

| 模組 | 關鍵考量 | 時機 |
|------|---------|------|
| **orchestrator** | 長時運行穩定性、結構化併發 | 等第一梯隊穩定後 |
| **portal-api** | 冷啟動改善、記憶體節省 | 等 shared crate 成熟後 |
| **backoffice-api** | 程式碼量小，適合練手 | 可作為 Rust 學習專案 |

#### 第三梯隊：不建議遷移

| 模組 | 理由 |
|------|------|
| **portal-web** | React/Next.js 生態系無可替代 |
| **backoffice-web** | 同上 + 內部工具低優先 |
| **provisioner** | 已棄用 |
| **shared** | 被動跟隨，非獨立決策 |

### 建議遷移路徑

```
Phase 1: shared (Rust crate) + sidecar → Rust
  ├── 建立 Cargo workspace
  ├── 定義 shared types (serde structs)
  ├── 實作 sidecar（影響範圍最小、效益最大）
  └── 驗證 Rust 二進制在 Docker/Fly.io 運行

Phase 2: gatekeeper → Rust
  ├── 整合 Teloxide 型別（取代手動 JSON 解析）
  ├── 移植 Redis Lua scripts
  ├── 驗證 webhook secret / rate limiting
  └── 壓力測試

Phase 3 (可選): orchestrator → Rust
  ├── 移植 Fly Machines API 客戶端
  ├── 移植 Health Monitor + Cleanup scheduler
  └── 移植佈建邏輯 + Rollback Stack

前端（portal-web / backoffice-web）：維持 TypeScript/Next.js
```

---

## 5. 風險評估

### 技術風險

| 風險 | 影響 | 緩解措施 |
|------|------|---------|
| Supabase Rust SDK 不成熟 | 需自行封裝或改用 SQLx 直連 | 優先遷移不依賴 Supabase SDK 的模組（sidecar）|
| 團隊 Rust 學習曲線 | 開發速度暫時下降 | 從小模組開始、建立模板和最佳實踐 |
| Rust 編譯時間影響 CI/CD | 部署速度可能變慢 | 使用 cargo-chef + Docker 層快取 + sccache |
| 跨語言型別同步 | shared 需維護 TS + Rust 雙版本 | 考慮 protobuf/JSON Schema 做 single source of truth |
| 除錯難度提升 | Rust 錯誤處理不同於 TS | 建立統一的 error 型別和 logging 標準 |

### 組織風險

| 風險 | 影響 | 緩解措施 |
|------|------|---------|
| 招募 Rust 工程師困難 | 人力瓶頸 | 內部培訓 + 僅關鍵路徑用 Rust |
| 維護雙語言程式碼庫 | 認知負擔增加 | 清晰的服務邊界，避免混合 |
| 回滾成本 | 遷移失敗需退回 TS | 保持 TS 版本可部署至穩定為止 |

---

## 6. 結論

### 核心建議

1. **前端維持 TypeScript/Next.js** — React 生態系的優勢無可撼動，Rust 前端框架目前尚未成熟到可用於生產
2. **sidecar 和 gatekeeper 最適合 Rust 遷移** — 明確的效能/資源效益、可控的遷移複雜度
3. **採取漸進式遷移策略** — 從 sidecar 開始，單一模組驗證後再擴展
4. **不追求全面 Rust 化** — 混合語言架構（前端 TS + 關鍵後端 Rust）是最務實的方案

### 量化預期效益

| 指標 | 現況 (全 TypeScript) | 遷移後 (sidecar + gatekeeper) |
|------|---------------------|------------------------------|
| sidecar 記憶體 / instance | ~40 MB | ~5 MB (**-87.5%**) |
| gatekeeper 記憶體 | ~60 MB | ~8 MB (**-87%**) |
| 100 Member 總記憶體節省 | — | **~3.5 GB** |
| gatekeeper 每訊息延遲 | ~15-25ms | ~2-5ms (**-80%**) |
| 冷啟動時間 | ~500ms-1s | ~50-100ms (**-90%**) |
| sidecar Docker Image | ~150 MB | ~15 MB (**-90%**) |

> **最終判斷**：Rust 遷移不是 "all or nothing" 的決策。建議從 **sidecar**（效益最大、風險最小）開始，驗證技術可行性和團隊能力後，再推進 **gatekeeper**。前端和低流量後端服務維持 TypeScript 是最務實的選擇。
