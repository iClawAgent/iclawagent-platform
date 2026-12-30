#!/usr/bin/env bash
# PoC-0：查 OVH VPS 各方案在各機房的即時庫存（OVH 官方公開 API，不需要帳號）。
# 預設查 OVHcloud US（US-WEST-OR = Hillsboro、US-EAST-VA = Vint Hill）。
# 用法：
#   bash 00-check-stock.sh
#   OVH_API=https://ca.api.ovh.com/1.0 OVH_SUB=ASIA bash 00-check-stock.sh   # 改查其他子公司
#
# 方案對照（2026-10-27 catalog，月費未稅）：
#   vps-2027-model1 = VPS-1  2c /  4 GB  $5.35
#   vps-2027-model2 = VPS-2  4c /  8 GB  $10
#   vps-2027-model3 = VPS-3  6c / 12 GB  $14.5
#   vps-2027-model4 = VPS-4  8c / 24 GB  $27.5
set -euo pipefail
OVH_API="${OVH_API:-https://api.us.ovhcloud.com/1.0}"
OVH_SUB="${OVH_SUB:-US}"
PLANS="${PLANS:-vps-2027-model1 vps-2027-model2 vps-2027-model3 vps-2027-model4}"
# Windows 上的 python3 可能是 Microsoft Store 的空殼，所以實際執行一次確認可用。
PY=""
for c in python3 python; do
  if command -v "$c" >/dev/null 2>&1 && "$c" -c 'import sys' >/dev/null 2>&1; then PY="$c"; break; fi
done
[ -n "$PY" ] || { echo "需要 python3" >&2; exit 1; }

echo "subsidiary=$OVH_SUB  $(date -u +%Y-%m-%dT%H:%M:%SZ)"
for plan in $PLANS; do
  printf '%-17s ' "$plan"
  curl -fsS --max-time 30 "$OVH_API/vps/order/rule/datacenter?ovhSubsidiary=$OVH_SUB&planCode=$plan" \
    | "$PY" -c 'import json, sys
d = json.load(sys.stdin)
print("  ".join("%s=%s" % (x["datacenter"], "available" if x["linuxStatus"] == "available" else "out-of-stock")
                for x in d["datacenters"]))'
done
