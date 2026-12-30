# iClawAgent Portal Terminal 功能可行性、安全性與備份回滾設計評估

> Review timestamp: 2026-06-23
> Review result: Re-reviewed 2026-06-23. Core feasibility/safety conclusion still valid and no broad terminal exposure exists. BUT three substantive drifts: (1) /data state-root model is obsolete — state now mounts at native /root/.openclaw (Phase 4); (2) a full member-facing backup/restore subsystem now exists (portal /backups + restore, orchestrator backup service + R2 client, sidecar /admin/backup|/admin/restore), invalidating the 'no volume backup/restore' blocker; (3) installSkillDependencyFallback() is now shell-less allowlisted execFileAsync, not /bin/sh -c. Still accurate: USER root composite image, chmod 666 config, 60 req/min limit, fly-volumes list/get/create/destroy, no terminal route. ACP doc reference path is stale (now openclaw/docs/cli/acp.md).
> Primary code references: iclawagent-app/packages/orchestrator/src/lib/bootstrap-cmd.ts; iclawagent-app/Dockerfile.openclaw-sidecar; iclawagent-app/packages/iclaw-openclaw-proxy/src/services/gateway-rpc.ts; iclawagent-app/packages/portal-api/src/routes/backups.ts; iclawagent-app/packages/iclaw-openclaw-proxy/src/services/backup.ts; iclawagent-app/packages/orchestrator/src/clients/fly-volumes.ts; iclawagent-app/packages/shared/src/config.ts


> 文件日期：2026-04-01  
> 評估範圍：`openclaw` + `iclawagent` 現行程式碼、既有 system-design / security / deployment 文件  
> 結論摘要：**可行，但不建議直接把目前的 `iclaw-openclaw` runtime 以現狀開放成會員可互動的「同容器 root terminal」**。  
> 建議方向：**以 Portal -> Portal API -> Orchestrator -> Sidecar Terminal Broker 的新通道實作，預設為 non-root、workspace-first、可審計、可中止、可重建 runtime、可做 volume restore point。**

---

## 0. Executive Summary

### 0.1 最終判斷

`iclawagent portal` 要提供會員在自己的 `iclaw-openclaw` 實例中執行終端機指令，**技術上可行**，而且現有架構已經具備幾個關鍵前提：

1. **每位會員已有獨立的隔離實例（OpenClaw + sidecar）與持久化 state volume（掛在原生 state root `/root/.openclaw`）**，天然具備 member-level 隔離。平台方向為 Zeabur；程式碼中的 `fly_*` client/type 名稱僅為歷史殘留，不代表現行部署目標。
2. **Portal -> Portal API -> Orchestrator -> Sidecar** 這條控制鏈已存在，並且已經在 Skills、Workspace、Config Sync 上被驗證。
3. **Sidecar 已經能在容器內代執行本地 CLI**（gog refactor 後改為 shell-less、allowlisted 的 `execFileAsync(bin, args)`，非任意 `/bin/sh -c`），代表「在容器內代執行命令」這件事不是從零開始；但這不等於現成的任意 shell 能力。
4. **OpenClaw 內部其實有 PTY / process session 能力**，但這些能力是 agent runtime 內部工具，不是現成可外露給 Portal 的 terminal API。

但同時，現況也有幾個會直接影響是否能安全上線的阻塞點：

1. **目前複合 image 最終 user 是 `root`**，若 sidecar 直接 `spawn` shell，會員拿到的很可能是 root shell。
2. **bootstrap 目前把 gateway config `$STATE/openclaw.json`（即 `/root/.openclaw/openclaw.json`）設成 `chmod 666`**（見 `packages/orchestrator/src/lib/bootstrap-cmd.ts:42`），即使改成 non-root shell，會員仍可能直接讀改敏感設定。
3. **目前沒有 terminal 專用的 streaming channel、session model、審計模型、restore point 流程**（`portal-api` / `orchestrator` / `sidecar` 皆無 terminal session route）。
4. **`fly-volumes` client 仍只有 create/get/list/destroy，沒有 snapshot/restore（見 `packages/orchestrator/src/clients/fly-volumes.ts`）；但已另外實作了一套完整的 full-state backup/restore 子系統**（portal `/backups` + restore、orchestrator backup service + R2 client、sidecar `/admin/backup`|`/admin/restore`）。剩下的缺口是 terminal 專用的 workspace-level restore-point UX，而非「完全沒有任何備份能力」。
5. **目前 Portal API 是 request/response + 每會員 60 req/min rate limit，不適合拿來做高頻互動 terminal polling。**

