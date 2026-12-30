# OpenClaw 行動 App 綁定 — 最小手動 PoC Runbook（0701）

> 目的：在「不新增任何產品程式碼」的前提下，用「一個已在運行的會員 instance」手動驗證前置分析中兩個載重未確認點（Q-A / Q-B）。
> 對照畫面：OpenClaw 手機 App 的「Gateway Setup / Connect to your Gateway」畫面（截圖檔：`iclawagent-spec/survey/openclaw-mobile-app-setup-gateway.jpg`）。
> 前置分析：`iclawagent-spec/survey/openclaw-mobile-app-binding-integration-analysis-0701.md`。
>
> **修訂（v2, 0701）：** 本版新增「方式一（官方推薦）：`openclaw qr` setup-code / QR 綁定路徑」，並更正 auth 模型——經源碼查證，**把 DB `gateway_token` 原樣貼進 App「Token」欄位並不足以建立 role=node 連線**（會在 device-identity 握手階段被拒，連 pending pairing 都不會產生）。故舊版視為「主要路徑」的手動 raw-token 流程，本版**降級為 fallback / 傳輸層診斷**。QR/setup-code 才是唯一能達到「可用 node session」的最小路徑。Q-A/Q-B 框架、5 分鐘 pending TTL、exec 路徑、TLS 終止拓樸、`autoApproveCidrs` 不可行、pending 檔名歧義、決策樹等仍沿用（決策樹與步驟已同步更新為 QR-first）。
>
> 標註慣例：iClawAgent 路徑以 `iclawagent-app/...:NN` 標註；OpenClaw gateway 原始碼以 `src/...:NN` 標註（即 OpenClaw repo 內的相對路徑）。凡屬「研究向量單一來源、未交叉驗證」或「跨研究向量說法不一致」者，明確標示為「未確認」並附 fallback。

---

## 0. 執行結果（2026-07-01 實測：Q-A PASS + Q-B PASS）

> 本 PoC 已於 2026-07-01 對 instance `openclaw-inst0008.zeabur.app` 實機執行，**方式一（掃 QR / setup-code）綁定成功、且靜默自動核准**。兩個載重未確認點皆 **PASS**，架構走向確定為**方案 A**（不需方案 C）。

**驗收判定**
- **Q-A PASS ✅**：手機（公網）掃 QR 後，gateway 出現一條持續的已認證 WS session（`conn=<id>`），持續成功呼叫 operator RPC（`agents.list`、`channels.status`、`exec.approval.list`、`cron.status`、`node.list`、`usage.status`、`models.authStatus`、`skills.status`、`doctor.memory.status` 皆 `✓`）。→ **Zeabur ingress 確實把 WebSocket Upgrade 代理進 container:18789**，這是先前最大的未知，現已證實可行。
- **Q-B PASS ✅**：**無需**手動 `openclaw devices approve`——setup-code bootstrapToken 觸發**靜默自動核准**，App 直接進入可用 operator session（對照 §5.3 步驟 5「靜默自動核准」）。

**實測得到的新事實（據此更新分析）**
1. **公網 `*.zeabur.app` 會轉發 WS Upgrade。** 連線鏈路為 手機 → Cloudflare（log `fwd=203.0.113.20`）→ Zeabur ingress → `10.42.0.20:18789`。這一條就決定了整個架構走方案 A。
2. **手機 App 綁定後以 operator（bounded handoff）身分運作**，能驅動 chat/agents/channels 等 operator 介面——經此**實測證實**前置分析 §4.3 的文件矛盾中，「setup-code 會發 operator handoff token」為真（`telegram.md:489` 的 node-only 不適用此流程）。
3. **App 缺 `operator.pairing` scope（正常、無害）。** log 反覆出現 `✗ device.pair.list … missing scope: operator.pairing`——這是 App 自身的裝置管理 UI 嘗試列配對、被 bounded profile（`operator.approvals/read/talk.secrets/write`，不含 `operator.pairing`）擋下。**與綁定成敗無關**，符合源碼 §4.8。對方案 A 的意義：**列出/核准配對必須由 sidecar 用具足夠 scope 的憑證做，不能靠 App 自己**。（此點已於 2026-07-02 補測解除：sidecar 同款 CLI 路徑的 device identity 具 `operator.pairing`＋`operator.admin`，container 內實跑 `device.pair.list` 成功；詳見前置分析 §5.4。）
4. **`gateway.trustedProxies` 未設定（config gap）。** log：`Proxy headers detected from untrusted address … Configure gateway.trustedProxies`；目前 origin 靠 `dangerouslyAllowHostHeaderOriginFallback=true` 放行（log 有對應 security warning）。影響：gateway 看不到手機真實 IP（再次印證 `autoApproveCidrs` 對行動裝置不可行），且屬安全強化待辦。
5. **一條與手機無關、可忽略的失敗連線：** `conn=<id> client=openclaw-control-ui … HeadlessChrome … reason=token_missing … code=1008`——這是某瀏覽器/探針開 **Control UI 網頁**沒帶 token 被拒（Control UI 正確地 token-gated），**不是手機 App**。
6. **Host 欄位預設 `127.0.0.1`**：操作者手動改填公網 wss URL 後成功；「QR 是否會自動覆寫該預設」待確認（見 §5.3、§11）。

**結論**：端到端可行 → 推進**方案 A**（portal-web 顯示 setup-code QR + sidecar 配對端點）。方案 C 擱置。詳見第 13 節。

---

## 1. 目標與驗收標準

**本 PoC 不需改任何程式碼。** 全程只做三件事：在手機 App 掃 setup code / 填連線輸入、在 Zeabur container 內讀 log / 跑 `openclaw qr` 與 `openclaw devices` / `openclaw nodes` CLI、肉眼判讀結果。不重啟 gateway、不改 config、不動 DB、也不自行啟第二個 gateway。

本 PoC 要回答兩個載重未確認點：

