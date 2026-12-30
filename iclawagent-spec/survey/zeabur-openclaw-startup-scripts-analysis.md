# Zeabur OpenClaw 啟動腳本分析

> **日期：** 2026-04-14
> **背景：** 釐清 Zeabur 官方 OpenClaw 模板中 `/opt/openclaw/startup.sh` 和 `/opt/openclaw/start_gateway.sh` 的來源、內容及對 iClawAgent 的影響。

---

## 結論

**`startup.sh` 和 `start_gateway.sh` 不在上游 OpenClaw Docker 映像中。**
它們是 Zeabur 團隊透過 [Configs 功能](https://zeabur.com/docs/deploy/config-edit) 掛載到容器 `/opt/openclaw/` 的檔案，
由 Zeabur 模板維護，不屬於 OpenClaw 上游。

iClawAgent 無法透過 `source` 或直接呼叫這些腳本來複用，
必須自行在 `bootstrap-cmd.ts` 或映像 entrypoint 中實作等效邏輯。

---

## 1. 驗證過程

### 1.1 映像內部檢查

對 `ghcr.io/openclaw/openclaw:2026.4.11` 執行：

```bash
docker run --rm --entrypoint /bin/sh ghcr.io/openclaw/openclaw:2026.4.11 \
  -c "cat /opt/openclaw/startup.sh"
# → cat: /opt/openclaw/startup.sh: No such file or directory

docker run --rm --entrypoint /bin/sh ghcr.io/openclaw/openclaw:2026.4.11 \
  -c "cat /opt/openclaw/start_gateway.sh"
# → cat: /opt/openclaw/start_gateway.sh: No such file or directory

docker run --rm --entrypoint /bin/sh ghcr.io/openclaw/openclaw:2026.4.11 \
  -c "ls -la /opt/openclaw/ 2>/dev/null"
# → 目錄不存在（/opt/ 下只有 yarn-v1.22.22）
```

### 1.2 映像預設啟動配置

```bash
docker inspect ghcr.io/openclaw/openclaw:2026.4.11 \
  --format '{{json .Config.Entrypoint}} / {{json .Config.Cmd}}'
# → ["docker-entrypoint.sh"] / ["node","openclaw.mjs","gateway","--allow-unconfigured"]
```

`docker-entrypoint.sh` 是標準 Node.js wrapper（如無 system command 則 prepend `node`），不含任何 config migration 或 restart loop。

### 1.3 Zeabur Configs 機制

Zeabur 的 [Config Editor](https://zeabur.com/docs/deploy/config-edit) 允許模板在任意路徑掛載檔案。
Zeabur OpenClaw 模板 changelog（2026/2/4）明確記載：

> *"Use Zeabur configs for startup scripts (easier to maintain)"*

這些腳本是 Zeabur 團隊維護的配置檔案，通過 Zeabur 平台的 Config 掛載機制注入到容器中。

---

## 2. 腳本功能還原（從模板文件及 changelog 反推）

### 2.1 `startup.sh` — 環境初始化 + 設定自動遷移

| 功能 | 來源 |
|------|------|
| **Config 自動遷移** — 每次開機補缺少的設定欄位 | changelog 2026/2/27、2026/3/8 |
| └ `gateway.trustedProxies: ["10.0.0.0/8", "172.16.0.0/12"]` | 模板文件 Zeabur-Specific Configuration |
| └ `gateway.controlUi.dangerouslyDisableDeviceAuth: true` | changelog 2026/2/27 |
| └ `gateway.controlUi.dangerouslyAllowHostHeaderOriginFallback: true` | changelog 2026/2/24 |
| └ `gateway.auth.mode: "token"` | changelog 2026/3/8 |
| **Symlink 建立** — `openclaw`、`backup`、`restore` → `/usr/local/bin` | 模板文件 |
| **Provider config 同步** — 從 `/opt/openclaw/providers/` 複製到 runtime | changelog 2026/3/2 |
| **mDNS 停用** — 設定 `OPENCLAW_DISABLE_BONJOUR=1` | 模板文件 |

### 2.2 `start_gateway.sh` — Gateway process management + 崩潰自動復原

| 功能 | 來源 |
|------|------|
| **啟動 Gateway** — `node openclaw.mjs gateway --allow-unconfigured --bind lan` | 映像預設 CMD + changelog |
| **崩潰自動重啟** — restart loop 包裝 | changelog 2026/2/4、2026/2/22 |
| **Helper/Rescue 頁面** — crash 時在 port 18789 顯示錯誤日誌 + 修復步驟 | changelog 2026/2/22 |
| **5 秒恢復偵測** — 輪詢 Gateway 健康，恢復後移除 helper 頁面 | 模板 Troubleshooting |

另有 `start_gateway_tailscale.sh` 變體，額外設定 Tailscale VPN。

---

## 3. 與 iClawAgent bootstrap-cmd.ts 的差異對比

```
bootstrap-cmd.ts 當前實作：
  1. Seed /data/openclaw.json（mDNS off）
  2. mkdir + chmod（credentials、compile-cache）
  3. rm -rf ~/.openclaw
  4. config set dangerouslyAllowHostHeaderOriginFallback
  5. while true: node openclaw.mjs gateway --port 18789 --bind lan
```

| 功能 | Zeabur 模板 | iClawAgent | 狀態 |
|------|-------------|------------|------|
| `dangerouslyAllowHostHeaderOriginFallback` | ✅ auto-migrate | ✅ 手動設定 | 已覆蓋 |
| `trustedProxies` | ✅ auto-migrate | ❌ 缺失 | Sidecar 處理 |
| `dangerouslyDisableDeviceAuth` | ✅ auto-migrate | ❌ 缺失 | Sidecar 處理 |
| `gateway.auth.mode` | ✅ auto-migrate | ❌ 缺失 | 潛在風險 |
| 新版本新增設定欄位 | ✅ 每次開機自動補 | ❌ 需手動同步 | **維護負擔** |
| Gateway 崩潰重啟 | ✅ restart loop | ✅ `while true` loop | 已覆蓋 |
| 崩潰時 Helper 頁面 | ✅ 錯誤日誌 + 修復步驟 | ❌ 無 | UX 缺失 |
| CLI symlinks | ✅ `openclaw`/`backup`/`restore` | ❌ 無 | 影響低（有 Sidecar proxy） |
| Provider config 同步 | ✅ 從 `/opt/` 同步 | ❌ 不適用 | iClaw 用 Sidecar proxy |
| Sidecar 啟動 | ❌ 不適用 | ✅ `setsid bun ... &`（無 supervision） | **穩定性風險** |

---

## 4. 對啟動流程優化規劃的影響

### 4.1 原規劃假設已失效

原 `iclaw-openclaw-zeabur-optimization-analysis.md` 第 3 節假設 `startup.sh` 和 `start_gateway.sh` 是上游映像內建腳本，可透過 `source` 或直接呼叫來複用。
實際驗證結果：**這些腳本不在映像中**，因此「複用官方 `startup.sh`」和「替換為 `start_gateway.sh`」的方案需要調整。

### 4.2 修正後的可行方案

| 方案 | 說明 | 工作量 |
|------|------|--------|
| **A. 自行實作等效邏輯** | 在 `bootstrap-cmd.ts` 中補齊缺失的 config migration 邏輯（`trustedProxies`、`auth.mode` 等） | 低 |
| **B. 映像 entrypoint 腳本** | 在 `Dockerfile.openclaw-sidecar` 中加入 `/opt/iclaw/entrypoint.sh`，將啟動邏輯從 Zeabur command args 移到映像內 | 中 |
| **C. 使用 `openclaw doctor --fix`** | 在 bootstrap 中呼叫 `openclaw doctor --fix` 處理 config schema 不一致（上游已內建此功能） | 低 |

方案 A + C 的組合最務實：`openclaw doctor --fix` 清理過時設定，iClaw 補上必要設定。
方案 B 是長期最佳解（啟動邏輯隨映像版本更新），與遷移策略方案 C 一致。

### 4.3 Sidecar restart loop 不受影響

3.2（Sidecar restart loop）不依賴上游腳本，可獨立實作，優先順序不變。

---

## 5. 資料來源

| 來源 | 用途 |
|------|------|
| `ghcr.io/openclaw/openclaw:2026.4.11` 映像內部 `docker run` 檢查 | 確認腳本不存在 |
| [Zeabur OpenClaw 模板](https://zeabur.com/templates/VTZ4FX) 完整文件 + changelog | 反推腳本功能 |
| [Zeabur OpenClaw Troubleshooting](https://zeabur.com/blogs/openclaw-troubleshooting-on-zeabur) | Rescue mode 流程 |
| [Zeabur Config Editor 文件](https://zeabur.com/docs/deploy/config-edit) | Configs 掛載機制 |
| `bootstrap-cmd.ts`、`zeabur-provisioner.ts` 原始碼 | iClawAgent 現行實作 |