### 0.2 建議結論

- **可以做**：會員專屬、可互動、類 terminal 體驗的 Web 終端機。
- **不建議直接這樣做**：把目前 sidecar 直接當成 root shell broker 開出去。
- **建議做法**：新增 `Terminal Broker`，至少做到：
  - non-root terminal user
  - workspace-first 預設工作目錄
  - WebSocket 雙向串流
  - session / idle timeout / kill / reconnect
  - command 審計
  - runtime rebuild
  - workspace restore point 或完整 volume backup/restore

### 0.3 上線門檻

如果只問「能不能做出功能」：**能**。  
如果問「能不能以現在這份 codebase 原樣直接安全上線」：**不能**。  

建議判定：

- **MVP Go**：做 `workspace-safe terminal`，限制為 non-root、限制權限、限制可見檔案與內部網路。
- **GA Go**：MVP 之外，再補上 restore point / audit / rebuild / 斷線重連 / 風險提示。
- **No-Go**：若產品要求是「會員可直接拿到目前 production container 的 unrestricted root shell」，則不建議上線。

---

## 1. 現況架構基線

### 1.1 目前 iClawAgent 的實例模型

根據 `packages/orchestrator/src/services/provision.ts` 與 `packages/shared/src/config.ts`：

- 每位會員會建立一個獨立的隔離實例（per-member isolated instance，平台方向為 Zeabur；程式碼中的 `fly_*` 名稱為歷史殘留）。state 路徑來源見 `packages/iclaw-openclaw-proxy/src/lib/state-dir.ts`（定義 `STATE_DIR` 原生 state root，取代舊的 `/data`）。
- 每個實例掛一顆獨立的持久化 state volume 到原生 state root `/root/.openclaw`（`OPENCLAW_STATE_DIR`）。
- 實例內有兩個 process：
  - `openclaw` gateway process
  - `sidecar` process
- Sidecar 對內負責：
  - LLM proxy
  - admin API
  - config relay
  - skills / workspace 管理

### 1.2 目前 Portal 控制鏈

已存在的請求鏈大致是：

```text
Portal Web
  -> Portal API
  -> Orchestrator
  -> Sidecar (/admin/* via 6PN)
  -> local CLI / local filesystem / local gateway
```

這條鏈目前已經拿來做：

- instance start / stop / destroy
- config patch
- skills install / uninstall / update
- workspace file CRUD
- gateway restart

這代表 terminal 功能**可以沿用現有控制邊界**，不必直接暴露 OpenClaw gateway 或 sidecar 到公網。

### 1.3 Volume 與 Container 資料邊界

依現有文件與程式碼：

- 原生 state root `/root/.openclaw`（`OPENCLAW_STATE_DIR`）是持久化區。Phase 4 已移除舊的 `/data` 佈局，volume 直接掛在原生 state root（見 `packages/orchestrator/src/lib/bootstrap-cmd.ts:1-20`）。
- `openclaw.json`（`/root/.openclaw/openclaw.json`）、session、OAuth、credentials（`$STATE/credentials`，已 chmod 700）、workspace（`$STATE/workspace`）、logs 都在原生 state root 之下。
- `/app`、`/opt/iclaw-sidecar` 是 image / runtime 區，不應視為持久化資料。

這意味著 terminal 若要提供「回滾」能力，必須把兩件事拆開看：

1. **image / runtime rollback**
2. **volume / state rollback**

它們不是同一件事。

---

## 2. 從程式碼得到的關鍵事實

## 2.1 已有能力

| 事實 | 證據 | 影響 |
|------|------|------|
| Sidecar 已經能在容器內執行本地 CLI | `iclawagent-app/packages/iclaw-openclaw-proxy/src/services/gateway-rpc.ts` 使用 `execFile("openclaw", ...)` | 「在 member container 內代執行命令」已經被驗證 |
| Sidecar 可在容器內代執行指令（但已非任意 shell） | gog refactor 後 `installSkillDependencyFallback()` 改為 shell-less、allowlisted 的 `execFileAsync(bin, args)`（先 tokenizes、用 `path.basename` 比對 `KNOWN_CMD_PREFIXES`，無 `/bin/sh -c`，metacharacters 不被解讀）（見 `iclaw-openclaw-proxy/src/services/gateway-rpc.ts:642-691`） | 技術上加 terminal broker 不難，但「sidecar 可跑任意 shell」的前提比原文弱：metacharacters 不被解讀，且只有白名單 binary 會執行 |
| Portal 已有 workspace / skills 操作鏈 | `portal-api`、`orchestrator-client`、`orchestrator/routes/instances.ts`、`sidecar/routes/admin.ts` | terminal 可沿用同一治理模式 |
| OpenClaw 內部已有 PTY / process session 模型 | `openclaw/src/agents/bash-tools.exec.ts`、`bash-tools.process.ts` | 可作為 terminal session 協定設計參考 |

