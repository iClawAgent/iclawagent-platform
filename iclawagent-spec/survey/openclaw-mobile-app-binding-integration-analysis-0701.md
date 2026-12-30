# OpenClaw 行動 App 綁定整合分析（portal-web 一鍵綁定可行性）

> 本報告僅根據已查證的研究結果撰寫，明確區分「已確認」與「推測/待確認」。所有 OpenClaw 路徑以 `openclaw/...:NN` 形式標註，iClawAgent 路徑以 `iclawagent-app/...:NN` 形式標註。凡是在驗證中被推翻（KILLED）的說法，不以事實呈現；載重但未確認的事實一律進入「未確認事項」與「給 OpenClaw AI 的 PROMPT」。

> **更新（2026-07-01 PoC 實測）：** 本報告原標為「載重未確認」的兩個關鍵點——(1) 公網 wss 是否對外提供 node WS RPC、(2) 配對如何自動核准——已由對 instance `openclaw-inst0008.zeabur.app` 的實機 PoC 解除：**掃 QR 綁定成功、且靜默自動核准**。結論由「中度可行、待 OpenClaw 確認」上修為「端到端已驗證、推進方案 A」。以下 §2 / §5.2 / §6 / §9 / §10 已據此標註「PoC 已解決 vs 仍未確認」；完整實測紀錄見姊妹文件 `openclaw-mobile-binding-poc-runbook-0701.md` §0。

## 1. 報告中繼資料

- 報告日期：2026-07-01
- 產出方式：deep-research workflow（多向量 fan-out 搜尋 + 對抗式查證 + 綜整撰寫）。其中 9 條核心 claim 經過對抗式投票（標記 CONFIRMED / CONTESTED / KILLED）；其餘以原始碼/文件行號佐證但屬單一研究向量、未經第二輪交叉驗證（本報告中標記為「源碼佐證・未交叉驗證」）。
- 主要來源：
  - 本機 OpenClaw repo：`openclaw/`（docs/ 與 apps/ 與 src/）
  - 本機 iClawAgent repo：`iclawagent/`
  - 線上文件：`https://docs.openclaw.ai/platforms/android`、`https://docs.openclaw.ai/platforms/ios`、`https://docs.openclaw.ai/cli/qr`、`https://docs.openclaw.ai/gateway/{pairing,protocol,remote,discovery,tailscale}`
- 重要時效性提醒：OpenClaw 行動 App 為 alpha 階段（iOS `apps/ios/README.md:1-3` 自述 super-alpha、internal-use only、TestFlight；Android `apps/android/README.md:1-2` 自述 extremely alpha、正在「從頭重建」）。文件（docs.openclaw.ai）與實際 App 原始碼存在落差——例如官方文件未描述 App 內建 QR 掃描，但 App 原始碼確有實作（見 §4）。

---

## 2. TL;DR / 結論摘要

- **綁定模型的本質（已確認）**：OpenClaw 手機 App（iOS bundle `ai.openclaw.client`、Android package `ai.openclaw.app`）是以 WebSocket「node」角色連到一個 Gateway 的「companion node」。連線輸入有三種：(a) **Setup Code**（base64url 後的 JSON，內含 `url`/`bootstrapToken` 等，可編成 QR）、(b) **deep link** `openclaw://gateway?host=...`、(c) **手動輸入** host/port/TLS/token/password。
- **QR 是否原生支援（已確認，但文件未載）**：是。`openclaw qr` CLI 可產生編碼 Setup Code 的 QR（`openclaw/docs/cli/qr.md:9-48`）；且兩個 App 原始碼都實作了 QR 掃描（iOS `QRScannerView.swift` 用 `DataScannerViewController`；Android `GatewayConfigResolver.kt` 的 `resolveScannedSetupCode()`）。所以「會員掃 QR 綁定」在 App 端是可行的。
- **信任邊界（已確認，且修正常見誤解）**：node 連線握手「不」被配對阻擋；但自 2026.3.31 起，**node 指令在配對核准前是被停用的**。核准可手動（`openclaw devices approve <requestId>`）或自動（`autoApproveCidrs` CIDR 自動核准 / macOS 靜默 / metadata-upgrade）。Setup-Code bootstrap 會發出 node token（`scopes: []`）＋一個受限的 operator handoff token。
- **遠端連線的硬性限制（已確認）**：非區網路徑必須走 `wss://`（TLS）。對 public/tailnet 主機的明文 `ws://` 會 fail-closed。Tailscale Serve 是文件推薦做法，但「帶 gateway auth 的一般 wss reverse proxy」也是合法替代。
- **整合到 portal-web 的可行性概述（2026-07-01 PoC 已實測 → 高度可行）**：關鍵有利條件是——iClawAgent 在 Zeabur 上「已經」把 Gateway 18789 透過 `https://openclaw-{serviceName}.zeabur.app`（443→18789）對公網暴露（已確認）。**先前兩個載重未確認點皆已於 2026-07-01 對 instance `openclaw-inst0008` 實機掃 QR 綁定成功而解除**：(1) 公網 HTTPS 端點**確實**對外提供 node/operator 的 WebSocket RPC（Zeabur ingress 轉發 WS Upgrade 進 container:18789）；(2) 內含公網 `wss://…zeabur.app` 的 setup code 被 App 接受、且**靜默自動核准**（無需人工 `devices approve`）。因此「portal-web 顯示含 `wss://openclaw-{svc}.zeabur.app` 的 Setup-Code QR、App 掃描即連」的路徑已端到端驗證。**仍待補的是產品/工程面**：iClawAgent 尚無「產生 setup code / 列出／核准 node 配對」的 sidecar 端點，需新增（見 §5.4、§7）；以及 `gateway.trustedProxies` 未設定等安全強化項（§9）。
- **一句話**：技術骨架（公網 wss、App QR、setup-code、程式化鑄造/核准）不僅存在，且已實測跑通「掃 QR 即綁定」；剩下的是 iClawAgent 端把它產品化（sidecar 配對端點 + portal-web QR）與安全強化，而非「是否可行」的未知。

---

## 3. 背景與目標

需求：讓會員在 **portal-web** 上「一鍵綁定」自己的 iclaw-openclaw gateway 到手機 App，理想體驗為：

1. 會員不需要使用 CLI（不能假設會員能 SSH/exec 進 runtime）。
2. 會員不需要自備 Tailscale 帳號或安裝 Tailscale。
3. 最好用 QR 掃描完成（手機掃一下就連上自己的 gateway）。

本報告要回答：OpenClaw App 的實際綁定模型是什麼、QR 是否原生支援、整合進 portal-web 需要哪些既有能力與新增開發、有哪些方案與風險，以及綁定後會員能做什麼。

---

## 4. OpenClaw 行動 App 綁定模型（事實）

### 4.1 連線輸入機制（App 端）

