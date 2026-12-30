# OpenClaw Docker 備份與遷移完整指南

> 基於 OpenClaw 原始碼與官方文件分析。容器以 `node` 使用者 (uid 1000) 運行，  
> 所有可變狀態預設儲存於 `/home/node/.openclaw`（透過 volume mount 對映主機目錄）。

---

## 1. 備份檔案清單

### 1.1 核心設定與認證

| 檔案/目錄 | 容器內路徑 | 用途 | 遷移必要性 |
|-----------|-----------|------|-----------|
| `openclaw.json` | `/home/node/.openclaw/openclaw.json` | 主要 JSON/JSON5 設定檔（gateway 設定、模型、通道、agent 行為等） | **必要** |
| `.env` | `/home/node/.openclaw/.env` | 環境變數形式的機密值（`OPENCLAW_GATEWAY_TOKEN`、API keys 等） | **必要** |
| `credentials/` | `/home/node/.openclaw/credentials/` | OAuth token、通道認證（WhatsApp session、Matrix 等） | **必要** |
| `credentials/oauth.json` | `/home/node/.openclaw/credentials/oauth.json` | OAuth bundle（可透過 `OPENCLAW_OAUTH_DIR` 覆寫路徑） | **必要** |
| `credentials/github-copilot.token.json` | `/home/node/.openclaw/credentials/github-copilot.token.json` | GitHub Copilot token 快取 | 選擇性（可重新登入） |
| `credentials/whatsapp/` | `/home/node/.openclaw/credentials/whatsapp/` | WhatsApp QR 登入 session | **必要**（否則需重新掃 QR） |
| `credentials/matrix/` | `/home/node/.openclaw/credentials/matrix/` | Matrix 通道認證 | **必要**（若使用 Matrix） |

### 1.2 Agent 認證與狀態

| 檔案/目錄 | 容器內路徑 | 用途 | 遷移必要性 |
|-----------|-----------|------|-----------|
| `agents/` | `/home/node/.openclaw/agents/` | 所有 agent 的認證、session、狀態根目錄 | **必要** |
| `agents/<agentId>/agent/auth-profiles.json` | 同上子路徑 | 每個 agent 的 provider 認證設定（API keys、OAuth） | **必要** |
| `agents/<agentId>/agent/auth-state.json` | 同上子路徑 | Agent 認證使用狀態 | **必要** |

### 1.3 對話歷史與 Session

| 檔案/目錄 | 容器內路徑 | 用途 | 遷移必要性 |
|-----------|-----------|------|-----------|
| `agents/<agentId>/sessions/` | `/home/node/.openclaw/agents/<agentId>/sessions/` | Session transcript（`.jsonl` 格式）與主題變體 | **必要**（保留對話記錄） |
| `agents/<agentId>/sessions/sessions.json` | 同上子路徑 | Session 索引與 metadata | **必要** |

### 1.4 記憶與向量資料庫

| 檔案/目錄 | 容器內路徑 | 用途 | 遷移必要性 |
|-----------|-----------|------|-----------|
| `memory/` | `/home/node/.openclaw/memory/` | 記憶搜尋索引根目錄 | **必要**（保留 agent 記憶） |
| `memory/<agentId>.sqlite` | `/home/node/.openclaw/memory/<agentId>.sqlite` | 每個 agent 的 SQLite 記憶資料庫（含 embedding 快取） | **必要** |
| `plugin-runtimes/memory-lancedb/lancedb/` | `/home/node/.openclaw/plugin-runtimes/memory-lancedb/lancedb/` | LanceDB 向量資料庫 runtime 依賴 | 選擇性（可重建，但重建耗時） |

### 1.5 Workspace（工作區）

| 檔案/目錄 | 容器內路徑 | 用途 | 遷移必要性 |
|-----------|-----------|------|-----------|
| `workspace/` | `/home/node/.openclaw/workspace/` | Agent 工作區（`MEMORY.md`、`USER.md`、skills、自訂 prompt/persona） | **必要** |
| `workspace/.openclaw/workspace-state.json` | 同上子路徑 | 工作區狀態快照 | **必要** |

### 1.6 任務與排程

