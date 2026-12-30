#!/usr/bin/env bash
# PoC-0 / 在 A1 上執行：設定 wg0，主動連到 OVH VPS-1。
# 用法：sudo VPS1_PUBLIC_IP=<ip> VPS1_WG_PUBKEY=<VPS-1 公鑰> bash 40-wireguard-a1.sh
# A1 不設 ListenPort、不開 inbound；PersistentKeepalive 讓 NAT / conntrack 狀態保持。
set -euo pipefail
: "${VPS1_PUBLIC_IP:?需要 VPS1_PUBLIC_IP}"
: "${VPS1_WG_PUBKEY:?需要 VPS1_WG_PUBKEY（VPS-1 上 /etc/wireguard/publickey 的內容）}"
WG_PORT="${WG_PORT:-51820}"
WG_A1_ADDR="${WG_A1_ADDR:-10.8.0.1}"
WG_NODE_ADDR="${WG_NODE_ADDR:-10.8.0.2}"

[ "$(id -u)" -eq 0 ] || { echo "請用 sudo 執行" >&2; exit 1; }
[ -s /etc/wireguard/privatekey ] || { umask 077; wg genkey > /etc/wireguard/privatekey; }

umask 077
cat > /etc/wireguard/wg0.conf <<EOF
# 由 scripts/poc-0/oracle/40-wireguard-a1.sh 產生
[Interface]
Address = ${WG_A1_ADDR}/24
PostUp = wg set %i private-key /etc/wireguard/privatekey

[Peer]
# OVH VPS-1（PoC 節點）
PublicKey = ${VPS1_WG_PUBKEY}
Endpoint = ${VPS1_PUBLIC_IP}:${WG_PORT}
AllowedIPs = ${WG_NODE_ADDR}/32
PersistentKeepalive = 25
EOF

systemctl enable wg-quick@wg0 >/dev/null 2>&1
systemctl restart wg-quick@wg0
sleep 3
wg show wg0
echo
echo "A1 公鑰（給 VPS-1 的 20-wireguard-vps1.sh 用）：$(cat /etc/wireguard/publickey)"
