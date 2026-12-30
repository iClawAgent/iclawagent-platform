#!/usr/bin/env bash
# PoC-0 / 在 OVH VPS-1 上以 root 執行：設定 wg0、Docker 開機順序、DOCKER-USER 規則。
# 用法：sudo A1_WG_PUBKEY=<A1 公鑰> bash 20-wireguard-vps1.sh
set -euo pipefail
: "${A1_WG_PUBKEY:?需要 A1_WG_PUBKEY（A1 上 /etc/wireguard/publickey 的內容）}"
WG_PORT="${WG_PORT:-51820}"
WG_A1_ADDR="${WG_A1_ADDR:-10.8.0.1}"
WG_NODE_ADDR="${WG_NODE_ADDR:-10.8.0.2}"

[ "$(id -u)" -eq 0 ] || { echo "請用 root 或 sudo 執行" >&2; exit 1; }
[ -s /etc/wireguard/privatekey ] || { echo "找不到私鑰，請先跑 10-bootstrap.sh" >&2; exit 1; }

# ── wg0：VPS-1 只等 A1 連入，不設 Endpoint ───────────────────────────────────
( umask 077
cat > /etc/wireguard/wg0.conf <<EOF
# 由 scripts/poc-0/ovh-vps1/20-wireguard-vps1.sh 產生
[Interface]
Address = ${WG_NODE_ADDR}/24
ListenPort = ${WG_PORT}
PostUp = wg set %i private-key /etc/wireguard/privatekey

[Peer]
# Oracle A1 控制主機
PublicKey = ${A1_WG_PUBKEY}
AllowedIPs = ${WG_A1_ADDR}/32
EOF
)
systemctl enable wg-quick@wg0 >/dev/null 2>&1
systemctl restart wg-quick@wg0

# ── 開機順序：容器的 port 綁在 wg0 位址上，Docker 必須等 wg0 起來 ──────────────
mkdir -p /etc/systemd/system/docker.service.d
cat > /etc/systemd/system/docker.service.d/10-after-wg.conf <<'EOF'
[Unit]
After=wg-quick@wg0.service
Requires=wg-quick@wg0.service
EOF

# ── DOCKER-USER：Docker 發佈的 port 與容器出站都走 FORWARD，規則要寫在這裡 ─────
cat > /usr/local/sbin/iclaw-docker-user.sh <<EOF
#!/bin/sh
# 由 scripts/poc-0/ovh-vps1/20-wireguard-vps1.sh 產生；每次 docker 啟動後重新套用。
set -e
PUB_IF="\$(ip -4 route show default | awk '{print \$5; exit}')"
iptables -N DOCKER-USER 2>/dev/null || true
iptables -F DOCKER-USER
# 已建立連線的回程流量直接放行（含 A1 → 容器的回應）
iptables -A DOCKER-USER -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
# 從 wg0 進來的新連線只接受控制主機
iptables -A DOCKER-USER -i wg0 ! -s ${WG_A1_ADDR} -j DROP
# 公網不能直接開新連線進容器
iptables -A DOCKER-USER -i "\$PUB_IF" -j DROP
# 容器不能主動連 WireGuard 網段、cloud metadata、經公網介面的私網段
iptables -A DOCKER-USER -o wg0 -j DROP
iptables -A DOCKER-USER -d 169.254.169.254/32 -j DROP
iptables -A DOCKER-USER -o "\$PUB_IF" -d 10.0.0.0/8,172.16.0.0/12,192.168.0.0/16 -j DROP
iptables -A DOCKER-USER -j RETURN
EOF
chmod 755 /usr/local/sbin/iclaw-docker-user.sh

cat > /etc/systemd/system/iclaw-docker-user.service <<'EOF'
[Unit]
Description=iClawAgent PoC-0 DOCKER-USER rules
After=docker.service
Requires=docker.service
PartOf=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/local/sbin/iclaw-docker-user.sh

[Install]
WantedBy=docker.service
EOF

systemctl daemon-reload
systemctl enable iclaw-docker-user >/dev/null 2>&1
systemctl restart docker
systemctl restart iclaw-docker-user

echo "wg0："
wg show wg0
echo
echo "DOCKER-USER："
iptables -S DOCKER-USER
echo
echo "A1 執行 40-wireguard-a1.sh 之後，wg show 應該會出現 latest handshake。"
echo "下一步：30-run-member.sh"
