# 04 會員 Runtime 與節點

> **Snapshot notice (2026-12):** This project is paused and no backend environment is currently running. The Zeabur deployment described here has been shut down. Hostnames, IDs and accounts have been replaced with example values.

> 最後更新：2026-10-27 ・ 狀態標記見 [README](./README.md#狀態標記)
> 程式碼依據：`iclawagent-app/Dockerfile.openclaw-sidecar`、`packages/shared/src/config.ts`（`OPENCLAW_DEFAULTS`、`SERVICE_PORTS`、`BACKUP_DEFAULTS`）

---

## 1. 會員 runtime 實例（composite image）🟢

每位會員有一個獨立的 runtime 實例。

| 項目 | 值 | 來源 |
|---|---|---|
| Image | `ghcr.io/iclawagent/iclaw-openclaw:<tag>` | `build-and-push-iclaw-openclaw-image.yml` |
| 組成 | 上游 `ghcr.io/openclaw/openclaw:<version>` + Bun sidecar（`iclaw-openclaw-proxy`）+ gog CLI | `Dockerfile.openclaw-sidecar` |
| 建置架構 | 只有 `linux/amd64`。Dockerfile 的 gog 已支援 arm64，但上游 tag 帶 `-amd64` 後綴，有沒有 arm64 版本未確認 | workflow `platforms: linux/amd64` |
| Process / Port | • OpenClaw gateway：`18789`<br>• Telegram webhook listener：`8787`<br>• sidecar（LLM proxy + `/admin/*`）：`8080` | `OPENCLAW_DEFAULTS`、`SERVICE_PORTS.sidecar` |
| State 目錄 | `/root/.openclaw`，掛載 volume。⚠ 目前**以 root 執行** | `OPENCLAW_DEFAULTS.stateDir` / `volumeMountPath` |
| 預設資源 | 1 shared vCPU、2048 MB、volume 1 GB | `guestCpus`、`guestMemoryMb`、`volumeSizeGb` |
| 實測記憶體 | 閒置約 280 MB、活躍約 680 MB、Node heap 上限 1024 MB。512 MB 會 OOM | [capacity planning](../../iclawagent-spec/survey/zeabur-server-capacity-planning.md) §2 |
| 常駐需求 | OpenClaw 有 heartbeat 與 cron，所以預設 24/7 | — |
| 密鑰 | LLM API key 只存在 sidecar；主容器的 `baseUrl` 指向 `localhost:8080` | [C4](../../iclawagent-spec/system-design/iClawAgent-c4-architecture.md) |
| 備份 | R2 presigned URL，單份上限 200 MB，presigned URL 有效 900 秒 | `BACKUP_DEFAULTS` |

---

## 2. 節點 🔵

### 2.1 選擇

| 項目 | 決定 |
|---|---|
| 區域 | **美國**（D13，2026-10-27：orchestrator 與會員節點都不放 EU）。OVHcloud US 有 US-WEST-OR（Hillsboro）、US-EAST-VA（Vint Hill）兩個機房，價格和其他地區相同；要另開 OVHcloud US 帳號。原本 2026-10-20 選 EU（D4，已取代） |
| 供應商 | **先以 OVH 為主**（D12，2026-10-27）。Hetzner 在需要第 2 台節點、或要升級 bare metal + Kata 時再導入。初期單一供應商的風險靠 R2 備份還原到別家來緩解 |
| 主力規格 | OVH VPS-4（2026 系列，48 GB，$43.50）、OVH VPS-4（2027 系列，24 GB，$27.50）、Hetzner AX41-LTD（64 GB，$69，bare metal）。⚠ 2026-10-27 用 OVH 官方 API 查：VPS-4 2027 與整個 2026 系列在所有機房（含 OVHcloud US）都缺貨；美國只有 VPS-1（US-EAST-VA）與 VPS-2（US-WEST-OR）有貨。替代規格在 PoC-0 做完後處理 |
| 作業系統 | Ubuntu LTS 或 Debian（建議） |
| 編排方式 | Docker Engine + gVisor（`runsc`），由 [node-agent](./05-node-agent.md) 管理。超過 5 台節點再評估 K3s + RuntimeClass |

**不選的理由：**

- **Hetzner Cloud：** 2026 年漲價兩次，而且目前全部方案都標「currently unavailable」。
- **GCP 台灣、AWS 台北、Vultr：** 每 slot 約 $7.5–8.5，是 OVH 的 4–5 倍。
- **Contabo：** 有超賣風險。

完整比較見 [survey §4.2](../../iclawagent-spec/survey/hosting-platform-cost-comparison-2026-10.md#42-自管節點伺服器價格與每-slot-成本)。

### 2.2 密度（每台能放幾位會員）

| 估算方式 | 公式 | 24 GB | 48 GB | 64 GB | 128 GB |
|---|---|---|---|---|---|
| 樂觀（memory overcommit） | floor((RAM − 2) / 1.5) | 14 | 30 | 41 | 84 |
| 保守（每 slot 硬預留 2 GB） | floor((RAM − 2) / 2) | 11 | 23 | 31 | 63 |

gVisor 每個 sandbox 會多吃一些記憶體，目前還沒量測，實際密度以 Phase 1 PoC 為準。

### 2.3 容量規劃

| 會員數 | 節點配置 | 節點月費 | slot（樂觀 / 保守） |
|---|---|---|---|
| 10 | 1 台 OVH VPS-4 24 GB | $27.50 | 14 / 11 |
| 50 | 2–3 台 OVH VPS-4 48 GB | $87–130.50 | 60–90 / 46–69 |
| 200 | 8–9 台 OVH VPS-4 48 GB，或 5 台 Hetzner AX41-LTD | $345–391.50 | 依配置而定 |

**擴容規則（建議）：**

- 任一節點的已用 slot 超過保守上限的 80% 時，就加開節點。
- 新節點優先選目前比重較低的那家供應商。

---

## 3. 隔離

| 層級 | 做法 |
|---|---|
| 會員 ↔ 會員 | gVisor（`runsc`，systrap 模式，不需要 KVM）。到 bare metal 節點（Hetzner AX / auction）後，可評估 Kata Containers，取得 microVM 等級的隔離 |
| 會員 ↔ 節點管理面 | 會員容器的出站規則擋掉 WireGuard 子網段與 node-agent port |
| 控制面 ↔ runtime | 控制面不放在節點上，節點上也不存放任何控制面密鑰 |

---

## 4. 容器安全基線 🔵（上線前必做）

1. **資源上限：** 由 node-agent 在伺服器端強制套用 `--memory`、`--cpus`、`--pids-limit`，不信任呼叫方傳來的值。
2. **權限：** `--cap-drop=ALL`、`--security-opt no-new-privileges`、不開 privileged、不掛 host 路徑（volume 除外）。
3. **檔案系統：** rootfs 唯讀，只有 state 目錄可寫。
4. **網路：**
   - 每位會員一個獨立 bridge network，或關閉 ICC（容器之間互連）。
   - 出站封鎖 `169.254.169.254`（cloud metadata）、RFC1918 私網段、WireGuard 子網段（暫定 `10.8.0.0/24`）。
5. **執行身分：** ⚠ composite image 目前以 root 執行。改成非 root 時，`stateDir`、`configPath`、`volumeMountPath` 三個值必須一起改（見 `OPENCLAW_DEFAULTS` 的註解）。在 gVisor 內，root 的風險已經降低，但仍建議改成非 root。

---

## 5. 備份、遷移與 DR

| 情境 | 做法 |
|---|---|
| 例行備份 | 沿用現有 R2 備份：orchestrator 簽發 presigned URL，節點上不放 R2 寫入金鑰 |
| Zeabur → 自管節點 | 走 R2 備份 → 還原。超過 200 MB 上限的會員，要提高上限或改走節點對節點直接傳輸（Phase 1 PoC 要驗證） |
| 單一節點故障 | 從 R2 把該節點的會員還原到其他節點，最好是另一家供應商 |
| 單一供應商停擺 | 同上。初期只用 OVH（D12），OVH 停擺時會影響全部會員，要從 R2 還原到其他供應商；節點變多後再混用 Hetzner 分散風險 |
| PoC 失敗 | 緊急備案：Fly.io（程式碼仍保留 `FlyProvisioner`，常駐約 $7–9 / 會員） |

---

## 6. 節點 bootstrap 🔵

用 cloud-init 或 Ansible 完成以下設定，並納入版本控制：

1. 安裝 Docker Engine，並把 gVisor `runsc` 註冊為 runtime。
2. 設定 WireGuard 介面，連到 orchestrator hub。`docker.service` 要設定在 `wg-quick@wg0` 之後啟動，因為 node-agent 和綁在 WireGuard 位址上的 port 都依賴它。
3. 用 nftables 預設拒絕所有 inbound，只放行 WireGuard UDP（限 orchestrator 的 IP）與限定來源的 SSH；並套用會員容器的出站規則。
   - 注意：Docker 發佈的 port 和容器的出站流量都走 FORWARD，不經過 INPUT。容器相關的規則（包含出站封鎖）要寫在 `DOCKER-USER` chain。
   - 設定檔不要寫 `flush ruleset`，以免把 Docker 的 chain 一起清掉；Ubuntu `nftables.service` 預設的 `ExecStop` 也會 flush，要用 drop-in 改成只刪自己的 table。詳見 [orchestrator 託管分析 §8.3](../../iclawagent-spec/survey/orchestrator-hosting-analysis-2026-10.md#83-步驟)。
4. 開啟 unattended-upgrades，並定期升級 gVisor。
5. 安裝 node-agent（只監聽 WireGuard 介面）。
6. 安裝 tg-ingress（只綁 `127.0.0.1`）與 `cloudflared`（只有出站連線）。Tunnel 只把這台節點的 `tg-<node>` 網域導到 tg-ingress，不導到 node-agent 或會員容器（D14，見 [05 §9](./05-node-agent.md#9-telegram-入口tg-ingress)）。
7. 對 GHCR 執行 `docker login`，使用唯讀的 pull 憑證。
8. 設定監控：主機資源與容器狀態告警，工具待定。

---

## 7. 待驗證

- gVisor 下 OpenClaw 執行 npm / git / skills 安裝的相容性與效能。
- gVisor 的實際記憶體開銷，以及實際密度。
- 上游 OpenClaw 有沒有 arm64 image（影響能不能放 Oracle Ampere 或其他 ARM 節點）。
- OVH VPS 庫存：2026-10-27 查詢 2026 系列與 VPS-4 2027 全部缺貨，要追蹤補貨或找替代規格（可用 `scripts/poc-0/ovh-vps1/00-check-stock.sh` 查）。
- OVHcloud US 帳號的開立條件。
- OVH VPS 共享 vCore 的 CPU 爭用程度。
