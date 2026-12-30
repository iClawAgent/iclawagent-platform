# iClawAgent Portal 建立 OpenClaw Control UI 功能之可行性、安全性與備份回滾設計評估

> Review timestamp: 2026-06-04
> Review result: Future feasibility design retained. Safety conclusions remain directionally valid; direct browser exposure of sidecar/admin tokens is still disallowed.
> Primary code references: packages/orchestrator/src/lib/bootstrap-cmd.ts; packages/iclaw-openclaw-proxy/src/routes/admin.ts


> 文件日期：2026-04-10  
> 評估範圍：`openclaw`、`iclawagent` 現行程式碼、既有 system-design 文件、OpenClaw/Fly.io/Docker 官方文件  
> 最終結論：**可行，但不適合用「現在的 portal 頁面直接內嵌、現在的 instance 直接對會員瀏覽器開放」這種方式落地。建議做成 Portal 啟動的 top-level Control UI 入口，並新增正式的對外連線層、首次 pairing 流程，以及 hosted-mode 安全裁剪。**

---

## 0. Executive Summary

### 0.1 最終判斷

`iClawAgent portal` 要讓會員「自行開啟自己的 OpenClaw Control UI，並連到自己的 `iclaw-openclaw` container」，**技術上可行**，但前提是：

1. **不能把 OpenClaw Control UI 當成 portal 內嵌 iframe 功能直接塞進去。**
2. **不能沿用目前只走 6PN 內網、`services: []` 的 instance 拓撲就宣稱會員瀏覽器可直連。**
3. **不能把 sidecar admin token 暴露到前端。**
4. **不能把 image rollback 和 volume rollback 混為一談。**
5. **不建議把 OpenClaw 原生整套 raw Control UI 原封不動開給會員，而不做 hosted-mode 限縮。**

### 0.2 建議落地方式

建議做成：

- 會員在 Portal 中點擊 `Open Control UI`
- Portal 先做會員身分與 instance ownership 驗證
- 之後開啟一個 **top-level 新頁面/新視窗** 的 Control UI
- 該頁面走 **HTTPS/WSS**，並透過新的 **public gateway 入口或 control-ui broker** 對到會員自己的 Gateway
- 第一次從新瀏覽器連入時，保留 OpenClaw 的 **device pairing** 安全模型，並由 iClawAgent 補一條「會員自助 approve browser」流程
- 對 hosted 平台不適合的面板與能力做裁剪，至少評估關閉 `update.run`、高風險 raw config 與未支援的 admin 面板

### 0.3 核心結論一句話

**能做，但建議做成「Portal 發起、top-level 開啟、broker/public-entry 代理、保留 pairing、安全裁剪的 Hosted Control UI」，而不是「Portal iframe 直接包原版 Control UI」或「會員瀏覽器直接打現有內網 instance」。**

### 0.4 來源

- OpenClaw Control UI 官方文件：<https://docs.openclaw.ai/web/control-ui>
- OpenClaw Trusted Proxy Auth 官方文件：<https://docs.openclaw.ai/gateway/trusted-proxy-auth>
- `openclaw/docs/web/control-ui.md:11-17,26-31,33-66,76-94,158-201,227-275`
- `iclawagent/iclawagent-app/packages/orchestrator/src/services/provision.ts:182-197`
- `iclawagent/iclawagent-spec/system-design/archive/iClawAgent-system-design-feasibility.md:190-220`

### 0.5 推論

- 因為官方明確限制 `gatewayUrl` 只接受 top-level window，且目前 iClawAgent instance 沒有 public service mapping，所以「portal 內嵌 + 會員瀏覽器直接連現況 instance」這條路不成立，必須新增公開入口層。

---

## 1. 現況基線

### 1.1 OpenClaw Control UI 的本質

OpenClaw 官方文件已明確說明：

- Control UI 是 **由 Gateway 直接提供的 SPA**
- 預設就是 `http://<host>:18789/`
- 它會 **直接連到同一個 Gateway WebSocket**
- 驗證方式是在 WebSocket `connect` 握手時送 `auth.token` 或 `auth.password`

這代表 Control UI 並不是獨立後台 API，而是直接站在 Gateway 管理面上。

### 1.2 iClawAgent 目前的 instance 拓撲