| 檔案/目錄 | 容器內路徑 | 用途 | 遷移必要性 |
|-----------|-----------|------|-----------|
| `tasks/runs.sqlite` | `/home/node/.openclaw/tasks/runs.sqlite` | Task run registry | 選擇性（歷史紀錄） |
| `flows/registry.sqlite` | `/home/node/.openclaw/flows/registry.sqlite` | Task flow 狀態機 | 選擇性（進行中的 flow 需要） |
| `cron/jobs.json` | `/home/node/.openclaw/cron/jobs.json` | Cron 排程定義 | **必要**（若有設定排程） |
| `cron/runs/` | `/home/node/.openclaw/cron/runs/` | Cron 執行歷史（`.jsonl`） | 選擇性（歷史紀錄） |
| `subagents/runs.json` | `/home/node/.openclaw/subagents/runs.json` | Subagent run registry | 選擇性 |

### 1.7 插件與擴充

| 檔案/目錄 | 容器內路徑 | 用途 | 遷移必要性 |
|-----------|-----------|------|-----------|
| `extensions/` | `/home/node/.openclaw/extensions/` | 使用者安裝的第三方插件 | **必要**（若有安裝插件） |
| `plugin-runtimes/` | `/home/node/.openclaw/plugin-runtimes/` | 插件 runtime 依賴（如 LanceDB） | 選擇性（可重建） |

### 1.8 裝置身份與通道綁定

| 檔案/目錄 | 容器內路徑 | 用途 | 遷移必要性 |
|-----------|-----------|------|-----------|
| `identity/device.json` | `/home/node/.openclaw/identity/device.json` | 裝置 identity keys | **必要** |
| `identity/device-auth.json` | `/home/node/.openclaw/identity/device-auth.json` | 裝置 auth tokens | **必要** |
| `bindings/current-conversations.json` | `/home/node/.openclaw/bindings/current-conversations.json` | 通道對話綁定 | **必要** |
| `node.json` | `/home/node/.openclaw/node.json` | Node host config（gateway pairing） | **必要** |

### 1.9 日誌與快取（非必要但有用）

| 檔案/目錄 | 容器內路徑 | 用途 | 遷移必要性 |
|-----------|-----------|------|-----------|
| `logs/` | `/home/node/.openclaw/logs/` | 設定稽核、Anthropic payload、cache trace 等日誌 | 選擇性（除錯用） |
| `logs/config-audit.jsonl` | 同上子路徑 | 設定寫入稽核軌跡 | 選擇性 |
| `delivery-queue/` | `/home/node/.openclaw/delivery-queue/` | 外發訊息遞送佇列 | 選擇性（有未送出訊息時需要） |
| `canvas/` | `/home/node/.openclaw/canvas/` | Canvas 文件與 host 檔案 | 選擇性 |
| `cache/` | `/home/node/.openclaw/cache/` | 模型目錄快取等 | 不必要（會自動重建） |
| `completions/` | `/home/node/.openclaw/completions/` | Shell 自動完成快取 | 不必要 |
| `debug-proxy/` | `/home/node/.openclaw/debug-proxy/` | Debug proxy capture DB | 不必要 |
| `media/` | `/home/node/.openclaw/media/` | 媒體檔案 | 選擇性 |

### 1.10 容器外暫存（不在 volume mount 範圍內）

| 檔案/目錄 | 容器內路徑 | 用途 | 遷移必要性 |
|-----------|-----------|------|-----------|
| Gateway lock | `${os.tmpdir()}/openclaw[-<uid>]` | Ephemeral gateway lock 檔案 | **不需要**（每次啟動重建） |
| `/tmp/openclaw/` | `/tmp/openclaw/` | Rolling file logs | **不需要**（暫存日誌） |

---

## 2. 遷移可行性

### 結論：**完全可行**

將 `/home/node/.openclaw` 整個目錄（對映至主機的 `OPENCLAW_CONFIG_DIR`）與 workspace 目錄搬到新 container 後，**可以完全還原舊 container 的運行狀態**。這也是 OpenClaw 官方遷移文件（`docs/install/migrating.md`）明確支持的做法。

### 無法遷移 / 不需遷移的項目

| 項目 | 原因 | 影響 |
|------|------|------|
| Gateway lock 檔案（`/tmp/openclaw/`） | 存於容器 tmpdir，屬 ephemeral runtime state | 無影響，啟動時自動重建 |
| `/tmp/openclaw/` rolling logs | 容器暫存檔案系統 | 無影響，僅為即時除錯日誌 |
| `cache/openrouter-models.json` | API 回應快取 | 無影響，下次查詢時自動重建 |
| `completions/` shell 自動完成快取 | 編譯後的自動完成 | 無影響，自動重生成 |
| `debug-proxy/capture.sqlite` | 開發除錯用 capture DB | 無影響，非正式運行所需 |
| Playwright browser 二進位 | 位於 `/home/node/.cache/ms-playwright` | 若需要瀏覽器功能，需重新安裝或 bake 進 image |
| 容器內安裝的系統套件 | 容器映像層的一部分 | 需在新 image 建置時透過 `OPENCLAW_DOCKER_APT_PACKAGES` 重新安裝 |
| `update-check.json` | 更新檢查時間戳 | 無影響，自動重建 |
| `restart-sentinel.json` | 重啟 sentinel | 無影響，啟動時重建 |

