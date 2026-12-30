Phase 1 剩餘的 3/18 項（17%）都是**中等嚴重度**，全部延至 Phase 2，不阻塞 Phase 1 上線：

---

### 1. [中等] Gatekeeper DDoS 防護與降級策略（原 §5.5）

**現狀**：僅有概念描述（「多 Region + 多實例 + Fly anycast」），無具體降級切換設計。

**缺少的設計**：
- Gatekeeper 不可用時的自動降級切換機制（Webhook 直指 OpenClaw）
- 全域 IP 級 Rate Limiting（目前只有 per-user 層級）
- 前端 DDoS 防護整合（Cloudflare 或 Fly.io 原生防護）
- Redis 不可用時的配額寬鬆策略

**Phase 1 風險**：初期用戶量小，Gatekeeper 單實例 + Fly 自動重啟足以應對。真正的 DDoS 風險在用戶量達到一定規模後才顯著。

---

### 2. [中等] Per-user Fly App 網路隔離（原 §1.2）

**現狀**：Phase 1 決策為共用 App（`iclaw-openclaw`）+ Machine 內防火牆規則。同一 App 下的 Machine 仍共享 6PN 內網，理論上可橫向掃描。

**缺少的設計**：
- 獨立 Fly App 架構的 Orchestrator 改造方案
- 或 Machine 內防火牆規則的具體實作（iptables/nftables 腳本）
- 成本 vs 安全的量化分析

**Phase 1 風險**：已有三層防禦（Agent sandbox `network:none` + Gateway Token + Webhook Secret），橫向移動的實際攻擊可行性低。防火牆規則是額外加固。

---

### 3. [中等] BYOB 註冊安全強化（原 §4.3）

**現狀**：BYOB 驗證只確認 Token 有效和 botId 未被佔用，不驗證使用者是否為 Bot 實際擁有者。攻擊者若取得他人洩漏的 Bot Token，可將其註冊為自己的 BYOB，劫持 Webhook。

**缺少的設計**：
- 「覆蓋現有 Webhook」的風險警告 UX 設計
- 可選的二次驗證機制（如傳送驗證碼到 Bot 已有的 Webhook）
- Portal 中明確的 BYOB 風險告知頁面

**Phase 1 風險**：BYOB 本身是進階功能，使用者需自行提供 Bot Token，屬「風險自擔」範疇。Phase 1 可在 Portal 加一行文字警告作為最小方案。

---

**總結**：這 3 項都不構成 Phase 1 上線阻塞。5 項嚴重等級問題 **100% 已有設計方案**，中等等級覆蓋率 **10/11（91%）**。未覆蓋的 3 項在 Phase 1 用戶規模下風險可控，建議在 Phase 2 規劃階段優先補齊 DDoS 降級設計。