- **Q-A：公網 `https://openclaw-{serviceName}.zeabur.app`（Zeabur ingress 443 → container 18789）端點，是否真的會把「遠端 OpenClaw 行動 node 的 WebSocket RPC 連線」代理進 gateway？**
  - 背景：gateway 在 container 內以 plain HTTP `--bind lan --port 18789` 啟動、且沒有 `--tls`（`iclawagent-app/packages/orchestrator/src/lib/bootstrap-cmd.ts:31`），TLS 由 Zeabur ingress 終止。Zeabur 只暴露 gateway 一個 HTTP port（`iclawagent-app/packages/orchestrator/src/providers/zeabur-provisioner.ts:249-253`）。問題是該 HTTP route 是否支援 WebSocket Upgrade、而非僅一般 HTTP。
  - **PASS 條件（用方式一觀察）**：App 從手機（非區網、走公網 `wss://`）掃描 container 產生的 setup code 後，gateway 端可觀察到「node 連線確實抵達」——log 出現 node 連線 / `device.pair.requested` 廣播（見步驟 2），並且進一步「產生一筆 pending pairing requestId」**或**「因 setup-code bootstrapToken 靜默自動核准而直接註冊為已配對 node」。
  - **FAIL 條件**：App 端 TLS 握手失敗 / 連上後立即斷線 / 無限重連；且 gateway 端「完全沒有」對應的 node 連線 log。代表 ingress 沒有把 WS Upgrade 代理進來。
  - **傳輸層弱訊號（方式二 fallback）**：即便用「手動 URL + raw token」被 device-identity 拒絕（見第 6 節），只要 gateway log 出現對應的 `reject-device-required` / `device identity required` 拒絕行，也**能單獨證明「WS Upgrade 有被代理進 gateway」**（Q-A 的傳輸層成立），只是這條路不會產生 pending 也不會有 node session。

- **Q-B：node 連上後，App 是否真的進到「可用的 session」？**
  - 背景：走方式一（setup-code）時，核准可能是「靜默自動核准」（bootstrapToken 的 bounded profile 比對成立時），也可能仍需在 container 內手動 `openclaw devices approve <requestId>`（`openclaw qr` 的輸出本身即提示掃描後用 `openclaw devices list` / `openclaw devices approve <requestId>` 核准，`docs/cli/qr.md:49-51`、`src/cli/qr-cli.ts:246-248`）。核准是 `device.pair.approve` RPC（`src/gateway/server-methods/devices.ts:217`）。
  - **PASS 條件**：node 在 `openclaw nodes status` 顯示為 connected（步驟 4 驗收），且 App 能實際使用（看到 session / agent，能送一則訊息並得到回應）。
  - **FAIL 條件**：setup code 掃描 / approve 後，App 仍停在 pending、或持續重連、或 `openclaw nodes status` 一直查不到該 node。

> Q-A 與 Q-B 為串接關係：Q-A FAIL 時 Q-B 無法驗證。

---

## 2. 三種 token 不可混用（先釐清，全篇據此）

OpenClaw 綁定牽涉三個「來源、用途、生命週期都不同」的 token。本 PoC 每一步用到的是哪一個，務必分清：

| Token | 是什麼 / 從哪來 | 生命週期 | 本 PoC 在哪一步用 |
|---|---|---|---|
| **① console / operator 登入 token** | 操作者登入 OpenClaw console / operator 介面用的憑證。與本 PoC 的 node 綁定**無關**。（注意：setup code 內另含一枚「bounded operator handoff」子 token，那是 setup code 的一部分、scope 受限，不是這個 console token，`docs/cli/qr.md:38-39`。） | 依 operator 登入而定 | **不使用** |
| **② gateway auth token（= DB `instances.gateway_token`）** | provisioning 把 gateway 設成 TOKEN 模式 `gateway.auth = { token: gatewayToken }`（`iclawagent-app/packages/orchestrator/src/services/provision.ts:491-494`），token 產生於 `provision.ts:101 generateToken(32)`。32-byte hex。 | 長期（隨 instance） | 步驟 1 生成 setup code 時（可選 `--token` 覆寫，或直接讀 config）；步驟 3 container 內 CLI（`--token`）；步驟 4 驗收 CLI（`--token`）。 |
| **③ mobile node bootstrapToken（藏在 setup code 內）** | `openclaw qr` 產生的 setup code payload = `{ url, bootstrapToken }`（`src/pairing/setup-code.ts:32-35`）。bootstrapToken 是短期 bearer，**不是** gateway token（`docs/cli/qr.md:37`）；帶內建 `node` 角色（scopes `[]`）+ bounded operator handoff（`docs/cli/qr.md:38-39`）。 | 短期，TTL 10 分鐘（`src/infra/device-bootstrap.ts:22-23 DEVICE_BOOTSTRAP_TOKEN_TTL_MS`），首次使用後綁定該裝置身分。 | 步驟 1 由手機 App 消費（掃 QR / 貼進「Setup code」欄）。**這才是 App 端方式一實際拿去連線的憑證。** |

> 一句話：**方式一（官方推薦）手機端用的是 ③ bootstrapToken，不是 ② gateway_token。** ② gateway_token 只在 container 內部（生成 setup code、跑 CLI、驗收）出現，**不會**貼進 App 的「Token」欄位。舊版把 ② 直接貼進 App 的做法，就是把「gateway auth token」誤當成「node 連線憑證」——這正是 v2 要更正的混淆。
>
> 三者各自 `generateToken(32)`：`gateway_token` 不等於 `sidecar_admin_token`、也不等於 `hooks_token`（見 `provision.ts:101-103`）。本 PoC container 內用的是 **`gateway_token`**。

---

## 3. 前置條件

需要先備齊以下項目：

1. **一個 `status='running'` 的會員 instance（Zeabur provider）。** 注意：早期 Fly.io instance 的 `public_endpoint` 可能為 NULL（該欄位於 migration `00006_instances_provider.sql` 才加入），本 PoC 必須挑 Zeabur 上、`public_endpoint` 非空的 instance。
2. **operator 對該 instance 所屬 Zeabur service 的 exec 與 log 存取權**（Zeabur dashboard 帳號，或可呼叫 Zeabur GraphQL API 的 token）。
3. **一支安裝了 OpenClaw 行動 App 的手機**，且該手機走「公網」（行動網路或非區網 Wi-Fi 皆可，重點是它**不**在 gateway 的區網內）。

要蒐集的兩個關鍵值與取得方式（這兩個值沒有任何公開 API 會回傳，必須直接查 Supabase）：

| 需要的值 | 來源欄位 | 取得方式 |
|---|---|---|
| 公網端點 | `instances.public_endpoint` | 直接查 Supabase。型別定義見 `iclawagent-app/packages/shared/src/types.ts:173`。 |
| Gateway 連線 token（② gateway auth token） | `instances.gateway_token`（32-byte hex） | 直接查 Supabase。型別定義見 `iclawagent-app/packages/shared/src/types.ts:164`；產生於 `iclawagent-app/packages/orchestrator/src/services/provision.ts:101 generateToken(32)`。 |
| Zeabur service / env id（步驟 3、4 exec 用） | `instances.zeabur_service_id` / `instances.zeabur_environment_id` / `instances.zeabur_project_id` | 直接查 Supabase（`iclawagent-app/packages/shared/src/types.ts:170-172`）。 |