### 遷移後建議動作

遷移完成後，在新容器中執行 `openclaw doctor` 以自動套用設定遷移並修復服務：

```bash
docker compose exec openclaw-gateway node dist/index.js doctor
```

---

## 3. 備份與還原指令

### 3.1 方法一：使用 OpenClaw 內建備份指令（推薦）

```bash
# ── 備份（在舊容器中執行）──────────────────────────────────────

# 停止 gateway 以確保檔案一致性
docker compose stop openclaw-gateway

# 使用內建 backup 指令建立備份（含驗證）
docker compose run --rm --no-deps --entrypoint node openclaw-gateway \
  dist/index.js backup create --verify --output /home/node/.openclaw/

# 備份檔案會產生在掛載的主機目錄中，例如：
# <OPENCLAW_CONFIG_DIR>/2026-04-14T00-00-00.000Z-openclaw-backup.tar.gz

# ── 還原（在新容器中執行）──────────────────────────────────────

# 將備份檔案複製到新主機的 OPENCLAW_CONFIG_DIR
# 然後解壓覆蓋：
tar -xzf /path/to/2026-04-14T00-00-00.000Z-openclaw-backup.tar.gz -C /path/to/new-openclaw-config-dir/

# 啟動新容器
docker compose up -d openclaw-gateway

# 執行 doctor 修復遷移問題
docker compose exec openclaw-gateway node dist/index.js doctor
```

### 3.2 方法二：直接複製整個 state 目錄

```bash
# ── 備份 ──────────────────────────────────────────────────────

# 停止舊容器
docker compose stop openclaw-gateway

# 從主機端直接打包已掛載的目錄
tar -czf openclaw-full-backup-$(date +%Y%m%d).tar.gz \
  -C /path/to/host/openclaw-config-dir .

# 如果 workspace 獨立掛載，也需要備份
tar -czf openclaw-workspace-backup-$(date +%Y%m%d).tar.gz \
  -C /path/to/host/openclaw-workspace-dir .

# ── 還原 ──────────────────────────────────────────────────────

# 在新主機上建立目錄
mkdir -p /path/to/new/openclaw-config
mkdir -p /path/to/new/openclaw-workspace

# 還原 state 目錄
tar -xzf openclaw-full-backup-*.tar.gz -C /path/to/new/openclaw-config/

# 還原 workspace
tar -xzf openclaw-workspace-backup-*.tar.gz -C /path/to/new/openclaw-workspace/

# 修正權限（容器以 uid 1000 運行）
sudo chown -R 1000:1000 /path/to/new/openclaw-config /path/to/new/openclaw-workspace

# 更新 .env 中的路徑變數
# OPENCLAW_CONFIG_DIR=/path/to/new/openclaw-config
# OPENCLAW_WORKSPACE_DIR=/path/to/new/openclaw-workspace

# 啟動新容器
docker compose up -d openclaw-gateway

# 驗證
docker compose exec openclaw-gateway node dist/index.js doctor
docker compose exec openclaw-gateway node dist/index.js status
```

### 3.3 方法三：使用 docker cp（適用於未掛載 volume 的容器）

```bash
# ── 備份（從容器內複製到主機）──────────────────────────────────

# 停止容器（保持容器存在，不要 rm）
docker compose stop openclaw-gateway

# 複製整個 .openclaw 目錄
docker cp openclaw-openclaw-gateway-1:/home/node/.openclaw ./openclaw-backup

# 打包
tar -czf openclaw-backup-$(date +%Y%m%d).tar.gz -C ./openclaw-backup .

# ── 還原（複製到新容器）──────────────────────────────────────

# 先啟動新容器（讓它初始化）
docker compose up -d openclaw-gateway
docker compose stop openclaw-gateway

# 複製備份到新容器
docker cp ./openclaw-backup/. openclaw-openclaw-gateway-1:/home/node/.openclaw/

# 修正容器內權限
docker compose start openclaw-gateway
docker compose exec -u root openclaw-gateway chown -R node:node /home/node/.openclaw
docker compose exec openclaw-gateway node dist/index.js doctor
```

