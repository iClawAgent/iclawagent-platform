#!/bin/sh
# PoC-0 / P0-5：在 A1 上每分鐘記錄一次 wg0 handshake 與 sidecar /health，連續觀察 24 小時以上。
# 安裝：
#   sudo install -m 755 health-log.sh /usr/local/sbin/iclaw-poc-health.sh
#   echo '* * * * * root /usr/local/sbin/iclaw-poc-health.sh' | sudo tee /etc/cron.d/iclaw-poc
# 檢視結果：
#   sudo tail /var/log/iclaw-poc-health.log
#   sudo awk '$3!="200"' /var/log/iclaw-poc-health.log   # 列出失敗的那幾分鐘
# 格式：UTC 時間  handshake 距今秒數  HTTP 狀態碼  回應秒數
WG_NODE_ADDR="${WG_NODE_ADDR:-10.8.0.2}"
LOG="${LOG:-/var/log/iclaw-poc-health.log}"

HS="$(wg show wg0 latest-handshakes 2>/dev/null | awk '{print $2}' | head -1)"
if [ -n "$HS" ] && [ "$HS" -gt 0 ]; then AGE=$(( $(date +%s) - HS )); else AGE=-1; fi
RES="$(curl -s -o /dev/null -w '%{http_code} %{time_total}' --max-time 5 "http://${WG_NODE_ADDR}:8080/health" 2>/dev/null)"
[ -n "$RES" ] || RES="000 5"
echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $AGE $RES" >> "$LOG"