> **note：③ bootstrapToken 不在 DB 內。** 它是步驟 1 由 `openclaw qr` 在 container 內即時產生的（設定讀取 + 本地簽發，`src/pairing/setup-code.ts`、`src/infra/device-bootstrap.ts`），不需要、也查不到預先儲存的值。
>
> 為什麼必須查 DB：`orchestrator` 的 instance API 在 `toResponse()` 會刻意省略 `public_endpoint` 與 `gateway_token`（`iclawagent-app/packages/orchestrator/src/routes/instances.ts` 的回應序列化），backoffice 也未暴露這些欄位。它們只存在於 `instances` 表供維運使用。

---

## 4. 步驟 0：取得連線輸入

對選定的 instance（以 member UUID 篩選），在 Supabase Studio 或 CLI 執行：

```sql
SELECT id, member_id, status, provider,
       public_endpoint, gateway_token,
       zeabur_service_id, zeabur_environment_id, zeabur_project_id
FROM instances
WHERE status = 'running' AND member_id = '<MEMBER_UUID>';
```

**(a) 取得 wss URL：**
- 取 `public_endpoint`（形如 `https://openclaw-abcd1234.zeabur.app`），把 scheme 由 `https://` 換成 `wss://`，得到：
  `wss://openclaw-{serviceName}.zeabur.app`
- **不需**指定 port：`wss://`（TLS）在 App 端預設埠就是 443（`DeepLinks.swift:119-129`，前置分析 §4.1）。Zeabur ingress 443 → container 18789 的對應由平台處理。
- DB 存的是 `https://`（`zeabur-provisioner.ts:71-75`），setup code 內的 `url` 與 App 的 WebSocket 都需要 `wss://`，所以這一步的 scheme 置換是必須的，不要把 https 或 localhost 貼進去。**特別提醒：setup code 內嵌的 `url` 必須是這個公網 `wss://`，絕不能是 `ws://127.0.0.1:18789`**（否則手機拿到的是連不到的 loopback 位址）。

**(b) gateway_token（② gateway auth token）該用在哪：**
- 步驟 1 生成 setup code：`openclaw qr` 預設讀 container config 內已設好的 `gateway.auth.token`；可用 `--token <gateway_token>` 明確覆寫（見步驟 1）。
- 步驟 3 / 步驟 4 的 container 內 CLI：以 `--token <gateway_token>` 對本地 gateway RPC 認證。
- **`gateway_token` 不貼進 App 的「Token」欄位（方式一不用）。** App 端方式一用的是 setup code（內含 ③ bootstrapToken）。舊版把 `gateway_token` 貼進 App Token 欄的做法，見第 6 節「方式二 fallback」的說明與其失敗原因。

---

## 5. 步驟 1（方式一，官方推薦）：用 `openclaw qr` setup-code / QR 綁定

這是官方 App 首頁「**Scan setup code**」入口對應的正規流程，也是唯一能達到「可用 node session」的最小路徑（原因見第 6 節 auth 模型）。做法：在 container 內用 `openclaw qr` 產生一組帶公網 `wss://` 的 setup code，手機掃描或貼入即完成 node bootstrap。

### 5.1 在 container 內生成 setup code

先選一個 exec 進 container 的方式（見步驟 3 對 exec 路徑的說明；建議 Zeabur dashboard 的 service Terminal）。在 container 內執行：

```sh
# 只印 setup code 字串（最適合複製到 App 的「Setup code」欄）
openclaw qr --setup-code-only --url wss://openclaw-{serviceName}.zeabur.app

# 若想同時看 ASCII QR（可直接用手機鏡頭掃），去掉 --setup-code-only：
openclaw qr --url wss://openclaw-{serviceName}.zeabur.app
```

要點（皆有源碼佐證）：
- `--url wss://...` 會被塞進 setup code payload 的 `url`，也就是**手機日後要連的公網端點**（`src/cli/qr-cli.ts:107` 註冊 `--url`；`:190-206` 把 explicitUrl 當 publicUrl 傳給 `resolvePairingSetupFromConfig`）。
- **不要**在 `openclaw qr` 加 `--url ws://127.0.0.1:18789`。`127.0.0.1:18789` 是 gateway 自己的 RPC 監聽位址（給 CLI/自身用），**不是** setup code 要給手機的位址；`openclaw qr` 是本地讀 config 產生 code，不需要另外指定 RPC url（研究向量 qr-setupcode corrections）。
- `--token <gateway_token>`（② gateway auth token）**為可選**：container config 已設好 `gateway.auth.token`（`provision.ts:491-494`），所以本地跑通常不必帶；帶了則覆寫「bootstrap flow 要對哪個 gateway token 認證」（`src/cli/qr-cli.ts:109`、`:158-162` 會把 `auth.mode` 設為 `token`；`docs/cli/qr.md:28`）。若要顯式、可重現，建議帶上與 DB 相同的 `--token <gateway_token>`。
- `--password`、`--token` 互斥（`src/cli/qr-cli.ts:116-118`）。本平台是 TOKEN 模式，不用 password。
- **不要**加 `--remote`：`--remote` 會改用 `gateway.remote.url` 並在無顯式 token 時走遠端 `secrets.resolve` 解析（`src/cli/qr-cli.ts:138-146`）；我們是本地容器內產生、直接用 `--url` 指定公網端點即可。

輸出會包含：一段 `Setup code:`（base64 的 `{url, bootstrapToken}`，`src/pairing/setup-code.ts:32-35,370-373`）、`Gateway:` 顯示的公網 url，以及「掃描後如何核准」的提示（`openclaw devices list` / `openclaw devices approve <requestId>`，`src/cli/qr-cli.ts:229-249`）。

> setup code 內是**短期 bootstrapToken（TTL 10 分鐘，`src/infra/device-bootstrap.ts:22-23`）**，不是 gateway token（`docs/cli/qr.md:37`）。把它當密碼看待，10 分鐘內完成掃描 / 貼入。首次使用後 bootstrapToken 綁定該裝置身分（同一 token 不可再綁到另一台裝置）。

### 5.2 版本閘門檢查（`secrets.resolve`）：偵測太舊的 gateway

`openclaw qr` 這條路徑依賴 gateway 支援 `secrets.resolve` RPC；太舊的 gateway 會回 unknown-method 錯誤（`docs/cli/qr.md:48`）。

- **如何偵測「太舊」：** 直接跑上面的 `openclaw qr --setup-code-only --url wss://... [--token <gateway_token>]`。
  - 成功 → 印出一段 setup code，代表版本 OK，繼續 5.3。
  - 失敗且錯誤訊息**同時**含 `secrets.resolve` 與 `unknown method` / `method not found` / `does not support required method`（偵測邏輯 `src/cli/command-secret-gateway.ts:459-470 isUnsupportedSecretsResolveError`；user-facing 例：`active gateway does not support secrets.resolve`）→ 該 instance 的 OpenClaw gateway 版本**太舊、不支援 setup-code 路徑**。