## 2.2 不存在的現成功能

| 缺口 | 證據 | 影響 |
|------|------|------|
| OpenClaw Gateway 沒有 `terminal.*` RPC method | `openclaw/src/gateway/server-methods-list.ts` | 不能直接把 Gateway 當 portal terminal backend |
| OpenClaw ACP bridge 明確標註 `terminal/*` unsupported | `openclaw/docs/cli/acp.md`（舊路徑 `openclaw/docs.acp.md` 已移除，ACP 文件移至 `openclaw/docs/`） | 不能靠 ACP bridge 直接得到 Web terminal |
| iClawAgent 目前沒有 terminal session API | `portal-api` / `orchestrator` / `sidecar` 現有 routes 中皆無 terminal route | 需新增完整 session + streaming 設計 |
| 目前 app stack 沒有現成 terminal streaming 實作 | 搜尋 `WebSocket` / `SSE` 於 `iclawagent-app/packages apps` 幾乎為空 | 需新增 WebSocket 或同級雙向串流通道 |

## 2.3 現況安全阻塞點

| 阻塞點 | 證據 | 風險 |
|------|------|------|
| 複合 image 最終 user 是 `root` | `iclawagent-app/Dockerfile.openclaw-sidecar` 以 `USER root` 結尾；上游 `openclaw/Dockerfile` 原本最終是 `USER node` | terminal 若直接 `spawn shell`，極可能變成 root shell |
| gateway config `$STATE/openclaw.json`（`/root/.openclaw/openclaw.json`）目前被設為 `666` | `packages/orchestrator/src/lib/bootstrap-cmd.ts:42`（同檔 `:1-20` 顯示 state root 已是 `/root/.openclaw` 而非 `/data`，且 `$STATE/credentials` 已 chmod 700） | 即使 terminal 改 non-root，仍可直接改 gateway config |
| current rate limit 不適合 terminal polling | rate-limit middleware 讀取的常數 `portalApiPerMember = { max: 60, windowSec: 60 }`（見 `packages/shared/src/config.ts:292`） | 用 HTTP poll 做互動 terminal 會很卡，還容易撞 limiter |
| `machines.exec` 不適合 member terminal | `packages/orchestrator/src/clients/fly-machines.ts` 有 exec；incident 文件指出其以 root 執行 | 不只非互動，而且權限模型錯誤 |
| `fly-volumes` client 沒有現成 snapshot/restore | `packages/orchestrator/src/clients/fly-volumes.ts` 只有 `list/get/create/destroy`（但 §7.3 所述的 full backup/restore pipeline 已另外實作） | terminal 專用 volume snapshot client 仍未落地 |

## 2.4 重要推論

### 推論 A：Portal terminal 不應直接重用 OpenClaw agent runtime

雖然 OpenClaw 內部 `exec/process` 已具備 PTY 與 session 概念，但：

- 那是 agent tool runtime，不是 member-facing deterministic terminal API。
- 走這條路會把終端機操作綁到 LLM / session / tool orchestration，穩定性與可預測性都不夠。
- `openclaw/docs/cli/acp.md` 也已明確說 terminal client methods 尚未支援。

所以正確方向應是：

- **借用 OpenClaw 內部的 session / PTY 設計概念**
- **不要把 OpenClaw Gateway / ACP 直接拿來當會員 terminal backend**

### 推論 B：最簡單的做法不是最安全的做法

最容易的實作方式是：

- 在 Sidecar 新增 `/admin/terminal/*`
- `spawn("/bin/bash")`
- Portal 透過 Orchestrator 連過去

這個做法可以很快做出 prototype，但若不先修正 user / 檔案權限 / localhost / 內網限制，**安全風險偏高，不適合直接 GA**。

---

## 3. 可行性評估

### 3.1 方案比較

| 方案 | 描述 | 技術可行性 | 安全性 | 維運複雜度 | 建議 |
|------|------|:---:|:---:|:---:|------|
| A | 直接重用 OpenClaw Gateway / ACP | 低 | 中 | 中 | 不建議 |
| B | 在現有 Sidecar 直接加 PTY shell broker | 高 | 低 | 低 | 僅適合 PoC |
| C | 新增 Terminal Broker，non-root、session 化、受控串流 | 高 | 中高 | 中 | **推薦** |
| D | 另開 dedicated toolbox/sandbox runtime，共享 workspace | 中 | 高 | 高 | 若要做更強安全隔離可考慮 |

