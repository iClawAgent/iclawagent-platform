# iClawAgent — 前端 CI/CD 部署指南(Cloudflare Pages via GitHub Actions)

> **Snapshot notice (2026-12):** This project is paused and no backend environment is currently running. The Zeabur deployment described here has been shut down. Hostnames, IDs and accounts have been replaced with example values.

> 建立日期:2026-07-09
> 適用範圍:`portal-web`、`backoffice-web` 兩個前端 app
> 手動(本機)部署仍可用,見 [`manual-deploy-guide.md`](./manual-deploy-guide.md)

---

## 機制總覽

| Workflow | App | Pages 專案 |
|----------|-----|-----------|
| `.github/workflows/deploy-portal-web.yml` | `apps/portal-web` | `<portal-pages-project>` |
| `.github/workflows/deploy-backoffice-web.yml` | `apps/backoffice-web` | `<backoffice-pages-project>` |

兩個 workflow 結構相同,各自對應一個 Cloudflare Pages 專案。dev 環境採用
Pages 內建的 **Preview 環境**(同專案,`--branch=dev` 部署),不另建專案。

### 觸發方式與部署目標

| 觸發 | 環境 | wrangler branch | URL |
|------|------|----------------|-----|
| push 到 `dev` branch(paths 過濾)（此公開版本已停用自動觸發） | dev(自動) | `--branch=dev` | `https://dev.<portal-pages-project>.pages.dev`<br>`https://dev.<backoffice-pages-project>.pages.dev` |
| 手動 workflow_dispatch,environment=`dev` | dev | `--branch=dev` | 同上(可選任意 branch 的程式碼) |
| 手動 workflow_dispatch,environment=`production` | production | `--branch=main` | `https://example.com`(portal)<br>`https://bo.example.com`(backoffice) |

- **push 自動部署**的 paths 過濾:對應 app 目錄、`packages/shared/**`、
  `scripts/pages-build.mjs`、workflow 檔本身。改到其他路徑不會觸發。
- **手動執行**:GitHub → Actions → 選 workflow → Run workflow →
  「Use workflow from」選 branch + 選 environment。CLI:

  ```bash
  gh workflow run deploy-portal-web.yml --ref main -f environment=production
  gh workflow run deploy-backoffice-web.yml --ref main -f environment=production
  gh workflow run deploy-portal-web.yml --ref dev -f environment=dev
  ```

### Production 雙重防護

1. **GitHub environment branch policy**:`production` environment 只允許
   `main` branch 部署——非 main 的 production dispatch 會在 job 啟動前被平台
   拒絕(已實測)。
2. **Workflow guard step**:environment=`production` 且 ref 不是
   `refs/heads/main` 時第一步就 fail(第二道保險)。

## Secrets 與環境變數

### GitHub 端

| Secret | 層級 | 內容 |
|--------|------|------|
| `CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID` | repo | wrangler 部署認證(同本機 `iclawagent-app/.env` 的值) |
| `PORTAL_WEB_ENV` | environment(`production` 與 `dev` 各一份) | portal-web 完整 `.env.production` 內容(含 `NEXT_PUBLIC_SUPABASE_URL/ANON_KEY`) |
| `BACKOFFICE_WEB_ENV` | environment(`production` 與 `dev` 各一份) | backoffice-web 完整 `.env.production` 內容 |

- Workflow 在建置前把 environment secret 寫成 `apps/<app>/.env.production`,
  Next.js 建置時載入(`NEXT_PUBLIC_*` 會烘入 bundle)。
- **要讓 dev 連獨立的 dev 後端**:只需更新 `dev` environment 的兩個 secret
  值,不用改 workflow。目前 dev 與 production 指向同一組後端。
- 更新 secret:`gh secret set PORTAL_WEB_ENV -R <owner>/<repo> --env dev < 檔案`

### Cloudflare Pages 端(runtime 變數)

兩個 Pages 專案的 Production 與 Preview 環境都設定了
`GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`(edge route 執行期讀取)。
新增 runtime 變數時 **Production 和 Preview 要各設一次**——漏設 Preview 是
dev 環境 500 的常見原因(INC 調查時 portal preview 就漏了 `GOOGLE_CLIENT_ID`)。

## 建置細節

- 建置入口是共用 wrapper `iclawagent-app/scripts/pages-build.mjs`
  (`pages:build` script),它 pin 了 `vercel@54.21.1` 並處理
  next-on-pages 在 pnpm workspace 下的 doubled-path bug——背景見
  [`INC-2026-07-09`](../incidents/INC-2026-07-09-backoffice-web-cloudflare-pages-build-enoent-doubled-path.md)。
- `wrangler@4.76.0` 已宣告在兩個 app 的 devDependencies(lockfile 鎖定)。
- **升級 vercel / wrangler / next-on-pages 版本時**,必須在兩個 app 上各跑一次
  `pnpm pages:build` 驗證後再合併(工具鏈漂移正是這次事故的根因)。
- CI 需要 submodule(pnpm lockfile 含 `packages/iclaw-openclaw-proxy`
  importer),workflow 已設 `submodules: true`。

## 部署後驗證

```bash
# dev
curl -s -o /dev/null -w "%{http_code}" https://dev.<portal-pages-project>.pages.dev/login      # 200
curl -s -o /dev/null -w "%{http_code}" https://dev.<backoffice-pages-project>.pages.dev/login  # 200

# production
curl -sI https://example.com | head -1        # HTTP/2 302 或 200
curl -sI https://bo.example.com | head -1     # HTTP/2 302(重導 login)
```

Workflow 的 run summary 也會列出部署環境與 URL。

## Rollback

Cloudflare Dashboard → Pages 專案 → Deployments → 選歷史部署 → Rollback。
或重新 dispatch workflow 並在「Use workflow from」選擇舊 commit 所在的 branch/tag。

---

## 剩餘待辦事項

- [x] **首次 production 部署走 Actions**(2026-07-10 完成):兩個 app 已成功以
      `gh workflow run deploy-<app>.yml --ref main -f environment=production` 部署。
- [ ] **dev 網址 OAuth callback**:Google Cloud Console 與 Supabase 的 redirect
      allowlist 尚未登記 `dev.<portal-pages-project>.pages.dev` /
      `dev.<backoffice-pages-project>.pages.dev`,dev 環境登入流程走不完整。
- [ ] **(可選)獨立 dev 後端**:目前 dev 前端連 production 後端;要隔離時建立
      dev 版 portal-api/backoffice-api/Supabase,再更新 `dev` environment 的
      `PORTAL_WEB_ENV`/`BACKOFFICE_WEB_ENV` secrets。
- [ ] **(可選)本機 `deploy:prod` 收斂**:本機部署仍依賴根目錄 `.env` 補
      `NEXT_PUBLIC_SUPABASE_*`(portal 的 `.env.production` 缺這兩個 key);
      建議把完整變數補進 `apps/portal-web/.env.production`,與 CI secret 內容對齊。
- [ ] **(長期)評估遷移 `@opennextjs/cloudflare`**:`@cloudflare/next-on-pages`
      已進維護模式(peer 只支援 vercel ≤47),遷到 Workers 版可移除
      `pages-build.mjs` 整套 workaround。
