#!/usr/bin/env bash
# PoC-0 / 在 A1 上執行：驗證 P0-2（handshake）、P0-4（經 wg0 呼叫 sidecar）、P0-6（延遲）。
# 用法：sudo bash from-a1.sh
# 想一併檢查 gateway（P0-3）時，先互動輸入 admin token，避免留在 shell history：
#   read -rs SIDECAR_ADMIN_TOKEN && export SIDECAR_ADMIN_TOKEN && sudo -E bash from-a1.sh
set -uo pipefail
WG_NODE_ADDR="${WG_NODE_ADDR:-10.8.0.2}"
fail=0
pass() { echo "  ✅ $*"; }
bad()  { echo "  ❌ $*"; fail=1; }

echo "P0-2  WireGuard handshake"
HS="$(wg show wg0 latest-handshakes 2>/dev/null | awk '{print $2}' | head -1)"
if [ -n "$HS" ] && [ "$HS" -gt 0 ]; then
  AGE=$(( $(date +%s) - HS ))
  if [ "$AGE" -lt 180 ]; then pass "最近一次 handshake：${AGE} 秒前"; else bad "handshake 已 ${AGE} 秒沒更新"; fi
else
  bad "沒有 handshake（檢查兩邊公鑰、VPS-1 防火牆是否放行 A1 的 IP）"
fi

echo "P0-6  延遲"
if PING="$(ping -c 10 -q "$WG_NODE_ADDR" 2>/dev/null)"; then
  pass "$(echo "$PING" | tail -1)"
else
  bad "ping $WG_NODE_ADDR 失敗"
fi

echo "P0-4  經 wg0 呼叫 sidecar /health"
if BODY="$(curl -fsS --max-time 5 "http://${WG_NODE_ADDR}:8080/health")"; then
  pass "$BODY"
else
  bad "連不到 http://${WG_NODE_ADDR}:8080/health（容器是否已啟動？docker logs / /tmp/sidecar.log）"
fi

echo "P0-3  gateway 狀態（sidecar admin API）"
if [ -n "${SIDECAR_ADMIN_TOKEN:-}" ]; then
  if BODY="$(curl -fsS --max-time 10 -H "X-Admin-Token: ${SIDECAR_ADMIN_TOKEN}" \
      "http://${WG_NODE_ADDR}:8080/admin/gateway/status")"; then
    pass "$BODY"
  else
    bad "/admin/gateway/status 失敗（gateway 第一次啟動可能要幾分鐘）"
  fi
else
  echo "  ⏭  略過：沒有設定 SIDECAR_ADMIN_TOKEN"
fi

echo
[ "$fail" -eq 0 ] && echo "全部通過" || echo "有項目未通過"
exit "$fail"