### 3.2 推薦結論

**推薦方案 C**：

- 沿用現有 Portal / Orchestrator / Sidecar 治理模型。
- 但 terminal 必須是**獨立的 broker 能力**，不是把 sidecar 既有 admin token 或 root shell 直接外露。

### 3.3 實作難度判斷

#### 可在短期完成的部分

- 新增 terminal page
- 新增 member ownership 驗證
- 新增 sidecar session registry
- 新增 command execution / stdout/stderr streaming
- 新增 kill / timeout / reconnect

#### 需要先補安全基線的部分

- composite image 改回 non-root
- sensitive files permission 重新整理
- localhost / 6PN / secret env 隔離
- terminal 專用審計與風險提示
- runtime rebuild / volume restore point

#### 代表性的時程判斷

- **MVP command runner**：低到中等工作量
- **完整互動 PTY terminal**：中等工作量
- **安全可上線版本**：中等偏高工作量，因為真正的成本在 hardening，不在畫面

---

## 4. 建議的系統設計

## 4.1 建議架構

```mermaid
flowchart LR
    U["Portal Web\nTerminal UI"] -->|"JWT + WS"| API["Portal API\nTerminal Gateway"]
    API -->|"internal auth"| ORCH["Orchestrator\nownership + routing"]
    ORCH -->|"6PN + admin token"| SC["Sidecar\nTerminal Broker"]
    SC -->|"spawn PTY as terminal user"| SH["Shell Session\n/bin/bash or /bin/sh"]
    SH --> VOL["/root/.openclaw/workspace\nmember volume data"]
```

### 4.2 為什麼要經過 Portal API / Orchestrator

不能讓 browser 直接碰 sidecar，原因很明確：

- sidecar 只在 6PN 內可達，並未公開。
- sidecar admin token 是長期高權限憑證，不該進前端。
- ownership 驗證應留在 Portal API / Orchestrator。

所以外部鏈路應是：

1. member 先在 Portal API 通過 JWT 驗證
2. Portal API 解析 member -> instance ownership
3. Orchestrator 對對應 machine 建立 terminal session
4. Sidecar 回傳短時效 attach token
5. browser 只持有 session-scope 的短 token，不持有 sidecar admin token

### 4.3 建議 API / Session 模型

#### 控制面 API

建議新增：

- `POST /terminal/sessions`
  - 建立 session
  - 選項：`cwd`, `profile`, `readOnly`, `restorePointId?`
- `POST /terminal/sessions/:id/kill`
- `POST /terminal/sessions/:id/rebuild-runtime`
- `POST /terminal/sessions/:id/restore-volume`
- `GET /terminal/sessions`
  - 查現有 session 與狀態

#### 資料面串流

建議使用 **WebSocket**，事件類型至少包含：

- client -> server
  - `stdin`
  - `resize`
  - `signal`
  - `ping`
- server -> client
  - `stdout`
  - `stderr`
  - `status`
  - `exit`
  - `error`

原因：

- 現有 Portal API limiter 不適合高頻 poll
- terminal 的輸入輸出本質是雙向低延遲串流
- 後續要支援 `Ctrl+C`、resize、alternate screen、paste 都會更自然

### 4.4 Sidecar 內部 session 模型

可參考 OpenClaw 內部 `exec/process` 的 session 概念，但 broker 自己維護：

- `sessionId`
- `memberId`
- `instanceId`
- `pid`
- `ptyMode`
- `cwd`
- `createdAt`
- `lastSeenAt`
- `status`
- `idleTimeoutAt`
- `auditId`

建議規則：

- 每會員同時最多 1~2 個 active terminal session
- 閒置 10~15 分鐘自動斷線
- machine stop / rebuild / upgrade 時，session 一律中止
- 斷線後短時間內允許 reconnect，但不做永久保活

---

## 5. 安全設計

## 5.1 核心原則

### 原則 1：絕不能把現在的 root runtime 直接開出去

目前 `Dockerfile.openclaw-sidecar` 把上游 `USER node` 覆蓋成 `USER root`。  
若 terminal 直接沿 sidecar 執行 shell，等於把 root shell 暴露給會員。這不應成為正式產品設計。

### 原則 2：terminal user 要與 gateway / sidecar runtime 分離

