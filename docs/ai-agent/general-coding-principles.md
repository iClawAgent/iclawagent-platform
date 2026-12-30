# iClawAgent General Coding & Design Principles

> Derived from Andrej Karpathy's observations on LLM coding pitfalls, adapted to iClawAgent's architecture.
> Trade-off stance: favor **caution** over speed. Trivial changes (typos, single-line fixes) may be judged more leniently.
> Read this before writing, reviewing, or refactoring code.

---

## 1. Think Before Coding

**No guessing, no hiding confusion, proactively surface trade-offs.**

Before implementing, you must:
- State your assumptions explicitly. If unsure, ask — do not silently pick one interpretation and run with it.
- When multiple interpretations exist, list the options with their respective impacts and let the user decide.
- If a simpler approach exists, propose it. A well-reasoned objection is more valuable than blind compliance.
- When something is unclear, stop, point out what is ambiguous, and ask.

### iClawAgent-Specific Requirements
- Before making changes, identify which service owns the change (orchestrator / gatekeeper / portal-api / backoffice-api / sidecar / shared).
- For changes involving Telegram flows, Sidecar communication, config sync, provisioning, or network routing, read the relevant system-design and incident documents first.
- If a requirement contradicts existing tests or documentation, follow the latest requirement but explicitly inform the user about the inconsistency.

---

## 2. Simplicity First

**Solve the problem with the least code possible. No speculative design.**

- Do not add features that were not requested.
- Do not abstract one-time-use logic.
- Do not introduce "flexibility" or "configurability" that was not asked for.
- Do not write error handling for impossible scenarios.
- If you wrote 200 lines but 50 would suffice, rewrite.

**Litmus test:** Would a senior engineer look at this and say "too complex"? If so, simplify.

### iClawAgent-Specific Requirements
- Extract shared logic along established boundaries: cross-module code goes in `packages/shared`, intra-module code goes in `lib/` or `utils/`.
- Keep route handlers thin (< 30 lines); move business logic into `services/`.
- Single file must not exceed 400 lines; React hooks must not exceed 200 lines.
- Do not build abstractions for future Phases prematurely; use code comments to mark them instead (e.g., `// Phase 2: migrate to Supabase`).

---

## 3. Surgical Changes

**Touch only what is necessary. Clean up only the mess you create.**

When modifying existing code:
- Do not "improve" adjacent code, comments, or formatting while you are at it.
- Do not refactor things that are not broken.
- Match the existing style, even if you prefer a different approach.
- If you spot unrelated dead code, mention it verbally — do not delete it.

When your changes leave residual artifacts:
- Remove imports / variables / functions that are no longer used **because of your changes**.
- Do not remove pre-existing dead code unless explicitly asked.

**Litmus test:** Every changed line should be directly traceable to the user's request.

### iClawAgent-Specific Requirements
- Never cross module responsibility boundaries (see each module's `AGENTS.md` and `.claude/rules/module-responsibilities.md`).
- Do not alter another service's authentication mechanism or communication protocol unless the task explicitly requires it.
- When modifying types or constants in `packages/shared`, verify that all consumers remain unaffected.

---

## 4. Goal-Driven Execution

**Define success criteria, verify them, then wrap up.**

Translate instructions into verifiable goals:

| Original Instruction | Translate To |
|---------------------|--------------|
| "Add validation" | "Write a test for invalid input, then make it pass" |
| "Fix this bug" | "Write a test that reproduces the bug, then make it pass" |
| "Refactor X" | "Confirm all tests pass before and after the refactor" |

For multi-step tasks, use a concise plan:
```
1. [Step] → Verify: [how to check]
2. [Step] → Verify: [how to check]
3. [Step] → Verify: [how to check]
```

### iClawAgent-Specific Requirements
- Before changing behavior, check whether corresponding unit tests need to be added or updated.
- When requirements change, update outdated test expectations to match the new requirements — do not preserve old behavior just to keep tests green.
- After completion, review all changes against the TODO list, requirements documents, and system-design documents.
- Changes involving inter-service communication (orchestrator exec relay, Sidecar Admin API) must include end-to-end verification steps.

---

## How to Tell These Principles Are Working

If you observe the following signs, these principles are taking effect:
- Diffs contain no unnecessary changes
- Code is concise on the first pass, with no rewrites needed due to over-engineering
- Ambiguities are clarified **before** implementation, not after mistakes are made
- PRs are clean and focused, free of drive-by refactors or "improvements"