- **Setup Code 結構（源碼佐證・未交叉驗證，但行號明確）**：base64url 後的 JSON，兩種接受形狀：
  - `{ url, bootstrapToken?, token?, password? }`，或
  - `{ host, port?, tls?, bootstrapToken?, token?, password? }`
  - 證據：`openclaw/apps/shared/OpenClawKit/Sources/OpenClawKit/DeepLinks.swift:75-130`（`decodeSetupPayload`）。
  - 設備配對外掛另含 `expiresAtMs` 過期欄位：`openclaw/extensions/device-pair/index.ts:606-610`。
- **Setup Code 編碼**：JSON → UTF-8 → Base64 →（`+`→`-`、`/`→`_`）→去除尾端 `=`。證據：`openclaw/apps/ios/Tests/DeepLinkParserTests.swift:5-11`、`openclaw/apps/android/app/src/main/java/ai/openclaw/app/ui/GatewayConfigResolver.kt:181-207`。
- **預設埠**：TLS（wss/https）預設 443；非 TLS（ws/http）預設 18789。證據：`DeepLinks.swift:119-129`、`GatewayConfigResolver.kt:165`。
  - 推論（已確認的事實組合）：透過 `*.zeabur.app` 的 `wss://` URL 不需指定埠（443 為預設）。
- **Deep link（iOS）**：`openclaw://gateway?host=HOSTNAME&port=PORT&tls=BOOL&token=TOKEN&password=PASSWORD&bootstrapToken=TOKEN`。證據：`DeepLinks.swift:250-268`；iOS 註冊 `openclaw://` scheme（`apps/ios/Sources/Info.plist:27-37`）。
- **手動連線 UI**：iOS（`apps/ios/Sources/Onboarding/OnboardingWizardView.swift:56-60,656-675`）與 Android（`apps/android/.../ConnectTabScreen.kt:463-556`）皆提供 Host / Port / Use TLS 開關 / 選填 Token / 選填 Password。
- **可指向任意 wss:// URL**：兩端皆可透過 setup code 的 `url`、deep link（`tls=1`）或手動輸入指向任意 `wss://`。證據：`DeepLinks.swift:49-66,103-112,132-157`、`ConnectTabScreen.kt:252-265`。
- **bootstrapToken 優先**：setup code 帶 `bootstrapToken` 時會清掉 stale 的 token/password 以走全新配對。證據：`GatewayConfigResolver.kt:84-109`。
- **明文 ws:// 安全限制**：非 local/非私有 LAN 主機的明文 `ws://`（setup code 與手動）會被拒絕。證據：`DeepLinks.swift:120-122,147-149`、`GatewayConfigResolver.kt:162-164`。

### 4.2 Discovery（探索）模式

- **已確認（CONFIRMED）三種 discovery 機制**：
  1. 區網 Bonjour mDNS，service type `_openclaw-gw._tcp`、domain `local.`（TXT `gatewayPort=18789`）。
  2. Tailnet / 跨網的 wide-area DNS-SD（例：`openclaw.internal.`，搭配 Tailscale split DNS）。
  3. 手動 host/port（預設 gateway 埠 18789）。
  - 證據：`openclaw/docs/gateway/discovery.md:45-123`、`docs/platforms/android.md:71-94`、`docs/platforms/ios.md:213-228`。
- **重要修正（被 KILLED 的說法）**：把上述三者當成 App UI 上「使用者三選一的 discovery 下拉」是**錯的**。實際 App UI 是：Android 顯示「Setup Code 或 Manual」（`docs/platforms/android.md:102-103`）、iOS 顯示「Auto detect 或 Manual entry」。Bonjour / Tailnet DNS-SD 是底層傳輸自動探索，不是使用者明確勾選的選項。
- **iClawAgent 情境下的 scope 修正**：上述 discovery 模式是「手機 App 找 gateway」用的；在 iClawAgent 內部，sidecar 是以 `ws://127.0.0.1:18789` loopback 連 co-located gateway（`iclawagent-app/packages/iclaw-openclaw-proxy/README.md:112`、`gateway-rpc.ts:70`），完全不走 discovery。會員手機要連的是「公網 wss URL」，因此 iClawAgent 場景下實際只會用到「Setup Code / 手動輸入 wss URL」這條路徑，不會用到 mDNS/Tailnet 探索。

### 4.3 Setup Code 是什麼、能否伺服器端鑄造

- **是什麼（CONTESTED，但核心成立）**：Setup Code = base64 後的 JSON，含 `url`（Gateway WS URL）與 `bootstrapToken`（短期、單機用的 bootstrap token，與共享 gateway token/password 不同、opaque）。證據：`openclaw/docs/channels/pairing.md:119-136`、`docs/cli/qr.md:37-38`、`docs/gateway/protocol.md:150-178`。爭議點在於：實際 payload 還可含 `token`/`password`/`expiresAtMs`（§4.1），且在 iClawAgent 目前的 provisioning 路徑下根本沒有產生 setup code（見 §5）。
- **能否程式化/headless 鑄造（CONTESTED——必須向 OpenClaw 確認）**：
  - 支持端：OpenClaw 源碼有 `resolvePairingSetupFromConfig()`（`openclaw/src/pairing/setup-code.ts:376-428`），會 `resolveGatewayUrl()` 並 `issueDeviceBootstrapToken()`（line 419）、`encodePairingSetupCode()` base64 編碼（line 370）。url 來源含 `gateway.remote.url`/`gateway.bind`/`tailscale.mode`/`device-pair.config.publicUrl`。→ 表示「從 gateway 設定推導 setup code」的函式確實存在。
  - 反對端：另有查證主張只有 `openclaw qr` CLI 路徑（`src/cli/qr-cli.ts:94-257`），文件未記載 HTTP/RPC 形式的 headless 產生方法；且 bootstrapToken 由 `issueDeviceBootstrapToken()`（`src/infra/device-bootstrap.ts:238-271`）產生並存於本機 `~/.openclaw/` state。
  - **結論**：「函式存在、CLI 存在」已確認；但「是否有可被 sidecar 呼叫的 headless API / gateway RPC（而非只能跑 CLI）」**未確認**，列入 §10 Q2。
- **operator handoff token 的內部矛盾（待 OpenClaw 釐清）**：`docs/cli/qr.md:38-39` 與 `docs/channels/pairing.md:124-131` 說 setup-code bootstrap 會回 node token＋一個受限 operator handoff token；但 `docs/channels/telegram.md:489` 明說「built-in setup-code bootstrap 是 node-only，不回 operator handoff token」。文件本身互相矛盾，列入 §9。

### 4.4 QR 機制