建議至少做到：

- 建立 dedicated terminal user，例如 `terminal` / `uid 1001`
- shell process 一律以該 user 啟動
- `HOME` 指向 terminal 專用 home
- 預設 `cwd=/root/.openclaw/workspace`（`$STATE/workspace`）

### 原則 3：secret 與敏感檔案必須先降權再上功能

目前最危險的不是「會員能下指令」，而是「會員下指令後現在有機會碰到不該碰的東西」。

至少要調整：

> 以下以原生 state root `/root/.openclaw`（`$STATE`）為基準；舊的 `/data` 佈局已於 Phase 4 移除。

| 路徑 / 資料 | 現況風險 | 建議 |
|------|------|------|
| `$STATE/openclaw.json`（`/root/.openclaw/openclaw.json`） | 目前被 bootstrap 設成 `666`（`bootstrap-cmd.ts:42`），是真正剩下的風險 | 改為 root-owned，`600` 或 `640`，terminal user 不可寫 |
| `$STATE/credentials/*` | 含 OAuth / API credentials | 目前 bootstrap 已建立為 `700`（`bootstrap-cmd.ts:17`）；維持 root-only |
| sidecar / orchestrator env | 可能含 internal token / redis token | terminal process 使用 env whitelist，不注入這些變數 |

### 原則 4：不要用 Fly `machines.exec` 做會員 terminal

理由：

- 它不是為互動式 terminal 設計
- 權限模型不對
- incident 文件已指出它預設以 root 身分執行
- 很難做 session / resize / reconnect / per-member audit

### 原則 5：要處理 localhost 與 6PN 內網風險

就算 terminal user 不是 root，只要還能：

- 連 `127.0.0.1:8080`
- 連 `127.0.0.1:18789`
- 掃描 `.internal`

就仍可能碰到 sidecar / gateway / 平台內網。

因此至少要有下列其中一條：

1. **推薦**：terminal broker 執行在更隔離的 helper runtime / helper container
2. **次佳**：對 terminal user 套用網路 ACL，阻擋 localhost 管理端口與 6PN 內網

如果這兩件事都不做，terminal 的風險會高很多。

### 原則 6：不要假設 command allowlist 足夠

只做 command allowlist 有兩個問題：

- shell 可透過 script / interpreter / heredoc 繞過
- 一旦允許 `python`, `node`, `bash`，其實就是廣義任意程式碼執行

所以真正的安全基線應該是：

- **user 降權**
- **filesystem 權限隔離**
- **network 隔離**
- **secret env 過濾**

allowlist 只能當補強，不應是唯一防線。

## 5.2 建議的 terminal profile

建議先只提供一種正式 profile：

### `workspace-safe`

- user：`terminal`
- cwd：`/data/workspace`
- env：最小白名單
- 禁止讀寫敏感 state
- 阻擋 localhost 管理端口與 6PN 內網
- 支援一般開發用途：
  - `git`
  - `node`
  - `pnpm`
  - `python3`
  - `ls/cat/find/grep/sed/awk`

不建議一開始就提供：

- root shell
- `sudo`
- `apt-get`
- `systemctl`
- `docker`
- `flyctl`
- 任意修改 `/app`、`/opt/iclaw-sidecar`

## 5.3 審計與風險控管

至少應記錄：

- member id
- instance id
- source IP
- session id
- session start / end
- 初始 cwd
- 首條 command
- exit code
- kill / timeout / reconnect 事件

全文 terminal transcript 是否完整保存，建議分兩層：

- **預設**：只存 metadata + command summary
- **可選**：會員明確開啟 session recording 後才存完整 I/O

原因：

- 隱私成本高
- volume / DB 儲存量會快速成長
- 很多輸出可能含 token、env、私有原始碼

---

## 6. UI / UX 設計建議

## 6.1 介面方向

需求不是做一個「像 terminal 的黑框」，而是做一個**對會員可讀、可控、可回復**的 terminal 工作台。

建議頁面結構：

1. **左側 Session Rail**
   - Active sessions
   - 最近命令
   - 最近 restore points
2. **中間主終端區**
   - 全高 terminal canvas
   - 支援 resize / copy / paste / find
3. **上方 Context Bar**
   - instance 狀態
   - 目前 profile
   - cwd
   - session timer
   - reconnect indicator
4. **右側可收合資訊欄**
   - 快捷操作
   - 上次 restore point
   - 風險提示
   - command history

## 6.2 「像常見終端機但更好讀」的具體做法

### 視覺建議