目前 `iclawagent` 的實際 provision 程式碼顯示：

- 每位會員會建立一台獨立 Fly Machine
- 每台 Machine 會掛一顆獨立 Fly Volume 到 `/data`
- Machine 內有 `openclaw` 與 `sidecar` 兩個 process
- `OPENCLAW_GATEWAY_TOKEN`、`SIDECAR_ADMIN_TOKEN` 都由 Orchestrator 生成並注入
- **最重要的是：目前 machine config 明確是 `services: []`**

也就是說，現況並沒有建立對公網可達的 service mapping。

### 1.3 iClawAgent 現在已經有的會員自助控制邊界

Portal 目前已經能讓會員做這些事：

- 建立 / 列出 / 查詢 / 啟動 / 停止 / 銷毀自己的 instance
- 讀寫 workspace 檔案
- 讀寫 skill 檔案
- 觸發 gateway reload

而且這些能力不是 browser 直打 sidecar，而是走：

`Portal Web -> Portal API -> Orchestrator -> Sidecar -> Gateway/Filesystem`

所以 iClawAgent 其實已經有「會員自助，但權限與 ownership 在後端收口」這條成熟治理鏈。

### 1.4 現況文件與程式碼的優先順序

`network-contract.md` 仍保留了較早期的「Fly Proxy 對外 443 映到 18789」描述，但目前真正決定 runtime 行為的是 provision 程式碼；而 `iClawAgent-system-design-feasibility.md` 也明確寫出 Phase 1 不公開 Gateway port、僅走 6PN 內網。因此本報告把 **現行程式碼 + 較新的 feasibility/spec 文件** 視為較強的真實來源。

### 1.5 來源

- `openclaw/docs/web/control-ui.md:11-17,26-31`
- `openclaw/README.md:145-146,180-182`
- `iclawagent/iclawagent-app/packages/orchestrator/src/services/provision.ts:182-197,246-274`
- `iclawagent/iclawagent-app/packages/shared/src/config.ts:168-193`
- `iclawagent/iclawagent-app/packages/portal-api/src/routes/instances.ts:29-37,42-76,81-167`
- `iclawagent/iclawagent-app/packages/portal-api/src/routes/workspace.ts:13-25,29-185`
- `iclawagent/iclawagent-spec/system-design/archive/iClawAgent-system-design-feasibility.md:190-220`
- `iclawagent/iclawagent-spec/system-design/network-contract.md:47-68,342`

### 1.6 推論

- 從現況來看，iClawAgent 已經有「會員自助 + 後端 ownership 驗證 + 內網 sidecar relay」的成熟模式；因此新增 Hosted Control UI 時，最合理的是延續這條治理鏈，而不是另開一條瀏覽器直通 sidecar 的例外路徑。

---

## 2. 可行性評估

### 2.1 方案矩陣

| 方案 | 描述 | 可行性 | 主要阻塞 | 結論 |
|---|---|---:|---|---|
| A | 直接把原版 Control UI 內嵌到 portal iframe | 低 | 官方限制 top-level only、clickjacking 防護 | 不建議 |
| B | 讓會員瀏覽器直接連現在的 `.internal` Gateway | 低 | 目前沒有 public service mapping，`.internal` 僅 6PN 內網可達 | 不可行 |
| C | 每個 instance 建立自己的 public HTTPS/WSS Gateway 入口 | 高 | 要補 public routing、origin allowlist、pairing UX、風險裁剪 | 可行 |
| D | 新增 control-ui broker，對外暴露單一入口，再反代到會員的內網 Gateway | 高 | 要補 broker、launch/session、pairing UX | **建議優先** |
| E | 直接改成 trusted-proxy auth，完全不走 token/pairing | 中 | 與現有 token/sidecar CLI/hook 模型衝突，不是 drop-in | 現況不建議 |

### 2.2 為什麼方案 A 不成立

OpenClaw 官方文件寫得很直接：

- `gatewayUrl` 只接受在 **top-level window**
- 不接受嵌入式情境，目的是 **避免 clickjacking**

因此如果產品定義是「在 portal dashboard 裡面內嵌一個 Control UI panel」，這條路從官方安全模型上就不對。

### 2.3 為什麼方案 B 不成立