- **緩解 / 繞過：** 遠端 `secrets.resolve` 呼叫只在 `--remote` 且未顯式帶 `--token`/`--password` 時觸發（`src/cli/qr-cli.ts:138`；呼叫點 `src/cli/command-secret-gateway.ts:484-527 callGatewaySecretsResolve`，`requiredMethods:['secrets.resolve']`）。所以**不加 `--remote`、並顯式帶 `--url` + `--token`**，可讓 CLI 純本地讀 config、本地簽發 bootstrapToken，避開遠端 resolve。若這樣仍失敗於 `secrets.resolve` unsupported，代表本地 setup-code 產生路徑本身也需要新版 gateway → **方式一在該映像上不可用**：改升級 composite OpenClaw 映像，或退回**方案 C**（第 13 節）。

### 5.3 對照 App 畫面完成綁定

對照截圖 `openclaw-mobile-app-setup-gateway.jpg`（入口：「Scan setup code」「Nearby gateway」「Enter gateway URL」+ Advanced 欄位 + 底部「Pair with Gateway」）：

1. 點 **「Scan setup code」**，用相機掃 5.1 印出的 ASCII QR；
   或若走 `--setup-code-only`：把印出的 setup code 字串**貼進 Advanced 的「Setup code」欄位**。
2. **確認「Host」欄位不是預設的 `127.0.0.1`；實測時操作者手動改填 `wss://openclaw-{serviceName}.zeabur.app`（勿漏）。** 依源碼，setup code payload 已內含 `url`（`src/pairing/setup-code.ts:32-35`），掃碼後理論上應覆寫此欄；**但實測 Host 欄位預設顯示 `127.0.0.1`（loopback，手機連不到）**，故保險做法是手動把 Host 覆蓋成該公網 `wss://` URL，避免 App 誤用預設的 loopback。（此步是否為「必要」尚未完全確定——操作者 2026-07-01 掃碼 + 手動填 Host 後即連線成功，無法排除只靠 QR 的 `url` 也能成功；「QR 的 url 是否會自動覆寫 Host 的 127.0.0.1 預設」列入前置分析 §10 待 OpenClaw 確認，這對方案 A「掃一下就連」的免手動 UX 很關鍵。）若 App 版本把 Host / Port 拆成兩欄，則 Host 填主機名 `openclaw-{serviceName}.zeabur.app`、Port 填 `443`、TLS pill 切成 on（等效於 `wss://` + 443）。
3. **「Token」欄位留空、「Password」欄位留空。** 方式一的憑證已在 setup code 內（③ bootstrapToken）；不要另外填 ② gateway_token（那是方式二 fallback 才會誤用的欄位）。
4. 點底部 **「Pair with Gateway」**。App 會自行產生裝置金鑰對，用 setup code 內的 bootstrapToken 走 bootstrap 流程。
5. 之後可能出現兩種情形，皆屬正常：
   - **靜默自動核准**：bootstrapToken 的 bounded profile 比對成立時，node 直接被核准、無需人工 approve（研究向量 node-auth-model）。
   - **待核准**：gateway 產生一筆 pending requestId，需在 container 內 `openclaw devices approve <requestId>`（步驟 3）——這正是 `openclaw qr` 輸出提示的流程。

### 5.4 為什麼「Nearby gateway」用不到

「Nearby gateway」是 Bonjour / mDNS 區網探索（截圖顯示「No gateway found」）。對雲端 gateway 永遠無效：
- 雲端 gateway 不在手機的區網內，mDNS 不可能跨網段找到它。
- 本平台 gateway 探索預設就是**關閉**——bootstrap 種子 config 是 `{"discovery":{"mdns":{"mode":"off"}}}`（`iclawagent-app/packages/orchestrator/src/lib/bootstrap-cmd.ts:48`）。

---

## 6. 步驟 1（方式二，fallback / 傳輸層診斷）：手動 URL + raw gateway_token

> **auth 模型裁決（高信心，源碼查證）：把 raw `gateway_token` 貼進 App「Token」欄位 + 手動 `wss://` URL，並不是連上 role=node 的有效方式。** 這條路會在 **device-identity 握手階段就被拒**，**在任何 pending pairing 產生之前**。因此本版把它從「主要路徑」**降級為 fallback / 純傳輸層診斷**。

**為什麼無效（源碼鏈）：**
- node 角色**永遠**需要 device identity：`roleCanSkipDeviceIdentity(role, sharedAuthOk)` 只有 `role === 'operator'` 才回 true（`src/gateway/role-policy.ts:19-21`）。node 不論 shared auth 是否正確都回 false。
- 因此對「只有共享 gateway token、沒有 device identity」的 node 連線，連線政策落到 `reject-device-required`（`src/gateway/server/ws-connection/connect-policy.ts:142-148`）。
- 握手處理在 device-less 分支直接 `markHandshakeFailure("device-required")`、回 `DEVICE_IDENTITY_REQUIRED` 並 `close(1008)`（`src/gateway/server/ws-connection/message-handler.ts:930-937`）；這**早於** node pairing 的 `reconcileNodePairingOnConnect`（約 `message-handler.ts:1622`，在此之前就已 close）。→ **不會**建立 pending requestId，`openclaw devices list` 不會出現任何待核准項，也**到不了可用 node session**。
- 對比：只有 setup-code 的 ③ bootstrapToken 能透過 bounded profile 比對走 bootstrap（甚至靜默自動核准），這是 raw gateway token 做不到的（`src/infra/device-bootstrap.ts` bootstrap 綁定；node-auth-model 研究向量）。

**那這條路還留著做什麼——只當「傳輸層探針」：**
- 即便一定被拒，只要 gateway log 出現該連線對應的拒絕行（`reject-device-required` / `device identity required`，或 `unauthorized ... role=node ... reason=...`，`message-handler.ts:823`、`:930-937`），就**證明了 Zeabur ingress 有把 WS Upgrade 代理進 gateway**（Q-A 傳輸層成立）。
- 但它**不能**驗證 Q-B，也**不會**產生 pending。若要判 Q-A/Q-B 全鏈路 PASS，一律以**方式一**為準。

**操作（僅作診斷）：** 於 App 點「Enter gateway URL」→ URL 填 `wss://openclaw-{serviceName}.zeabur.app`（或 Advanced：Host=`openclaw-{serviceName}.zeabur.app`、Port=`443`、TLS pill=on）→「Token」填 `gateway_token`、Password 留空 →「Pair with Gateway」→ 到步驟 2 看 gateway log 是否出現「連線抵達但被 device-identity 拒絕」的行。看完即可，不必期待它成功。