- 不要只有純黑底綠字
- 建議使用深石墨色背景或高對比淺色主題
- 使用真正適合程式碼閱讀的等寬字體
- 字級至少 14px，行高偏寬鬆
- stdout / stderr / system message 要有輕度區分
- 支援 wrap toggle，避免長行難讀

### 可用性建議

- 顯示每次 command 的開始 / 結束分隔線
- 顯示 exit code badge
- 顯示執行時間
- 支援搜尋 terminal scrollback
- 支援 copy last command / rerun
- 支援一鍵 `Clear`, `Kill`, `Reconnect`, `Create Restore Point`

### 安全 UX 建議

當使用者貼上多行或疑似高風險命令時，給出輕量提醒：

- `rm -rf`
- `chmod -R`
- `mv /data/...`
- `git clean -fdx`
- `find ... -delete`

不是要像 agent approval 那樣強擋，而是讓會員知道：

- 這是作用在自己的 runtime / volume
- 哪些變更可回滾
- 哪些外部副作用不可回滾

## 6.3 Mobile 策略

不建議把完整互動 terminal 當作 mobile first 功能。

建議：

- Desktop / tablet：完整 terminal
- Mobile：只提供
  - read-only log view
  - recent commands
  - quick actions
  - stop / kill / rebuild / restore

---

## 7. 備份與回滾設計

## 7.1 先拆清楚三種不同的「回滾」

| 類型 | 實際要回滾什麼 | 目前是否已有基礎 |
|------|------|:---:|
| Image rollback | 平台升級後要退回上一版 image | 有部分基礎 |
| Runtime reset | 會員在 runtime rootfs 亂改後，要回到乾淨 image | 幾乎沒有正式流程 |
| Volume rollback | 原生 state root `/root/.openclaw` 被改壞後，要回復到過去狀態 | 已有 full-state backup/restore 流程（見 §7.3） |

### 重要觀念

「image rollback」**不等於**「volume rollback」。

- image 退版只處理 `/app`、`/opt/iclaw-sidecar` 這類 runtime / binary 問題
- volume rollback 才能恢復：
  - workspace
  - `openclaw.json`
  - session data
  - OAuth / identity / logs

## 7.2 Image / Runtime rollback

### 現況

目前已經有：

- `upgradeInstance(instanceId, imageRef)`
- runbook 中也有「deploy previous image ref」的回滾方式

所以**平台 image regression 的 rollback 是可行的**。

### 但 terminal 相關要補的觀念

會員在 terminal 內做的很多事情，不會改到「image」本身，而是改到：

- rootfs overlay
- `/data` volume

因此 terminal 上線後，應該補一個概念更正確的按鈕：

### `Rebuild Runtime from Pinned Image`

語意：

- 丟棄目前 machine runtime
- 用既有 `image_version` 重新建立乾淨 runtime
- 再掛回同一顆 volume 或新的 restored volume

這比單純叫「image rollback」更符合 terminal 使用情境。

### 建議追加的資料欄位 / 審計

- `instances.image_version` 保留現值
- 新增 `previous_image_version`
- 新增 `instance_upgrade_logs`
  - who
  - from
  - to
  - why
  - result

## 7.3 Volume backup / rollback

### 現況判斷

`fly-volumes` client（`packages/orchestrator/src/clients/fly-volumes.ts`）本身仍只有 `create/get/list/destroy`，沒有 `snapshot create / list / restore / clone` 之類的 volume-level snapshot API。

但這不代表「沒有任何 backup/restore 能力」：目前已另外實作了一套完整、會員可自助的 full-state backup/restore 子系統，端到端橫跨 portal-api、orchestrator、sidecar：

- portal 暴露 `POST/GET/DELETE /backups` 與 `POST /backups/:id/restore`（見 `packages/portal-api/src/routes/backups.ts`）
- orchestrator 有 `services/backup.ts` 與 `clients/r2.ts`（R2 object storage）
- sidecar 暴露 `/admin/backup` 與 `/admin/restore`（見 `iclaw-openclaw-proxy/src/services/backup.ts`、`backup-contract.ts`），會把整個 STATE root 打包為 tar 上傳到 R2 presigned URL，並回報 `stateRootVersion`（v0=legacy `/data`、v1=native state root）
- shared config 已有 `backupPerMember` 與 `restorePerMember` rate limit

因此先前「DR / volume backup 尚未設計完整」的判斷已過時：create/list/get/delete/restore 的備份流程（由 R2 支撐）已落地。剩下的缺口是 terminal 專用的 **workspace-level restore-point UX**，而非「完全沒有任何備份能力」。