- **已確認（CONFIRMED）**：`openclaw qr` 產生編碼 setup code payload 的行動配對 QR，支援 ASCII 輸出、`--json`、`--remote`、`--setup-code-only`、`--url` 等旗標。證據：`openclaw/docs/cli/qr.md:9-48`、`src/cli/qr-cli.ts:94-257`。Gateway 端另有 `/pair qr` helper（`docs/gateway/pairing.md:165-167`）。
- **重要 caveats（已確認）**：此命令路徑要求 gateway 支援 `secrets.resolve`，舊版 gateway 會回 unknown-method 錯誤（`docs/cli/qr.md:48`）；對 Tailscale/public 的 `ws://`（明文）會 fail-closed（`docs/cli/qr.md:40`）。→ 對 iClawAgent 是部署變數（gateway 版本相依）。

### 4.5 手動 host/port

- 見 §4.1「手動連線 UI」。會員亦可純手動輸入 wss URL + token/password 完成連線（不需 QR）。這是無 QR 的退路。

### 4.6 wss / Tailscale Serve 的硬性要求

- **已確認（CONFIRMED + 源碼佐證）**：遠端（Tailnet/public/非 LAN）配對必須解析到安全端點（`wss://` 或 Tailscale Serve/Funnel）。明文 `ws://` 只接受 loopback、私有 LAN、`.local` Bonjour 主機、Android 模擬器橋接；Tailnet CGNAT、`.ts.net`、public 主機在 QR/setup-code 發行前就 fail-closed。證據：`docs/platforms/android.md:32-36,45,58-64`、`docs/gateway/discovery.md:111-116`、`docs/cli/qr.md:40`。
- 文件直引：「Tailnet/public mobile pairing does not use raw tailnet IP ws:// endpoints. Use Tailscale Serve or another wss:// URL instead.」（`docs/platforms/android.md:45`）。
- **替代於 Tailscale 的做法（已確認）**：用一般 reverse proxy 提供 `wss://`，但非 loopback bind 必須啟用 gateway auth（`token` 或 `trusted-proxy` 模式）。證據：`docs/gateway/remote.md:159-177`。→ 對 iClawAgent「不需 Tailscale 帳號」目標很關鍵。

### 4.7 devices approve、auto-approve（CIDR）

- **已確認（CONFIRMED）**：
  - 一個新 node 第一次連線會建立 pending 配對請求；`openclaw devices approve <requestId>` → `device.pair.approve` RPC（`src/cli/devices-cli.ts:80`、`src/gateway/server-methods/devices.ts:217`），核准後發 token 並廣播 `device.pair.resolved`。
  - pending 請求 5 分鐘過期（`PENDING_TTL_MS = 5*60*1000`，`src/infra/node-pairing.ts:86`）；`requestId` 為 UUID；存於 `~/.openclaw/pairing/pending.nodes.json`。
  - 首次自動核准預設關閉；`gateway.nodes.pairing.autoApproveCidrs`（CIDR/IP 陣列）只對「首次 `role: node`、無請求 scopes、無 browser origin」的請求自動核准（`src/gateway/node-pairing-auto-approve.ts:34`、`docs/gateway/pairing.md:125-151`、`docs/gateway/configuration-reference.md:615`）。operator/browser/Control UI 配對與任何 role/scope/metadata/public-key 變更仍需手動核准。
  - iClawAgent 目前 provisioning 只設 `gateway.mode` 與 `gateway.auth.token`，未設定 `gateway.nodes.pairing`，亦即沿用「預設關閉自動核准」（`iclawagent-app/packages/orchestrator/src/services/provision.ts:491-494`）。
- **被 KILLED 的說法修正**：不要把「配對是 WS 連線的信任邊界、且核准一律手動」當事實。實際上：(1) 配對「不」阻擋 WS 握手——`docs/gateway/pairing.md:14-16`「`node.pair.*` ... does not gate the WS handshake」；(2) 配對阻擋的是 **node 指令**（2026.3.31+ breaking change，`docs/gateway/pairing.md:90-101`）；(3) 自動核准有多條路徑（CIDR / macOS 靜默 / metadata-upgrade）。

### 4.8 auth 模型（node vs operator session）

- **Gateway WS auth（已確認 + 源碼佐證）**：token 或 password 模式，連線時解析；來源可為 config、env（`OPENCLAW_GATEWAY_TOKEN`/`PASSWORD`）或裝置簽章。node 握手送 `ConnectParams`（role=`node`、device id、public key、signature[v3 含 platform/deviceFamily]、signed nonce），server 驗章後發/續 token。配對 token 為 32 bytes base64url。證據：`packages/gateway-protocol/src/schema/frames.ts`（ConnectParamsSchema）、`src/gateway/server/ws-connection/message-handler.ts`、`src/infra/pairing-token.ts:6-9`。
- **bootstrap 回傳的 scope（CONFIRMED）**：(1) 主 `node` token，`scopes: []`；(2) 受限 `operator` handoff token，scopes = `['operator.approvals','operator.read','operator.talk.secrets','operator.write']`。更廣的 `operator.admin`、`operator.pairing` 需另外的 operator 配對/token 流程。證據：`docs/gateway/protocol.md:150-178`、`src/shared/device-bootstrap-profile.ts:17-22`、`src/shared/device-bootstrap-profile.test.ts`。
  - 文件小落差（已知）：`docs/channels/pairing.md:129-130` 文字漏列 `operator.talk.secrets`，但 protocol.md JSON 與源碼皆含之；Android client 測試（`GatewaySessionInvokeTest.kt:541`）顯示 client 端存 token 時會濾掉 `operator.talk.secrets`——表示 server 規格與 client 實作對該 scope 有出入（屬細節，列入 §9 供留意）。
- **device.pair.* RPC（已確認）**：gateway 提供 `device.pair.list`/`approve`/`reject`/`remove`，最低需 `operator.pairing` scope；approve/reject 受 callerScopes 與 device ownership 限制（`src/gateway/server-methods/devices.ts:182,217,232,243`）。

### 4.9 埠 18789

- **已確認**：gateway 預設埠 18789（`src/config/paths.ts:264 DEFAULT_GATEWAY_PORT = 18789`），HTTP + WS 多工在同一埠（`src/gateway/server/http-listen.ts`）。優先序：CLI `--port` > `OPENCLAW_GATEWAY_PORT` env > `gateway.port` config > 18789 fallback。TLS 由 `gateway.tls.enabled=true` 開啟（缺 cert/key 時可自簽），啟用後 scheme 變 `wss://`。

---

## 5. iClawAgent 現況與整合接觸面

### 5.1 每個會員 gateway 如何 provision / expose（Zeabur）