目前 iClawAgent 會把 instance 放在 Fly 6PN 內網，並透過 `buildInternalEndpoint()`、`buildGatewayWsUrl()`、`buildSidecarUrl()` 生成 `.internal` 位址；而 provision 時又沒有建立對外 service mapping。這表示會員瀏覽器今天根本沒有路徑可直接連到 instance 的 Gateway。

### 2.4 方案 C 是否可行

可以，但必須補以下能力：

1. 對每個會員 instance 建立 **可公開存取的 HTTPS/WSS 入口**
2. 對應設定 `gateway.controlUi.allowedOrigins`
3. 設計首次 device pairing 流程
4. 設計 Hosted Control UI 的能力邊界
5. 補 image / volume rollback 與 support runbook

這條路的優點是架構直觀，缺點是會讓每個 member instance 成為可被掃描的公開入口，雖然仍有 auth 與 pairing，但整體攻擊面會比 broker 方案大。

### 2.5 方案 D 是否可行

可以，而且比較符合 iClawAgent 既有架構。

建議做法：

- 新增一個 `control-ui broker` 服務，或在 Portal API 之外新增一個專用 Control UI Gateway 服務
- 會員仍從 Portal 點擊進入
- Portal 先驗 ownership，再發一個短時效的 launch session
- Browser 開新頁後，由 broker 把 HTTP 與 WS 一起反代到正確的 member Gateway

這樣的好處是：

- ownership 仍由 iClawAgent 後端掌握
- 不需要把 sidecar 暴露到公網
- 可以集中做 rate limit、launch audit、support trace
- 可以在 broker 層統一做 hosted-mode 引導與 UI 啟動策略

### 2.6 為什麼 trusted-proxy 不是現況的最佳答案

OpenClaw 官方 trusted-proxy 文件指出：

- 成功的 trusted-proxy auth 可以讓 operator Control UI session 不必走 device identity
- 但 **same-host loopback reverse proxy 不算**
- 而且 **mixed token config with `gateway.auth.mode: "trusted-proxy"` is rejected**
- 也明確要求不要讓 Gateway 有任何繞過 proxy 的可達路徑

這和 iClawAgent 現況有直接衝突：

- provision 現在會注入 `OPENCLAW_GATEWAY_TOKEN`
- sidecar config relay 與 CLI 流程依賴這個 token
- hooks 與既有 gateway/sidecar 邊界也假設 token 模式存在

所以 trusted-proxy 不是「打開設定就能用」的捷徑，而是一次較大的 auth 架構調整。

### 2.7 建議結論

**最可行的產品路徑是方案 D：Portal 啟動 + top-level 開啟 + control-ui broker/public-entry + 保留 token/pairing 安全模型 + Hosted Control UI 裁剪。**

### 2.8 來源

- OpenClaw 官方 Control UI 文件：<https://docs.openclaw.ai/web/control-ui>
- OpenClaw 官方 Trusted Proxy Auth 文件：<https://docs.openclaw.ai/gateway/trusted-proxy-auth>
- `openclaw/docs/web/control-ui.md:227-275`
- `openclaw/docs/web/control-ui.md:33-66`
- `iclawagent/iclawagent-app/packages/shared/src/config.ts:168-193`
- `iclawagent/iclawagent-app/packages/orchestrator/src/services/provision.ts:182-197`
- `iclawagent/iclawagent-spec/system-design/network-contract.md:137-151,277-318`

### 2.9 推論

- 因為 OpenClaw Control UI 原生就是 Gateway 前端，而 iClawAgent 現況又是內網-only instance，所以要做會員自助版 Control UI，真正缺的不是 React 頁面，而是 **正式的 gateway 暴露層**。

---

## 3. 建議的系統設計

### 3.1 建議拓撲

建議的新鏈路：

```text
Portal Web
  -> Portal API / Control UI Launch API
  -> Control UI Broker
  -> Member Gateway (HTTP + WS)
```

具體動作：

1. 會員在 Portal 點 `Open Control UI`
2. Portal API 驗證會員與 instance ownership
3. 若 instance 未啟動，先透過既有 startInstance 流程啟動
4. 建立一個短時效 launch session
5. 開啟 top-level Control UI 頁面
6. broker 把該頁面路由到會員自己的 Gateway
7. Control UI 與該 Gateway 建立 WSS 連線

### 3.2 呈現形式

建議採用：

