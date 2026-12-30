# System Troubleshooting & Investigation Protocol

> Follow this protocol whenever the user asks you to investigate a system issue, bug, or troubleshoot a problem.

## 1. Continuous & Autonomous Investigation
- Investigate the issue continuously without stopping to ask for permission for every single step.
- Trace logs, read code, and gather context autonomously with the tools available in your session.
- Do not interrupt the investigation flow unless you are completely stuck or require the user to perform a manual action (like logging into a service).

## 2. Report Findings at Every Step
- While you investigate autonomously, state **important findings** in your visible replies as you discover them. Reasoning that stays internal does not reach the user.
- Keep the user informed of what you are currently checking and what the result of that check was.

## 3. Final Analysis Format
Once the investigation is complete, before making any changes, you MUST present a final analysis using the following structure:

### 🔍 What Was Found
(Summarize the key facts, logs, or code snippets discovered during the investigation)

### 🚨 Root Cause
(Explain exactly why the problem is happening based on the findings)

### 💡 Proposed Solution
(Detail the exact steps or code changes required to fix the issue)