- **單一服務雙程序（已確認）**：每個會員實例是一個 Zeabur Dedicated/prebuilt service，內含 OpenClaw Gateway（18789）＋ iclaw-openclaw-proxy sidecar（8080）。證據：`iclawagent-app/packages/orchestrator/src/providers/zeabur-provisioner.ts:232-262`、`:244`。
- **僅暴露 18789（已確認）**：Zeabur service ports 只放 `{ id:"gateway", port:18789, type:"HTTP" }`，sidecar(8080) 與 Telegram webhook(8787) 不對公網暴露（程式碼註解明說「Only expose gateway; sidecar is accessed locally via executeCommand」）。證據：`zeabur-provisioner.ts:249-253`。
- **自動網域（已確認）**：每個實例取得 `https://openclaw-{serviceName}.zeabur.app`，HTTPS（443）對映到 Gateway 18789。證據：`zeabur-provisioner.ts:62-75`。
- **18789 對公網可達（已確認）**：`INC-2026-04-11-zeabur-telegram-webhook-port-limitation.md:11-14` 記載 Zeabur「每個 service 只能對外暴露一個 HTTP port」，因此選擇暴露 Gateway 18789，導致 8787（Telegram webhook）不可達、改走 Orchestrator exec relay。`network-contract.md §3.2` 亦確認「8787 不對外暴露，僅透過 runtime 內部 relay 可達」。
- **既有的 Telegram 入站路徑（已確認，作為對照）**：Telegram API → Gatekeeper（`https://gk.iclawagent.com/wh/{botId}`）→ Orchestrator（內部 `POST /instances/{id}/telegram-webhook`，Bearer `ORCHESTRATOR_INTERNAL_TOKEN`）→ container 內 `exec curl localhost:8787/telegram-webhook`。證據：`network-contract.md §6.2`、`packages/gatekeeper/src/routes/webhook.ts:151`、`packages/orchestrator/src/routes/instances.ts:1576,1613`。

### 5.2 ⚠️ 關鍵衝突：18789 公網端點到底提供什麼？

- 一邊（Zeabur 研究向量，已確認）：18789 透過 `*.zeabur.app` 公網可達。
- 另一邊（被 KILLED 的 claim 引用的舊文件）：`iClawAgent-portal-openclaw-control-ui-feasibility-and-safety-design.md:76`「目前沒有建立對公網可達的 service mapping … provision code 明確使用 `services: []`」。
- **研判**：該 feasibility 文件可能對應較舊或 fly.io 路徑；當前 Zeabur provisioner 程式碼（`zeabur-provisioner.ts:249-253`）確實暴露 18789。鑑於專案方向已是 Zeabur（CLAUDE.md），現況應以「18789 已對公網暴露」為準。
- **原載重未確認點 → 已由 PoC 解決（2026-07-01）**：`network-contract.md §3.1` 把 18789 描述為「Gateway 主介面：WebSocket RPC + Control UI + Hooks API」，但實際使用情境標註為「sidecar（localhost relay / admin tools）」，故先前把「公網 `wss://openclaw-{svc}.zeabur.app` 是否真的接受**外部 node 的 WS RPC 連線**」列為未確認。**現已實測：接受**——手機掃 QR 後在 gateway 端出現持續的已認證 operator WS session（`conn=<id>`，`agents.list`/`node.list`/`channels.status` 等 RPC 皆成功），證明 Zeabur ingress 會把 WebSocket Upgrade 代理進 container:18789。（新發現：gateway `trustedProxies` 未設，看不到真實 client IP，屬安全強化待辦，見 §9。）`INC-2026-03-22` 的 6PN IPv6 bind 議題屬內部網路，與公網 wss 對外可達性無關。

### 5.3 portal-web 現況能力與資料模型

- **既有 gateway 狀態查詢鏈（已確認）**：`useOpenClawGateway` → `api.workspace.gatewayStatus()`（`apps/portal-web/src/components/use-openclaw-gateway.ts:47`、`src/lib/api.ts:300-301`）→ portal-api `POST /workspace/gateway-status`（`packages/portal-api/src/routes/workspace.ts:288-305`）→ `orch.gatewayStatusCheck(instance.id)`（`orchestrator-client.ts:354-358`）→ orchestrator `/instances/{id}/gateway/status`。
- **前端只見 sanitized 資料（已確認）**：`PortalInstanceResponse` 只含 id/status/region/provider/createdAt，**不**回傳 `gateway_token`、`internal_endpoint`、`sidecar_admin_token`。證據：`packages/portal-api/src/routes/instances.ts:12-22`、`packages/shared/src/types.ts:766-772`。
- **憑證確實存在於 DB（已確認）**：`InstanceRow` 存 `gateway_token` 與 `sidecar_admin_token`（`packages/shared/src/types.ts:154-176`）——這些正是行動 App 綁定可能需要的憑證來源（但目前不外流）。
- **多實例（已確認）**：`instances` 表對 `member_id` 有 `UNIQUE` 約束（每會員一實例，`supabase/migrations/00001_initial_schema.sql:111-128`）；但 portal-web 前端是以 `api.instances.list()` 取陣列、dashboard/workspace 以列表呈現，綁定功能應「per-instance」設計（`apps/portal-web/src/app/(dashboard)/dashboard/page.tsx:82`、`workspace/page.tsx:123-125`）。
- **可複用的 UI 樣式（已確認）**：
  - Telegram setup 的 deep-link 卡片（cyan/info card + copy-to-clipboard，`telegram/page.tsx:209-251`）。
  - Settings 的 API key 顯示（Eye/EyeOff 切換 + copy，`settings/page.tsx:90-103,318-326`）。
  - Device-code OAuth 流程（`DeviceCodeStartResponse` userCode/verificationUrl/expiresIn + 輪詢，`settings/page.tsx:441-490`）。
  - 連線狀態 Badge（success/secondary，`settings/page.tsx:428-438`）。
- **缺 QR 套件（已確認）**：portal-web 與 shared 皆無 qrcode 類相依（`apps/portal-web/package.json`）。若要產生 QR 需新增前端套件或由後端產圖。
- **服務邊界（已確認）**：portal-api **不直接**呼叫 sidecar，一律經 orchestrator-client → orchestrator（module-responsibilities 規定 orchestrator 擁有 sidecar admin API）。綁定功能的後端鏈路必須遵守此邊界。

### 5.4 sidecar admin API 與能否自動化 approve

- **admin 保護（已確認）**：`/admin/*` 由 `X-Admin-Token` header 保護（timing-safe SHA-256 比對，`packages/iclaw-openclaw-proxy/src/middleware/admin-auth.ts:15-23`），token 由 Orchestrator provision（`provision.ts:103`）。
- **既有 admin 能力（已確認）**：
  - 讀/寫 `openclaw.json`：`GET/PUT /admin/config`（`routes/admin.ts:508-540`、`services/workspace-files.ts:270-301`）。
  - `config.patch` 中繼：`POST /admin/config-patch`（`routes/admin.ts:194-211`、`gateway-rpc.ts:66-103`）。
  - gateway 程序狀態：`/admin/gateway/status`（pgrep PID，無憑證外洩）。
  - LLM keyring 狀態：`/admin/llm-keyring/status`。
  - sidecar 以 `ws://127.0.0.1:18789` 經 `openclaw` CLI 走 WS RPC v3；gateway token 來源優先序為 `openclaw.json` > env > 參數（`gateway-rpc.ts:16-18,40-48,72`）。