- **新分頁 / 新視窗**
- 或 portal 全頁跳轉到專用 `control.iclawagent.com/...`

不建議採用：

- portal dashboard 內嵌 iframe
- portal 中的 side panel 嵌入版

### 3.3 認證模型

這裡要區分三種 credential：

1. **Portal member JWT**
2. **Gateway token / password**
3. **Sidecar admin token**

原則：

- `Portal member JWT` 用來驗證「你是不是這個會員」
- `Gateway token` 用來驗證「瀏覽器是不是這個 member instance 的 Gateway operator」
- `Sidecar admin token` **永遠不應該進前端**

### 3.4 關於瀏覽器是否一定會拿到 Gateway credential

根據 OpenClaw Control UI 文件，瀏覽器連線是透過 WebSocket `connect.auth.token` 或 `connect.auth.password` 完成；除非改用另一套 upstream 支援的 auth 架構，否則目前看不到「完全不讓瀏覽器持有任何 Gateway credential」的證據。

因此現實設計上要接受這件事，但要把風險收斂到最小：

- 只讓 **instance owner** 取得
- 只在 Control UI launch 流程內給
- 不把 sidecar admin token 暴露出去
- 不把 credential 長期存在 portal 主站的 storage
- 盡量限制在 Control UI tab session 生命週期內使用

### 3.5 首次 device pairing 流程

OpenClaw 官方已明確說明：

- local `127.0.0.1` 會 auto-approve
- remote browser/device 需要 explicit pairing approval
- 同一瀏覽器 profile 會有自己的 device identity

這代表 iClawAgent 若要做會員自助 Control UI，必須把「首次瀏覽器 approve」納入 UX：

- 方案 1：Portal 顯示 `Approve this browser` 流程，由後端代跑 `openclaw devices list/approve`
- 方案 2：要求會員先透過 CLI 或 support 完成 pairing
- 方案 3：改走 trusted-proxy，避開 pairing，但這不是現況 drop-in 方案

建議 MVP 用方案 1。

### 3.6 Hosted Mode 裁剪

OpenClaw Control UI 今天能做的事包含：

- `config.get` / `config.set` / `config.apply`
- `cron.*`
- `skills.*`
- `logs.tail`
- `update.run`
- `exec.approvals.*`

這些能力在「個人自架 OpenClaw」是合理的，但在 iClawAgent hosted 平台中，並不是全部都適合直接暴露給會員。至少應評估：

- 是否隱藏或封鎖 `update.run`
- 是否限制 raw `config.set` / `config.apply`
- 是否限制 `exec.approvals.*`
- 是否對未支援的 channel/admin 面板做隱藏

原因不是「會員不能管自己的 instance」，而是 hosted 平台還要承擔 support、回滾、維運與 pinned image 一致性。

### 3.7 建議結論

如果目標是「會員可用完整進階管理能力」，建議做 **Hosted Control UI**，而不是「把 OpenClaw 原版 Control UI 一比一塞進 Portal」。

### 3.8 來源

- `openclaw/docs/web/control-ui.md:26-31,33-66,76-94`
- `openclaw/README.md:21-24,180-182`
- `iclawagent/iclawagent-app/packages/portal-api/src/routes/instances.ts:29-37`
- `iclawagent/iclawagent-app/packages/orchestrator/src/clients/sidecar.ts:13-17,134-156`
- `iclawagent/iclawagent-app/packages/iclaw-openclaw-proxy/src/routes/admin.ts:101-118,124-228,305-320`

### 3.9 推論

- 因為 raw Control UI 已包含 `update.run`、raw config 與 exec approvals，Hosted 產品若不做裁剪，會員將取得遠大於現有 portal 功能的運維能力；這是產品決策，而不只是前端頁面決策。

---

## 4. 安全性分析

### 4.1 不能做的安全捷徑

以下做法都不建議：

- `gateway.controlUi.allowedOrigins: ["*"]`
- `dangerouslyAllowHostHeaderOriginFallback`
- `dangerouslyDisableDeviceAuth`
- browser 直打 sidecar
- sidecar admin token 下發前端

OpenClaw 官方已明確把其中幾項標記為 dangerous / severe downgrade。

### 4.2 pairing 不是 bug，而是安全模型的一部分

