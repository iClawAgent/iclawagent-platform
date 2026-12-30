# 05 node-agent 設計草案 🔵

> **Snapshot notice (2026-12):** This project is paused and no backend environment is currently running. The Zeabur deployment described here has been shut down. Hostnames, IDs and accounts have been replaced with example values.

> 最後更新：2026-10-27 ・ 狀態：**設計草案，尚未實作**（Phase 1 PoC 會驗證）
> 相關：[04 會員 runtime 與節點](./04-runtime-nodes.md)、[06 網路與安全](./06-network-and-security.md)、`packages/orchestrator/src/providers/types.ts`

---

## 1. 為什麼需要 node-agent

- 自管節點上，orchestrator 需要能建立、啟停、銷毀會員容器，並轉發請求到會員 sidecar。
- **不能直接對外開 Docker Engine API。** Docker API 等同 root 權限，而且沒有細緻的授權控制。
- node-agent 是每台節點上的小型 HTTP 服務，底層用 Docker Engine API（本機 socket），對外只提供**窄 API**。
- 它也是讓 orchestrator **不依賴任何託管平台 API** 的關鍵。節點可以在 OVH、Hetzner 或任何 VPS 之間替換，程式碼不用改。

---

## 2. 部署與網路

| 項目 | 設計 |
|---|---|
| 部署位置 | 每台 runtime 節點一個（systemd 服務，或帶 Docker socket 的容器） |
| 監聽位址 | **只監聽 WireGuard 介面**（例如 `10.8.0.2:7070`，port 暫定），不綁 `0.0.0.0` |
| 誰能連 | 只有 orchestrator（WireGuard hub `10.8.0.1`）。會員容器的出站規則會擋掉 node-agent port |
| 身分 | 屬於節點上的受信任元件，持有 Docker socket，所以本身必須最小化並受到稽核 |