- **目前缺口（已確認・載重）**：
  - **沒有**「列出 pending node/device 配對請求」的 sidecar 端點。
  - **沒有**「核准/拒絕 pending 配對」的 sidecar 端點。目前 sidecar 的 RPC 只用到 `config.get`/`config.patch`/`skills.*`。證據：`grep` 結果 + `phase-0-validation-report.md:75-77`。
- **可程式化 approve 是否可達（已確認，但屬 OpenClaw 端能力）**：OpenClaw 端存在 `approveDevicePairing(requestId, {callerScopes})`（`src/infra/device-pairing.ts:290`）與 `device.pair.approve` RPC；**沒有**「自動核准 hook」——必須明確呼叫 approve。亦即 iClawAgent 要自動核准，需在 sidecar 新增端點去呼叫該 RPC（且 caller 需 `operator.pairing` scope）。
- **sidecar CLI 路徑的 scope 已實測足夠（2026-07-02 補測・原 §10 Q3 解除）**：在 PoC instance（`openclaw-inst0008.zeabur.app`）container 內，以 sidecar 同款指令形狀（`openclaw gateway call device.pair.list --params "{}" --url ws://127.0.0.1:18789 --token <config gateway.auth.token> --json`，同 `gateway-rpc.ts:79`）實跑 `node.list` 與 `device.pair.list` **皆成功**。`device.pair.list` 輸出顯示 CLI 自動建立的 device identity（`clientMode: "cli"`）持有 scopes `[operator.admin, operator.read, operator.write, operator.approvals, operator.pairing, operator.talk.secrets]`——**`operator.pairing` 與 `operator.admin` 全滿**，連「撤銷 role=node 裝置可能要求 `operator.admin`」（`src/gateway/server-methods/devices.ts:254-264`）的最壞情況都已覆蓋。結論：裝置管理（list/approve/remove/revoke）可直接走既有 sidecar shell-out 路徑，**不需** admin-http-rpc plugin。（單一 instance 實測；機制上 CLI device identity 由同一自動路徑建立並授予 `CLI_DEFAULT_OPERATOR_SCOPES`，預期可泛化到所有同版 provision 的 instance。）
  - ⚠️ 設計註記（載重）：`device.pair.list` 會把 **CLI 自己的 device identity 一併列出**——portal 清單必須過濾 `clientMode === "node"`，且 sidecar 撤銷端點必須**拒絕移除 cli device**（誤刪會斷掉 sidecar 整條 relay 路徑：config-patch、skills、pairing 全滅）。
  - 回傳形狀足以支撐 UI：`displayName`/`platform`/`deviceFamily`/`approvedAtMs`/`lastSeenAtMs` 齊備；線上狀態以 `node.list` 的 `connected` 欄位交叉。行動裝置的 scopes 確為 bounded profile（不含 pairing），與 §4.8 一致。
- **Phase 0 限制（已確認）**：iClawAgent Phase 0 尚未實作 device pairing；單靠 gateway token auth 不會被授予完整 operator scopes，需 device identity + keypair signing（`phase-0-validation-report.md:75-77`）。

---

## 6. 可行方案（多案比較）

> 共同前提：會員一實例對應一個 `https://openclaw-{svc}.zeabur.app`（HTTPS/443→18789，已確認公網可達）。各方案差異在「傳輸如何讓 App 連到 gateway」「QR/憑證如何給」「配對如何被核准」。

### 方案 A（推薦）：公網 wss（*.zeabur.app）＋ Setup-Code QR ＋ sidecar 自動 approve

**步驟流程**
1. 會員在 portal-web 「行動 App 綁定」頁按「產生綁定碼」。
2. portal-api（經 orchestrator → sidecar 新增端點）請 gateway 產生一個 setup code，`url = wss://openclaw-{svc}.zeabur.app`，內含 bootstrapToken（或 gateway token）。
3. portal-web 把 setup code 編成 **QR** 顯示（並提供 copy 與 deep link 備援）。
4. 會員用 App 掃 QR → App 以 node 角色對 `wss://...zeabur.app` 發起 WS 連線 → 建立 pending 配對。
5. sidecar 偵測/被告知後呼叫 `device.pair.approve`（新增端點）→ node 取得 token，operator handoff token 生效。
6. 完成，App 進入可用狀態。

**依賴的 OpenClaw 能力**（多數已由 2026-07-01 PoC 實測解除）
- setup code 可攜 public `wss` URL 並被 App 接受 —— **PoC 已證實**（掃含 `wss://…zeabur.app` 的 QR 綁定成功）。
- 公網 `*.zeabur.app:443→18789` 真的提供 **node/operator WS RPC** —— **PoC 已證實**（§5.2、§0）。
- headless/可程式化鑄造 setup code —— **部分證實**：`openclaw qr --setup-code-only` 經 sidecar exec 可非互動產生（本 PoC 即用此法）；是否另有更乾淨的函式/RPC/HTTP 端點（`resolvePairingSetupFromConfig` 之類）仍待 §10 Q2 確認，但 exec 路徑已足以落地方案 A。
- 自動核准 —— **PoC 已證實靜默自動核准**（setup-code bootstrap 觸發，無需人工 approve）。故 MVP **不需**「明確 approve」端點。**惟**若要在 portal 提供「列出/撤銷已綁定裝置」，仍需 sidecar 用具 `operator.pairing` scope 的憑證呼叫 `device.pair.list/approve`——實測顯示 App 自身的 bounded handoff **不含**該 scope。**此點已於 2026-07-02 補測解除**：sidecar 同款 CLI 路徑的 device identity 具 `operator.pairing`（連 `operator.admin` 都有），`device.pair.list` 實跑成功（§5.4），「裝置管理」延伸功能不需 admin-http-rpc plugin。

**iClawAgent 需新增**：sidecar 端「產生 setup code」「列出 pending」「approve」三個 `/admin/pairing/*` 端點；orchestrator 對應 `/instances/{id}/pairing/*`；portal-api `/workspace/mobile-binding`；portal-web 綁定頁 + QR 產生。

**優缺點 / 風險**
- 優點：**不需 CLI、不需 Tailscale 帳號**，純掃 QR；複用既有公網網域與 TLS 終止；對既有架構侵入小。
- 風險（PoC 後大幅收斂）：原本兩個載重未確認點（公網 WS RPC、headless setup code）已由 2026-07-01 PoC 解除；靜默自動核准成立，故 MVP 不需「明確 approve」。剩餘風險為：行動 App 屬 alpha（版本行為可能變動，需鎖版本基線）、gateway 版本需支援 `secrets.resolve`（§4.4）、`gateway.trustedProxies` 未設定屬安全強化待辦（§9），以及 setup-code 憑證外流控管（§7 portal-api）。

**對目標契合度**：★★★★★（PoC 已證實端到端可行，確為最佳路徑）。

### 方案 B：Tailscale-only（Serve / Funnel）