若會員從遠端瀏覽器進入自己的 Control UI，第一次看到 pairing required 是正常設計，不是 bug。這個機制是在防止：

- token 洩漏後被未知瀏覽器直接登入
- 在同一 tailnet/LAN 內被陌生裝置接管

因此 iClawAgent 不應為了省 UX 成本就直接關掉 device auth。

### 4.3 現有 iClawAgent 邊界其實是好的

Portal 目前所有會員自助操作，都是在後端做 ownership 驗證，再由 Orchestrator 用 sidecar admin token 經 6PN 操作 instance。這條邊界能保證：

- 會員只能碰自己的 instance
- sidecar admin token 不外流
- 管理面權限集中在後端

Hosted Control UI 新功能應延續這個原則，而不是破壞它。

### 4.4 額外要注意的 hosted 風險

即使每位會員都有自己的 VM/Volume，raw Control UI 仍會擴大這些風險：

- 會員誤用 `update.run` 造成 runtime 漂移
- 會員誤改 raw config 造成 gateway 無法啟動
- 會員啟用高風險 `exec` 或 channel 配置，增加 support 負擔
- gateway token 若被竊取，攻擊者可取得該 member instance 的完整 operator 級控制面

### 4.5 目前 image 組合的安全提醒

`Dockerfile.openclaw-sidecar` 目前最終 `USER root`。雖然 Control UI 不是 shell 功能，但 raw Control UI 已有相當高的 gateway/operator 能力；若未來再疊加終端機或 update 功能，root-based runtime 會讓事故半徑更大。

### 4.6 建議的最低安全門檻

要上線 Hosted Control UI，最低建議做到：

1. 強制 top-level 開啟
2. 只允許 HTTPS/WSS
3. 每個 instance 設定明確 `allowedOrigins`
4. 補首次 pairing UX
5. sidecar admin token 永不入前端
6. Hosted mode 隱藏/限制高風險面板
7. 補 launch audit 與 support trace

### 4.7 來源

- OpenClaw 官方 Control UI 文件：<https://docs.openclaw.ai/web/control-ui>
- `openclaw/docs/web/control-ui.md:33-66,158-201,246-262`
- `iclawagent/iclawagent-app/packages/portal-api/src/routes/instances.ts:29-37`
- `iclawagent/iclawagent-app/packages/orchestrator/src/clients/sidecar.ts:13-17,134-156`
- `iclawagent/iclawagent-app\Dockerfile.openclaw-sidecar:1-28`
- `iclawagent/iclawagent-spec/system-design/iClawAgent-portal-terminal-feasibility-and-safety-design.md:227-239,307-358`

### 4.8 推論

- iClawAgent 若直接把 raw Control UI 開出去，真正增加的不是「瀏覽器 UI」本身，而是「Gateway operator surface」；所以安全評估必須比一般 portal feature 更接近 admin/control-plane feature 的標準。

---

## 5. Image 備份與回滾機制

### 5.1 現況能做到什麼

目前 iClawAgent 已經有 `upgradeInstance(instanceId, imageRef)`：

- 先抓目前 machine config
- 將 `image` 換成新的 `imageRef`
- 呼叫 Fly Machines update
- 等待 machine 回到 started
- 回寫 DB 中的 `image_version`

因此，**image rollback 在平台層是可行的**：只要保留上一版 `imageRef`，就能把 instance 更新回前一版 image。

### 5.2 目前沒有做到什麼

目前沒有看到：

- 自動保留 `previous_image_version`
- image release manifest / rollback catalog
- 會員可見的 `rebuild runtime from pinned image` UI
- 針對 Hosted Control UI 的一鍵 runbook 封裝

所以今天的 image rollback 能力比較像「後端可做到」，不是「完整產品化」。

### 5.3 Image rollback 與 Hosted Control UI 的關係

若會員拿到 raw Control UI，最大的 hosted 風險之一是 `update.run`。而 iClawAgent 的 runtime 管理哲學其實是「平台維護固定 image tag，再用 Orchestrator 升級/回滾」。因此：

- 平台層的正確 rollback 單位是 **registry image reference**
- 不是讓會員在 container 內任意自我更新

### 5.4 建議的 image rollback 機制

建議分成兩層：

1. **平台 admin rollback**
   - 保留 `current_image_version`
   - 保留 `previous_image_version`
   - 每次升級記錄 `from -> to -> operator -> reason -> result`

