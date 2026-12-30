# OpenClaw Sub-Agent / Thread Session 實作指南（繁體中文版）

> **整理日期：** 2026-03-31
> **來源：** 翻譯整理自 `openclaw/docs/zh-CN/tools/subagent-thread-guide.md`
> **適用範圍：** 在 OpenClaw 中用 `sessions_spawn`、自訂 browser agent / skill，以及 ACP session 建立具有獨立對話線的 bot

---

## 目錄

1. [核心結論](#1-核心結論)
2. [先分清 3 層](#2-先分清-3-層)
3. [該選哪一條路](#3-該選哪一條路)
4. [重要限制](#4-重要限制)
5. [最小可用配置](#5-最小可用配置)
6. [如何做一個 `agent-browser`](#6-如何做一個-agent-browser)
7. [從主 agent 拉起 browser specialist](#7-從主-agent-拉起-browser-specialist)
8. [ACP 版 thread bot](#8-acp-版-thread-bot)
9. [Browser in sandbox](#9-browser-in-sandbox)
10. [常見排錯](#10-常見排錯)
11. [推薦落地順序](#11-推薦落地順序)
12. [一句話記憶](#12-一句話記憶)

---

## 1. 核心結論

這份指南要回答的問題是：

「如果我想在 OpenClaw 裡做一個可被主 agent 拉起的子代理，它最好還帶 browser 能力，而且還像一個有自己專屬對話線的 bot 一樣持續存在，應該怎麼設定？」

先說重點：

- `sessions_spawn` 負責**建立子會話**。
- `agent-browser` 這類 skill 負責**教這個子會話怎麼工作**。
- `thread: true` + `mode: "session"` 負責把它變成**有自己對話線的持續會話**。
- 如果你要的是 Codex / Claude Code / Gemini CLI 這類「外部 harness bot」，應優先使用 `runtime: "acp"`，而不是原生 subagent。

---

## 2. 先分清 3 層

很多配置卡住，都是因為把這 3 個概念混在一起：

| 層 | 作用 | 你要配置什麼 |
| --- | --- | --- |
| agent | 一個獨立「腦袋」 | `agents.list[]`、workspace、tools、sandbox |
| skill | 一套提示詞 / 工作法 | `<workspace>/skills/<name>/SKILL.md` |
| session | 一次實際跑起來的會話 | `sessions_spawn(...)` |

所以：

- 只有 skill，沒有 `sessions_spawn`，不會出現獨立 bot。
- 只有 `sessions_spawn`，沒有單獨 agent / tool policy，也不會變成「browser 專家」。
- 只有 `thread: true`，但沒有 channel/plugin 支援 thread binding，也不會出現「專屬對話線」。

---

## 3. 該選哪一條路

### 3.1 方案 A：原生 subagent worker

適合：

- 主 agent 臨時把任務拆出去
- 跑研究、慢工具、browser 操作
- 完成後自動回報給主會話

核心參數：

```json
{
  "task": "Open the docs site and summarize the auth flow",
  "agentId": "browser",
  "thread": false,
  "mode": "run"
}
```

特點：

- 會建立 `agent:<agentId>:subagent:<uuid>` 會話
- 預設是背景 worker
- 結束後會 auto-announce 回請求者
- 更像「臨時工」，不是長期 bot

### 3.2 方案 B：thread-bound subagent

適合：

- 你要「那個 bot 有自己的執行緒 / 專屬對話線」
- 使用者後續會繼續在同一個 thread 裡跟它互動
- 你仍然想走 OpenClaw 原生 subagent 機制

核心參數：

```json
{
  "task": "Act as the browser specialist for this issue",
  "agentId": "browser",
  "thread": true,
  "mode": "session",
  "cleanup": "keep"
}
```

特點：

- 仍然是原生 subagent
- 但會保持為持續 session，而不是一次性 run
- 後續 thread 內訊息會繼續路由到這個 session
- 這才是最接近「有自己專屬對話線的 bot」的原生做法

### 3.3 方案 C：ACP thread agent

適合：

- 你要的是 Codex、Claude Code、Gemini CLI 這類外部 harness
- 你希望它像獨立 bot 一樣長期掛在一個 thread 中
- 你要的是「thread bot」多於「主 agent 的臨時 worker」

核心參數：

```json
{
  "task": "Inspect the repo and propose a patch plan",
  "runtime": "acp",
  "agentId": "codex",
  "thread": true,
  "mode": "session"
}
```

特點：

- 會建立 `agent:<agentId>:acp:<uuid>` 會話
- 更適合「專屬執行緒裡的外部 coding bot」
- 如果你的目標是 thread 型 Codex / Claude bot，這通常比原生 subagent 更貼近預期

---

## 4. 重要限制

### 4.1 `/subagents spawn` 不是持久 thread bot

`/subagents spawn <agentId> <task>` 預設是 one-shot run，用來背景派工很合適，但**不是**最好的「長期 thread bot」介面。

如果你要持續 thread session，請直接走：

- `sessions_spawn({ thread: true, mode: "session" })`
- 或 ACP 的 `/acp spawn ... --mode persistent --thread auto`

### 4.2 `mode: "session"` 必須搭配 `thread: true`

原生實作裡，`mode: "session"` 若沒有 `thread: true` 會直接報錯。

### 4.3 thread binding 不是純參數功能

`thread: true` 只是「請求 thread binding」。

真正能不能建立出 thread，取決於：

- 目前 channel 有沒有 thread binding 能力
- 目前 channel/plugin 有沒有實作 `subagent_spawning` hook
- 該 channel 的 `spawnSubagentSessions` / `spawnAcpSessions` 有沒有打開

如果 hook 不存在，原生 subagent 會報類似：

```text
thread=true is unavailable because no channel plugin registered subagent_spawning hooks.
```

---

## 5. 最小可用配置

下面這個例子適合「主 agent 拉起一個 browser specialist，並允許它在 Discord thread 裡長期存在」。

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
    defaults: {
      subagents: {
        model: "openai/gpt-4.1-mini",
        thinking: "low",
        runTimeoutSeconds: 600,
        archiveAfterMinutes: 60,
        maxSpawnDepth: 1,
      },
    },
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

這個配置做了 4 件事：

1. 打開內建 `browser` 工具
2. 允許 `main` 透過 `sessions_spawn` 指向 `browser` agent
3. 把 `browser` agent 收斂成一個 browser/web 專用 worker
4. 打開 Discord thread-bound session 的自動建立 / 綁定

---

## 6. 如何做一個 `agent-browser`

先講一個關鍵事實：

**這個 repo 裡沒有現成名為 `agent-browser` 的內建 skill。**

所以如果你說的 `agent-browser` 是「專門會用 browser 的技能包」，做法不是開某個隱藏開關，而是自己建立一個 workspace skill。

### 6.1 推薦目錄結構

如果你希望它只給 `browser` 這個 agent 用：

```text
~/.openclaw/workspace-browser/
  AGENTS.md
  skills/
    agent-browser/
      SKILL.md
```

如果你希望所有 agent 都能看到它：

```text
~/.openclaw/skills/
  agent-browser/
    SKILL.md
```

技能優先級是：

`<workspace>/skills` > `~/.openclaw/skills` > bundled skills

### 6.2 `agent-browser` skill 範例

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

注意：

- skill 只是說明書，不會自動建立獨立 session
- 新增或修改 skill 後，最好開一個新 session，或 `/new`，或重啟 gateway
- 可以用 `openclaw skills list` 驗證 skill 是否被載入

---

## 7. 從主 agent 拉起 browser specialist

### 7.1 一次性 worker

```json
{
  "task": "Visit the docs page, extract the key steps, and report back",
  "agentId": "browser",
  "label": "browser-worker",
  "thread": false,
  "mode": "run",
  "cleanup": "keep"
}
```

適合：

- 幫主 agent 跑一輪網頁研究
- 結束後自動回報
- 不需要長期保留 thread

### 7.2 持久 thread bot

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

適合：

- 你要把它做成「這個 thread 裡的專屬 browser bot」
- 使用者會繼續在 thread 裡反覆追問
- 希望後續都命中同一個子會話

---

## 8. ACP 版 thread bot

如果你要的是「執行緒裡的 Codex bot」，建議直接配置 ACP agent，而不是把 Codex 當原生 subagent 的行為模板來模擬。

示例：

```json5
{
  acp: {
    enabled: true,
    allowedAgents: ["codex"],
    defaultAgent: "codex",
  },
  agents: {
    list: [
      {
        id: "codex",
        runtime: {
          type: "acp",
          acp: {
            agent: "codex",
            backend: "acpx",
            mode: "persistent",
            cwd: "/workspace/openclaw",
          },
        },
      },
    ],
  },
  channels: {
    discord: {
      threadBindings: {
        enabled: true,
        spawnAcpSessions: true,
      },
    },
  },
}
```

然後用：

```json
{
  "task": "Inspect the repo and keep this thread as the Codex work thread",
  "runtime": "acp",
  "agentId": "codex",
  "thread": true,
  "mode": "session"
}
```

---

## 9. Browser in sandbox

如果你的 `browser` agent 是 sandboxed，而且你還想讓它在沙箱裡直接開瀏覽器，需要再補 sandbox browser 配置。最小形態通常像這樣：

```json5
{
  agents: {
    defaults: {
      sandbox: {
        mode: "all",
        browser: {
          enabled: true,
          allowHostControl: false,
          autoStart: true,
        },
      },
    },
  },
}
```

要點：

- `sandbox.browser.enabled` 打開容器內 Chromium + CDP
- 這和全域 `browser.enabled` 是兩套路徑
- 若你不需要 sandbox browser，只開全域 `browser.enabled` 即可

---

## 10. 常見排錯

### 10.1 能 spawn，但沒有獨立 thread

優先檢查：

- `thread: true` 有沒有傳
- `mode: "session"` 有沒有傳，或是否因 `thread: true` 自動變成 `session`
- channel 是否支援 thread binding
- `channels.<channel>.threadBindings.enabled` 是否打開
- `channels.<channel>.threadBindings.spawnSubagentSessions` 或 `spawnAcpSessions` 是否打開

### 10.2 指定了 `agentId: "browser"`，卻被拒絕

檢查請求者 agent 的：

```json5
agents.list[].subagents.allowAgents
```

預設只允許產生「自己這個 agentId」底下的子會話。

### 10.3 browser skill 已經寫了，但行為沒變

檢查：

- skill 是否放在正確目錄
- `SKILL.md` frontmatter 是否有效
- 有沒有開新 session
- `openclaw skills list` 是否看得到它

### 10.4 `thread=true` 報 unsupported / unavailable

這通常不是 prompt 問題，而是 runtime/channel 能力沒有接上：

- 沒有對應 plugin hook
- channel 沒實作 thread binding
- thread spawn 開關沒開

---

## 11. 推薦落地順序

如果你現在就是要做「`sessions_spawn + browser specialist + thread 型子代理`」，建議按這個順序：

1. 先建一個獨立 `browser` agent，並把工具限制收緊
2. 打開全域 `browser.enabled`
3. 在 `browser` agent 的 workspace 裡加 `skills/agent-browser/SKILL.md`
4. 讓 `main.subagents.allowAgents = ["browser"]`
5. 打開目標 channel 的 thread binding 開關
6. 先驗證 `sessions_spawn({ agentId: "browser", mode: "run" })`
7. 再升級到 `thread: true, mode: "session"`
8. 如果目標其實是 Codex / Claude 這類外部 bot，就改走 ACP

---

## 12. 一句話記憶

「獨立 bot」靠的是 **session**，  
「browser 專家」靠的是 **agent + tools + skill**，  
「專屬對話線」靠的是 **thread binding**。