> 公網主機用明文 `ws://` 會被 App fail-closed 拒絕（`DeepLinks.swift:120-122`、`GatewayConfigResolver.kt:162-164`，前置分析 §4.1；亦見 `docs/cli/qr.md:40` 對 public `ws://` 的 fail-closed）。遠端公網一律 TLS=on（`wss://`）。

---

## 7. 步驟 2：在 Gateway 端觀察

目標：確認「步驟 1 的連線是否真的抵達 gateway」以及「是否產生了 pending requestId 或已配對 node」。先選定 exec 進 container 的方式（步驟 3），然後做下面任一觀察。

**(A) 即時 tail gateway log（最直接的 Q-A 訊號）**

gateway 由 supervisor loop 以 `node openclaw.mjs gateway ...` 啟動，log 走 stdout，由 Zeabur 容器 log 收集（`bootstrap-cmd.ts:30-39`、`zeabur-provisioner.ts` 啟動片段）。

- 最簡單：開 **Zeabur dashboard 該 service 的 Logs / Container Logs 分頁**即時觀看（SKILL 未記載 Zeabur 有即時 tail log 的 GraphQL API，故 dashboard 是最穩的方式——**未確認**是否有 API 可串流 log）。
- 也可在 container 內 `tail -f /tmp/sidecar.log` 看 sidecar 輸出（`zeabur-provisioner.ts:244`），但 gateway 本身 log 在 stdout，不在該檔。

要找的 log 字串 / 狀態：
- （方式一，正向）node 連線抵達並要求配對：`device.pair.requested` 廣播（`src/gateway/server/ws-connection/message-handler.ts:1327`），或 `device pairing ...` 相關行；靜默自動核准時可能直接看到 node 註冊而非 pending。
- （方式二，傳輸層弱訊號）連線抵達但被 device-identity 拒：`reject-device-required` / `device identity required` close(1008)（`message-handler.ts:930-937`）。此行證明 WS Upgrade 有進來。
- （FAIL 判讀）auth 被拒：`unauthorized conn=... role=node ... reason=...`（`message-handler.ts:823`），`reason` 可能是 `token_missing` / `token_mismatch` / `device_token_mismatch` / `scope_mismatch`。
- node 缺少 / 無效 device 簽章：走 `rejectDeviceAuthInvalid`（`message-handler.ts:941-962`），屬「device-auth-invalid」握手失敗。

**(B) 讀 pending pairing 檔（確認 requestId 已建立）**

state root 為 `/root/.openclaw`（`OPENCLAW_STATE_DIR`，由 volume 掛載；`bootstrap-cmd.ts:14-17`、`zeabur-provisioner.ts:255`）。pending 配對檔的確切檔名在不同研究向量間「不一致」，且可能隨 OpenClaw 版本而異——**未確認**，兩個路徑都查：

- `/root/.openclaw/nodes/pending.json`（node 角色配對；`src/infra/pairing-files.ts:8-16 resolvePairingPaths(root,'nodes')` → `nodes/pending.json`、`nodes/paired.json`；`src/infra/node-pairing.ts:252-287` 以 `randomUUID()` 產生 requestId）。
- `/root/.openclaw/devices/pending.json`（device 配對；同一 `resolvePairingPaths` 以 `'devices'` 子目錄）。

兩者皆以 requestId（UUID）為 key。**建議優先用步驟 3 的 `openclaw devices list` CLI 取得 requestId**（CLI 是穩定介面，不受檔名差異影響），直接讀檔僅作為 CLI 失效時的 fallback。

> **pending requestId 有 5 分鐘 TTL**（`src/infra/device-pairing.ts:162`，`PENDING_TTL_MS = 5*60*1000`）。逾時會被清掉，node 重連會產生「新的」requestId（`src/infra/node-pairing.ts:252-287` 的 reconcile 會用新 requestId 取代舊的）。觀察與核准要在這 5 分鐘窗口內完成，且務必核准**最新**的 requestId。
>
> 別和 setup code 的 ③ bootstrapToken 10 分鐘 TTL 搞混：那是「setup code 多久內要被掃」；這裡的 5 分鐘是「pending 配對請求多久內要被 approve」。

---

## 8. 步驟 3：手動核准配對（若未靜默自動核准）

**先選 exec 進 container 的路徑**（由簡到進階）：

- **最簡單（建議）：Zeabur dashboard 的 service Terminal / exec 主控台**——瀏覽器直接開 container shell，貼指令即可，不需任何 API token。
- **可程式化替代：zeabur-api skill 的 `executeCommand` GraphQL mutation**——`executeCommand(serviceID, environmentID, command: [String!])` 回傳 `{ exitCode, output }`，同步等待、無短 timeout（zeabur-api `SKILL.md`；wrapper 見 `iclawagent-app/packages/orchestrator/src/providers/zeabur-provisioner.ts:112-141`）。注意：(1) PROJECT_ID 要用純 hex、**不要**帶 `project-` 前綴，否則 UNAUTHORIZED；(2) output 換行是 `\r\n`。
- **不建議**為了這個 PoC 走 orchestrator 的 `executeCommand` wrapper：目前沒有任何公開 API 會把它暴露出來。

**核准步驟（在 container 內）：**

CLI binary 在映像內以 `/usr/local/bin/openclaw` 提供（`Dockerfile.openclaw-sidecar` 繼承的 base image 有 symlink），也可用 `node openclaw.mjs ...`。

1. **列出 pending：**
   ```sh
   openclaw devices list --url ws://127.0.0.1:18789 --token <gateway_token>
   ```
   從輸出找到 `pending[].requestId`（`src/cli/devices-cli.ts:45-52`）。若走方式一且已靜默自動核准，這裡可能沒有 pending——直接跳步驟 4 用 `openclaw nodes status` 確認即可。

2. **核准（取最新 requestId）：**
   ```sh
   openclaw devices approve <requestId> --url ws://127.0.0.1:18789 --token <gateway_token>
   ```
   （`src/cli/devices-cli.ts:78-88`；內部呼叫 `device.pair.approve` RPC，`src/gateway/server-methods/devices.ts:217`。）`--latest` 旗標存在但僅供預覽選取（`src/cli/devices-cli.ts:83`、`devices-cli.runtime.ts:549-558 selectLatestPendingRequest`）；**實際 approve 請帶明確 requestId**，且因 re-pair 會用新 requestId 取代舊的（`devices-cli.runtime.ts:435-480`），一律核准最新那筆。

**為什麼 CLI 需要 `--url` + `--token`：** 本平台 gateway 以 `--bind lan`（0.0.0.0）啟動（`bootstrap-cmd.ts:31`），非 loopback bind 會強制要求 auth（`src/gateway/server-runtime-config.ts:154-158`）；而 provisioning 已在 config 設了 `gateway.auth.token`（`provision.ts:491-494`）。因此即使從 container 內連 `127.0.0.1:18789`，CLI 也要帶上與 DB 相同的 ② `gateway_token`。`--allow-unconfigured` 不會跳過 auth 檢查（只跳過 config mode 驗證）。