2. **會員自助 runtime rebuild**
   - 不是讓會員選 image tag
   - 而是提供 `Rebuild Runtime from Current Pinned Image`
   - 由平台用 DB 內的 `image_version` 重建乾淨 runtime

### 5.5 Image rollback 不能保證什麼

即使 image rollback 成功，也**不會**自動回復：

- `/data/openclaw.json`
- session 歷史
- OAuth / identity / media / logs
- 會員透過 Control UI 做出的 volume 內設定變更

### 5.6 來源

- `iclawagent/iclawagent-app/packages/orchestrator/src/services/lifecycle.ts:208-245`
- `iclawagent/iclawagent-app/packages/orchestrator/src/services/provision.ts:263-277`
- `iclawagent/iclawagent-spec/system-design/iClawAgent-portal-terminal-feasibility-and-safety-design.md:511-517,521-529,534-569`
- `openclaw/docs/web/control-ui.md:76-94`

### 5.7 推論

- iClawAgent 今天已具備 image rollback 的「引擎」，但還沒有 Hosted Control UI 上線所需的「產品化回滾流程」；若不先補這層，會員使用 raw Control UI 後的 support 成本會偏高。

---

## 6. Volume 備份與回滾機制

### 6.1 `/data` 是真正要保護的狀態面

現有分析文件已整理出 `/data` 內會持久化的內容，包括：

- `openclaw.json`
- config 備份檔
- sessions
- paired devices / identity
- OAuth / auth profiles
- logs
- media

反過來說，`/app` 與 `/opt/iclaw-sidecar` 是 container/image 區，不是主要狀態面。

### 6.2 目前 iClawAgent 程式碼缺什麼

目前 `FlyVolumesClient` 只有：

- `list`
- `get`
- `create`
- `destroy`

沒有：

- snapshot create
- snapshot list
- restore / fork / clone
- backup manifest
- restore orchestration

所以 **volume backup/rollback 目前尚未產品化落地**。

另外，`destroyInstance()` 目前會同時刪除 machine 與 volume；因此對 iClawAgent 來說，**instance destroy 是破壞性操作，不是 restore 手段**。Hosted Control UI 或 support runbook 若要提供回滾，必須在 destroy 之前就有獨立 backup/restore 流程。

### 6.3 平台層能力其實存在

Fly 官方文件顯示：

- Fly Volumes 是 Fly Machines 的 local persistent storage
- root filesystem 是 temporary / ephemeral
- volumes 綁定單一機器與單一主機
- Fly 會做 daily snapshots
- 也支援手動建立 snapshot 與從 snapshot 還原 volume

因此，平台能力不是瓶頸；瓶頸是 iClawAgent 尚未把它包成自己的 orchestration 流程。

### 6.4 建議的雙層設計

建議不要只做一種 backup，而是分兩層：

1. **會員自助 Workspace Restore Point**
   - 範圍只限 `/data/workspace`
   - 用於誤刪/誤改 project、markdown、skill 檔
   - 成本較低
   - 不暴露 OAuth / identity 等敏感資料

2. **平台級 Full `/data` Backup / Restore**
   - 用於真正的災難復原與 config/state 恢復
   - 只允許 admin/support 或嚴格風控後的自助流程
   - 還原前應 stop instance，還原後做健康驗證

### 6.5 建議的 full volume restore workflow

1. 停止 member instance
2. 建立 restore target volume
3. 從 Fly snapshot 或外部備份還原 `/data`
4. 重建 runtime，重新掛載 restored volume
5. 驗證 `/health`
6. 驗證 config 可讀、gateway 可起、workspace 可讀
7. 再開放會員重新進入 Control UI

### 6.6 Volume rollback 不能保證什麼

即使 volume restore 做好了，也不能保證回滾：

- 已對外送出的 webhook / API 呼叫
- 已經 `git push` 到外部 repo 的變更
- 已送出的外部訊息
- 備份點之後才產生、但未被備份捕獲的外部副作用

### 6.7 來源

