#!/usr/bin/env bash
# PoC-0 / 在 OVH VPS-1（全新 Ubuntu 24.04）上以 root 執行：
#   Docker Engine、gVisor（runsc）、WireGuard keypair、host 防火牆（nftables）。
# 用法：sudo A1_PUBLIC_IP=<A1 reserved IP> ADMIN_CIDR=<你的 IP>/32 bash 10-bootstrap.sh
#
# 防火牆設計（見分析報告 §8.3 步驟 2）：
# - 只管理自己的 table inet iclaw_host，不 flush ruleset，避免清掉 Docker 的 chain。
# - Docker 發佈的 port 不經過 INPUT；容器相關規則在 20-wireguard-vps1.sh 安裝到 DOCKER-USER。
set -euo pipefail
: "${A1_PUBLIC_IP:?需要 A1_PUBLIC_IP}"
: "${ADMIN_CIDR:?需要 ADMIN_CIDR，例如 203.0.113.10/32}"
WG_PORT="${WG_PORT:-51820}"

[ "$(id -u)" -eq 0 ] || { echo "請用 root 或 sudo 執行" >&2; exit 1; }
. /etc/os-release
[ "$ID" = "ubuntu" ] || { echo "只支援 Ubuntu（目前：$ID）" >&2; exit 1; }

# ── 防呆：目前的 SSH 連線來源必須在 ADMIN_CIDR 裡，否則套用防火牆後會把自己鎖在外面 ──
# sudo 會清掉 $SSH_CLIENT，所以改從 ss 讀取已建立的 SSH 連線。
if [ "${SKIP_SSH_CHECK:-0}" != "1" ]; then
  SSH_PEERS="$(ss -Htn state established '( sport = :22 )' | awk '{print $4}' || true)"
  if [ -n "$SSH_PEERS" ]; then
    # shellcheck disable=SC2086
    if ! python3 - "$ADMIN_CIDR" $SSH_PEERS <<'PY'
import ipaddress, sys
net = ipaddress.ip_network(sys.argv[1], strict=False)
def addr(peer):
    host = peer.rsplit(":", 1)[0].strip("[]")
    ip = ipaddress.ip_address(host)
    return getattr(ip, "ipv4_mapped", None) or ip
sys.exit(0 if any(addr(p) in net for p in sys.argv[2:]) else 1)
PY
    then
      echo "目前的 SSH 連線（$(echo $SSH_PEERS)）都不在 ADMIN_CIDR=$ADMIN_CIDR 內，套用防火牆後會斷線。" >&2
      echo "請修正 ADMIN_CIDR；確定要繼續可設 SKIP_SSH_CHECK=1（OVH 有 KVM console 可救援）。" >&2
      exit 1
    fi
  fi
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q ca-certificates curl gnupg nftables wireguard-tools jq python3

# ── Docker Engine（官方 apt repo）──────────────────────────────────────────────
if ! command -v docker >/dev/null; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -q
  apt-get install -y -q docker-ce docker-ce-cli containerd.io
fi

# ── gVisor（官方 apt repo）。VPS 沒有 KVM，使用預設的 systrap 模式 ────────────
if ! command -v runsc >/dev/null; then
  curl -fsSL https://gvisor.dev/archive.key | gpg --dearmor --yes -o /usr/share/keyrings/gvisor-archive-keyring.gpg
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/gvisor-archive-keyring.gpg] https://storage.googleapis.com/gvisor/releases release main" \
    > /etc/apt/sources.list.d/gvisor.list
  apt-get update -q
  apt-get install -y -q runsc
fi
runsc install
systemctl restart docker
docker info --format '{{json .Runtimes}}' | grep -q runsc || { echo "runsc 沒有註冊成功" >&2; exit 1; }

# ── WireGuard keypair（私鑰只留在本機）────────────────────────────────────────
( umask 077; [ -s /etc/wireguard/privatekey ] || wg genkey > /etc/wireguard/privatekey )
wg pubkey < /etc/wireguard/privatekey > /etc/wireguard/publickey
chmod 644 /etc/wireguard/publickey

# ── Host 防火牆：預設拒絕 inbound，只放行限定來源的 SSH 與 A1 的 WireGuard ────
cat > /etc/nftables.conf <<EOF
#!/usr/sbin/nft -f
# 由 scripts/poc-0/ovh-vps1/10-bootstrap.sh 產生。
# 只重建自己的 table；不要加 flush ruleset，否則會清掉 Docker 的 chain。
table inet iclaw_host
delete table inet iclaw_host
table inet iclaw_host {
  chain input {
    type filter hook input priority filter; policy drop;
    ct state established,related accept
    ct state invalid drop
    iif "lo" accept
    meta l4proto { icmp, ipv6-icmp } accept
    ip saddr ${ADMIN_CIDR} tcp dport 22 accept
    ip saddr ${A1_PUBLIC_IP} udp dport ${WG_PORT} accept
  }
}
EOF
nft -c -f /etc/nftables.conf
# Ubuntu 的 nftables.service 預設 ExecStop=nft flush ruleset：restart 或套件升級時會清掉 Docker 的 chain。
# 改成停止時只刪自己的 table；開機時 ExecStart 在 Docker 之前執行，不會衝突。
mkdir -p /etc/systemd/system/nftables.service.d
cat > /etc/systemd/system/nftables.service.d/10-no-flush.conf <<'EOF'
[Service]
ExecStop=
ExecStop=-/usr/sbin/nft delete table inet iclaw_host
EOF
systemctl daemon-reload
systemctl enable nftables >/dev/null 2>&1
nft -f /etc/nftables.conf   # 直接套用，不用 systemctl restart（避免觸發 ExecStop）

cat <<EOF

VPS-1 bootstrap 完成。
VPS-1 的 WireGuard 公鑰（給 A1 的 40-wireguard-a1.sh 用）：
  $(cat /etc/wireguard/publickey)
下一步：
  1. 在 A1 執行 oracle/40-wireguard-a1.sh（VPS1_PUBLIC_IP、VPS1_WG_PUBKEY）
  2. 在這台執行 20-wireguard-vps1.sh（A1_WG_PUBKEY）
EOF