### 建議分兩層做

#### A. 會員自助 restore point

用途：

- 終端機誤刪 workspace
- 誤改 prompt / workflow markdown
- 誤改 project files

建議內容：

- **先做 workspace-level restore point**
- 範圍限定在 `/data/workspace`
- 壓縮後存 object storage
- metadata 存 DB

優點：

- 成本低
- 不會把 OAuth / device token 暴露給會員
- 足以覆蓋大多數 terminal 自助復原需求

#### B. 平台級 full volume backup

用途：

- 真正的災難恢復
- machine/volume 損毀
- 誤改 `openclaw.json`
- session / state 整體恢復

建議內容：

- 備份整個原生 state root `/root/.openclaw`（即整個 STATE root，非只有 workspace；sidecar `backup.ts` 已 tar 整個 STATE_DIR，見 `iclaw-openclaw-proxy/src/services/backup.ts:53`）
- 備份前加密
- 只允許後台 / 系統操作還原
- 定期做 restore drill

### 建議 restore workflow

#### Workspace restore point

1. 建立 restore point
2. 記錄：
   - backup id
   - member id
   - instance id
   - image version
   - workspace checksum
   - created at
3. 還原時：
   - 暫停 terminal session
   - sidecar 先備份當前 workspace 為臨時 rollback point
   - 還原指定版本
   - 完成後重開 session

#### Full volume restore

1. 停止 instance
2. 建立新 volume 或清空目標 volume
3. 還原 `/data`
4. 重建 runtime
5. 驗證：
   - `/health`
   - config 可讀
   - sidecar 可用
   - workspace 可用

## 7.4 什麼可以回滾，什麼不能回滾

### 可以回滾

- workspace 檔案變更
- `openclaw.json` / volume state
- 平台 image 版本回退
- runtime 重建

### 不能保證回滾

- 使用者在 terminal 中對外部系統造成的副作用
  - git push
  - 刪除第三方服務資料
  - 呼叫外部 API
  - 發送 webhook
- 會員若取得過去輸出中的 secret 並在外部使用
- 未事先建立 restore point 的 runtime rootfs 漂移

---

## 8. 能做到與不能做到的事

## 8.1 能做到的事

- 會員在 Portal 中開啟自己的 terminal session。
- 在自己的 machine 中執行 shell 指令。
- 即時看到 stdout / stderr。
- 支援 `Ctrl+C`、resize、reconnect、kill。
- 預設在 `/data/workspace` 內操作 project / markdown / skills workspace。
- 顯示 command history、exit code、執行時間。
- 提供 workspace restore point 與 runtime rebuild。
- 與現有 instance ownership、start/stop、workspace、skills 功能整合。

## 8.2 在安全版設計下，不應承諾的事

- 不應承諾會員能拿到 unrestricted root shell。
- 不應承諾能直接安全修改 sidecar / gateway / platform secret。
- 不應承諾所有 container 層級變更都可一鍵原樣回滾。
- 不應承諾 terminal session 在 machine 重建 / 升級 / stop 後仍可保留。
- 不應承諾 mobile 上有完整桌面級 terminal 體驗。

## 8.3 若堅持「真的就是 production 同容器完整 shell」會碰到的問題

- 會與 current root runtime 直接耦合
- 會碰到 `/root/.openclaw/openclaw.json` 權限過寬（`666`）問題
- 容易接觸 sidecar / gateway / 6PN 內網
- image / runtime / volume rollback 的語意會混在一起
- 一旦出事，很難向會員清楚解釋「哪些東西會被保留、哪些會被丟棄」

這不是不能做，而是**不適合作為預設產品設計**。

---

## 9. 建議分期

## 9.1 Phase A：先補安全基線

必做：

1. 把複合 image 從 `root` 改回 non-root。
2. 修正 `/root/.openclaw/openclaw.json`（`$STATE/openclaw.json`，目前 `666`）與 sensitive dirs 的 permission（`$STATE/credentials` 已是 `700`）。
3. 為 terminal process 定義 dedicated user。
4. 決定 localhost / 6PN 阻擋方案。
5. 定義 audit log 與 session timeout。

若這一階段沒完成，不建議進入 GA 實作。

## 9.2 Phase B：MVP command runner / pseudo-terminal

目標：

- 建立 session
- 跑命令
- 串流輸出
- kill / timeout
- desktop-only UI

此階段先不做 full DR，只做：

- runtime rebuild
- workspace restore point

## 9.3 Phase C：完整 terminal UX

