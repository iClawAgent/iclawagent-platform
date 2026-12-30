#!/usr/bin/env bash
# PoC-0 / P0-4：從外部網路掃描兩台主機，確認對外沒有暴露多餘的 port。
# 用法（需要 nmap；全 port 掃描約數分鐘）：
#   A1_PUBLIC_IP=<ip> VPS1_PUBLIC_IP=<ip> bash external-scan.sh
# 在 ADMIN_CIDR 內的網路掃，會看到 22 是開的；從其他網路（例如手機熱點）掃，應該什麼都看不到。
set -euo pipefail
: "${A1_PUBLIC_IP:?需要 A1_PUBLIC_IP}"
: "${VPS1_PUBLIC_IP:?需要 VPS1_PUBLIC_IP}"
WG_PORT="${WG_PORT:-51820}"
command -v nmap >/dev/null || { echo "需要 nmap" >&2; exit 1; }

echo "== VPS-1 TCP 全 port（預期：只有 22，且只有來源在 ADMIN_CIDR 時才看得到；8080 / 18789 / 8787 都不能出現）"
nmap -Pn -p- --min-rate 1000 "$VPS1_PUBLIC_IP"

echo "== VPS-1 WireGuard UDP（預期：open|filtered。WireGuard 不回應未驗證的封包，看起來和沒開一樣）"
sudo nmap -Pn -sU -p "$WG_PORT" "$VPS1_PUBLIC_IP"   # UDP 掃描需要 root

echo "== A1 TCP 全 port（預期：只有 22，且只有來源在 ADMIN_CIDR 時才看得到）"
nmap -Pn -p- --min-rate 1000 "$A1_PUBLIC_IP"
