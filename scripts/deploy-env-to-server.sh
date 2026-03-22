#!/usr/bin/env bash
# 部署辅助脚本：
# 1) 上传本地 .env 到远程项目目录
# 2) 在远程重启 docker compose 服务
set -euo pipefail

# 解析项目根目录与本地 .env 路径。
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="$ROOT_DIR/.env"

# 优先级：命令行参数 > 环境变量 > 默认值。
TARGET="${1:-${DEPLOY_TARGET:-}}"
REMOTE_DIR="${2:-${DEPLOY_REMOTE_DIR:-}}"
PORT="${3:-${DEPLOY_PORT:-22}}"

if [[ ! -f "$ENV_FILE" ]]; then
  echo "Error: .env not found at $ENV_FILE"
  exit 1
fi

if [[ -z "$TARGET" || -z "$REMOTE_DIR" ]]; then
  cat <<'USAGE'
Usage:
  bash scripts/deploy-env-to-server.sh <user@host> <remote_project_dir> [ssh_port]

Example:
  bash scripts/deploy-env-to-server.sh root@1.2.3.4 /opt/dental-slot-push-monitor 22

You can also use env vars:
  DEPLOY_TARGET, DEPLOY_REMOTE_DIR, DEPLOY_PORT
USAGE
  exit 1
fi

# 先上传最新 .env，确保容器用新配置启动。
echo "[1/2] Uploading .env to ${TARGET}:${REMOTE_DIR}/.env"
scp -P "$PORT" "$ENV_FILE" "${TARGET}:${REMOTE_DIR}/.env"

# 重启 compose（对已存在容器是幂等操作）。
echo "[2/2] Restarting docker compose service on remote host"
ssh -p "$PORT" "$TARGET" "cd '$REMOTE_DIR' && docker compose up -d"

echo "Done."