**步驟流程**：每個實例內跑 Tailscale，以 Tailscale Serve 暴露 `wss://<magicdns>`；App 連該 wss。

**依賴的 OpenClaw 能力**：Tailscale Serve + `gateway.auth.allowTailscale` + `tailscale.mode='serve'`（已確認：Control UI / WS 可用 Tailscale identity header 免 token/password；但 node/operator 配對在非 Serve 路徑仍需要，`docs/gateway/tailscale.md:24-54`、`docs/gateway/remote.md:172`）。

**iClawAgent 需新增**：實例映像加裝 Tailscale、每實例 auth key 管理、Serve 設定。

**優缺點 / 風險**
- 優點：OpenClaw 文件首選的安全遠端路徑，成熟。
- 缺點：**Serve 是 tailnet-only，會員需加入 tailnet（等同需要 Tailscale 帳號/裝置設定）**——直接違反「不需 Tailscale 帳號」目標。Funnel 雖可 public，但需 password auth 且有埠限制（443/8443/10000），仍是額外維運負擔。

**對目標契合度**：★★（與「不需 Tailscale 帳號」相衝；除非作為純後端 wss 終止手段且 App 走 Funnel，但複雜度高）。

### 方案 C：iClawAgent 自建 public wss broker / reverse proxy

**步驟流程**：新增一個 iClawAgent 控制面元件（或在 Gatekeeper/Orchestrator 旁）作為 public `wss` 反向代理，終止 TLS 後轉發到對應實例 gateway，並在 broker 層做 auth 轉譯與配對自動核准。App 連 `wss://mobile.iclawagent.com/{instanceRef}`。

**依賴的 OpenClaw 能力**：非 loopback bind 需 gateway auth（`token`/`trusted-proxy`，已確認 `docs/gateway/remote.md:159-177`）；broker 以 token/trusted-proxy 對 gateway 認證。

**iClawAgent 需新增**：全新 public wss 入口服務（路由解析、TLS、per-instance auth、配對核准代理）、與 instances 路由表整合（類似 gatekeeper 既有 Redis route 機制）。

**優缺點 / 風險**
- 優點：擺脫「Zeabur 單一埠」與「公網 gateway RPC 行為」的不確定性；可在 broker 層集中做安全/速率控制；與既有 Gatekeeper 公網入口模式一致（單一公開入口）。
- 缺點：開發量最大（L）；需自行處理 WS 升級、auth、配對代理；多一個必須高可用的元件。

**對目標契合度**：★★★（最可控、最不依賴未確認的 OpenClaw 行為，但成本高；可作為 A 不可行時的 fallback）。

### 方案 D（最小可行 / 手動 fallback）：portal-web 顯示連線資訊，手動輸入

**步驟流程**：portal-web 顯示 `wss://openclaw-{svc}.zeabur.app` + token（Eye 切換 + copy），會員在 App「手動連線」輸入 Host/TLS/Token。配對由營運端或一次性自動核准處理。

**依賴的 OpenClaw 能力**：手動 wss + token 輸入（已確認 §4.1、§4.5）。

**iClawAgent 需新增**：最少——portal-api 受控地把（scoped）連線資訊與 token 回給前端；portal-web 顯示卡片。仍需解決「配對核准」。

**優缺點 / 風險**：開發最小、最快驗證「公網 wss 是否真能連」；但 UX 較差（要手動貼），且把 token 顯示給前端需審慎（目前設計刻意不外流，§5.3）。

**對目標契合度**：★★（無 QR、需手動，但可作為 PoC 驗證 §5.2 的關鍵未確認點）。

### 推薦

- **PoC 已於 2026-07-01 完成並通過**（實際改用方案 A 的 `openclaw qr` setup-code / QR 路徑，而非原設想的方案 D 手動 raw-token——因為 raw `gateway_token` 貼進 App 無法通過 node 的 device-identity 握手，詳見姊妹 runbook §5–§6）。實測掃 QR 綁定成功、且靜默自動核准，兩個 §9 載重未確認點皆解除。
- **落地方案 A**（QR + 自動核准）作為正式體驗，因為它唯一同時滿足「不需 CLI、不需 Tailscale 帳號、可掃 QR」，且已端到端驗證。
- **方案 C（自建 wss broker）擱置**：它原是「公網 gateway RPC 不可用」時的 fallback，該前提已被 PoC 推翻，無需自建 broker。
- 方案 B 不建議作為主線（與「不需 Tailscale 帳號」目標衝突）。

---

## 7. iClawAgent 還需開發的功能（Gap List）

> 難度：S（小）/ M（中）/ L（大）。標「依賴未確認」者，落地前需先取得 §10 的 OpenClaw 回覆。

### orchestrator（`packages/orchestrator`）
- **新增 `/instances/{id}/pairing/list`、`/approve`、`/reject`、`/revoke` 內部端點**：把 sidecar 配對操作對外（對 portal-api）開放，維持「portal-api 不直連 sidecar」邊界。難度 M。依賴：sidecar 端點（下）；OpenClaw RPC scope 已於 2026-07-02 實測確認（§5.4）。
- **新增 `/instances/{id}/pairing/setup-code` 端點**：請 sidecar 鑄造 setup code（含 wss URL）。難度 M。**依賴未確認**（headless 鑄造，§10 Q2）。
- **（方案 C 時）路由整合**：若走 broker，需把 instance ↔ public wss route 納入路由表（可複用 gatekeeper Redis route 模式）。難度 L。

### iclaw-openclaw-proxy（sidecar，`packages/iclaw-openclaw-proxy`）
- **`/admin/pairing/list`**：呼叫 gateway `device.pair.list` 回傳 pending + paired 清單。難度 S–M。scope 已於 2026-07-02 實測確認（§5.4）；回傳給上游前應過濾 `clientMode === "node"`（勿外洩 CLI device identity）。
- **`/admin/pairing/approve`、`/admin/pairing/reject`、`/admin/pairing/revoke`**：呼叫 `device.pair.approve`/`reject`/`remove`。難度 M。scope 依賴已於 2026-07-02 實測解除（CLI device identity 具 `operator.pairing`＋`operator.admin`，§5.4）；revoke 必須拒絕移除 `clientMode === "cli"` 的 device（保護 sidecar 自身 relay 路徑）。
- **`/admin/pairing/setup-code`**：以 `openclaw qr --setup-code-only --url wss://...` 或 `resolvePairingSetupFromConfig` 鑄造 setup code。難度 M。**依賴未確認**（§10 Q2）＋ gateway 版本需支援 `secrets.resolve`（§4.4）。
- **（可選）autoApproveCidrs 設定能力**：若 OpenClaw 確認可用「來源 IP 信任」核准，sidecar 可經 config.patch 設 `gateway.nodes.pairing.autoApproveCidrs`。難度 S。**註**：行動裝置 IP 不固定，實務上此路多半不可行（§6 方案 A 風險）。