補齊：

- 真正 PTY 模式
- resize
- reconnect
- scrollback search
- session rail
- better readability
- risk banner / paste warning

## 9.4 Phase D：完整 volume backup / restore

> 註：full-state backup/restore 子系統已落地（portal `/backups` + restore、orchestrator backup service + R2 client、sidecar `/admin/backup`|`/admin/restore`，備份整個原生 state root 而非只有 workspace）。本階段的重點已從「建立備份能力」轉為補齊下列營運與 terminal 整合面向：

- full state-root backup（已實作；整合進 terminal 的 restore-point UX）
- restore orchestration（已有；補齊 terminal session 暫停/重開的協調）
- 定期 restore test
- backoffice restore tools

---

## 10. 最終建議

### 10.1 決策建議

**建議立項**，但條件是把需求定義為：

> 「會員可在自己的 iClawAgent 實例中，透過 Portal 使用受控的 workspace-first terminal」

而不是：

> 「會員可直接取得 production OpenClaw+Sidecar 容器的 unrestricted root shell」

### 10.2 推薦的產品定位

建議對外文案與產品語意都採用：

- `Workspace Terminal`
- `Project Shell`
- `Safe Terminal`

不要叫：

- `Root Console`
- `Machine Shell`
- `Admin Shell`

因為真正可安全交付的產品，比較接近「member-owned workspace terminal」，不是「平台 runtime 管理主控台」。

### 10.3 Go / No-Go 結論

#### Go

當以下條件成立時，可以往下做：

- 願意接受 non-root、workspace-first 的安全模型
- 願意新增 terminal broker 與 WS 串流
- 願意補 runtime rebuild + restore point

#### No-Go

當以下條件成立時，不建議做：

- 要求直接共用目前 root runtime
- 不願處理 permission hardening
- 不願處理 backup / restore / audit
- 想靠現有 OpenClaw Gateway / ACP 直接充當 terminal backend

---

## 11. 主要依據

### 程式碼

- `iclawagent-app/packages/orchestrator/src/services/provision.ts`
- `iclawagent-app/packages/orchestrator/src/lib/bootstrap-cmd.ts`
- `iclawagent-app/packages/orchestrator/src/services/lifecycle.ts`
- `iclawagent-app/packages/orchestrator/src/clients/fly-machines.ts`
- `iclawagent-app/packages/orchestrator/src/clients/fly-volumes.ts`
- `iclawagent-app/packages/iclaw-openclaw-proxy/src/routes/admin.ts`（含 `/admin/backup`、`/admin/restore`）
- `iclawagent-app/packages/iclaw-openclaw-proxy/src/services/gateway-rpc.ts`
- `iclawagent-app/packages/iclaw-openclaw-proxy/src/services/workspace-files.ts`
- `iclawagent-app/packages/iclaw-openclaw-proxy/src/services/backup.ts`
- `iclawagent-app/packages/iclaw-openclaw-proxy/src/backup-contract.ts`
- `iclawagent-app/packages/iclaw-openclaw-proxy/src/lib/state-dir.ts`
- `iclawagent-app/packages/portal-api/src/routes/backups.ts`
- `iclawagent-app/packages/portal-api/src/middleware/rate-limit.ts`
- `iclawagent-app/packages/orchestrator/src/services/backup.ts`
- `iclawagent-app/packages/orchestrator/src/clients/r2.ts`
- `iclawagent-app/packages/shared/src/config.ts`（`portalApiPerMember`、`backupPerMember`、`restorePerMember`）
- `iclawagent-app/Dockerfile.openclaw-sidecar`
- `openclaw/Dockerfile`
- `openclaw/src/gateway/server-methods-list.ts`
- `openclaw/src/agents/bash-tools.exec.ts`
- `openclaw/src/agents/bash-tools.process.ts`
- `openclaw/docs/cli/acp.md`

### 文件

- `iclawagent-spec/system-design/network-contract.md`
- `iclawagent-spec/system-design/archive/openclaw-volume-vs-container-analysis.md`
- `iclawagent-spec/system-design/archive/openclaw-skills-portal-design.md`
- `docs/deployment/openclaw-image-upgrade-guide.md`
- `docs/deployment/phase1-production-runbook.md`
- `iclawagent-spec/security/agent-sandbox-hardening-design.md`
- `iclawagent-spec/security/portal-api-security-design.md`
- `docs/incidents/INC-2026-03-22-config-sync-6pn-ipv6.md`
- `iclawagent-spec/review/iClawAgent-review-report.md`