> Telegram 訊息**不經過 node-agent**，改由同一台節點上獨立的 `tg-ingress` 接收（D14，見 [§9](#9-telegram-入口tg-ingress)）。node-agent 維持只監聽 `wg0`，不面對 Cloudflare。

---

## 3. API 草案

| Method | Path | 用途 | 對應 `IProvisioner` |
|---|---|---|---|
| `POST` | `/v1/instances` | 建立容器。輸入：instanceId、imageRef、env、memoryMb、cpus、volumeSizeGb | `provision()` |
| `GET` | `/v1/instances/:id` | 查詢狀態（running / stopped / exited、health） | `getStatus()`；`waitForReady()` 由 orchestrator 輪詢 |
| `POST` | `/v1/instances/:id/start` | 啟動 | `start()` |
| `POST` | `/v1/instances/:id/stop` | 停止 | `stop()` |
| `DELETE` | `/v1/instances/:id` | 銷毀容器（可選擇保留或刪除 volume） | `destroy()` |
| `POST` | `/v1/instances/:id/image` | 換 image 並重建容器，volume 保留 | `updateImage()` |
| `POST` | `/v1/instances/:id/exec` | 執行指令（`command[]`、`stdin`、`timeout`）。**只在過渡期使用，目標是移除** | `exec()` |
| `ANY` | `/v1/instances/:id/sidecar/*` | 反向代理到該容器的 sidecar `:8080`，用於 admin API、`/health`（Telegram 訊息不走這裡，見 [§9](#9-telegram-入口tg-ingress)） | 取代 exec + curl |
| `GET` | `/v1/node/capacity` | 回報節點容量：總記憶體、已用 slot、剩餘 slot | 給 `server-placement.ts` 選節點用 |
| `GET` | `/healthz` | node-agent 自身的健康狀態 | — |

---

## 4. 認證

| 層 | 機制 |
|---|---|
| 網路層 | WireGuard。不是 hub 的 peer 就連不上 |
| 應用層 | **HMAC-SHA256 簽章**：用 method + path + body hash + timestamp + nonce 簽章，放在 header。node-agent 驗證簽章、拒絕超過 ±60 秒的時間差，並拒絕重複的 nonce（防重放） |
| 金鑰 | 每台節點一把（`NODE_AGENT_HMAC_KEYS`）。orchestrator 保存全部，節點只保存自己那把；可以逐台輪替 |
| sidecar | 轉發到 sidecar 的請求仍要帶 per-instance 的 `X-Admin-Token`（沿用現行 `sidecar-key` 機制）。node-agent 不產生、也不保存這個 token |

---

## 5. 伺服器端強制的安全約束

node-agent **不信任呼叫方的參數**，以下規則一律在伺服器端強制套用：

1. **Image allowlist：** 只允許 `ghcr.io/iclawagent/iclaw-openclaw:*`。
2. **Runtime：** 一律使用 `runsc`（gVisor），不接受覆寫。
3. **資源：** `memoryMb`、`cpus` 有上下限，超出就拒絕；固定套用 `--pids-limit`。
4. **權限：** 一律 `--cap-drop=ALL`、`no-new-privileges`，不開 privileged、不掛 host 路徑（volume 除外）、不使用 host network。
5. **網路：** 容器接到該會員專屬的 bridge network（或關閉 ICC），並套用出站封鎖規則（見 [04 §4](./04-runtime-nodes.md#4-容器安全基線-上線前必做)）。
6. **exec 限制：** 只允許事先列入 allowlist 的指令樣式，並記錄完整稽核紀錄。過渡期結束後整個端點關閉。
7. **稽核與限流：** 每個請求都記錄 audit log（時間、instanceId、動作、結果），並做基本的 rate limit。

---

## 6. 節點上的狀態與命名

| 項目 | 慣例（暫定） |
|---|---|
| 容器名稱 | `iclaw-<instanceId>` |
| Volume | Docker named volume `iclaw-vol-<instanceId>`，掛到 `/root/.openclaw` |
| Label | `iclaw.instance-id`、`iclaw.member-id`、`iclaw.image-tag` |
| 真實來源 | 實例清單以 Supabase `instances` 表為準。node-agent 只回報節點上的實際狀態，由 orchestrator 負責兩邊的對帳（避免 DB 和節點不一致，參考 INC-2026-05-28 的教訓） |

---

## 7. 與 orchestrator 的整合

1. **新增 `DockerProvisioner`**（provider 名稱暫定 `selfhost`），實作 `IProvisioner`，底層呼叫 node-agent。
2. **`InfraProvider`** 新增 `"selfhost"`；`ZEABUR_SERVER_POOL` 改成 `NODE_POOL`。
3. **DB 欄位泛化：** `zeabur_service_id` / `fly_*` 改成 `resource_id`，並新增 `node_id`。migration 必須可重複執行。
4. **`server-placement.ts`：** 改成用 `/v1/node/capacity` 選節點，優先選剩餘 slot 多、且屬於目前比重較低的供應商的節點。

---

## 8. exec 呼叫點的遷移

orchestrator 目前有 17 個 `provisioner.exec()` 呼叫點（2026-10-21 盤點），分成兩類：

### A. 透過 exec 在容器內 curl sidecar：改走 `/v1/instances/:id/sidecar/*`

| 位置 | 用途 |
|---|---|
| `routes/instances.ts` `relaySidecarAdminActionViaToken` | sidecar admin 動作 |
| `routes/instances.ts` `callSidecarApi` | 一般 sidecar API |
| `routes/instances.ts` `POST /instances/:id/skills/bird/setup` | bird skill 設定（含密鑰，目前寫暫存檔再 curl） |
| `routes/instances.ts` `relayGogSecretAction` / `relayGogNonSecretAction` | gog skill |
| `routes/instances.ts` `GET /instances/:id/codex-oauth/status` | Codex OAuth 狀態 |
| `routes/instances.ts` `POST /instances/:id/telegram-webhook` | **Telegram relay**（Zeabur 單 port 限制下的 workaround）。**例外：不改走 `sidecar/*`**，自管節點的會員改由 gatekeeper 直連 `tg-ingress`（D14，見 [§9](#9-telegram-入口tg-ingress)）；這個路由只留給還在 Zeabur 的會員，Phase 2 結束後刪除 |
| `services/health.ts`（`curl localhost:8080/health`） | 健康檢查 |
| `services/sidecar-key.ts`（3 處） | keyring 狀態 / seed / rotate（含密鑰） |
| `services/provision.ts` `sidecarExec` | 佈建時的 sidecar 呼叫 |

> 這一類改成 HTTP 反向代理後，密鑰走 HTTP body（經 WireGuard 加密），**不再經過 shell、暫存檔或 argv**。這是安全上的改善。`clients/sidecar.ts` 本來就是 Fly 6PN 時期的 HTTP 直連實作，可以沿用。

### B. 真的要在容器內執行指令：移進 image 或 sidecar

| 位置 | 用途 | 建議替代方式 |
|---|---|---|
| `services/provision.ts` `completeProvision` | 建立 OAuth credentials 目錄 | 放進 image entrypoint |
| `services/provision.ts`（`openclaw onboard`，timeout 120 秒） | 首次 onboard | 放進 entrypoint 的首次啟動流程，或新增 sidecar admin 端點 |
| `services/lifecycle.ts` `syncPendingCodexTokens` | 同步 Codex token（shell script） | 新增 sidecar admin 端點 |
| `services/health.ts` `probeGatewayRunning` | 確認 gateway process 是否存活 | 由 sidecar `/health` 回報 gateway 狀態 |

B 類全部移除後，就可以關閉 node-agent 的 `/exec` 端點。

---

## 9. Telegram 入口（tg-ingress）

> 決策：D14（2026-10-27）。Telegram 訊息不經過 orchestrator，由 gatekeeper 經節點自己的 Cloudflare Tunnel 直送。

### 9.1 為什麼不經 orchestrator

- **orchestrator 在這條路上幾乎沒做事。** 現行 `POST /instances/:id/telegram-webhook`（`routes/instances.ts`）只查一次 `status === "running"`，再用 exec 執行 curl。webhook secret、配額、rate limit、路由解析都已經在 gatekeeper 完成，`getActiveInstance` 也已經依狀態過濾實例。
- **原本就打算直連。** 這條 relay 是因應 Zeabur 單 port 限制的權宜做法（INC-2026-04-11、程式碼裡的 `TODO(Zeabur Migration)`）。Fly 時期 gatekeeper 本來就直接 POST 到 sidecar `/telegram-webhook`。
- **可用性。** 控制主機是沒有 SLA 的 Oracle 免費主機（[03 §5.3](./03-orchestrator.md#53-風險與緩解) 回收風險「高」）。經過 orchestrator 的話，控制主機一停，所有會員的 Telegram 就跟著斷；直連後，控制主機停擺只影響管理操作。
- **為什麼不讓 Workers 直接進 WireGuard：** Workers 不能加入 WireGuard（[06 §4](./06-network-and-security.md#4-wireguard)），所以要靠節點主動往外連的 Tunnel。

### 9.2 路徑

```
Telegram ─▶ gatekeeper（Workers）
          ─▶ Cloudflare Access（Service Auth only）
          ─▶ tg-<node>.example.com ─ Tunnel（節點上的 cloudflared 主動往外連）
          ─▶ tg-ingress（127.0.0.1，只接受一條路由）
          ─▶ 會員 sidecar :8080/telegram-webhook ─▶ OpenClaw :8787
OpenClaw ─▶ api.telegram.org（回覆，不變）
```

### 9.3 設計（暫定）

| 項目 | 設計 |
|---|---|
| 部署 | 每台節點一個 `tg-ingress`（建議用 host 上的 systemd 程序）＋一個 `cloudflared`。**不是** node-agent 的一部分，也**不掛 Docker socket**。不建議包成容器：每位會員各有一個 bridge network（[04 §4](./04-runtime-nodes.md#4-容器安全基線-上線前必做)），容器版的 tg-ingress 得加入所有會員的網路才連得到；host 程序則本來就連得到各 bridge 上的容器 IP |
| 監聽 | 只綁 `127.0.0.1`，只有 cloudflared 連得到。容器的 `127.0.0.1` 是容器自己的，碰不到 |
| 唯一路由 | `POST /i/:instanceId/telegram-webhook`。其他 method、路徑一律 404 |
| 轉發目標 | 依 instanceId 找到該會員容器的 IP，轉到容器的 `:8080/telegram-webhook`（sidecar 再轉到 `127.0.0.1:8787`）。**只轉這一個固定路徑** |
| instanceId → 容器 IP | 由 node-agent 在建立、啟動、銷毀容器時寫入一份唯讀對照表，tg-ingress 只讀這份表（做法待定，見 §10） |
| 網域 | `tg-<node>.example.com`（名稱暫定）。用**第一層**子網域，才在 Cloudflare Universal SSL（`*.example.com`）的涵蓋範圍內；`*.nodes.example.com` 這種第二層要另外付費買憑證 |
| 路由資料 | `instances.internal_endpoint` 存 `https://tg-<node>.example.com/i/<instanceId>`；gatekeeper 現有的 `ensureTelegramWebhookUrl` 會補上 `/telegram-webhook`。目前讀這個欄位的只有 gatekeeper（`routing.ts`、`deep-link.ts`）和 orchestrator `bot-binding.ts`；`bot-binding.ts` 會**優先用 `public_endpoint`**，所以 `selfhost` 實例的 `public_endpoint` 要留空 |
| 限制 | body 大小上限、基本 rate limit、每個請求記 audit log（時間、instanceId、狀態碼） |

### 9.4 認證（三層）

| 層 | 機制 |
|---|---|
| Cloudflare 邊緣 | Access 應用程式掛所有節點的 `tg-` 網域，政策是 **Service Auth only**，只允許 gatekeeper 的 service token |
| 節點 | cloudflared 的 `originRequest.access` 驗證 `Cf-Access-Jwt-Assertion`（或由 tg-ingress 自己驗證），防止 Tunnel 設定錯誤時被繞過 |
| 會員實例 | OpenClaw 驗證 per-instance 的 `X-Telegram-Bot-Api-Secret-Token`（`hooks_token`），和現行相同 |

**為什麼不算新增攻擊面：** gatekeeper 本來就持有每位會員的 `hooks_token`。就算 Access token 外洩，攻擊者還是要有該會員的 `hooks_token` 才偽造得了訊息；而 tg-ingress 只轉 `/telegram-webhook`，碰不到 sidecar 的其他路徑。

### 9.5 必守的約束

1. **sidecar `:8080` 絕對不能整個對外。** 在 `iclaw-openclaw-proxy` 裡：
   - `/v1/*`（LLM proxy，持有真的 LLM 金鑰）**不驗證呼叫方**，只檢查配額（`routes/proxy.ts`）。
   - `/internal/*` 不經 adminAuth，靠 token exchange 自行驗證，不是為公開網路設計的。
   - 其餘路徑一律轉給 `8787`。

   整個開出去，等於讓任何通過 Access 的人都能用會員的 LLM 金鑰。
2. **node-agent 的管理 API 不面對 Cloudflare。** 就算有 Access 擋著，也只透過 WireGuard 讓 orchestrator 呼叫。
3. **換節點要刷新路由。** 會員從 R2 還原到其他節點時（[04 §5](./04-runtime-nodes.md#5-備份遷移與-dr)），orchestrator 要更新 `internal_endpoint`，並改寫或刪除 Redis 的路由 hash。platform 路由有 300 秒 TTL；**BYOB 路由沒有 TTL**，不刷新就會一直打到舊節點。既有寫法見 `services/bot-binding.ts`、`services/lifecycle.ts`。
4. **節點不放控制面密鑰。** cloudflared 的 tunnel token 只能讓這台節點提供自己的 `tg-` 網域，不是控制面密鑰。

### 9.6 時程

- **Phase 1：** 節點 bootstrap 就裝好 cloudflared 和 tg-ingress；gatekeeper 新增 `selfhost` 分支（沿用 Fly 分支的直連寫法，再加上 `CF-Access-Client-Id` / `CF-Access-Client-Secret` header）。`wakeAndRetry` 要讓 `selfhost` 沿用 `zeabur` 分支的「只重試、不喚醒」行為：自管容器 24/7 常駐，沒有喚醒機制；不明確處理的話會掉進 Fly 分支，靠 `derivePublicHealthUrl` 回傳 null 才剛好沒出錯。過渡期 gatekeeper 還在控制主機上，也走同一條路（經 Cloudflare 邊緣），所以**不必另外做 orchestrator → node-agent 的 Telegram relay**。
- **Phase 2 結束：** Zeabur 上沒有會員之後，刪除 orchestrator 的 `/instances/:id/telegram-webhook`。
- **Phase 3：** gatekeeper 搬上 Workers 後不用再改 Telegram 路徑，可用性的好處從這時開始生效（gatekeeper 和 orchestrator 不再同機）。
- **之後：** Workers VPC GA 後，可以把 `tg-` 公開網域換成 Workers 直連 Tunnel 的私有 binding，節點端設計不變。

---

## 10. 開放問題

- node-agent 用什麼語言寫：TypeScript / Bun 可以和 monorepo 共用型別；Go 則是單一 binary、依賴較少。
- volume 用 Docker named volume，還是固定的 host 目錄（後者比較方便節點對節點遷移）。
- 監控：node-agent 要不要提供 metrics endpoint，給外部監控抓取。
- tg-ingress 怎麼拿到 instanceId → 容器 IP 的對照：node-agent 寫檔、node-agent 開一個只綁 localhost 的唯讀端點，或用 Docker label 加上一個唯讀 socket proxy。原則是 tg-ingress 不能直接拿到 Docker socket。
- tg-ingress 要轉到 sidecar `:8080/telegram-webhook`，還是直接轉到 `:8787`：INC-2026-03-23 寫 OpenClaw 監聽 `127.0.0.1:8787`，sidecar 的註解則寫 `0.0.0.0:8787`，Phase 1 要確認。在確認前一律走 sidecar。
- tg-ingress 或節點 Tunnel 故障時，gatekeeper 要不要退回 orchestrator → node-agent 的路徑：好處是多一條備援路徑，代價是 orchestrator 的 Telegram relay 得一直保留。初期先不做，靠 gatekeeper 現有的重試與 Telegram 自動重送。
- Telegram 延遲：直連後少了 orchestrator 和 WireGuard 兩段，但多一次 Access 檢查，Phase 1 要量測。
