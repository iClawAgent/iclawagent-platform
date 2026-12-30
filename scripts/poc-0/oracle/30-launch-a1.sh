#!/usr/bin/env bash
# PoC-0 / Oracle 步驟 3：建立 A1 控制主機並綁 reserved public IP。
# A1 常出現 "Out of host capacity"，所以 home region 的三個 AD（Phoenix）輪流重試，直到成功。
# 重試可能要跑很久：Cloud Shell 閒置會斷線，長時間重試建議在本機或 tmux 裡跑。
set -euo pipefail
. "$(dirname "$0")/lib.sh"
require OCI_TENANCY_OCID COMPARTMENT_OCID SUBNET_OCID SSH_PUBLIC_KEY_FILE \
  A1_DISPLAY_NAME A1_OCPUS A1_MEMORY_GB A1_BOOT_GB LAUNCH_RETRY_INTERVAL_SEC LAUNCH_MAX_ROUNDS
[ -f "$SSH_PUBLIC_KEY_FILE" ] || { echo "找不到 SSH 公鑰：$SSH_PUBLIC_KEY_FILE" >&2; exit 1; }
CLOUD_INIT="$(dirname "$0")/cloud-init-a1.yaml"

INSTANCE_ID="$(q oci compute instance list --compartment-id "$COMPARTMENT_OCID" \
  --display-name "$A1_DISPLAY_NAME" \
  --query "data[?\"lifecycle-state\"!='TERMINATED' && \"lifecycle-state\"!='TERMINATING'].id | [0]" \
  --raw-output)"

if [ -n "$INSTANCE_ID" ]; then
  log "已有同名實例，略過建立：$INSTANCE_ID"
else
  IMAGE_ID="${A1_IMAGE_OCID:-$(q oci compute image list --compartment-id "$COMPARTMENT_OCID" \
    --operating-system "Canonical Ubuntu" --operating-system-version "24.04" \
    --shape VM.Standard.A1.Flex --sort-by TIMECREATED --sort-order DESC --limit 1 \
    --query 'data[0].id' --raw-output)}"
  [ -n "$IMAGE_ID" ] || { echo "找不到 Ubuntu 24.04 aarch64 image，可用 A1_IMAGE_OCID 指定" >&2; exit 1; }
  log "image：$IMAGE_ID"

  mapfile -t ADS < <(oci iam availability-domain list --compartment-id "$OCI_TENANCY_OCID" \
    --query 'data[].name' --raw-output | jq -r '.[]')
  [ ${#ADS[@]} -gt 0 ] || { echo "查不到 availability domain，請確認 OCI CLI 的 region 與權限" >&2; exit 1; }
  log "AD：${ADS[*]}"

  ERRF="$(mktemp)"; trap 'rm -f "$ERRF"' EXIT
  round=0
  while [ -z "$INSTANCE_ID" ]; do
    round=$((round + 1))
    for AD in "${ADS[@]}"; do
      log "第 $round 輪：嘗試 $AD（${A1_OCPUS} OCPU / ${A1_MEMORY_GB} GB）"
      if OUT="$(oci compute instance launch \
          --compartment-id "$COMPARTMENT_OCID" --availability-domain "$AD" \
          --display-name "$A1_DISPLAY_NAME" \
          --shape VM.Standard.A1.Flex \
          --shape-config "{\"ocpus\":$A1_OCPUS,\"memoryInGBs\":$A1_MEMORY_GB}" \
          --image-id "$IMAGE_ID" --boot-volume-size-in-gbs "$A1_BOOT_GB" \
          --subnet-id "$SUBNET_OCID" --assign-public-ip false \
          --ssh-authorized-keys-file "$SSH_PUBLIC_KEY_FILE" \
          --user-data-file "$CLOUD_INIT" \
          --wait-for-state RUNNING 2>"$ERRF")"; then
        INSTANCE_ID="$(printf '%s' "$OUT" | jq -r '.data.id')"
        log "成功：$AD"
        break
      fi
      if grep -qi "out of host capacity\|OutOfCapacity" "$ERRF"; then
        log "  容量不足，換下一個 AD"
      elif grep -qi "TooManyRequests" "$ERRF"; then
        log "  被限流，多等 ${LAUNCH_RETRY_INTERVAL_SEC} 秒"
        sleep "$LAUNCH_RETRY_INTERVAL_SEC"
      else
        # LimitExceeded、quota、參數錯誤等：重試沒有意義，直接停下來看原因。
        cat "$ERRF" >&2
        exit 1
      fi
    done
    [ -n "$INSTANCE_ID" ] && break
    if [ "$LAUNCH_MAX_ROUNDS" -gt 0 ] && [ "$round" -ge "$LAUNCH_MAX_ROUNDS" ]; then
      echo "已重試 $round 輪仍無容量，請改天再跑（記錄嘗試日期，見分析報告 §8.5）" >&2
      exit 2
    fi
    sleep "$LAUNCH_RETRY_INTERVAL_SEC"
  done
fi
save_state A1_INSTANCE_OCID "$INSTANCE_ID"

# ── Reserved public IP：重建實例時 IP 不變，節點白名單也不用改 ──────────────
PUBLIC_IP="$(q oci network public-ip list --compartment-id "$COMPARTMENT_OCID" --scope REGION \
  --lifetime RESERVED \
  --query "data[?\"display-name\"=='iclaw-control-a1-ip'].\"ip-address\" | [0]" --raw-output)"
if [ -z "$PUBLIC_IP" ]; then
  VNIC_ID="$(oci compute instance list-vnics --instance-id "$INSTANCE_ID" --query 'data[0].id' --raw-output)"
  PRIV_IP_ID="$(oci network private-ip list --vnic-id "$VNIC_ID" --query 'data[0].id' --raw-output)"
  log "建立 reserved public IP 並綁到 A1"
  PUBLIC_IP="$(oci network public-ip create --compartment-id "$COMPARTMENT_OCID" \
    --lifetime RESERVED --private-ip-id "$PRIV_IP_ID" --display-name iclaw-control-a1-ip \
    --wait-for-state ASSIGNED --query 'data."ip-address"' --raw-output)" || {
    echo "reserved IP 建立失敗（Always Free 的 reserved IP 數量未驗證）。" >&2
    echo "可改在 console 為 VNIC 指派 ephemeral public IP，但重建時 IP 會變。" >&2
    exit 1
  }
fi
save_state A1_PUBLIC_IP "$PUBLIC_IP"

cat <<EOF

A1 已就緒：ssh ubuntu@$PUBLIC_IP
cloud-init 會安裝 wireguard-tools 並產生 keypair（約 3–5 分鐘）。完成後取得 A1 的 WireGuard 公鑰：
  ssh ubuntu@$PUBLIC_IP 'cloud-init status --wait >/dev/null; sudo cat /etc/wireguard/publickey'
下一步：到 OVH VPS-1 執行 ovh-vps1/10-bootstrap.sh（需要 A1_PUBLIC_IP=$PUBLIC_IP）
EOF