---

## 4. 建議的 docker-compose volume 配置

以下是持久化所有關鍵資料的完整 `docker-compose.yml` 配置，避免未來再次手動備份：

```yaml
services:
  openclaw-gateway:
    image: ${OPENCLAW_IMAGE:-openclaw:local}
    environment:
      HOME: /home/node
      TERM: xterm-256color
      OPENCLAW_GATEWAY_TOKEN: ${OPENCLAW_GATEWAY_TOKEN:-}
      TZ: ${OPENCLAW_TZ:-UTC}
    volumes:
      # 核心：整個 state 目錄（涵蓋設定、認證、session、記憶、插件等）
      - openclaw-state:/home/node/.openclaw

      # 核心：agent workspace（MEMORY.md、USER.md、skills 等）
      - openclaw-workspace:/home/node/.openclaw/workspace

      # 選擇性：持久化整個 home 目錄（含 Playwright browser cache 等）
      # - openclaw-home:/home/node
    ports:
      - "${OPENCLAW_GATEWAY_PORT:-18789}:18789"
      - "${OPENCLAW_BRIDGE_PORT:-18790}:18790"
    init: true
    restart: unless-stopped
    command:
      [
        "node", "dist/index.js", "gateway",
        "--bind", "${OPENCLAW_GATEWAY_BIND:-lan}",
        "--port", "18789",
      ]
    healthcheck:
      test: ["CMD", "node", "-e",
        "fetch('http://127.0.0.1:18789/healthz').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
      interval: 30s
      timeout: 5s
      retries: 5
      start_period: 20s

volumes:
  # Named volume：資料存在 Docker 管理的 volume 中，container 重建不影響
  openclaw-state:
    driver: local
  openclaw-workspace:
    driver: local
  # openclaw-home:
  #   driver: local
```

### 替代方案：使用 bind mount（推薦用於需要直接存取檔案的場景）

```yaml
services:
  openclaw-gateway:
    # ... 同上 ...
    volumes:
      # Bind mount：直接對映主機目錄，方便備份與檢視
      - ${OPENCLAW_CONFIG_DIR:-./data/openclaw-config}:/home/node/.openclaw
      - ${OPENCLAW_WORKSPACE_DIR:-./data/openclaw-workspace}:/home/node/.openclaw/workspace
```

對應的 `.env` 範例：

```bash
# 主機上的持久化路徑
OPENCLAW_CONFIG_DIR=/opt/openclaw/config
OPENCLAW_WORKSPACE_DIR=/opt/openclaw/workspace

# Gateway 認證
OPENCLAW_GATEWAY_TOKEN=<your-token-here>

# 時區
OPENCLAW_TZ=UTC

# Gateway 綁定模式
OPENCLAW_GATEWAY_BIND=lan

# Docker image（使用預建 image 或本地建置）
OPENCLAW_IMAGE=ghcr.io/openclaw/openclaw:latest
```

### Named Volume vs Bind Mount 選擇建議

| 特性 | Named Volume | Bind Mount |
|------|-------------|------------|
| 備份便利性 | 需透過 `docker volume` 指令 | 直接在主機檔案系統操作 |
| 效能（Linux） | 原生效能 | 原生效能 |
| 效能（macOS/Windows） | 較佳（Docker 最佳化） | 較差（跨檔案系統） |
| 權限管理 | Docker 自動處理 | 需手動確保 uid 1000 |
| 可攜性 | 跟隨 Docker 環境 | 跟隨主機檔案系統 |

**建議**：Linux VPS 部署使用 **bind mount**（備份最方便）；macOS/Windows 開發環境使用 **named volume**（效能較佳）。

---

## 附錄：遷移驗證 Checklist

在新容器中依序確認：

```bash
# 1. 確認 gateway 正常運行
docker compose exec openclaw-gateway node dist/index.js status

# 2. 確認健康檢查通過
curl -fsS http://127.0.0.1:18789/healthz

# 3. 確認通道仍然連線
docker compose exec openclaw-gateway node dist/index.js channels status --probe

# 4. 確認 session 歷史存在
docker compose exec openclaw-gateway ls /home/node/.openclaw/agents/

# 5. 確認 workspace 檔案完整
docker compose exec openclaw-gateway ls /home/node/.openclaw/workspace/

# 6. 確認記憶資料庫存在
docker compose exec openclaw-gateway ls /home/node/.openclaw/memory/

# 7. 開啟 Dashboard 確認 UI 正常
# 瀏覽器開啟 http://127.0.0.1:18789/
```