### portal-api（`packages/portal-api`）
- **`/workspace/mobile-binding`（start / status / approve）**：解析會員 running instance → 經 orchestrator-client 取得 setup code / pending / approve。沿用既有 `gateway-status` 與一次性 token（如 `routes/sidecar.ts:42-102` 的 Redis Lua 原子兌換）樣式。難度 M。
- **憑證外流控管**：決定回給前端的是「scoped/短期 bootstrap token」而非長期 `gateway_token`/`sidecar_admin_token`（目前刻意不外流，§5.3）。難度 S–M（含 TTL/輪替策略）。
- **`/workspace/mobile-binding/devices`（GET 清單 / DELETE 撤銷，US-6 裝置管理）**：經 orchestrator-client 轉 `/instances/{id}/pairing/{list,revoke}`，不外洩任何 token。難度 S–M。scope 前提已於 2026-07-02 實測確認（§5.4）。

### portal-web（`apps/portal-web`）
- **新增「行動 App 綁定」UI**：可放 `/dashboard` 新分頁或併入 workspace/settings。複用 deep-link 卡片 + copy + Eye 切換樣式。難度 S–M。
- **QR 產生**：需新增 QR 套件（前端產圖）或由後端產生 QR 圖。難度 S。
- **配對狀態輪詢/即時更新**：顯示 pending → approved（類似 device-code OAuth 輪詢）。難度 S–M。
- **per-instance 設計**：若會員多實例，UI 需選定實例（§5.3）。難度 S。
- **「已綁定裝置」清單＋撤銷（US-6）**：顯示 `displayName`/`platform`/`lastSeenAtMs`＋線上狀態（`node.list` 的 `connected`），撤銷加確認對話框。難度 S–M。資料形狀已由 2026-07-02 實測確認（§5.4）。

### packages/shared
- **新增綁定相關 contract 型別**：如 `PortalMobileBindingResponse`（setupCode/qrPayload/wssUrl/expiresAt/status）、pairing list/approve 的請求/回應型別。難度 S。

### provisioner / Zeabur infra
- **（方案 A）確認/設定 gateway 對外接受 node WS RPC**：可能需調整 `gateway.bind`/auth/allowed-origins，使公網 wss 的 node 連線被接受。難度 M。**依賴未確認**（§10 Q5、Q7）。
- **（方案 B）Tailscale 安裝/auth key**：實例映像加裝 + 每實例 key 管理。難度 L。
- **（方案 C）public wss 入口服務**：新元件部署、TLS、高可用。難度 L。
- **gateway 版本基線**：確保部署的 gateway 版本支援 `secrets.resolve`（QR 路徑前置條件，§4.4）。難度 S（屬版本治理）。

---

## 8. 綁定後能做什麼（會員視角）

> 僅列研究支持的能力；App 特有 UI（語音/canvas）未在研究中被證實，明確標為「待確認」。

### 8.1 已確認可推導的能力（依 bootstrap 回傳的 scope）

綁定成功後，App 取得：
- **node session**（`scopes: []`）：使 App 成為 gateway 的 companion node，建立持續的 WS 連線。
- **受限 operator handoff token**（`operator.approvals`、`operator.read`、`operator.talk.secrets`、`operator.write`）。據此，會員從手機可：
  - **`operator.talk.secrets` + `operator.write`：與自己的 gateway agent 即時對話／下指令**（包含 secrets-gated 的對話內容）——即「從手機直接 chat 自己的 agent」。
  - **`operator.read`：讀取 operator 狀態/上下文**（例如目前活動、待辦/approvals 清單等可讀資訊）。
  - **`operator.approvals`：核准/處理 agent 提出的 approval 請求**（例如 agent 要執行需確認的動作時，會員在手機上按核准）。
- **不含**的能力：`operator.admin`、`operator.pairing`（管理員級/配對管理）需另行 operator 配對或 token 流程，預設不在手機 App 的受限 handoff 內（§4.8）。

### 8.2 相對於現有 Telegram 流程的差異與互補

- **現有 Telegram（已確認路徑）**：非同步文字訊息，經 Gatekeeper → Orchestrator → `exec curl localhost:8787` 多跳中繼（§5.1）。屬「公網入站、平台代收代送」模型。
- **行動 App node session（綁定後）**：App 以**已認證的 node/operator session 直接**對 gateway 維持 WS 連線。相對 Telegram：
  - 互補面：Telegram 適合「隨手用既有通訊軟體」；行動 App 提供「具 operator 權限的即時雙向控制台」（可讀狀態、可核准、可對話），是更貼近「操作自己 agent」的介面。
  - 差異面：行動 App 走的是 gateway 原生 WS（不經 gatekeeper 配額/路由那層），權限模型也不同（operator scopes vs Telegram channel）。

### 8.3 待確認的能力（研究未證實）

- **語音（voice）/ canvas / 富媒體互動**：屬 App 端 UI 功能，本次研究**未**檢視/證實，列為待 OpenClaw 確認。不可作為承諾功能。
- **背景常駐/推播通知**：研究未涵蓋，待確認。
- **App 取得的 operator handoff token 在 iClawAgent 受限環境下實際可呼叫哪些 operator 方法**：受 gateway 設定影響，待 §10 確認後才能定案。

---

## 9. 風險、假設與未確認事項

**✅ 已由實機驗證解決（2026-07-01 PoC＋2026-07-02 補測；詳見 runbook §0 與本檔 §5.4）**
- 公網 `*.zeabur.app:443→18789` **確實**對外提供 node/operator WS RPC（掃 QR 後 gateway 出現持續已認證 session、operator RPC 皆成功）。（原 §10 Q7）
- 遠端 node 連線 auth 已釐清：**setup-code bootstrapToken → App 產生 device 身分 → 通過 device-identity 握手**，無需人工貼 token（raw `gateway_token` 反而在握手階段被拒）。（原 §4.8 / §10 Q4）
- 「免人工核准」確有機制：setup-code 觸發**靜默自動核准**，不依賴來源 IP、無人工步驟。（原 §4.7 / §10 Q6 的「pre-shared bootstrap token auto-resolves pending」為真）
- operator handoff 矛盾釐清：本 build **會**發受限 operator handoff（含 `operator.approvals/read/talk.secrets/write`，**不含** `operator.pairing`）；`telegram.md:489` 的 node-only 不適用此 setup-code 流程。（原 §4.3 爭議 / §10 Q8 前半）
- setup code 可攜 public `wss://` URL 並被接受、未 fail-closed。（原 §4.4 CONTESTED）
- **sidecar 路徑具 `operator.pairing`＋`operator.admin` scope，「裝置管理」（US-6）可落地（2026-07-02 補測）**：container 內以 sidecar 同款 CLI 指令實跑 `device.pair.list` 成功，CLI device identity scopes 全滿（§5.4）。「列出/撤銷已綁定裝置」不需 admin-http-rpc plugin，effort 維持 M。（原 §10 Q3）

