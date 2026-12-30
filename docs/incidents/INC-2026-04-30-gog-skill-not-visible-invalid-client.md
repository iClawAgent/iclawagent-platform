# 事件報告：Gog Skill 設定後 Bot 無法使用 — PATH 遺失、SKILL.md 元數據錯誤、GOG_CLIENT 設定錯誤

> 事件編號：INC-2026-04-30
> 日期：2026-04-30 ~ 2026-05-01
> 嚴重等級：P2（Gog skill 完全無法使用，其他功能不受影響）
> 狀態：**已解決**
> 撰寫人：AI Agent

---

## 目錄

1. [事件摘要](#1-事件摘要)
2. [事件時間線](#2-事件時間線)
3. [問題描述](#3-問題描述)
4. [根本原因分析](#4-根本原因分析)
5. [調查過程關鍵發現](#5-調查過程關鍵發現)
6. [解決方案](#6-解決方案)
7. [變更清單](#7-變更清單)
8. [後續改進建議](#8-後續改進建議)

---

## 1. 事件摘要

使用者透過 Portal Web 完成 Google (gog) skill 設定後，Telegram Bot 仍無法看到或使用 gog skill，重啟 container 後問題依舊。

調查發現三個獨立的根本原因：

1. **`/usr/local/bin/gog` symlink 在 container 重啟後消失** — `/usr/local/bin` 是 ephemeral，bootstrap 腳本只包含 bird 的 symlink，未包含 gog。
2. **ClawHub 安裝的 gog SKILL.md 使用錯誤的 metadata key** — 使用 `metadata.clawdbot` 而非 `metadata.openclaw`，導致 OpenClaw gateway 無法識別 `primaryEnv` 與 `requires`，skill 不出現在 Bot skill 列表。
3. **`GOG_CLIENT` env var 被設定為 email 地址** — `GOG_CLIENT` 是 OAuth client name selector，不是使用者帳號 email，設定錯誤導致所有 gog 指令回傳 "invalid client name"。

---

## 2. 事件時間線

| 時間 | 事件 |
|------|------|
| 04-30 T1 | 使用者回報：Portal gog skill 設定成功，Bot 回覆 "gog not in PATH" |
| 04-30 T2 | 與 bird-twitter skill 比對，確認 bootstrap 腳本缺少 gog symlink 重建 |
| 04-30 T3 | 部署新 sidecar image（在 `index.ts` 加入啟動時 self-healing symlink 重建） |
| 04-30 T4 | Bot 仍回覆 "gog not in PATH"（舊 image 尚未套用至執行中 instance） |
| 04-30 T5 | 透過 Zeabur `executeCommand` 直接診斷 container：`/usr/local/bin/gog` 不存在，但 `/root/.openclaw/.iclaw/bin/gog` 存在且可執行 |
| 04-30 T6 | 在執行中 container 手動建立 symlink，gog binary 可執行 |
| 04-30 T7 | Bot 仍未顯示 gog skill 在 skill 列表（`skills.status` 顯示 `primaryEnv` 為空） |
| 04-30 T8 | 確認根因：SKILL.md 使用 `metadata.clawdbot` key，gateway 只解析 `metadata.openclaw` |
| 04-30 T9 | 透過 Zeabur `executeCommand` 直接修補 container 上的 SKILL.md |
| 04-30 T10 | Bot 回報：找到 gog，但出現 "invalid client name: 'member-b@example.com'" |
| 04-30 T11 | 確認根因：`buildUpdateSkillEnv()` 將 `GOG_CLIENT` 設定為 accountEmail（email 地址），`GOG_CLIENT` 應為 OAuth client name |
| 05-01 T12 | 使用者手動從執行中 container 的 `openclaw.json` 移除 `GOG_CLIENT` |
| 05-01 T13 | Gog skill 正常運作，`gog gmail search` 回傳真實 email |
| 05-01 T14 | 從 `buildUpdateSkillEnv()` 移除 `GOG_CLIENT`，推送至 sidecar repo |

---

## 3. 問題描述

### 使用者可見症狀

```
# 症狀一
Bot 回覆：gog not in PATH

# 症狀二（symlink 修復後）
Bot skill 列表中找不到 gog skill

# 症狀三（SKILL.md 修補後）
找到了，gog 在這裡：• /root/.openclaw/.iclaw/bin/gog
但它現在報的是另一個問題：
• invalid client name: 'member-b@example.com'
```

---

## 4. 根本原因分析

### 根因一：Gog symlink 在 container 重啟後遺失

`/usr/local/bin` 是 ephemeral（container 每次重啟都清空）。Persistent volume 掛載在 `/root/.openclaw`，gog wrapper 安裝在 `/root/.openclaw/.iclaw/bin/gog`。

`OPENCLAW_STATE_ROOT_PREP_SNIPPET`（`bootstrap-cmd.ts` 中的啟動腳本）在此事件前只包含 bird 的 symlink 重建：

```bash
# 只有 bird，缺少 gog
[ -x "$STATE/.iclaw/bin/bird" ] && ln -sfn "$STATE/.iclaw/bin/bird" /usr/local/bin/bird || true
```

新建立的 instance 透過 commit `dd7706f` 已修復（加入 gog 的那行），但**現有執行中的 instance** 的 bootstrap 命令是在 service 建立時固化的，不會因新 deployment 而更新。

### 根因二：ClawHub gog SKILL.md 使用錯誤的 metadata namespace

OpenClaw gateway 只解析 `metadata.openclaw` namespace 的 `primaryEnv`、`requires`、`emoji` 欄位。ClawHub 上的 gog skill 使用 `metadata.clawdbot`：

```yaml
# ClawHub 安裝的 SKILL.md（錯誤）
metadata: {"clawdbot":{"primaryEnv":"GOG_ACCOUNT","requires":{"bins":["gog"]}}}

# Gateway 需要的格式（正確）
metadata: {"openclaw":{"emoji":"📧","skillKey":"gog","primaryEnv":"GOG_ACCOUNT","requires":{"bins":["gog"],"env":["GOG_ACCOUNT"]}}}
```

`primaryEnv` 未被解析 → gateway 認為 skill 尚未設定 → skill 不出現在 Bot skill 列表。

### 根因三：GOG_CLIENT 錯誤地被設定為 email 地址

`gog` CLI 的 `GOG_CLIENT` 環境變數是 **OAuth client credential bucket name**（對應 `~/.gog/clients/<name>/` 目錄），不是使用者的 Google 帳號 email。

`buildUpdateSkillEnv()` 原本包含：

```typescript
GOG_CLIENT: accountEmail,  // 錯誤：email 地址不是 client name
```

正確的 env var 應為 `GOG_ACCOUNT`（已正確設定）。`GOG_CLIENT` 設定成 email 導致每次執行 gog 指令時回傳：

```
invalid client name: 'member-b@example.com'
```

---

## 5. 調查過程關鍵發現

### 診斷方式

使用 Zeabur GraphQL `executeCommand` API 直接在執行中的 container 執行診斷腳本（base64 編碼避免 shell escape 問題）：

```graphql
mutation {
  executeCommand(serviceID: "...", environmentID: "...", command: ["sh", "-c", "..."]) {
    exitCode
    output
  }
}
```

### 關鍵發現

1. `/usr/local/bin/gog` → 不存在；`/root/.openclaw/.iclaw/bin/gog` → 存在且可執行
2. `gog --version` → 正常回傳版本號
3. `skills.status` 回傳的 gog skill：`primaryEnv: null`、`requirements: {}`
4. SKILL.md 的 metadata 使用 `clawdbot` key
5. `gog auth list` → 顯示 `member-b@example.com oauth` 正常
6. 直接執行 `gog gmail search`（不透過 skill env）→ 成功回傳真實 email
7. 透過 skill env 執行（含 `GOG_CLIENT=member-b@example.com`）→ "invalid client name"

### Bird skill 對比

Bird skill (`bird-twitter`) 同樣使用 ClawHub 安裝，但：
- Bootstrap 腳本有 bird symlink 重建（先例）
- Bird SKILL.md 使用 `metadata.openclaw` namespace（正確）
- `buildBirdUpdateSkillEnv()` 不含錯誤的 client name 設定

---

## 6. 解決方案

### 即時修復（執行中 container）

1. **Symlink**：透過 Zeabur `executeCommand` 手動建立 `/usr/local/bin/gog → /root/.openclaw/.iclaw/bin/gog`
2. **SKILL.md**：透過 Zeabur `executeCommand` 直接覆寫 `/root/.openclaw/skills/gog/SKILL.md`，改用 `metadata.openclaw` key
3. **GOG_CLIENT**：使用者手動從 `/root/.openclaw/openclaw.json` 的 gog skill env 移除 `GOG_CLIENT` 欄位

### 程式碼修復

**`packages/iclaw-openclaw-proxy/src/index.ts`**（commit `4db7c29`）

加入 sidecar 啟動時 self-healing：當 persistent volume 上的 wrapper 存在時，自動重建 `/usr/local/bin` symlink。適用於所有**現有** instance（不需要重新佈建）：

```typescript
(async () => {
  const stateDir = process.env.OPENCLAW_STATE_DIR;
  if (!stateDir) return;
  for (const [wrapper, link] of [
    [`${stateDir}/.iclaw/bin/gog`, "/usr/local/bin/gog"],
    [`${stateDir}/.iclaw/bin/bird`, "/usr/local/bin/bird"],
  ] as const) {
    try {
      await fs.access(wrapper, fs.constants.X_OK);
      await fs.unlink(link).catch(() => {});
      await fs.symlink(wrapper, link);
    } catch {
      // not installed yet — skip
    }
  }
})();
```

**`packages/orchestrator/src/lib/bootstrap-cmd.ts`**（commit `dd7706f`）

加入 gog 至 `OPENCLAW_STATE_ROOT_PREP_SNIPPET`，適用於**新建** instance：

```bash
[ -x "$STATE/.iclaw/bin/gog" ] && ln -sfn "$STATE/.iclaw/bin/gog" /usr/local/bin/gog || true
```

**`packages/iclaw-openclaw-proxy/src/services/gog-skill.ts`**（commit `5caab2a`）

從 `buildUpdateSkillEnv()` 移除 `GOG_CLIENT`，避免未來所有 gog setup 都注入錯誤的 env var：

```typescript
// 移除前
return {
  PATH: `${gogBinDir}:${basePath}`,
  GOG_ACCOUNT: accountEmail,
  GOG_CLIENT: accountEmail,  // 錯誤：這是 OAuth client name，不是 email
  ...
};

// 移除後
return {
  PATH: `${gogBinDir}:${basePath}`,
  GOG_ACCOUNT: accountEmail,
  ...
};
```

---

## 7. 變更清單

| 檔案 | Commit | 說明 |
|------|--------|------|
| `packages/iclaw-openclaw-proxy/src/index.ts` | `4db7c29` | 加入啟動時 symlink self-healing |
| `packages/orchestrator/src/lib/bootstrap-cmd.ts` | `dd7706f` | 加入 gog 至 bootstrap symlink 腳本 |
| `packages/iclaw-openclaw-proxy/src/services/gog-skill.ts` | `5caab2a` | 移除 `GOG_CLIENT` env var |
| 執行中 container（手動）| — | Symlink、SKILL.md、openclaw.json 即時修補 |

---

## 8. 後續改進建議

### P1：ClawHub gog SKILL.md metadata namespace 問題

ClawHub 的 gog skill 使用 `metadata.clawdbot` namespace，OpenClaw gateway 只解析 `metadata.openclaw`。這是 ClawHub 上游 package 的問題。任何新的 gog setup（新 instance 或重新設定）都會遇到同樣的 skill 不出現在 Bot 列表的問題。

**選項 A**：提 PR 給 ClawHub gog package 修改 metadata namespace（解決根源）。
**選項B**：在 `setupGog()` 的 `installSkillFromClawHub` 之後加入 SKILL.md 覆寫（sidecar 自行修正）。

### P2：Zeabur 現有 instance 不繼承 bootstrap 更新

Zeabur service 的啟動命令在建立時固化，新 deployment 不會更新現有 instance 的 bootstrap 腳本。目前的 sidecar self-healing（`index.ts`）可以緩解此問題，但未來若有其他需要 bootstrap 修復的項目，需要同樣的 workaround。

### P3：env var 命名文件

`GOG_CLIENT`（OAuth client name）與 `GOG_ACCOUNT`（Google 帳號 email）的區別不直觀。建議在 gog skill 相關程式碼加入明確的 inline 說明，避免日後維護時再次混淆。