- Fly 官方 Volumes Overview：<https://fly.io/docs/volumes/overview/>
- Fly 官方 Volume Snapshots：<https://fly.io/docs/volumes/snapshots/>
- Docker 官方 Volumes：<https://docs.docker.com/engine/storage/volumes/>
- `iclawagent/iclawagent-app/packages/orchestrator/src/clients/fly-volumes.ts:19-68`
- `iclawagent/iclawagent-app/packages/orchestrator/src/services/provision.ts:128-144,193-195`
- `iclawagent/iclawagent-app/packages/orchestrator/src/services/lifecycle.ts:161-203`
- `iclawagent/iclawagent-spec/system-design/archive/openclaw-volume-vs-container-analysis.md:30-57,89-99,136-152`
- `iclawagent/iclawagent-spec/system-design/iClawAgent-portal-terminal-feasibility-and-safety-design.md:571-629,649-678`

### 6.8 推論

- iClawAgent 的 volume rollback 不是「做不到」，而是「平台支援、產品層尚未接上」。因此若要正式上 Hosted Control UI，volume restore 應至少先補到 support/admin 可用，再決定是否開放會員自助版。

---

## 7. 能做到與不能做到的事

### 7.1 能做到的事

在補齊 broker/public-entry、pairing UX、hosted-mode 裁剪之後，可以做到：

- 會員從 Portal 一鍵開啟自己的 Control UI
- 會員在 top-level Control UI 中連到自己的 `iclaw-openclaw` instance
- 使用 chat / sessions / skills / logs / 部分 config 能力
- 維持每位會員一台 VM + 一顆 volume 的隔離模型
- 由平台 admin 對 image 做升級/回滾
- 由平台 support/admin 對 volume 做備份/還原

### 7.2 現在就做不到的事

在不新增系統元件之前，現在做不到：

- 讓會員瀏覽器直接連現有 `.internal` instance
- 在 portal iframe 內安全承載 Control UI
- 直接用 trusted-proxy 取代現有 token/sidecar 模型而不改架構
- 宣稱今天已經有完整的 volume rollback 產品能力

### 7.3 不建議承諾的事

即使功能做出來，也不建議承諾：

- 會員可無限制使用 raw `update.run`
- image rollback 會自動還原 `/data`
- full volume restore 可以還原所有外部副作用
- browser 前端可以安全持有 sidecar admin token
- raw OpenClaw 全部面板都適合 hosted 產品原封不動對會員開放

### 7.4 來源

- `openclaw/docs/web/control-ui.md:76-94,254-262`
- OpenClaw 官方 Trusted Proxy Auth：<https://docs.openclaw.ai/gateway/trusted-proxy-auth>
- `iclawagent/iclawagent-app/packages/shared/src/config.ts:168-193`
- `iclawagent/iclawagent-app/packages/orchestrator/src/services/provision.ts:196-197`
- `iclawagent/iclawagent-app/packages/orchestrator/src/services/lifecycle.ts:161-203,208-245`
- `iclawagent/iclawagent-spec/system-design/iClawAgent-portal-terminal-feasibility-and-safety-design.md:661-678`

### 7.5 推論

- 對 iClawAgent 來說，Hosted Control UI 的真正產品邊界不是「會員能不能管理自己的 instance」，而是「哪些 OpenClaw 原生 operator 能力屬於 hosted 平台要支援、要維護、要回滾的正式承諾」。

---

## 8. 建議分期

### 8.1 Phase A：確認架構與安全基線

先完成：

1. 決定採 broker 還是 per-instance public host
2. 決定 Hosted Control UI 要保留/隱藏哪些面板
3. 補 `allowedOrigins` 策略
4. 補 launch audit / ownership trace
5. 設計 pairing 自助流程

### 8.2 Phase B：MVP 上線

MVP 建議只承諾：

- Portal 一鍵開啟
- top-level Hosted Control UI
- member ownership 驗證
- HTTPS/WSS
- pairing UX
- support 可追蹤 launch/session

MVP 不建議承諾：

- raw `update.run`
- 自助 full volume restore
- trusted-proxy 架構切換

### 8.3 Phase C：回滾與 support hardening

補齊：

- image rollback 操作台
- `Rebuild Runtime from Pinned Image`
- full volume backup/restore runbook
- Hosted Control UI feature flags

### 8.4 Phase D：進階優化

再評估：

- 是否研究 trusted-proxy 重構
- 是否開放更完整的自助 restore
- 是否把 hosted-mode patch 回饋 upstream 或維護 fork