> **重要：不要重啟 gateway、也不要自訂一個新 `--token`。** 某些 clean-room 測試筆記建議「重啟 gateway 並帶一個臨時 `poc_token`」——那是在沒有既有 config 的空環境下做的，**不適用**於已 provision 的真實會員 instance（其 config 已含正確 `gateway_token`）。本 PoC 直接重用 DB 裡的 `gateway_token` 即可；重啟會打斷正在等待配對的 App 連線。
>
> **同理：不要另外執行 `openclaw gateway --port 18789 ...` 去「確認 gateway 在跑」**（見第 12 節官方文件對照）。gateway 已由 supervisor loop 常駐，另起一個會搶同一個 port、造成衝突。要確認 gateway 是否在跑，用 `pgrep -x openclaw` 或看容器 log。
>
> 若 CLI 回報 `gateway requires device pairing, but local fallback pairing state does not contain the gateway request.`（`src/cli/devices-cli.runtime.ts:155-179`）：代表沒連上 gateway 或 token 不符。先確認 `--token` 正確、gateway 確實在跑（`pgrep -x openclaw`）。

---

## 9. 步驟 4：驗收

**宣告 Q-A PASS：** 走方式一時，同時滿足
- App 端：掃 setup code / 貼入後點「Pair with Gateway」，沒有 TLS 握手失敗、沒有立即斷線。
- Gateway 端：步驟 2 觀察到 node 連線抵達的 log（如 `device.pair.requested`，或直接靜默自動核准的 node 註冊），且步驟 3 `openclaw devices list` 列出一筆 pending requestId（或已進入 paired）。
- （方式二弱訊號亦可佐證傳輸層：gateway log 出現 `reject-device-required` 也代表 WS Upgrade 有進來，但不足以宣告全鏈路 PASS。）

**宣告 Q-B PASS：** 在核准完成（自動或手動）後，用下列**驗證指令**確認 node 真的上線（Q-B 正向訊號）：

```sh
# 首選：人類可讀的 node 連線狀態表（內部呼叫 node.list RPC）
openclaw nodes status --url ws://127.0.0.1:18789 --token <gateway_token>
#   只看已連線者可加 --connected

# 等價的底層 RPC（若要看原始 JSON）
openclaw gateway call node.list --params "{}" --url ws://127.0.0.1:18789 --token <gateway_token>
```

- `openclaw nodes status` 實際呼叫 `node.list` gateway RPC（**不存在** `nodes.status` 這個 method），把結果整理成表（`src/cli/nodes-cli/register.status.ts:186-197`；handler `src/gateway/server-methods/nodes.ts:935-957`）。
- **PASS 判準**：該 node 出現在輸出、狀態為 connected（有 `connectedAtMs` / 標記為 connected）。搭配 App 端能看到 session / agent、送一則訊息並得到回應。
- Gateway 端旁證：log 出現核准成功 `device pairing approved device=... role=...`（`src/gateway/server-methods/devices.ts:279`）、並廣播 `device.pair.resolved`（decision=approved，`devices.ts:279-280`；node 亦有 `node.pair.resolved` 廣播 `src/gateway/server-methods/nodes.ts:812-821`）；paired 檔（`/root/.openclaw/nodes/paired.json`）新增該 nodeId。

兩者皆 PASS → 公網 wss node RPC（setup-code 綁定）與核准的端到端鏈路成立，可推進方案 A（第 13 節）。

---

## 10. 判讀決策樹（Failure modes → 意義 → 下一步）

以**方式一（setup-code）**為主判讀；方式二僅提供傳輸層弱訊號。

| 觀察到的現象 | 最可能的意義 | 對應 finding | 結論 / 下一步 |
|---|---|---|---|
| (a) App 掃 setup code 後連不上 / TLS 握手失敗 / 連上後立即斷線或無限重連，且 gateway 端**完全沒有**任何 node 連線 log（連 `reject-device-required` 也沒有） | Zeabur ingress 沒有把 WebSocket Upgrade 代理進 18789 | gateway 只暴露單一 HTTP port（`zeabur-provisioner.ts:249-253`）；gateway 為 plain、TLS 由 ingress 終止（`bootstrap-cmd.ts:31`） | **Q-A FAIL** → 走**方案 C**（自建 wss broker / 已知會轉發 WS Upgrade 的 reverse proxy 或 Tailscale Serve）。第 13 節。 |
| (b) `openclaw qr` 自己就報錯，訊息含 `secrets.resolve` + `unknown method`/`method not found`/`does not support required method` | 該 instance 的 gateway 版本太舊、不支援 setup-code 路徑 | `src/cli/command-secret-gateway.ts:459-470`、`:484-527`；`docs/cli/qr.md:48` | 先試「不加 `--remote` + 顯式 `--url` + `--token`」繞過遠端 resolve（步驟 5.2）；仍不行 → 升級 OpenClaw 映像，或**方案 C**。 |
| (c) App 連得上（gateway 有 socket log）、但 node 始終沒 connected、也沒 pending、也沒自動核准 | setup code 的 `url` 內嵌成 localhost 而非公網、或 bootstrap 流程被版本 / config 擋下 | 檢查 setup code 的 `Gateway:` 顯示是否為公網 `wss://`（步驟 5.1）；`resolvePairingSetupFromConfig`（`src/cli/qr-cli.ts:199-206`）；node 需 device identity（`role-policy.ts:19-21`） | 重生 setup code 確認 `--url` 為公網 wss；確認未誤用方式二。仍無 → 傾向 Q-A 邊界失敗，評估方案 C。 |
| (d) （方式二診斷）App 用手動 URL + raw `gateway_token`，gateway log 出現 `reject-device-required` / `device identity required` | node 缺 device identity 被握手拒；但 WS Upgrade 確有進來 | `role-policy.ts:19-21`、`connect-policy.ts:142-148`、`message-handler.ts:930-937` | **Q-A 傳輸層成立、但這條路到不了 node session**。改用**方式一**驗 Q-B。 |
| (e) log 出現 auth 被拒（`token_missing` / `token_mismatch` / `device_token_mismatch` / `scope_mismatch`） | token 填錯 / 值不符 / 請求了不該有的 scope | TOKEN 模式（`provision.ts:491-494`）；`message-handler.ts:823`；核准 scope 規則（`devices.ts:232-253`） | 確認 container CLI 的 `--token` 與 `gateway_token` 完全一致；方式一手機端不應填 token（憑證在 setup code 內），重試。 |
| (f) setup code 掃描後出現 pending / 或靜默自動核准，`openclaw nodes status` 顯示 node connected 且可用 | 公網 wss node RPC + setup-code 綁定端到端成立 | `device.pair.approve`（`devices.ts:217`）、approve log（`devices.ts:279`）、`nodes status`→`node.list`（`register.status.ts:197`） | **Q-A + Q-B PASS** → 推進**方案 A**（QR + 可程式化 approve）。第 13 節。 |