**仍未確認/待 OpenClaw 釐清（不阻斷方案 A MVP）**
- **[載重] 更乾淨的 headless setup-code 鑄造介面**（函式/RPC/HTTP，而非 CLI-via-exec）是否存在，以及 `secrets.resolve` 版本閘門的確切要求。（§4.3、§10 Q2）
- **[細節・非阻斷] `device.pair.remove` 的確切參數形狀與對 role=node 裝置的實際行為**：scope 已足（§5.4），但實際撤銷尚未實跑（唯讀驗證不含異動）；實作 revoke 端點前建議對測試裝置實跑一次 remove＋重綁。（原 §10 Q3 殘餘）
- **[爭議] `operator.talk.secrets` 於 Android client 是否被濾掉**（server 給、client 丟）——影響手機能否進行 secrets-gated 對話。（§4.8、§10 Q8 後半）
- **[新・PoC log 實測] `gateway.trustedProxies` 未設定**：gateway 看不到真實 client IP、origin 靠 `dangerouslyAllowHostHeaderOriginFallback` 放行——屬安全強化待辦。
- **[新・PoC 實測] App「Host」欄位預設 `127.0.0.1`**：QR 的 url 是否自動覆寫該預設仍待確認，影響「純掃一下即連」的 UX。（runbook §5.3/§11）
- **[被 KILLED，勿當事實]** 「配對是 WS 連線的信任邊界、核准一律手動、使用者在 App 三選一 discovery」——以上均經查證推翻，正確理解見 §4.2、§4.7。

**iClawAgent 端的不確定**
- 18789 公網暴露的現況與舊 feasibility 文件衝突（§5.2），需以實機確認為準。
- Zeabur「單一 service 單一 public HTTP port」限制是否為長期架構約束（`INC-2026-04-11` 標 exec relay 為暫時 TODO），影響方案 A/C 取捨。
- 公網 wss 經 Zeabur ingress 的 TLS 終止/協定塑形是否對 Gateway 透明（cipher/協定協商）——未確認。
- 行動 App alpha 階段（§1）：行為可能在版本間變動，整合需鎖定 gateway/app 版本基線。

**其他開放問題（非阻斷，但影響細節）**
- bootstrapToken TTL、是否可中途刷新/撤銷、是否單次使用、是否含 gateway 指紋/憑證 pinning。（OpenClaw mobile pairing open questions）
- 連線嘗試的 rate limit / timeout；Android 是否支援瀏覽器外的 universal link。
- 綁定 token 是否該有 TTL、是否允許單一實例多綁定（iClawAgent 產品決策）。
- 綁定流程放 onboarding 還是 post-setup（產品決策）；是否強制 QR 還是 copy-paste 即可（產品決策）。

---

## 10. 待釐清問題

（原始提問清單未收錄於此公開版本；未確認事項見 §9。）

---

## 11. 參考來源

**OpenClaw 文件（docs.openclaw.ai 與本機 `openclaw/docs/`）**
- `platforms/android.md`、`platforms/ios.md`（連線 runbook、discovery、wss 要求、自動核准範例）
- `gateway/discovery.md`（三種 discovery、明文 ws 限制）
- `gateway/pairing.md`（配對概念、approve 流程、node 指令 gating 2026.3.31+、CIDR 自動核准、`/pair qr`）
- `gateway/protocol.md`（WS RPC v3 握手、device token、bootstrap、setup-code connect 回應）
- `gateway/remote.md`（非 loopback bind 安全規則、trusted-proxy）
- `gateway/tailscale.md`（Tailscale Serve/Funnel、identity header）
- `gateway/configuration-reference.md:615`（autoApproveCidrs）
- `cli/qr.md`（`openclaw qr` 旗標、bootstrapToken、wss 要求、`secrets.resolve` 版本相依）
- `channels/pairing.md`、`channels/telegram.md`（setup code 內容、operator handoff 的文件矛盾）

**OpenClaw 原始碼（本機 `openclaw/`）**
- `apps/shared/OpenClawKit/Sources/OpenClawKit/DeepLinks.swift`、`apps/ios/Sources/Onboarding/{OnboardingWizardView,QRScannerView}.swift`、`apps/ios/Sources/Info.plist`、`apps/ios/Config/Signing.xcconfig`
- `apps/android/app/src/main/java/ai/openclaw/app/ui/{GatewayConfigResolver,ConnectTabScreen}.kt`、`apps/android/app/build.gradle.kts`、`apps/android/.../GatewaySessionInvokeTest.kt`
- `src/pairing/setup-code.ts`、`src/infra/{device-bootstrap,device-pairing,node-pairing,pairing-token}.ts`、`src/shared/device-bootstrap-profile.ts`
- `src/gateway/server-methods/devices.ts`、`src/gateway/node-pairing-auto-approve.ts`、`src/gateway/server/{http-listen.ts,ws-connection/message-handler.ts}`、`src/cli/{qr-cli,devices-cli}.ts`、`src/config/{paths,types.gateway}.ts`、`packages/gateway-protocol/src/schema/frames.ts`、`extensions/device-pair/index.ts`

**iClawAgent（本機 `iclawagent/`）**
- `iclawagent-app/packages/orchestrator/src/providers/zeabur-provisioner.ts`、`src/services/provision.ts`、`src/routes/instances.ts`
- `iclawagent-app/packages/iclaw-openclaw-proxy/`：`README.md`、`src/middleware/admin-auth.ts`、`src/routes/admin.ts`、`src/services/{gateway-rpc,workspace-files}.ts`、`src/env.ts`
- `iclawagent-app/packages/portal-api/src/routes/{workspace,instances,telegram,sidecar}.ts`、`src/services/orchestrator-client.ts`
- `iclawagent-app/apps/portal-web/src/components/use-openclaw-gateway.ts`、`src/lib/{api,onboarding}.ts`、`src/app/(dashboard)/{dashboard,workspace,settings,telegram}/page.tsx`
- `iclawagent-app/packages/shared/src/types.ts`、`iclawagent-app/supabase/migrations/00001_initial_schema.sql`
- `iclawagent-spec/system-design/network-contract.md`、`iclawagent-spec/system-design/future/iClawAgent-portal-openclaw-control-ui-feasibility-and-safety-design.md`
- `docs/incidents/INC-2026-04-11-zeabur-telegram-webhook-port-limitation.md`、`INC-2026-03-22-config-sync-6pn-ipv6.md`
- `iclawagent-spec/review/phase-0-validation-report.md`

**線上**
- `https://docs.openclaw.ai/platforms/android`、`/platforms/ios`、`/cli/qr`、`/gateway/{pairing,protocol,remote,discovery,tailscale}`
- `https://play.google.com/store/apps/details?id=ai.openclaw.app`（Android 發佈）
- `https://apps.apple.com/us/app/openclaw-ai-that-does-things/id6780396132`（iOS 發佈）
