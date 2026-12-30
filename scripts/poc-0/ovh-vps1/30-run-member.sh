#!/usr/bin/env bash
# PoC-0 / 在 OVH VPS-1 上以 root 執行：用 gVisor 啟動一個測試用會員 composite image。
# 用法：sudo MEMBER_IMAGE=ghcr.io/iclawagent/iclaw-openclaw:<tag> bash 30-run-member.sh
#
# 前置：
# - 已執行 docker login ghcr.io（唯讀 PAT，互動輸入，不要寫進腳本或 shell history）。
# - 已把本機 gen-member-cmd.ts 產生的 member-cmd.sh 放到 MEMBER_CMD_FILE（預設 /root/member-cmd.sh）。
#
# env 與啟動方式比照 ZeaburProvisioner（services/provision.ts 的 sidecarEnv / commonEnv、
# providers/zeabur-provisioner.ts 的 source.command）。token 全部是 PoC 測試值，只存在本機。
set -euo pipefail
: "${MEMBER_IMAGE:?需要 MEMBER_IMAGE，例如 ghcr.io/iclawagent/iclaw-openclaw:<目前正式版 tag>}"
MEMBER_CMD_FILE="${MEMBER_CMD_FILE:-/root/member-cmd.sh}"
ENV_FILE="${ENV_FILE:-/root/poc-member.env}"
WG_NODE_ADDR="${WG_NODE_ADDR:-10.8.0.2}"
NAME="${NAME:-poc-member}"

[ "$(id -u)" -eq 0 ] || { echo "請用 root 或 sudo 執行" >&2; exit 1; }
[ -s "$MEMBER_CMD_FILE" ] || { echo "找不到 $MEMBER_CMD_FILE（用 gen-member-cmd.ts 產生後 scp 過來）" >&2; exit 1; }
ip -4 addr show wg0 | grep -q "$WG_NODE_ADDR" || { echo "wg0 還沒有 $WG_NODE_ADDR，請先跑 20-wireguard-vps1.sh" >&2; exit 1; }
docker info --format '{{json .Runtimes}}' | grep -q runsc || { echo "Docker 沒有 runsc runtime" >&2; exit 1; }

if [ ! -s "$ENV_FILE" ]; then
  rand() { openssl rand -hex 32; }
  ( umask 077
  cat > "$ENV_FILE" <<EOF
NODE_ENV=production
HOST=0.0.0.0
HOSTNAME=openclaw-poc
OPENCLAW_NAME=openclaw-poc
OPENCLAW_STATE_DIR=/root/.openclaw
OPENCLAW_CONFIG_PATH=/root/.openclaw/openclaw.json
OPENCLAW_GATEWAY_TOKEN=$(rand)
OPENCLAW_PREFER_PNPM=1
NODE_OPTIONS=--max-old-space-size=1024
OPENCLAW_LLM_BASE_URL=http://localhost:8080/v1
NODE_COMPILE_CACHE=/var/tmp/openclaw-compile-cache
SIDECAR_ADMIN_TOKEN=$(rand)
OPENCLAW_HOOKS_TOKEN=$(rand)
PORT=8080
LLM_AUTH_MODE=platform
LLM_PROVIDER=openai
LLM_BASE_URL=https://api.openai.com
MEMBER_ID=$(cat /proc/sys/kernel/random/uuid)
LLM_API_KEY=proxy-managed
TOKEN_CALLBACK_BASE_URL=
EOF
  )
  echo "已產生測試 env：$ENV_FILE（權限 600）"
fi

docker pull "$MEMBER_IMAGE"
docker rm -f "$NAME" >/dev/null 2>&1 || true

# ⚠ -p 一定要綁 wg0 位址；寫成 -p 8080:8080 會繞過防火牆、把 sidecar 開在公網。
# --entrypoint sh：比照 Zeabur 的 command 覆寫（等同覆寫 image 的 ENTRYPOINT）。
docker run -d --name "$NAME" --restart unless-stopped \
  --runtime=runsc \
  --memory=2g --cpus=1 --pids-limit=512 \
  -v "${NAME}-state:/root/.openclaw" \
  -p "${WG_NODE_ADDR}:8080:8080" \
  --env-file "$ENV_FILE" \
  --entrypoint sh \
  "$MEMBER_IMAGE" -c "$(cat "$MEMBER_CMD_FILE")"

echo
echo "容器已啟動。gateway 第一次啟動可能要幾分鐘，可用以下指令觀察："
echo "  docker logs -f $NAME"
echo "  docker exec $NAME cat /tmp/sidecar.log"
echo "  docker stats --no-stream $NAME"
echo "驗證請在 A1 執行 verify/from-a1.sh；admin token 在 $ENV_FILE 的 SIDECAR_ADMIN_TOKEN。"