---

## 11. 觀察重點與已知陷阱

- **TLS 終止拓樸：** Zeabur 在 ingress（443）終止 TLS，把 plain HTTP 轉給 container 的 18789；gateway 自己跑 plain、沒設 `gateway.tls`（`bootstrap-cmd.ts:31`，未見 `--tls`）。意義：gateway 看到的是來自 proxy 的明文連線、不是 TLS；App 端 / setup code 內的 url 都是 wss。
  - bootstrap 已設 `gateway.controlUi.dangerouslyAllowHostHeaderOriginFallback=true`（`bootstrap-cmd.ts:51`），對 Control UI 的 host-header origin fallback 有幫助；但對 **node** 連線 origin 檢查本來就跳過（`message-handler.ts:710`），所以 node 的成敗與 origin 無關。
  - **forwarded header / trusted-proxy：** 目前 provisioning 未設 `gateway.trustedProxies`（`src/gateway/server/ws-connection.ts:231` 會讀此設定）。本 PoC 不依賴真實 client IP，所以不影響；但**若後續方案 A 想用 IP 規則自動核准，就會需要 trusted-proxy / forwarded header 才能拿到手機真實 IP**——這也是 autoApproveCidrs 不可行的根因之一（見下）。
- **setup code / `secrets.resolve` 版本需求：** 方式一整條路徑依賴 gateway 支援 setup-code / `secrets.resolve`（`docs/cli/qr.md:48`）。偵測與繞過見步驟 5.2。此前為前置分析 §9/§10 的「未確認」項，本版已以 `openclaw qr` 直接跑測落地為可操作檢查。
- **`autoApproveCidrs` 為何對行動裝置不可行：** 自動核准只比對 client IP，且要求 IP 來源為 direct 或 trusted-proxy、不能是 loopback-via-proxy（`src/gateway/server-methods/.../node-pairing-auto-approve.ts:34-79` 與 IP-source gotcha）。在 Zeabur ingress 後方，gateway 看到的是 proxy IP 而非手機真實 IP（除非設 trusted-proxy + forwarded header）；加上行動裝置 IP 動態（電信 / Wi-Fi 浮動）無法預先列 CIDR。若用 `0.0.0.0/0` 則等於對任何人自動核准 = 安全漏洞。因此行動裝置綁定應走「setup-code bootstrap + 明確 approve（或 bootstrapToken bounded 靜默核准）」，不要用 CIDR 自動核准。
- **CLI / state 在 container 內可用：** `openclaw` 已 symlink 到 `/usr/local/bin/openclaw`（base image），state root `/root/.openclaw` 為可寫 volume（`bootstrap-cmd.ts:14-17`、`zeabur-provisioner.ts:255`），credentials 子目錄 chmod 700，重啟後保留。故 container 內跑 `openclaw qr` / `openclaw devices list/approve` / `openclaw nodes status` 與讀 pending 檔皆可行。
- **兩個 TTL 別混：** setup code 的 ③ bootstrapToken TTL = 10 分鐘（`src/infra/device-bootstrap.ts:22-23`，「多久內要掃」）；pending pairing requestId TTL = 5 分鐘（`src/infra/device-pairing.ts:162`，「多久內要 approve」）。
- **pending 檔名歧義（重申）：** `nodes/pending.json` vs `devices/pending.json` 兩種說法並存且未確認，請以 `openclaw devices list` / `openclaw nodes status` CLI 為準，讀檔僅作 fallback。
- **App「Host」欄位預設 `127.0.0.1`，務必覆蓋成公網 wss URL（實測，方式一）：** 掃 setup-code QR 後，Host 欄位實測預設顯示 `127.0.0.1`（loopback，手機連不到）。雖然 setup code 內已含 `url`（`src/pairing/setup-code.ts:32-35`），保險起見手動把 Host 改成 `wss://openclaw-{serviceName}.zeabur.app`（操作者 2026-07-01 綁定成功，見 §0/§5.3）。「QR 的 `url` 是否會自動覆寫 Host 的 127.0.0.1 預設」尚未確定，列入前置分析 §10 的 OpenClaw 提問——這對方案 A「掃一下就連」的免手動 UX 很關鍵。

---

## 12. 官方文件對照（reconcile：對的採用，錯的更正）

使用者提供的官方線上文件摘要（docs.openclaw.ai `/platforms/{android,ios}`、`/cli/qr`）對照源碼後：

**官方文件說對、本 PoC 採用的：**
- 推薦在 gateway container 內跑 `openclaw qr --url wss://openclaw-<svc>.zeabur.app`（或 `--setup-code-only`）產生手機配對 QR / setup code。✔ 與 `src/cli/qr-cli.ts:94-114`、`docs/cli/qr.md:15-21` 一致。
- setup code 攜帶**短期 bootstrap token、而非長期 gateway token**，比把 gateway token 貼進 App 安全。✔ `docs/cli/qr.md:37`、`src/pairing/setup-code.ts:32-35`。
- `openclaw qr --url wss://... --token "<gateway token>"` 中，`--token` 覆寫 bootstrap flow 要對哪個 gateway token 認證。✔ `docs/cli/qr.md:28`、`src/cli/qr-cli.ts:158-162`。
- 核准：`openclaw devices list` → `openclaw devices approve <requestId>`。✔ `src/cli/qr-cli.ts:246-248`、`docs/cli/qr.md:49-51`。
- 驗證 node 上線：`openclaw nodes status` 或 `openclaw gateway call node.list --params "{}"`。✔ `src/cli/nodes-cli/register.status.ts:186-197`。
- 三 token 不可混用（console/operator vs gateway auth vs mobile bootstrap）。✔ 見第 2 節。
- 必須 `wss://`、不可對公網用 `ws://`；Zeabur 必須把 WS Upgrade 轉給 gateway WS；setup code 要嵌**公網** url 而非 localhost；re-pair 後核准**最新** requestId。✔ `docs/cli/qr.md:40`、`src/infra/node-pairing.ts:252-287`、`devices-cli.runtime.ts:435-480`。

