# OpenClaw `sessions_spawn + browser specialist + thread 型子代理` 逐步教學

> **整理日期：** 2026-03-31
> **適用場景：** 想在 OpenClaw 中建立一個可由主 agent 拉起、具備 browser 能力、且可升級為 thread 型子代理的獨立 worker
> **前提假設：** 以 `main` 為主 agent、`browser` 為專用子 agent，並以 Discord 當作 thread binding 的示範 channel

---

## 目錄

1. [這份教學會做出什麼](#1-這份教學會做出什麼)
2. [開始前先理解 3 個概念](#2-開始前先理解-3-個概念)
3. [Step 1：建立獨立 `browser` agent](#3-step-1建立獨立-browser-agent)
4. [Step 2：打開全域 `browser.enabled`](#4-step-2打開全域-browserenabled)
5. [Step 3：加入 `skills/agent-browser/SKILL.md`](#5-step-3加入-skillsagent-browserskillmd)
6. [Step 4：讓 `main` 允許 spawn `browser`](#6-step-4讓-main-允許-spawn-browser)
7. [Step 5：打開 channel 的 thread binding](#7-step-5打開-channel-的-thread-binding)
8. [Step 6：先驗證一次性 `run` 模式](#8-step-6先驗證一次性-run-模式)
9. [Step 7：升級成 thread 型 `session` 模式](#9-step-7升級成-thread-型-session-模式)
10. [完整範例配置](#10-完整範例配置)
11. [常見錯誤與對應檢查點](#11-常見錯誤與對應檢查點)

---

## 1. 這份教學會做出什麼

完成後，你會得到這樣的能力：

- `main` agent 可以用 `sessions_spawn` 拉起 `browser` 子代理
- `browser` 子代理只保留 browser / web 類工具，不會拿到過多權限
- `browser` 子代理有自己的 skill，知道什麼時候該用 `browser`、什麼時候該用 `web_search` / `web_fetch`
- 你可以先用一次性 worker 模式驗證整條鏈路
- 最後再把它升級成有自己 thread 的持久子代理

---

## 2. 開始前先理解 3 個概念

這套功能其實是 3 層組合起來的：

| 層 | 作用 | 例子 |
| --- | --- | --- |
| agent | 一個獨立角色與工作區 | `main`、`browser` |
| skill | 教 agent 如何做事 | `skills/agent-browser/SKILL.md` |
| session | 實際跑起來的一次子會話 | `sessions_spawn(...)` |

先記住一句話：

- `agent` 決定它是誰
- `skill` 決定它怎麼做事
- `sessions_spawn` 決定它什麼時候被拉起來

---

## 3. Step 1：建立獨立 `browser` agent

### 目標

先把 browser specialist 從 `main` 拆出來，變成一個獨立 agent。

### 為什麼先做這一步

如果你直接讓 `main` 自己兼任 browser specialist，後面會碰到兩個問題：

- 工具權限不容易收斂
- 後續要做 thread 型子代理時，不容易區分「主 agent」和「browser worker」

### 要做的事

在 `openclaw.json` 中建立兩個 agent：

- `main`
- `browser`

先放最小版本即可：

```json5
{
  agents: {
    list: [
      {
        id: "main",
        default: true,
        workspace: "~/.openclaw/workspace-main",
      },
      {
        id: "browser",
        workspace: "~/.openclaw/workspace-browser",
        tools: {
          allow: ["browser", "web_search", "web_fetch", "read", "image"],
          deny: ["exec", "write", "edit", "apply_patch", "gateway", "cron"],
        },
      },
    ],
  },
}
```

### 這一步完成後要驗證什麼

確認你已經有：

- `main` workspace
- `browser` workspace
- `browser` 的工具權限比 `main` 更收斂

### 成功標準

你已經能明確回答：

- 哪個 agent 負責主對話
- 哪個 agent 專門跑 browser/web 任務

---

## 4. Step 2：打開全域 `browser.enabled`

### 目標

讓 OpenClaw 真的能提供內建 `browser` 工具。

### 要做的事

在 `openclaw.json` 補上：

```json5
{
  browser: {
    enabled: true,
    defaultProfile: "openclaw",
  },
}
```

如果你想進一步指定瀏覽器 profile，也可以之後再補：

```json5
{
  browser: {
    enabled: true,
    defaultProfile: "openclaw",
    profiles: {
      openclaw: {
        color: "#FF4500",
      },
    },
  },
}
```

### 這一步完成後要驗證什麼

確認 `browser` 工具是可用的，而不是只有 agent 配置存在、實際上沒有瀏覽器能力。

### 成功標準

`browser` agent 的 `tools.allow` 裡允許了 `browser`，而全域也已打開 `browser.enabled`。

---

## 5. Step 3：加入 `skills/agent-browser/SKILL.md`

### 目標

讓 `browser` agent 不只是“能用 browser 工具”，而是“知道該怎麼用 browser 工具”。

### 為什麼這一步重要

只打開工具，不代表模型會穩定地用對工具。

自訂 skill 的目的是：

- 提醒它何時該用 `browser`
- 提醒它何時只要用 `web_search` / `web_fetch`
- 要求它在任務結尾輸出固定格式結果

### 推薦放置位置

如果這個 skill 只想給 `browser` agent 用，建議放在：

```text
~/.openclaw/workspace-browser/skills/agent-browser/SKILL.md
```

### 範例內容

```markdown
---
name: agent_browser
description: Focused browser research workflow for the browser specialist agent.
metadata: {"openclaw":{"requires":{"config":["browser.enabled"]}}}
---

# Agent Browser

Use this skill when the task requires navigating websites, clicking through flows,
capturing evidence, or verifying behavior in a real browser.

- Prefer `browser` when clicks, pagination, screenshots, PDFs, or login state matter.
- Prefer `web_search` / `web_fetch` when only fast text retrieval is needed.
- Keep a compact evidence list: URL, claim, and what was verified.
- End each task with:
  - summary
  - evidence
  - unresolved items
```

### 這一步完成後要驗證什麼

確認：

- skill 目錄放對位置
- `SKILL.md` frontmatter 合法
- 新 session 能讀到這個 skill

### 建議操作

加完 skill 後，開一個新 session，或 `/new`，或重啟 gateway，再讓 agent 重新載入 skills。

---

## 6. Step 4：讓 `main` 允許 spawn `browser`

### 目標

讓主 agent `main` 可以合法地把任務派給 `browser`。

### 為什麼這一步重要

OpenClaw 預設不允許任意 `agentId` 被 `sessions_spawn` 指定。

也就是說，就算你已經建立了 `browser` agent，如果沒有 allowlist，`main` 還是可能無法指向它。

### 要做的事

在 `main` 的配置補上：

```json5
{
  agents: {
    list: [
      {
        id: "main",
        default: true,
        workspace: "~/.openclaw/workspace-main",
        subagents: {
          allowAgents: ["browser"],
        },
      },
    ],
  },
}
```

### 這一步完成後要驗證什麼

確認 `main` 的 `subagents.allowAgents` 內真的有 `"browser"`。

### 成功標準

`main` 未來呼叫：

```json
{
  "agentId": "browser"
}
```

不會因為 allowlist 被拒絕。

---

## 7. Step 5：打開 channel 的 thread binding

### 目標

讓後續的 `thread: true` 真正能綁到 thread，而不是只有參數、沒有 thread 能力。

### 先做一個現實判斷

如果你目前只是先想驗證 worker 能不能跑，其實可以暫時先跳過這一步，先把 `mode: "run"` 跑通。

但如果你的終點是「thread 型子代理」，這一步遲早要做。

### Discord 範例

```json5
{
  session: {
    threadBindings: {
      enabled: true,
      idleHours: 24,
      maxAgeHours: 0,
    },
  },
  channels: {
    discord: {
      threadBindings: {
        enabled: true,
        spawnSubagentSessions: true,
      },
    },
  },
}
```

如果之後你還想要 ACP thread bot，也可以一起打開：

```json5
{
  channels: {
    discord: {
      threadBindings: {
        enabled: true,
        spawnSubagentSessions: true,
        spawnAcpSessions: true,
      },
    },
  },
}
```

### 這一步完成後要驗證什麼

確認目前 channel：

- 有 thread binding 能力
- 對應的開關已打開

### 成功標準

你之後傳入：

```json
{
  "thread": true,
  "mode": "session"
}
```

時，不會立刻因為 thread binding 未啟用而失敗。

---

## 8. Step 6：先驗證一次性 `run` 模式

### 目標

先驗證最基本的 spawn 鏈路是否正常，再去碰 thread 綁定。

### 為什麼不要一開始就測 `thread: true`

因為一旦 thread 綁定失敗，你很難判斷問題到底出在：

- agent allowlist
- browser 工具
- skill 載入
- thread binding

先測一次性 `run`，可以把問題範圍縮到最小。

### 測試 payload

```json
{
  "task": "Visit the docs page, extract the key steps, and report back",
  "agentId": "browser",
  "label": "browser-worker",
  "mode": "run",
  "cleanup": "keep"
}
```

### 預期行為

- `main` 成功拉起 `browser`
- `browser` 執行完任務後 auto-announce 回主會話
- 你可以確認整條鏈路都正常：
  - agent 找得到
  - allowlist 通過
  - browser/web 類工具可用
  - skill 有機會被套用

### 成功標準

你已經能穩定跑通一次性 worker。

只有這一步穩了，才建議進入下一步。

---

## 9. Step 7：升級成 thread 型 `session` 模式

### 目標

把原本一次性的 `browser` worker 升級成有自己 thread 的持久子代理。

### 測試 payload

```json
{
  "task": "You are the browser specialist for this issue. Stay in this thread for follow-up requests.",
  "agentId": "browser",
  "label": "browser-thread",
  "thread": true,
  "mode": "session",
  "cleanup": "keep"
}
```

### 預期行為

- 產生一個持久子 session
- 這個 session 綁到目標 thread
- 後續在該 thread 的訊息會繼續路由到同一個 `browser` 子代理

### 成功標準

你已經不是在使用一次性 worker，而是真正有一個「這個 thread 的 browser bot」。

### 重要提醒

如果你在這一步失敗，最先檢查的通常不是 prompt，而是：

- `channels.<channel>.threadBindings.enabled`
- `spawnSubagentSessions`
- channel/plugin 是否真的支援 thread binding

---

## 10. 完整範例配置

如果你想一次看到整合版，可以參考：

```json5
{
  browser: {
    enabled: true,
    defaultProfile: "openclaw",
  },

  session: {
    threadBindings: {
      enabled: true,
      idleHours: 24,
      maxAgeHours: 0,
    },
  },

  agents: {
    list: [
      {
        id: "main",
        default: true,
        workspace: "~/.openclaw/workspace-main",
        subagents: {
          allowAgents: ["browser"],
        },
      },
      {
        id: "browser",
        workspace: "~/.openclaw/workspace-browser",
        tools: {
          allow: ["browser", "web_search", "web_fetch", "read", "image"],
          deny: ["exec", "write", "edit", "apply_patch", "gateway", "cron"],
        },
      },
    ],
  },

  channels: {
    discord: {
      threadBindings: {
        enabled: true,
        spawnSubagentSessions: true,
        spawnAcpSessions: true,
      },
    },
  },
}
```

---

## 11. 常見錯誤與對應檢查點

### 錯誤 1：`agentId is not allowed`

檢查：

- `main.subagents.allowAgents` 是否包含 `"browser"`

### 錯誤 2：工具明明允許了，但 browser 不能用

檢查：

- 全域 `browser.enabled` 是否真的已打開

### 錯誤 3：skill 寫了，但行為沒變

檢查：

- skill 是否放在 `workspace-browser/skills/agent-browser/`
- `SKILL.md` frontmatter 是否有效
- 是否開了新 session

### 錯誤 4：`thread=true` 失敗

檢查：

- channel 是否支援 thread binding
- `channels.<channel>.threadBindings.enabled` 是否打開
- `spawnSubagentSessions` 是否打開
