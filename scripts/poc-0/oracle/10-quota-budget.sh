#!/usr/bin/env bash
# PoC-0 / Oracle 步驟 1：compartment、quota、budget。
# 執行位置：OCI Cloud Shell（或已設定 OCI CLI 的本機）。
# quota 預設只印出 statement；確認名稱無誤後用 APPLY_QUOTA=1 再跑一次才會建立。
# 對應 docs/environment/03-orchestrator.md §5.8。
set -euo pipefail
. "$(dirname "$0")/lib.sh"
require OCI_TENANCY_OCID OCI_COMPARTMENT_NAME BUDGET_ALERT_EMAIL \
  QUOTA_A1_CORE QUOTA_A1_MEM QUOTA_A1_OCPUS QUOTA_A1_MEM_GB QUOTA_BLOCK_GB

# ── 1. Compartment ───────────────────────────────────────────────────────────
log "compartment：$OCI_COMPARTMENT_NAME"
COMP_ID="$(q oci iam compartment list --compartment-id "$OCI_TENANCY_OCID" \
  --name "$OCI_COMPARTMENT_NAME" --lifecycle-state ACTIVE \
  --query 'data[0].id' --raw-output)"
if [ -z "$COMP_ID" ]; then
  COMP_ID="$(oci iam compartment create --compartment-id "$OCI_TENANCY_OCID" \
    --name "$OCI_COMPARTMENT_NAME" --description "iClawAgent control host (PoC-0)" \
    --wait-for-state ACTIVE --query 'data.id' --raw-output)"
fi
save_state COMPARTMENT_OCID "$COMP_ID"

# ── 2. Quota（硬上限）────────────────────────────────────────────────────────
log "compute 的 A1 limit 定義（確認 quota 名稱用）："
oci limits definition list --service-name compute --compartment-id "$OCI_TENANCY_OCID" --all \
  --query "data[?contains(name, 'a1')].{name:name, scope:\"scope-type\", description:description}" \
  --output table || echo "  （查詢失敗，可改到 console 的 Limits, Quotas and Usage 頁面確認）"

STATEMENTS="$(jq -nc \
  --arg core "set compute-core quota $QUOTA_A1_CORE to $QUOTA_A1_OCPUS in compartment $OCI_COMPARTMENT_NAME" \
  --arg mem  "set compute-memory quota $QUOTA_A1_MEM to $QUOTA_A1_MEM_GB in compartment $OCI_COMPARTMENT_NAME" \
  --arg blk  "set block-storage quota total-storage-gb to $QUOTA_BLOCK_GB in compartment $OCI_COMPARTMENT_NAME" \
  '[$core, $mem, $blk]')"

echo
echo "quota statements："
echo "$STATEMENTS" | jq -r '.[] | "  " + .'
echo "⚠ A1 的 core / memory quota 是 AD 層級，會分別套用到 home region 的每個 AD（Phoenix 有 3 個）。"
echo "  A1 建好後，可再加 where request.ad 條件，把額度鎖在實際使用的那個 AD。"

if [ "${APPLY_QUOTA:-0}" = "1" ]; then
  if [ -n "$(q oci limits quota list --compartment-id "$OCI_TENANCY_OCID" --name iclaw-control-free-tier --query 'data[0].id' --raw-output)" ]; then
    log "quota 已存在，略過（要修改請到 console 或用 oci limits quota update）"
  else
    oci limits quota create --compartment-id "$OCI_TENANCY_OCID" \
      --name iclaw-control-free-tier \
      --description "Keep PoC-0 control host inside Always Free" \
      --statements "$STATEMENTS" >/dev/null
    log "quota 已建立"
  fi
else
  echo "  確認名稱無誤後執行：APPLY_QUOTA=1 $0"
fi

# ── 3. Budget（軟性告警，只寄 email）─────────────────────────────────────────
log "budget：\$1 / 月"
BUDGET_ID="$(q oci budgets budget list --compartment-id "$OCI_TENANCY_OCID" --all \
  --query "data[?\"display-name\"=='iclaw-poc-budget'].id | [0]" --raw-output)"
if [ -z "$BUDGET_ID" ]; then
  BUDGET_ID="$(oci budgets budget create --compartment-id "$OCI_TENANCY_OCID" \
    --amount 1 --reset-period MONTHLY \
    --target-type COMPARTMENT --targets "[\"$OCI_TENANCY_OCID\"]" \
    --display-name iclaw-poc-budget --description "PoC-0: alert on any Oracle spend" \
    --query 'data.id' --raw-output)"
  oci budgets alert-rule create --budget-id "$BUDGET_ID" \
    --type ACTUAL --threshold 1 --threshold-type PERCENTAGE \
    --recipients "$BUDGET_ALERT_EMAIL" --display-name actual-over-1pct \
    --message "Oracle actual spend exceeded \$0.01 (PoC-0 should be \$0)" >/dev/null
  oci budgets alert-rule create --budget-id "$BUDGET_ID" \
    --type FORECAST --threshold 100 --threshold-type PERCENTAGE \
    --recipients "$BUDGET_ALERT_EMAIL" --display-name forecast-over-100pct \
    --message "Oracle forecast spend exceeded \$1 (PoC-0 should be \$0)" >/dev/null
fi
save_state BUDGET_OCID "$BUDGET_ID"

log "完成。下一步：oracle/20-network.sh"