**官方文件（或通用教學）對本部署要更正的：**
- ❌ **不要**照「Step 1：`openclaw gateway --port 18789 --verbose` 確認 gateway 在跑」。本部署的 gateway **已由 supervisor loop 常駐**（`iclawagent-app/packages/orchestrator/src/lib/bootstrap-cmd.ts:30-39`）；再起一個會搶同一個 18789 port、造成衝突。**要確認是否在跑，用 `pgrep -x openclaw` 或看容器 log。**
- ❌ **不要重啟 gateway、也不要自訂 / 新鑄一個 `--token`。** 已 provision 的 instance config 已含正確 `gateway_token`；重啟會打斷等待配對的 App 連線（見第 8 節）。
- ⚠️ `--latest` 只用於預覽選取，實際 approve 請帶明確 requestId（第 8 節）。

---

## 13. PoC 後的下一步

**若 PASS（Q-A + Q-B 皆成立）→ 推進方案 A 的最小切片。** 既然公網 wss node RPC + setup-code 綁定端到端可行，最小可交付切片為：portal-web 顯示一個由 `openclaw qr` 產生、內含 `wss://openclaw-{svc}.zeabur.app` 的 setup-code QR（App 掃描即 bootstrap）；並在 `iclaw-openclaw-proxy(sidecar)` 新增 `/admin/pairing/list` 與 `/admin/pairing/approve` 兩個端點（由 sidecar 在 instance 本地 exec `openclaw devices list/approve`，符合「orchestrator → sidecar admin API」的既有邊界，不讓 portal-web 直接 exec shell），會員在 portal 按「核准」時呼叫上述 sidecar 端點完成 approve（或依 bootstrapToken bounded profile 靜默自動核准）。QR / setup-code 一段的版本前提（gateway 支援 setup-code / `secrets.resolve`）已於本 PoC 的步驟 5.2 落地為可檢查項；自動核准採「明確 approve 或 bounded 靜默核准」而非 `autoApproveCidrs`。

**若 FAIL（Q-A 不成立，公網 *.zeabur.app 不轉發 node WS）→ 走方案 C。** 在 gateway 前面放一個「已知會正確轉發 WebSocket Upgrade」的專用 wss broker / reverse proxy（或 Tailscale Serve），App / setup code 改指向該 wss 端點而非 `*.zeabur.app`。這條路繞過 Zeabur ingress 對 WS 的不確定性，但增加一層自管元件與其維運成本；需評估每個會員 instance 各自一個 broker route 的擴展性。

---

## 14. 參考

- 前置分析：`iclawagent-spec/survey/openclaw-mobile-app-binding-integration-analysis-0701.md`（綁定模型、wss 限制、Q-A/Q-B 起源、方案 A/C）。
- 對照截圖：`iclawagent-spec/survey/openclaw-mobile-app-setup-gateway.jpg`。
- iClawAgent 端關鍵證據：
  - `iclawagent-app/packages/orchestrator/src/services/provision.ts:101`（gateway_token 產生）、`:101-103`（三 token generateToken）、`:491-494`（gateway TOKEN 模式 config）。
  - `iclawagent-app/packages/orchestrator/src/providers/zeabur-provisioner.ts:71-75`（公網 domain/endpoint）、`:112-141`（executeCommand wrapper）、`:244`（sidecar log）、`:249-253`（只暴露 gateway port）、`:255`（state volume）。
  - `iclawagent-app/packages/orchestrator/src/lib/bootstrap-cmd.ts:14-17`（state prep）、`:30-39`（gateway supervisor loop 常駐）、`:31`（gateway `--bind lan --port 18789`、無 `--tls`）、`:48`（mdns off 種子 config）、`:51`（host-header origin fallback）。
  - `iclawagent-app/packages/shared/src/types.ts:164`（gateway_token 欄位）、`:170-173`（zeabur_* / public_endpoint 欄位）。
  - `iclawagent-app/supabase/migrations/00006_instances_provider.sql`（public_endpoint 加入）。
- OpenClaw gateway 端證據：
  - QR / setup-code：`src/cli/qr-cli.ts:94-114`（qr command 與 options）、`:107`（`--url`）、`:109`（`--token`）、`:111`（`--setup-code-only`）、`:116-118`（token/password 互斥）、`:138-146`（`--remote` 遠端 secrets.resolve）、`:158-162`（token 覆寫設 mode=token）、`:190-206`（explicitUrl→publicUrl→resolvePairingSetupFromConfig）、`:246-249`（掃描後核准提示）。`docs/cli/qr.md:15-21`（用法）、`:28`（--token 語意）、`:37`（bootstrapToken≠gateway token）、`:38-39`（node scopes[] + bounded operator handoff）、`:40`（public ws:// fail-closed）、`:48`（secrets.resolve 版本 skew）、`:49-51`（核准）。
  - setup-code payload：`src/pairing/setup-code.ts:32-35`（`{url, bootstrapToken}`）。bootstrapToken TTL：`src/infra/device-bootstrap.ts:22-23`（10 分鐘）。
  - node auth 模型：`src/gateway/role-policy.ts:19-21`（node 一律需 device identity）、`src/gateway/server/ws-connection/connect-policy.ts:142-148`（device-less node→reject-device-required）、`src/gateway/server/ws-connection/message-handler.ts:930-937`（DEVICE_IDENTITY_REQUIRED close(1008)，早於 pairing reconcile ~`:1622`）、`:710`（origin 檢查跳過 node）、`:823`（unauthorized warn + reason）、`:941-962`（rejectDeviceAuthInvalid）、`:1327`（device.pair.requested 廣播）、`:1600-1614`（reconnect ensureDeviceToken，未交叉驗證）。
  - 版本閘門：`src/cli/command-secret-gateway.ts:459-470`（isUnsupportedSecretsResolveError）、`:484-527`（callGatewaySecretsResolve，requiredMethods secrets.resolve）。
  - 核准 / 驗收：`src/cli/devices-cli.ts:45-52,78-88`（devices list/approve）、`:83` 與 `src/cli/devices-cli.runtime.ts:549-558`（`--latest` 選取）、`devices-cli.runtime.ts:435-480`（same-device 取代、核准最新）、`:155-179`（local fallback 限 loopback）。`src/cli/nodes-cli/register.status.ts:186-197`（`openclaw nodes status`→`node.list`）、`src/gateway/server-methods/nodes.ts:935-957`（node.list handler）、`:812-821`（node.pair.resolved 廣播）。`src/gateway/server-methods/devices.ts:217`（device.pair.approve）、`:279-280`（approve log + resolved 廣播）、`:232-253`（核准 scope 規則）。
  - `src/gateway/server-runtime-config.ts:154-158`（非 loopback bind 須 auth）。
  - `src/infra/device-pairing.ts:162`（pending 5 分鐘 TTL）、`src/infra/pairing-files.ts:8-16`（resolvePairingPaths → nodes/devices 的 pending.json/paired.json）、`src/infra/node-pairing.ts:252-287`（requestNodePairing reconcile / requestId 取代）。