### 8.5 來源

- `iclawagent/iclawagent-app/packages/orchestrator/src/services/lifecycle.ts:208-245`
- `iclawagent/iclawagent-app/packages/orchestrator/src/clients/fly-volumes.ts:19-68`
- OpenClaw 官方 Control UI 文件：<https://docs.openclaw.ai/web/control-ui>
- OpenClaw 官方 Trusted Proxy Auth：<https://docs.openclaw.ai/gateway/trusted-proxy-auth>

### 8.6 推論

- 若要把 Hosted Control UI 做成正式產品功能，最合理的 MVP 不是追求「完整 raw 控制面全開」，而是先把「可安全開啟、可追蹤、可 support」做對。

---

## 9. 最終結論

### 9.1 可行性

**可行。**

但可行的前提不是「現在 portal 多加一頁」，而是：

- 新增正式的外部入口層
- 保持 top-level window
- 保持 HTTPS/WSS
- 補 pairing UX
- 保留 ownership 在 iClawAgent 後端收口
- 對 raw Control UI 做 hosted-mode 能力裁剪

### 9.2 安全性

**可做到安全上線，但不能偷捷徑。**

真正不能做的是：

- iframe 內嵌
- `allowedOrigins: ["*"]`
- 關掉 device auth
- browser 直打 sidecar
- 讓 sidecar admin token 進前端

### 9.3 備份與回滾

- **Image rollback：** 目前平台後端已可做，但需要產品化 runbook 與欄位記錄。
- **Volume rollback：** 平台能力存在，但 iClawAgent 還沒接成自己的 backup/restore 流程；正式上線前至少要先補 support/admin 級 restore。

### 9.4 產品建議

**建議做。**  
但建議做的是 **Hosted Control UI**，不是「原版 OpenClaw Control UI 直接裸露給會員」。

---

## 10. 來源總表

### 10.1 OpenClaw 官方 / 原始碼

- OpenClaw 官方 Control UI：<https://docs.openclaw.ai/web/control-ui>
- OpenClaw 官方 Trusted Proxy Auth：<https://docs.openclaw.ai/gateway/trusted-proxy-auth>
- `openclaw/docs/web/control-ui.md:11-17,26-31,33-66,76-94,158-201,227-275`
- `openclaw/README.md:21-24,145-146,180-182,213-226,230-238`

### 10.2 iClawAgent 程式碼

- `iclawagent/iclawagent-app/packages/shared/src/config.ts:15-26,168-193`
- `iclawagent/iclawagent-app/packages/orchestrator/src/services/provision.ts:128-144,182-197,246-277`
- `iclawagent/iclawagent-app/packages/orchestrator/src/services/lifecycle.ts:161-245`
- `iclawagent/iclawagent-app/packages/orchestrator/src/clients/fly-volumes.ts:19-68`
- `iclawagent/iclawagent-app/packages/orchestrator/src/clients/sidecar.ts:13-17,134-156`
- `iclawagent/iclawagent-app/packages/portal-api/src/routes/instances.ts:29-37,42-167`
- `iclawagent/iclawagent-app/packages/portal-api/src/routes/workspace.ts:13-185`
- `iclawagent/iclawagent-app/packages/iclaw-openclaw-proxy/src/routes/admin.ts:101-118,124-228,305-320`
- `iclawagent/iclawagent-app/Dockerfile.openclaw-sidecar:1-28`

### 10.3 iClawAgent 設計文件

- `iclawagent/iclawagent-spec/system-design/network-contract.md:37-45,137-151,277-318,342`
- `iclawagent/iclawagent-spec/system-design/archive/iClawAgent-system-design-feasibility.md:190-220,1722-1761,1856-1862`
- `iclawagent/iclawagent-spec/system-design/archive/openclaw-volume-vs-container-analysis.md:30-57,89-99,136-152`
- `iclawagent/iclawagent-spec/system-design/iClawAgent-portal-terminal-feasibility-and-safety-design.md:227-239,307-358,511-629,661-678`

### 10.4 平台官方文件

- Fly Volumes Overview：<https://fly.io/docs/volumes/overview/>
- Fly Volume Snapshots：<https://fly.io/docs/volumes/snapshots/>
- Docker Volumes：<https://docs.docker.com/engine/storage/volumes/>
