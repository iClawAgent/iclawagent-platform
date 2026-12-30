# PoC-0：Oracle A1 + WireGuard + OVH VPS-1 連通驗證

> **Snapshot notice (2026-12):** These proof-of-concept scripts are kept for reference. The project is paused and no backend environment is currently running. Hostnames, IDs and accounts have been replaced with example values.

> 計畫、範圍與驗收條件見 [orchestrator 託管分析 §8](../../iclawagent-spec/survey/orchestrator-hosting-analysis-2026-10.md#8-可行性驗證計畫poc-0)。
> 本資料夾是對應的腳本。**Oracle 申請是第一優先**：A1 常常容量不足，越早開始重試越好。
> 區域（D13）：Oracle home region 選 **US West Phoenix**，節點用 **OVHcloud US**；不放 EU。

## 拓樸

```
Oracle A1（US West Phoenix，10.8.0.1）──WireGuard（A1 主動連出）──▶ OVHcloud US VPS（10.8.0.2:51820）
                                                              └ gVisor 會員容器，sidecar :8080 只綁 10.8.0.2
```

## 檔案

| 路徑 | 在哪裡執行 | 做什麼 |
|---|---|---|
| `poc.env.example` | — | 共用設定範本；複製成 `poc.env`（已被 gitignore） |
| `oracle/10-quota-budget.sh` | OCI Cloud Shell | compartment、quota（預設只印出）、$1 budget 告警 |
| `oracle/20-network.sh` | OCI Cloud Shell | VCN、Internet Gateway、subnet；security list 只留管理端 SSH |
| `oracle/30-launch-a1.sh` | OCI Cloud Shell 或本機 | 三個 AD 輪流重試建立 A1，並綁 reserved IP |
| `oracle/cloud-init-a1.yaml` | A1 首次開機 | 安裝 wireguard-tools、產生 keypair |
| `oracle/40-wireguard-a1.sh` | A1（sudo） | 寫 `wg0.conf`，主動連到 VPS-1 |
| `ovh-vps1/00-check-stock.sh` | 本機 | 查 OVHcloud US 各 VPS 方案在兩個美國機房的即時庫存 |
| `ovh-vps1/10-bootstrap.sh` | VPS-1（root） | Docker、gVisor、WireGuard keypair、nftables |
| `ovh-vps1/20-wireguard-vps1.sh` | VPS-1（root） | `wg0.conf`、Docker 等 `wg0` 起來才啟動、`DOCKER-USER` 規則 |
| `ovh-vps1/30-run-member.sh` | VPS-1（root） | 產生測試 env，用 gVisor 啟動會員 composite image |
| `gen-member-cmd.ts` | 本機 repo | 從 `bootstrap-cmd.ts` 產生和 Zeabur 相同的會員啟動指令 |
| `verify/from-a1.sh` | A1（sudo） | P0-2 handshake、P0-3 gateway、P0-4 sidecar、P0-6 延遲 |
| `verify/health-log.sh` | A1（cron） | P0-5：每分鐘記錄一次，觀察 24 小時以上 |
| `verify/external-scan.sh` | 外部網路 | P0-4：nmap 掃描，確認公網看不到多餘的 port |

所有腳本都不含密鑰：WireGuard 私鑰在各主機本機產生、不離開主機；會員容器的 token 在 VPS-1 上隨機產生，存在權限 600 的 env 檔。

## 步驟

### 1. Oracle 帳號（手動，第一優先）

1. 到 <https://signup.cloud.oracle.com> 註冊。**Home region 選 US West (Phoenix)**，之後不能改。
2. 註冊完成後到 Billing → Upgrade and Manage Payment，升級成 **Pay As You Go**（要綁信用卡；在 Always Free 額度內仍是 $0）。
3. 開啟 **Cloud Shell**（console 右上角的 `>_` 圖示）。Cloud Shell 已內建 OCI CLI、jq，也不用設定 API key。
4. 用 Cloud Shell 的選單上傳這個資料夾（或 `git clone`），再上傳你的 SSH 公鑰到 `~/.ssh/`。

### 2. Oracle 資源（Cloud Shell）

```sh
cd poc-0
cp poc.env.example poc.env      # 填 BUDGET_ALERT_EMAIL、ADMIN_CIDR、SSH_PUBLIC_KEY_FILE
bash oracle/10-quota-budget.sh  # 先看印出的 A1 limit 名稱，和 poc.env 的 QUOTA_A1_* 比對
APPLY_QUOTA=1 bash oracle/10-quota-budget.sh   # 名稱確認後再建立 quota
bash oracle/20-network.sh
bash oracle/30-launch-a1.sh     # 容量不足會一直重試；成功後印出 A1 的 reserved IP
```

- 建好的 OCID 會記在 `poc.state`，重跑腳本會沿用，不會重複建立。
- Cloud Shell 閒置一段時間會斷線。如果 `30-launch-a1.sh` 要重試很久，可以改在本機（Linux / WSL，已設定 `oci setup config`）用 `tmux` 跑，`poc.env` 要手動填 `OCI_TENANCY_OCID`。

取得 A1 的 WireGuard 公鑰：

```sh
ssh ubuntu@<A1_PUBLIC_IP> 'cloud-init status --wait >/dev/null; sudo cat /etc/wireguard/publickey'
```

### 3. OVHcloud US VPS

1. 到 <https://us.ovhcloud.com> 開 **OVHcloud US 帳號**（訂美國機房必須用 US 帳號；開立條件待確認，開不了請先問客服）。
2. 用 `bash ovh-vps1/00-check-stock.sh` 查庫存，選有貨的機房訂購：US-EAST-VA 的 VPS-1（$5.35）或 US-WEST-OR 的 VPS-2（$10）。系統選 Ubuntu 24.04，設定 SSH 公鑰。
3. 上傳 `ovh-vps1/` 並執行：

```sh
scp -r ovh-vps1 ubuntu@<VPS1_PUBLIC_IP>:
ssh ubuntu@<VPS1_PUBLIC_IP>
sudo A1_PUBLIC_IP=<A1_PUBLIC_IP> ADMIN_CIDR=<你的 IP>/32 bash ovh-vps1/10-bootstrap.sh
# 最後會印出 VPS-1 的 WireGuard 公鑰
```

`10-bootstrap.sh` 會先檢查你目前的 SSH 連線來源是否在 `ADMIN_CIDR` 內，避免套用防火牆後把自己鎖在外面。

### 4. WireGuard 互連

```sh
# 在 A1
scp oracle/40-wireguard-a1.sh ubuntu@<A1_PUBLIC_IP>:
ssh ubuntu@<A1_PUBLIC_IP> "sudo VPS1_PUBLIC_IP=<VPS1_PUBLIC_IP> VPS1_WG_PUBKEY='<VPS-1 公鑰>' bash 40-wireguard-a1.sh"

# 在 VPS-1
sudo A1_WG_PUBKEY='<A1 公鑰>' bash ovh-vps1/20-wireguard-vps1.sh
```

兩邊執行 `sudo wg show` 都應該看到 `latest handshake`。

### 5. 會員容器

```sh
# 本機，在 iclawagent-app/ 下
mkdir -p ../scripts/poc-0/out
pnpm exec tsx ../scripts/poc-0/gen-member-cmd.ts > ../scripts/poc-0/out/member-cmd.sh
scp ../scripts/poc-0/out/member-cmd.sh ubuntu@<VPS1_PUBLIC_IP>:/tmp/member-cmd.sh

# VPS-1
sudo mv /tmp/member-cmd.sh /root/member-cmd.sh
sudo docker login ghcr.io -u <github 帳號>      # 互動輸入唯讀 PAT（read:packages）
sudo MEMBER_IMAGE=ghcr.io/iclawagent/iclaw-openclaw:<目前正式版 tag> bash ovh-vps1/30-run-member.sh
```

### 6. 驗證

```sh
# A1
scp -r verify ubuntu@<A1_PUBLIC_IP>:
ssh ubuntu@<A1_PUBLIC_IP>
read -rs SIDECAR_ADMIN_TOKEN && export SIDECAR_ADMIN_TOKEN   # 貼上 VPS-1 /root/poc-member.env 裡的值
sudo -E bash verify/from-a1.sh
sudo install -m 755 verify/health-log.sh /usr/local/sbin/iclaw-poc-health.sh
echo '* * * * * root /usr/local/sbin/iclaw-poc-health.sh' | sudo tee /etc/cron.d/iclaw-poc

# 外部網路（筆電）
A1_PUBLIC_IP=<ip> VPS1_PUBLIC_IP=<ip> bash verify/external-scan.sh
```

| 驗收 | 怎麼確認 |
|---|---|
| P0-1 | `10`–`30` 都跑完；console 的 Limits / Budgets 頁面看得到 quota 與 budget；A1 標示 Always Free-eligible |
| P0-2 | `from-a1.sh` 的 handshake 通過；A1 的 security list 沒有 SSH 以外的 ingress |
| P0-3 | `from-a1.sh` 的 `/health` 與 `/admin/gateway/status` 通過 |
| P0-4 | `from-a1.sh` 通過，加上 `external-scan.sh` 掃不到 8080 / 18789 / 8787 |
| P0-5 | 分別 `sudo reboot` 兩台後 `from-a1.sh` 仍通過；`/var/log/iclaw-poc-health.log` 連續 24 小時沒有非 200 的紀錄 |
| P0-6 | `from-a1.sh` 印出的 ping 統計 |
| P0-7（建議） | `docker exec -it poc-member sh` 進容器試 `npm install`、`git clone`、安裝 OpenClaw skills |
| P0-8（建議） | 7 天後 console 沒有閒置回收通知，Cost Analysis 為 $0.00 |

## 已知限制

- `DOCKER-USER` 規則在 Docker 啟動後才套用；設了 restart policy 的容器在開機瞬間會有幾秒還沒有規則。PoC 可以接受，正式節點交給 node-agent 處理。
- 腳本寫完時還沒在實機跑過，第一次執行請逐步看輸出。OCI quota 名稱、Always Free 的 reserved IP 數量都還沒驗證。
- 這裡只驗證連通與隔離。每台能放幾位會員，要在 Phase 1 用 OVH VPS-4 驗證。
