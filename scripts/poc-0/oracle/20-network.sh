#!/usr/bin/env bash
# PoC-0 / Oracle 步驟 2：VCN、Internet Gateway、路由、subnet，並收緊預設 security list。
# ingress 只留 ADMIN_CIDR 的 SSH（加上 path MTU 需要的 ICMP 3/4）；egress 全開。
# WireGuard 由 A1 主動連出，OCI 規則是 stateful，回程封包不需要另外放行。
set -euo pipefail
. "$(dirname "$0")/lib.sh"
require COMPARTMENT_OCID ADMIN_CIDR VCN_CIDR SUBNET_CIDR

VCN_ID="$(q oci network vcn list --compartment-id "$COMPARTMENT_OCID" \
  --display-name iclaw-control-vcn --query 'data[0].id' --raw-output)"
if [ -z "$VCN_ID" ]; then
  log "建立 VCN $VCN_CIDR"
  VCN_ID="$(oci network vcn create --compartment-id "$COMPARTMENT_OCID" \
    --cidr-blocks "[\"$VCN_CIDR\"]" --display-name iclaw-control-vcn --dns-label iclawctl \
    --wait-for-state AVAILABLE --query 'data.id' --raw-output)"
fi
save_state VCN_OCID "$VCN_ID"

IGW_ID="$(q oci network internet-gateway list --compartment-id "$COMPARTMENT_OCID" \
  --vcn-id "$VCN_ID" --display-name iclaw-control-igw --query 'data[0].id' --raw-output)"
if [ -z "$IGW_ID" ]; then
  log "建立 Internet Gateway"
  IGW_ID="$(oci network internet-gateway create --compartment-id "$COMPARTMENT_OCID" \
    --vcn-id "$VCN_ID" --is-enabled true --display-name iclaw-control-igw \
    --wait-for-state AVAILABLE --query 'data.id' --raw-output)"
fi
save_state IGW_OCID "$IGW_ID"

RT_ID="$(oci network vcn get --vcn-id "$VCN_ID" --query 'data."default-route-table-id"' --raw-output)"
SL_ID="$(oci network vcn get --vcn-id "$VCN_ID" --query 'data."default-security-list-id"' --raw-output)"

log "預設路由 0.0.0.0/0 → Internet Gateway"
oci network route-table update --rt-id "$RT_ID" --force \
  --route-rules "[{\"destination\":\"0.0.0.0/0\",\"destinationType\":\"CIDR_BLOCK\",\"networkEntityId\":\"$IGW_ID\"}]" \
  >/dev/null

log "security list：ingress 只留 $ADMIN_CIDR 的 SSH"
oci network security-list update --security-list-id "$SL_ID" --force \
  --ingress-security-rules "[
    {\"source\":\"$ADMIN_CIDR\",\"protocol\":\"6\",\"isStateless\":false,
     \"tcpOptions\":{\"destinationPortRange\":{\"min\":22,\"max\":22}}},
    {\"source\":\"0.0.0.0/0\",\"protocol\":\"1\",\"isStateless\":false,
     \"icmpOptions\":{\"type\":3,\"code\":4}}
  ]" \
  --egress-security-rules '[{"destination":"0.0.0.0/0","protocol":"all","isStateless":false}]' \
  >/dev/null

SUBNET_ID="$(q oci network subnet list --compartment-id "$COMPARTMENT_OCID" \
  --vcn-id "$VCN_ID" --display-name iclaw-control-subnet --query 'data[0].id' --raw-output)"
if [ -z "$SUBNET_ID" ]; then
  log "建立 public subnet $SUBNET_CIDR"
  SUBNET_ID="$(oci network subnet create --compartment-id "$COMPARTMENT_OCID" \
    --vcn-id "$VCN_ID" --cidr-block "$SUBNET_CIDR" --display-name iclaw-control-subnet \
    --dns-label ctl --route-table-id "$RT_ID" --security-list-ids "[\"$SL_ID\"]" \
    --wait-for-state AVAILABLE --query 'data.id' --raw-output)"
fi
save_state SUBNET_OCID "$SUBNET_ID"

log "完成。下一步：oracle/30-launch-a1.sh"
