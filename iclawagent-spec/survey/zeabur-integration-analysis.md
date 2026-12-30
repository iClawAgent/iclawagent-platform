# Zeabur 整合與架構分析 — 完整版

**日期**：2026-04-10
**狀態**：✅ Ready for Implementation — Spike PoC 驗證完成 (2026-04-10)
**目標**：設計 Portal Web 建立 Instance 時可選擇 Provider (Fly.io / Zeabur)，走完整 API → DB → Provider API 佈建流程，並保留未來擴充 vCPU/MEM 規格、Provider (Tencent Cloud / Hetzner)、地區選擇的彈性。

---

## 目錄

1. [目前系統架構分析](#1-目前系統架構分析)
2. [Zeabur 技術規格確認](#2-zeabur-技術規格確認)
3. [架構決策](#3-架構決策)
4. [Provider 抽象層設計](#4-provider-抽象層設計)
5. [資料庫變更](#5-資料庫變更)
6. [Shared Types 變更](#6-shared-types-變更)
7. [Orchestrator 變更](#7-orchestrator-變更)
8. [Gatekeeper 變更](#8-gatekeeper-變更)
9. [Portal API 變更](#9-portal-api-變更)
10. [Portal Web 變更](#10-portal-web-變更)
11. [佈建流程比較圖](#11-佈建流程比較圖)
12. [成本比較](#12-成本比較)
13. [實作順序與 MVP](#13-實作順序與-mvp)
14. [風險與限制](#14-風險與限制)
15. [Spike PoC：手動驗證 Zeabur 端到端佈建](#15-spike-poc手動驗證-zeabur-端到端佈建)

---

## 1. 目前系統架構分析

### 1.1 佈建流程 (現況)

```mermaid
sequenceDiagram
    participant User as Portal Web
    participant PAPI as Portal API
    participant Orch as Orchestrator
    participant FlyAPI as Fly Machines API
    participant DB as Supabase

    User->>PAPI: POST /instances (region?)
    PAPI->>Orch: POST /instances (memberId, region)
    Orch->>FlyAPI: Create Volume (region, 1GB)
    FlyAPI-->>Orch: volume_id
    Orch->>FlyAPI: Create Machine (image, volume, env)
    FlyAPI-->>Orch: machine_id
    Orch->>DB: INSERT instances (fly_machine_id, fly_volume_id, ...)
    Orch-->>PAPI: { instanceId, status: "provisioning" }
    PAPI-->>User: 202 { id, status }
    Note over Orch: Background: waitForState → configPatch → onboard
    Orch->>DB: UPDATE instances SET status = 'running'
```

### 1.2 Fly.io 深度依賴分析

| 依賴項 | 使用位置 | 切換難度 |
|--------|---------|---------|
| Fly Machines API (CRUD) | `orchestrator/clients/fly-machines.ts` | 中 — 需對應實作 Zeabur GraphQL client |
| Fly Volumes API | `orchestrator/clients/fly-volumes.ts` | 低 — Zeabur YAML 內含 volumes |
| Fly `exec` (遠端命令) | `provision.ts` onboard + permissions | 中 — Zeabur 有 `ExecuteCommand` mutation |
| 6PN 內網路由 | `gatekeeper/services/routing.ts` | **高** — Zeabur 走公網或同 project 內網 |
| Auto-stop/start (Fly Proxy) | `gatekeeper/routes/webhook.ts` wakeAndRetry | 中 — Zeabur Serverless 有類似休眠 |
| `registry.fly.io` Image Registry | `OPENCLAW_IMAGE_REF` env | 低 — 可推到 Docker Hub / GHCR |
| `{id}.vm.{app}.internal` DNS | `shared/config.ts` `buildInternalEndpoint` | **高** — Zeabur 用 `{service}.zeabur.internal` |

### 1.3 現有 DB Schema (`instances` 表)

```sql
CREATE TABLE instances (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id           UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  fly_machine_id      TEXT NOT NULL UNIQUE,
  fly_volume_id       TEXT NOT NULL,
  fly_app_name        TEXT NOT NULL DEFAULT 'iclaw-openclaw',
  region              TEXT NOT NULL DEFAULT 'nrt',
  status              instance_status NOT NULL DEFAULT 'provisioning',
  internal_endpoint   TEXT NOT NULL,
  gateway_token       TEXT NOT NULL,
  hooks_token         TEXT NOT NULL,
  sidecar_admin_token TEXT NOT NULL,
  image_version       TEXT NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_health_at      TIMESTAMPTZ,
  CONSTRAINT uq_instances_member UNIQUE (member_id)
);
```

### 1.4 現有 Shared Types

```typescript
interface PortalInstanceCreateRequest {
  region?: string;
}

interface OrchestratorProvisionRequest {
  memberId: string;
  region?: string;
}
```

**目前 Portal Web 從未傳送 region**——`api.instances.create({})` 永遠傳空物件。

---

## 2. Zeabur 技術規格確認

> 以下資料來源：Zeabur 官方文件 (via Context7 MCP)

### 2.1 API 能力

> 以下 API 清單來自 Zeabur CLI 原始碼 (`zeabur/cli/pkg/api/interface.go`) 逆向驗證，涵蓋所有已確認可用的 GraphQL mutation/query。

| 功能 | Zeabur 支援 | API | 備註 |
|------|-----------|-----|------|
| 程式化建立服務 | `deployTemplate` mutation | GraphQL | 回傳 `Project`（含 `_id`, `name`），**非** serviceId |
| 單一服務建立 | `createPrebuiltService` mutation | GraphQL | 支援 `rawSchema` 參數，回傳 `Service` |
| Docker Image 部署 | template `PREBUILT`，指定 `spec.source.image` | YAML spec | `image` 在 `source` 下，非直接在 `spec` |
| Volume 持久化儲存 | `spec.volumes: [{id: "x", dir: "/data"}]` | YAML spec | `id` 為必填欄位 |
| 環境變數 | `spec.env: { KEY: { default: "val" } }` | YAML spec | Object map 格式，非 array |
| 遠端命令執行 | `executeCommand` mutation | GraphQL | 回傳 `{exitCode, output}`，無分離 stderr |
| 服務暫停 | `suspendService` mutation | GraphQL | 需 `serviceID` + `environmentID` |
| 服務重啟 | `restartService` mutation | GraphQL | 同上；**無獨立 `resumeService`**，暫停後用 restart 恢復 |
| 服務重新部署 | `redeployService` mutation | GraphQL | 同上 |
| 服務刪除 | `deleteService` mutation | GraphQL | 僅需 `_id` |
| 域名綁定 | `addDomain` mutation | GraphQL | 需明確呼叫；`isGenerated=true` 產生 `*.zeabur.app` |
| 域名查詢 | `service.domains(environmentID)` query | GraphQL | 嵌套在 service query 內 |
| 域名移除 | `removeDomain` mutation | GraphQL | 只需 `domain` 字串 |
| 服務狀態查詢 | `service.status(environmentID)` query | GraphQL | 嵌套在 service query 內 |
| 服務列表 | `services(projectID, skip, limit)` query | GraphQL | 含分頁 |
| 內網 DNS | `service.dnsName` query | GraphQL | 回傳 `{service}.zeabur.internal` |
| Image 版本更新 | `updateServiceImage` mutation | GraphQL | 需 `serviceID`, `environmentID`, `tag` |
| 環境變數管理 | `listVariables` / `updateVariables` | GraphQL | 可動態更新 service env vars |
| 私有網路 | 同 Project 內 `{service}.zeabur.internal` | 自動 | hostname 固定，不隨 service name 變更 |
| 公網 URL | `{domain}.zeabur.app` 或自訂域名 | 需明確綁定 | **非自動產生**，必須呼叫 `addDomain` |
| API 認證 | Bearer Token (API Key) | Header | `Authorization: Bearer {TOKEN}` |
| Dedicated Server 管理 | `listServers` / `getServer` / `rentServer` | GraphQL | 可程式化購買 VPS |

### 2.2 核心 GraphQL Mutations（經 CLI 原始碼驗證）

#### 2.2.1 `deployTemplate` — 部署 Template

```graphql
mutation DeployTemplate(
  $rawSpecYaml: String,
  $variables: Map,
  $projectId: ObjectID
) {
  deployTemplate(
    rawSpecYaml: $rawSpecYaml,
    variables: $variables,
    projectID: $projectId
  ) {
    _id       # Project ID (String!)
    name      # Project name
  }
}
```

> **重要**：`deployTemplate` 回傳的是 **Project** 物件，不是 Service。部署完成後需查詢 `services(projectID)` 取得新建的 `serviceId`。

#### 2.2.2 `createPrebuiltService` — 單一服務建立（替代方案）

```graphql
mutation CreatePrebuiltService(
  $projectId: ObjectID!,
  $rawSchema: String
) {
  createPrebuiltService(
    projectID: $projectId,
    rawSchema: $rawSchema
  ) {
    _id       # Service ID (String!)
    name
  }
}
```

> **更適合 iClawAgent 場景**：直接回傳 `Service._id`，無需二次查詢。`rawSchema` 為 JSON 格式的 service spec。

#### 2.2.3 `executeCommand`

```graphql
mutation ExecuteCommand(
  $serviceId: ObjectID!,
  $environmentId: ObjectID!,
  $command: [String!]!
) {
  executeCommand(
    serviceID: $serviceId,
    environmentID: $environmentId,
    command: $command
  ) {
    exitCode  # Int!
    output    # String! — stdout + stderr 合併輸出
  }
}
```

#### 2.2.4 服務生命週期 Mutations

```graphql
# 暫停服務
mutation SuspendService($serviceId: ObjectID!, $environmentId: ObjectID!) {
  suspendService(serviceID: $serviceId, environmentID: $environmentId)
}

# 重啟服務（也用於恢復已暫停的服務）
mutation RestartService($serviceId: ObjectID!, $environmentId: ObjectID!) {
  restartService(serviceID: $serviceId, environmentID: $environmentId)
}

# 重新部署服務
mutation RedeployService($serviceId: ObjectID!, $environmentId: ObjectID!) {
  redeployService(serviceID: $serviceId, environmentID: $environmentId)
}

# 刪除服務
mutation DeleteService($id: ObjectID!) {
  deleteService(_id: $id)
}
```

#### 2.2.5 域名管理 Mutations

```graphql
# 綁定域名（isGenerated=true 自動產生 *.zeabur.app）
mutation AddDomain(
  $serviceId: ObjectID!,
  $environmentId: ObjectID!,
  $isGenerated: Boolean!,
  $domain: String!
) {
  addDomain(
    serviceID: $serviceId,
    environmentID: $environmentId,
    isGenerated: $isGenerated,
    domain: $domain
  ) {
    domain    # String! — 實際綁定的域名
  }
}

# 移除域名
mutation RemoveDomain($domain: String!) {
  removeDomain(domain: $domain)
}
```

#### 2.2.6 服務狀態 & 資訊查詢

```graphql
# 查詢服務詳細狀態（含 status、domains）
query ServiceDetail($serviceId: ObjectID!, $environmentId: ObjectID!) {
  service(_id: $serviceId) {
    _id
    name
    status(environmentID: $environmentId)       # String: "RUNNING" | "SUSPENDED" | ...
    domains(environmentID: $environmentId) {
      domain
    }
    dnsName                                      # String: "{service}.zeabur.internal"
  }
}

# Image 版本更新
mutation UpdateServiceImage(
  $serviceId: ObjectID!,
  $environmentId: ObjectID!,
  $tag: String!
) {
  updateServiceImage(serviceID: $serviceId, environmentID: $environmentId, tag: $tag)
}
```

### 2.3 YAML Template 格式 (OpenClaw 適用)

> **已依據官方 JSON Schema 修正**：[template.json](https://schema.zeabur.app/template.json) + [prebuilt.json](https://schema.zeabur.app/prebuilt.json)

```yaml
apiVersion: zeabur.com/v1
kind: Template
metadata:
  name: iclaw-openclaw
spec:
  services:
    - name: openclaw
      template: PREBUILT
      spec:
        source:
          image: "ghcr.io/openclaw/iclaw-openclaw:latest"
          username: "${REGISTRY_USERNAME}"
          password: "${REGISTRY_PASSWORD}"
        ports:
          - id: gateway
            type: HTTP
            port: 18789
          - id: sidecar
            type: HTTP
            port: 8787
          - id: openclaw
            type: HTTP
            port: 8080
        volumes:
          - id: data
            dir: "/data"
        healthCheck:
          type: HTTP
          port: gateway
          http:
            path: /health
        env:
          NODE_ENV:
            default: "production"
          OPENCLAW_STATE_DIR:
            default: "/data"
          OPENCLAW_GATEWAY_TOKEN:
            default: "${GATEWAY_TOKEN}"
          OPENCLAW_HOOKS_TOKEN:
            default: "${HOOKS_TOKEN}"
          SIDECAR_ADMIN_TOKEN:
            default: "${SIDECAR_ADMIN_TOKEN}"
```

> **與舊版的差異**：
> - `image` 移到 `spec.source.image` 下（必須在 `source` 內）
> - `ports` 新增必填的 `id` 欄位（`gateway`, `sidecar`, `openclaw`）
> - `volumes` 新增必填的 `id` 欄位（`data`）
> - `env` 改為 **Object map** 格式（key → `{ default }` 物件）
> - 新增 `healthCheck` 欄位，指向 gateway port 的 `/health` 端點
> - 啟用 Volume 後服務**無法 zero-downtime restart**，每次重啟會先完全關閉再啟動

### 2.5 可用地區

> 以下資料來源：Zeabur 官網 Pricing 頁面、Provider 頁面、Dedicated Server 文件 (2026-04-10 查詢)

#### 2.5.1 Shared Cluster (正在逐步淘汰，新專案已無法建立)

| Provider | Region Code | 位置 |
|----------|-------------|------|
| AWS | `ap-east-1` | 香港 |
| AWS | `ap-northeast-1` | 東京 |
| AWS | `us-west-1` | 加州 |
| AWS | `eu-central-1` | 法蘭克福 |
| GCP | `asia-east1` | 台北 (Team Plan only) |
| DigitalOcean | `sgp1` | 新加坡 |
| HuaWei Cloud | `cn-east-3` | 上海 |
| Vultr | `ewr1` | 紐澤西 |

> **重要：Zeabur 已宣佈 Shared Cluster 正在逐步淘汰 (being phased out)，新專案已無法建立在 Shared Cluster 上。** 未來所有服務需部署至 Dedicated Server。

#### 2.5.2 Dedicated Server — 完整 Provider & Region 列表

Zeabur 合作的雲商提供 8 大 Provider，涵蓋全球主要區域：

| Provider | 城市 | 地區 | 起步價 (月) | 備註 |
|----------|------|------|-----------|------|
| **Hetzner** | Nuremberg | 德國 | ~$5 | -13% 折扣 |
| **Hetzner** | Falkenstein | 德國 | ~$5 | |
| **Hetzner** | Helsinki | 芬蘭 | ~$5 | |
| **Hetzner** | Ashburn | 美國維吉尼亞 | ~$5 | |
| **Hetzner** | **Hillsboro** | **美國俄勒岡 (矽谷)** | ~$5 | |
| **Hetzner** | Singapore | 新加坡 | ~$5 | |
| **Tencent Cloud** | **Silicon Valley** | **美國加州 (矽谷)** | ~$2 | -52% 折扣 |
| **Tencent Cloud** | Virginia | 美國維吉尼亞 | ~$2 | |
| **Tencent Cloud** | Singapore | 新加坡 | ~$2 | |
| **Tencent Cloud** | Hong Kong | 香港 | ~$2 | |
| **Tencent Cloud** | Tokyo | 日本東京 | ~$2 | |
| **Tencent Cloud** | Seoul | 韓國首爾 | ~$2 | |
| **Tencent Cloud** | São Paulo | 巴西 | ~$2 | |
| **Tencent Cloud** | Frankfurt | 德國法蘭克福 | ~$2 | |
| **Tencent Cloud** | Beijing | 中國北京 | ~$2 | 需 ICP 備案 |
| **Tencent Cloud** | Shanghai | 中國上海 | ~$2 | 需 ICP 備案 |
| **Tencent Cloud** | Guangzhou | 中國廣州 | ~$2 | 需 ICP 備案 |
| **Tencent Cloud** | Chengdu | 中國成都 | ~$2 | 需 ICP 備案 |
| AWS | Virginia | 美國維吉尼亞 | ~$12 | |
| GCP | New York | 美國紐約 | ~$15 | |
| DigitalOcean | New York | 美國紐約 | ~$12 | |
| DigitalOcean | San Francisco | 美國舊金山 | ~$12 | |
| Linode | Tokyo | 日本東京 | ~$6 | -50% 折扣 |
| Alibaba Cloud | Hong Kong | 香港 | ~$8 | -50% 折扣 |
| Volcano Engine | Johor | 馬來西亞 | ~$3 | -59% 折扣 |
| Glows.ai | Taiwan | 台灣 | ~$419 | GPU 伺服器 |

> **Dedicated Server 模式不收 usage fee**——月費即為固定費用，不論 CPU/RAM 使用量。
> 
> **中國大陸 Tencent Cloud 機房需 ICP 域名備案**才能綁定域名。Zeabur 可協助提供騰訊雲備案碼。

### 2.6 計費模型

#### Shared Cluster (已淘汰，僅供參考)

| 資源 | 單價 | 換算月費 |
|------|------|---------|
| vCPU | **$0.00** / vCPU-min | 免費 |
| Memory | $0.00025 / GB-min | ~$10.8 / GB-month |
| Network Egress | $0.10 / GB | |
| Persistent Storage | $0.20 / GB-month | |

> **Shared Cluster 已不接受新專案。** 以上費率僅供歷史參考。

#### Dedicated Server (當前模式)

Dedicated Server 為**固定月費**，不論 CPU/RAM 實際使用量。Zeabur 不收取額外 usage fee。

| Provider | 最低規格 | 月費 | 備註 |
|----------|---------|------|------|
| Tencent Cloud | 2 vCPU / 2GB / 40GB SSD | **$2/mo** | -52% 折扣，適合亞太 |
| Volcano Engine | 2 vCPU / 2GB / 40GB SSD | **$3/mo** | -59% 折扣 |
| Hetzner | 2 vCPU / 2GB / 40GB SSD | **$5/mo** | -13% 折扣，歐美最佳 CP 值 |
| Linode | 1 vCPU / 2GB / 50GB SSD | **$6/mo** | -50% 折扣 |
| Alibaba Cloud | 2 vCPU / 4GB / 50GB SSD | **$8/mo** | -50% 折扣 |
| DigitalOcean | 1 vCPU / 2GB / 50GB SSD | $12/mo | |
| AWS | 2 vCPU / 2GB / 60GB SSD | $12/mo | |
| GCP | 2 vCPU / 2GB / 40GB SSD | $15/mo | |

### 2.7 Dedicated Server 模式 (當前唯一路徑)

> **Shared Cluster 已淘汰。** Zeabur 平台概覽明確指出：「Shared Cluster (being phased out) — New projects can no longer be created on shared clusters.」因此所有 Zeabur 部署必須走 Dedicated Server 模式。

Zeabur Dedicated Server 有兩種取得方式：

#### 方式 A: 透過 Zeabur 購買 (推薦)

直接在 Zeabur 介面購買 VPS，支援 8 大雲商 (AWS, GCP, Hetzner, Linode, DigitalOcean, Alibaba Cloud, Tencent Cloud, Volcano Engine)。Zeabur 全面代管：自動設定 K3s、部署服務、防火牆、備份。

**最低月費**：Tencent Cloud $2/mo (2vCPU/2GB/40GB)。

#### 方式 B: 自帶伺服器 (BYOS — Bring Your Own Server)

使用者提供現有 VPS 的 SSH 連線資訊 (IP + root 密碼/SSH Key)，Zeabur 將其註冊為 Dedicated Server，不收 usage fee。

**VPS 需求**：
- 最少 1 CPU + 2GB RAM
- 公網 IP
- 開放 ports：22, 80, 443, 4222, 6443, 30000-32767
- root 登入或 NOPASSWD sudo

#### iClawAgent 整合路徑

使用者在 Portal 選擇 Provider 時：
- 選 **Fly.io** → Orchestrator 呼叫 Fly Machines API (現有邏輯)
- 選 **Zeabur (Hetzner Hillsboro)** 或 **Zeabur (Tencent Cloud Silicon Valley)** → Orchestrator 呼叫 Zeabur GraphQL API 部署至預購的 Dedicated Server

**初期 MVP**：iClawAgent 團隊預購 1-2 台 Hetzner/Tencent Cloud VPS 作為 Zeabur Dedicated Server，所有 Zeabur 會員的 OpenClaw 實例部署至這些共用 VPS。

---

## 3. 架構決策

### Q1: 是否全後端搬到 Zeabur？

**不需要。** 控制層 (`portal-api`, `backoffice-api`, `gatekeeper`, `orchestrator`) 留在 Fly.io。前端維持 Cloudflare Pages。只有工作節點 (`iclaw-openclaw`) 支援多 Provider 佈署。

### Q2: 設計方向

**Provider 抽象層 + DB 擴充 + UI 選擇器**。走完整 API 流程，不靠手動操作。

### Q3: Gatekeeper 如何跨 Provider 路由？

Gatekeeper 目前透過 `internal_endpoint` 轉發。此欄位在 Fly.io 情境下是 6PN 內網地址，在 Zeabur 情境下改為公網 URL。Gatekeeper 的 `ensureWebhookPort` 與 `derivePublicHealthUrl` 需根據 provider 分支處理。

---

## 4. Provider 抽象層設計

### 4.1 介面定義

```typescript
// packages/shared/src/types.ts

export type InfraProvider = "flyio" | "zeabur";

export interface ProviderSpec {
  cpuKind?: string;
  cpus?: number;
  memoryMb?: number;
  volumeSizeGb?: number;
}

export interface PortalInstanceCreateRequest {
  region?: string;
  provider?: InfraProvider;
  spec?: ProviderSpec;
}

export interface OrchestratorProvisionRequest {
  memberId: string;
  region?: string;
  provider?: InfraProvider;
  spec?: ProviderSpec;
}

export interface OrchestratorProvisionResponse {
  instanceId: string;
  status: InstanceStatus;
  internalEndpoint: string;
  provider: InfraProvider;
}
```

### 4.2 Provisioner 介面

> **設計原則**：Fly.io 需要 createVolume → createMachine 兩步驟，Zeabur 的 `createPrebuiltService` / `deployTemplate` 是一步到位（volume 嵌入 spec）。因此介面設計為**單步 `provision()`**，內部由各 Provisioner 實作決定步驟。

```typescript
// packages/orchestrator/src/providers/types.ts

export interface ProvisionedResource {
  /** Fly: machine_id / Zeabur: service_id */
  resourceId: string;
  /** Fly: volume_id / Zeabur: null（volume 內嵌在 service 中） */
  volumeId: string | null;
  /** Fly: app name / Zeabur: project_id */
  appOrProjectId: string;
  /** Fly: "{id}.vm.{app}.internal:8080" / Zeabur: "{service}.zeabur.internal:18789" */
  internalEndpoint: string;
  /** Fly: null / Zeabur: "https://{domain}.zeabur.app" (需呼叫 addDomain 後取得) */
  publicEndpoint: string | null;
}

export interface ExecResult {
  /** Fly: stdout / Zeabur: output (stdout+stderr 合併) */
  stdout: string;
  /** Fly: stderr / Zeabur: "" (Zeabur 不分離 stderr) */
  stderr: string;
  exitCode: number;
}

export interface ProvisionParams {
  name: string;
  region: string;
  imageRef: string;
  env: Record<string, string>;
  spec: ProviderSpec;
  processes?: Array<{
    name: string;
    cmd: string[];
    env: Record<string, string>;
  }>;
}

export interface IProvisioner {
  /**
   * 一步完成資源佈建（含 volume + machine/service + domain 綁定）。
   * Fly.io: createVolume → createMachine
   * Zeabur: createPrebuiltService (含 volume spec) → addDomain
   */
  provision(params: ProvisionParams): Promise<ProvisionedResource>;

  /** 等待資源就緒。Fly: waitForState("started") / Zeabur: poll service status == "RUNNING" */
  waitForReady(resourceId: string, timeoutMs: number): Promise<void>;

  /** 執行遠端命令 */
  exec(resourceId: string, command: string[], timeoutSec: number): Promise<ExecResult>;

  /** 停止/暫停。Fly: stop machine / Zeabur: suspendService */
  stop(resourceId: string): Promise<void>;

  /** 啟動/恢復。Fly: start machine / Zeabur: restartService */
  start(resourceId: string): Promise<void>;

  /** 銷毀資源（含 volume 清理）。Fly: destroy machine + volume / Zeabur: deleteService */
  destroy(resourceId: string, force?: boolean): Promise<void>;

  /** 查詢服務狀態。Fly: getState / Zeabur: service.status query */
  getStatus(resourceId: string): Promise<string>;
}
```

### 4.3 Provider 工廠

```typescript
// packages/orchestrator/src/providers/index.ts

import type { InfraProvider } from "@iclawagent/shared";
import type { IProvisioner } from "./types.js";
import { FlyProvisioner } from "./fly-provisioner.js";
import { ZeaburProvisioner } from "./zeabur-provisioner.js";

export function getProvisioner(provider: InfraProvider): IProvisioner {
  switch (provider) {
    case "flyio":
      return new FlyProvisioner();
    case "zeabur":
      return new ZeaburProvisioner();
    default:
      throw new Error(`Unknown provider: ${provider}`);
  }
}
```

### 4.4 FlyProvisioner (包裝現有邏輯)

```typescript
// packages/orchestrator/src/providers/fly-provisioner.ts

export class FlyProvisioner implements IProvisioner {
  private flyApp: string;
  private machines: FlyMachinesClient;
  private volumes: FlyVolumesClient;

  constructor() {
    this.flyApp = getEnv("OPENCLAW_FLY_APP", OPENCLAW_DEFAULTS.flyAppName);
    this.machines = new FlyMachinesClient(this.flyApp);
    this.volumes = new FlyVolumesClient(this.flyApp);
  }

  async provision(params: ProvisionParams): Promise<ProvisionedResource> {
    // Step 1: createVolume
    const vol = await this.volumes.create({
      name: `openclaw-${params.name}`,
      region: params.region,
      size_gb: params.spec?.volumeSizeGb ?? 1,
      encrypted: true,
    });

    // Step 2: createMachine (含 processes、volume mount、health check)
    const machine = await this.machines.create({
      name: `openclaw-${params.name}`,
      region: params.region,
      config: this.buildMachineConfig(params, vol.id),
    });

    return {
      resourceId: machine.id,
      volumeId: vol.id,
      appOrProjectId: this.flyApp,
      internalEndpoint: buildInternalEndpoint(machine.id, this.flyApp),
      publicEndpoint: null,
    };
  }

  async waitForReady(resourceId: string, timeoutMs: number) {
    await this.machines.waitForState(resourceId, "started", timeoutMs);
  }

  async exec(resourceId: string, command: string[], timeoutSec: number): Promise<ExecResult> {
    return this.machines.exec(resourceId, command, timeoutSec);
  }

  async stop(resourceId: string) { await this.machines.stop(resourceId); }
  async start(resourceId: string) { await this.machines.start(resourceId); }

  async destroy(resourceId: string, force = true) {
    // 需同時清理 machine + volume
    const machine = await this.machines.get(resourceId);
    await this.machines.destroy(resourceId, force);
    // volume 清理由 caller 透過 DB 記錄的 volumeId 處理
  }

  async getStatus(resourceId: string): Promise<string> {
    const machine = await this.machines.get(resourceId);
    return machine.state;
  }
}
```

### 4.5 ZeaburProvisioner (新增)

> **關鍵決策**：使用 `createPrebuiltService` + `rawSchema`（JSON 格式）而非 `deployTemplate`（YAML 格式）。
> 原因：`createPrebuiltService` 直接回傳 `Service._id`，無需二次查詢；且在已有 Project 內新增服務更直覺。

```typescript
// packages/orchestrator/src/providers/zeabur-provisioner.ts

const ZEABUR_GRAPHQL_ENDPOINT = "https://api.zeabur.com/graphql";

export class ZeaburProvisioner implements IProvisioner {
  private apiToken: string;
  private projectId: string;
  private environmentId: string;

  constructor() {
    this.apiToken = getEnvOrThrow("ZEABUR_API_TOKEN");
    this.projectId = getEnvOrThrow("ZEABUR_PROJECT_ID");
    this.environmentId = getEnvOrThrow("ZEABUR_ENVIRONMENT_ID");
  }

  async provision(params: ProvisionParams): Promise<ProvisionedResource> {
    // Step 1: 建立 Prebuilt Service（含 volume、env、ports）
    const rawSchema = this.buildServiceSchema(params);
    const { createPrebuiltService: service } = await this.graphql(
      `mutation CreatePrebuiltService($projectId: ObjectID!, $rawSchema: String) {
        createPrebuiltService(projectID: $projectId, rawSchema: $rawSchema) {
          _id
          name
        }
      }`,
      { projectId: this.projectId, rawSchema },
    );
    const serviceId = service._id;

    // Step 2: 綁定 *.zeabur.app 域名（必須明確呼叫 addDomain）
    const domainPrefix = `openclaw-${params.name}`;
    const { addDomain } = await this.graphql(
      `mutation AddDomain($serviceId: ObjectID!, $environmentId: ObjectID!, $isGenerated: Boolean!, $domain: String!) {
        addDomain(serviceID: $serviceId, environmentID: $environmentId, isGenerated: $isGenerated, domain: $domain) {
          domain
        }
      }`,
      {
        serviceId,
        environmentId: this.environmentId,
        isGenerated: true,
        domain: domainPrefix,
      },
    );
    const publicDomain = addDomain.domain; // e.g. "openclaw-xxx.zeabur.app"

    // Step 3: 查詢內網 DNS
    const { service: svcInfo } = await this.graphql(
      `query ServiceDNS($serviceId: ObjectID!) {
        service(_id: $serviceId) { dnsName }
      }`,
      { serviceId },
    );

    return {
      resourceId: serviceId,
      volumeId: null,
      appOrProjectId: this.projectId,
      internalEndpoint: `${svcInfo.dnsName}:18789`,
      publicEndpoint: `https://${publicDomain}`,
    };
  }

  async waitForReady(resourceId: string, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const status = await this.getStatus(resourceId);
      if (status === "RUNNING") return;
      if (status === "ERROR" || status === "CRASHED") {
        throw new Error(`Zeabur service ${resourceId} entered ${status} state`);
      }
      await new Promise((r) => setTimeout(r, 3000));
    }
    throw new Error(`Zeabur service ${resourceId} not ready within ${timeoutMs}ms`);
  }

  async getStatus(resourceId: string): Promise<string> {
    const { service } = await this.graphql(
      `query ServiceStatus($serviceId: ObjectID!, $environmentId: ObjectID!) {
        service(_id: $serviceId) {
          status(environmentID: $environmentId)
        }
      }`,
      { serviceId: resourceId, environmentId: this.environmentId },
    );
    return service.status;
  }

  async exec(
    resourceId: string,
    command: string[],
    _timeoutSec: number,
  ): Promise<ExecResult> {
    const { executeCommand } = await this.graphql(
      `mutation ExecuteCommand($serviceId: ObjectID!, $environmentId: ObjectID!, $command: [String!]!) {
        executeCommand(serviceID: $serviceId, environmentID: $environmentId, command: $command) {
          exitCode
          output
        }
      }`,
      { serviceId: resourceId, environmentId: this.environmentId, command },
    );
    return {
      stdout: executeCommand.output,
      stderr: "",
      exitCode: executeCommand.exitCode,
    };
  }

  async stop(resourceId: string): Promise<void> {
    await this.graphql(
      `mutation SuspendService($serviceId: ObjectID!, $environmentId: ObjectID!) {
        suspendService(serviceID: $serviceId, environmentID: $environmentId)
      }`,
      { serviceId: resourceId, environmentId: this.environmentId },
    );
  }

  async start(resourceId: string): Promise<void> {
    await this.graphql(
      `mutation RestartService($serviceId: ObjectID!, $environmentId: ObjectID!) {
        restartService(serviceID: $serviceId, environmentID: $environmentId)
      }`,
      { serviceId: resourceId, environmentId: this.environmentId },
    );
  }

  async destroy(resourceId: string): Promise<void> {
    await this.graphql(
      `mutation DeleteService($id: ObjectID!) {
        deleteService(_id: $id)
      }`,
      { id: resourceId },
    );
  }

  private async graphql(query: string, variables: Record<string, unknown>) {
    const res = await fetch(ZEABUR_GRAPHQL_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query, variables }),
    });
    if (!res.ok) throw new Error(`Zeabur API ${res.status}`);
    const json = await res.json();
    if (json.errors) throw new Error(json.errors[0].message);
    return json.data;
  }

  private buildServiceSchema(params: ProvisionParams): string {
    // 產生 Zeabur Service Spec JSON（非 YAML Template）
    const schema = {
      id: `openclaw-${params.name}`,
      name: `openclaw-${params.name}`,
      source: {
        image: params.imageRef,
      },
      ports: [
        { id: "gateway", port: 18789, type: "HTTP" },
        { id: "sidecar", port: 8787, type: "HTTP" },
        { id: "openclaw", port: 8080, type: "HTTP" },
      ],
      volumes: [{ id: "data", dir: "/data" }],
      env: Object.entries(params.env).map(([key, value]) => ({
        key,
        default: value,
      })),
    };
    return JSON.stringify(schema);
  }
}
```

> **Rollback 策略**：若 `provision()` 在 Step 2 (addDomain) 或 Step 3 失敗，需呼叫 `deleteService` 清理 Step 1 建立的 service。這應整合到 Orchestrator 的 `RollbackStack` 機制中。

---

## 5. 資料庫變更

### 5.1 新增 Migration: `00003_instances_provider.sql`

```sql
-- 新增 provider 欄位
ALTER TABLE instances
  ADD COLUMN provider TEXT NOT NULL DEFAULT 'flyio';

-- 放寬 fly_machine_id 的 UNIQUE + NOT NULL (Zeabur 用 serviceId 代替)
ALTER TABLE instances
  ALTER COLUMN fly_machine_id DROP NOT NULL;

ALTER TABLE instances
  DROP CONSTRAINT instances_fly_machine_id_key;

CREATE UNIQUE INDEX uq_instances_machine_id
  ON instances(fly_machine_id)
  WHERE fly_machine_id IS NOT NULL;

-- 新增 Zeabur-specific 欄位
ALTER TABLE instances
  ADD COLUMN zeabur_service_id TEXT,
  ADD COLUMN zeabur_project_id TEXT,
  ADD COLUMN zeabur_environment_id TEXT,
  ADD COLUMN public_endpoint TEXT;

-- fly_volume_id 也放寬 (Zeabur Volume 沒有獨立 ID)
ALTER TABLE instances
  ALTER COLUMN fly_volume_id DROP NOT NULL;

-- 更新 instances_safe view 以包含新欄位
DROP VIEW IF EXISTS instances_safe;

CREATE VIEW instances_safe
  WITH (security_barrier = true, security_invoker = false)
AS
SELECT
  id,
  member_id,
  fly_machine_id,
  fly_volume_id,
  fly_app_name,
  provider,
  region,
  status,
  image_version,
  created_at,
  last_health_at,
  public_endpoint
FROM instances
WHERE member_id = auth.uid();

GRANT SELECT ON instances_safe TO authenticated;
```

### 5.2 Schema 變更說明

| 欄位 | 型別 | 說明 |
|------|------|------|
| `provider` | `TEXT NOT NULL DEFAULT 'flyio'` | `flyio` / `zeabur`，未來可擴充 |
| `fly_machine_id` | `TEXT NULL` | Fly.io 專屬，Zeabur 不使用 |
| `fly_volume_id` | `TEXT NULL` | Fly.io 專屬，Zeabur Volume 內嵌 |
| `zeabur_service_id` | `TEXT NULL` | Zeabur 專屬 |
| `zeabur_project_id` | `TEXT NULL` | Zeabur 專屬 |
| `zeabur_environment_id` | `TEXT NULL` | Zeabur 專屬 |
| `public_endpoint` | `TEXT NULL` | 公網 URL (Zeabur 必填, Fly.io optional) |

---

## 6. Shared Types 變更

### 6.1 `types.ts` 新增/修改

```typescript
// -- 新增 --

export type InfraProvider = "flyio" | "zeabur";

export interface ProviderSpec {
  cpuKind?: string;   // "shared" | "performance" (Fly.io); Zeabur 不支援
  cpus?: number;      // vCPU 數量
  memoryMb?: number;  // 記憶體 (MB)
  volumeSizeGb?: number;
}

// -- 修改 --

export interface PortalInstanceCreateRequest {
  region?: string;
  provider?: InfraProvider;
  spec?: ProviderSpec;
}

export interface OrchestratorProvisionRequest {
  memberId: string;
  region?: string;
  provider?: InfraProvider;
  spec?: ProviderSpec;
}

export interface OrchestratorProvisionResponse {
  instanceId: string;
  status: InstanceStatus;
  internalEndpoint: string;
  provider: InfraProvider;
}

export interface InstanceRow {
  id: string;
  member_id: string;
  fly_machine_id: string | null;    // was: string (NOT NULL)
  fly_volume_id: string | null;     // was: string (NOT NULL)
  fly_app_name: string;
  provider: InfraProvider;          // 新增
  region: string;
  status: InstanceStatus;
  internal_endpoint: string;
  gateway_token: string;
  hooks_token: string;
  sidecar_admin_token: string;
  image_version: string;
  created_at: string;
  last_health_at: string | null;
  zeabur_service_id: string | null;       // 新增
  zeabur_project_id: string | null;       // 新增
  zeabur_environment_id: string | null;   // 新增
  public_endpoint: string | null;         // 新增
}

export interface PortalInstanceResponse {
  id: string;
  status: InstanceStatus;
  region: string;
  provider: InfraProvider;          // 新增
  createdAt: string;
}

export interface OrchestratorInstanceResponse {
  id: string;
  memberId: string;
  status: InstanceStatus;
  region: string;
  provider: InfraProvider;          // 新增
  flyMachineId: string | null;      // was: string
  imageVersion: string;
  createdAt: string;
  lastHealthAt: string | null;
}
```

### 6.2 `config.ts` 新增

```typescript
export const ZEABUR_DEFAULTS = {
  graphqlEndpoint: "https://api.zeabur.com/graphql",
  defaultRegion: "hetzner-hil",  // Hillsboro, OR (與 Fly.io iad 同為美東/美西)
  volumeMountPath: "/data",
  gatewayPort: 18789,
  sidecarPort: 8787,
} as const;

/**
 * Zeabur Server Pool — 團隊已購買的 Dedicated Server 清單。
 *
 * Zeabur Dedicated Server 是「預購」模式，不能透過 API 動態選 region。
 * Portal Web 的 Region Selector 實際上是選擇哪台已購的 Server / Project。
 * 每台 Server 對應一個 Zeabur Project + Environment。
 */
export const ZEABUR_SERVER_POOL: Array<{
  code: string;
  label: string;
  cloud: string;
  projectId: string;
  environmentId: string;
  maxInstances: number;
}> = [
  // MVP: 1 台 Tencent Cloud Santa Clara
  {
    code: "tencent-sv",
    label: "Santa Clara, CA (US)",
    cloud: "Tencent Cloud",
    projectId: process.env.ZEABUR_PROJECT_ID_SV ?? "",
    environmentId: process.env.ZEABUR_ENVIRONMENT_ID_SV ?? "",
    maxInstances: 3, // CX23 4GB → 最多 3 實例 (扣掉 K3s overhead)
  },
  // 可擴充更多 Server...
];

// Portal Web 顯示用：Provider → Region 選項
export const PROVIDER_REGIONS: Record<InfraProvider, Array<{
  code: string;
  label: string;
  cloud: string;
}>> = {
  flyio: [
    { code: "iad", label: "Washington DC", cloud: "Fly.io" },
    { code: "nrt", label: "Tokyo", cloud: "Fly.io" },
    { code: "sin", label: "Singapore", cloud: "Fly.io" },
    { code: "ams", label: "Amsterdam", cloud: "Fly.io" },
    { code: "ewr", label: "New Jersey", cloud: "Fly.io" },
  ],
  zeabur: ZEABUR_SERVER_POOL.map((s) => ({
    code: s.code,
    label: s.label,
    cloud: s.cloud,
  })),
} as const;
```

> **Region 策略變更**：
> - Fly.io：使用者可自由選擇 region（API 支援動態指定）
> - Zeabur：使用者只能選擇**已購買的 Dedicated Server**對應的 region
> - `ZEABUR_SERVER_POOL` 用於 Orchestrator 查找 `projectId` / `environmentId`
> - 預設 region 統一對齊：Fly.io `"iad"` (Washington DC) / Zeabur `"hetzner-hil"` (Hillsboro)
> - 修正原始碼中 Portal API 預設值 `"ewr"` 與 config `"iad"` 不一致的問題

---

## 7. Orchestrator 變更

### 7.1 `provision.ts` 改寫策略

將現有 `provisionInstance` 函式中的 Fly-specific 邏輯抽離到 `FlyProvisioner`，核心流程透過 `IProvisioner.provision()` 統一：

```mermaid
flowchart TD
    A["provisionInstance(req)"] --> B{"req.provider?"}
    B -->|flyio| C["FlyProvisioner"]
    B -->|zeabur| D["ZeaburProvisioner"]
    C --> E["provisioner.provision(params)"]
    D --> E
    E --> F["DB INSERT instances"]
    F --> G["Background: waitForReady → exec → configPatch → onboard"]
    G --> H["DB UPDATE status = running"]
```

> **Rollback 整合**：`provision()` 呼叫後將 `resourceId` 推入 `RollbackStack`，若後續步驟失敗則呼叫 `provisioner.destroy(resourceId)`。

### 7.2 關鍵差異處理

| 步驟 | Fly.io | Zeabur | 備註 |
|------|--------|--------|------|
| 資源佈建 | createVolume + createMachine (兩步) | `createPrebuiltService` (一步含 volume) | 由 `provision()` 內部封裝 |
| 域名綁定 | 無需（6PN 內網自動可用） | **必須呼叫 `addDomain`** 取得公網 URL | Zeabur provision 步驟內完成 |
| 等待就緒 | `waitForState("started")` | 輪詢 `service.status == "RUNNING"` | `waitForReady()` 統一介面 |
| 執行命令 | `exec` (Fly Machines API) — 回傳 `{stdout, stderr}` | `executeCommand` mutation — 回傳 `{output}` (合併) | `ExecResult.stderr` Zeabur 側為空 |
| Config Patch | Via sidecar 6PN internal endpoint | Via sidecar **公網 endpoint** (HTTPS) | Zeabur 使用 `publicEndpoint` |
| `internal_endpoint` | `{id}.vm.{app}.internal:8080` | `{service}.zeabur.internal:18789` 或公網 URL | Zeabur 跨 project 需走公網 |
| 公網 endpoint | `https://{app}.fly.dev` (自動) | `https://{domain}.zeabur.app` (需 addDomain) | 存入 DB `public_endpoint` |
| Image Registry | `registry.fly.io/iclaw-openclaw` | GHCR (`ghcr.io/iclawagent/iclaw-openclaw`) — public | 需 CI 同步推送兩個 registry |
| Image 版本更新 | 整台 machine update | `updateServiceImage(tag)` mutation | Zeabur 支援熱更新 image tag |
| 停止/暫停 | `stop` machine (auto-stop 自動管理) | `suspendService` mutation | Zeabur 無 auto-stop |
| 啟動/恢復 | `start` machine (auto-start 自動管理) | `restartService` mutation | 暫停後用 restart 恢復 |
| 刪除 | destroy machine + destroy volume | `deleteService` (volume 隨 service 刪除) | Zeabur 無需單獨清理 volume |
| 服務狀態查詢 | `machines.get().state` | `service.status(environmentID)` query | 新增 `getStatus()` 介面方法 |

### 7.3 新增環境變數

| 變數 | 用途 |
|------|------|
| `ZEABUR_API_TOKEN` | Zeabur API Bearer Token |
| `ZEABUR_PROJECT_ID` | Zeabur Project ID (所有 OpenClaw 實例部署至此 Project) |
| `ZEABUR_ENVIRONMENT_ID` | Zeabur Environment ID |
| `ZEABUR_REGISTRY_USERNAME` | Docker registry auth (如果用 private image) |
| `ZEABUR_REGISTRY_PASSWORD` | Docker registry auth |

### 7.4 `destroyInstance` 修改

```typescript
// services/lifecycle.ts — destroyInstance 統一使用 IProvisioner

const provisioner = getProvisioner(inst.provider);

if (inst.provider === "flyio") {
  // Fly.io 需要額外清理 volume（IProvisioner.destroy 只清理 machine）
  await provisioner.destroy(inst.fly_machine_id!, true).catch(() => {});
  if (inst.fly_volume_id) {
    const volumes = new FlyVolumesClient(inst.fly_app_name);
    await volumes.destroy(inst.fly_volume_id).catch(() => {});
  }
} else if (inst.provider === "zeabur") {
  // Zeabur deleteService 會同時清理 volume 和域名
  await provisioner.destroy(inst.zeabur_service_id!).catch(() => {});
}
```

### 7.5 多 Instance 隔離策略

> **問題**：Zeabur Dedicated Server 上多會員的 OpenClaw 實例共用同一 VPS。

| 面向 | 策略 |
|------|------|
| **Service 命名** | `openclaw-{memberId.slice(0,8)}`，確保 project 內 service name 唯一 |
| **環境變數隔離** | 各 service 的 env vars 天然隔離（同 project 內 `expose: false` 的 env var 只對自己可見） |
| **Domain 命名** | `openclaw-{memberId.slice(0,8)}.zeabur.app`，自動產生唯一域名 |
| **資源隔離** | 初期：依賴 K3s 預設排程；後續：透過 Zeabur resource limits 設定 per-service 上限 |
| **Disk 隔離** | 各 service 有獨立的 Volume mount，互不干擾 |

---

## 8. Gatekeeper 變更

### 8.1 路由解析

`routing.ts` 中的 `getActiveInstance` 查詢不需修改——它只讀取 `internal_endpoint`，與 provider 無關。

但 `webhook.ts` 的 `ensureWebhookPort`、`derivePublicHealthUrl` 及 `wakeAndRetry` 需要修改：

```typescript
// webhook.ts — 修改

function ensureWebhookPort(endpoint: string): string {
  // Zeabur 公網 endpoint 已包含 protocol
  if (endpoint.startsWith("https://")) {
    return `${endpoint}/telegram-webhook`;
  }
  return `http://${endpoint}/telegram-webhook`;
}

function derivePublicHealthUrl(
  endpoint: string,
  publicEndpoint: string | null,
): string | null {
  // Zeabur: 使用 public_endpoint（DB 中獨立欄位）
  if (publicEndpoint) {
    return `${publicEndpoint}/health`;
  }
  // Fly.io 6PN internal → public health URL
  const flyMatch = endpoint.match(/\.vm\.([^.]+)\.internal/);
  if (flyMatch) return `https://${flyMatch[1]}.fly.dev/health`;
  return null;
}
```

#### 8.1.1 `wakeAndRetry` Zeabur 分支

```typescript
// webhook.ts — wakeAndRetry 需依據 provider 分支

async function wakeAndRetry(
  route: UserRoute,
  body: unknown,
  provider: InfraProvider,
): Promise<Response> {
  if (provider === "zeabur") {
    // Zeabur Dedicated Server 無 auto-stop/start
    // 服務應該 24/7 運行，若無回應代表 crash/error
    // 嘗試 restartService 而非 wake
    const healthUrl = derivePublicHealthUrl(route.openclawEndpoint, route.publicEndpoint);
    if (healthUrl) {
      const healthy = await checkHealth(healthUrl);
      if (!healthy) {
        // 服務異常：可選擇透過 Orchestrator API 觸發 restart
        logger.warn("Zeabur service unhealthy, may need restart");
      }
    }
    // 無論如何重試一次
    return retryForward(route, body);
  }

  // Fly.io: 原有 auto-start wake 邏輯
  const healthUrl = derivePublicHealthUrl(route.openclawEndpoint, null);
  if (healthUrl) {
    await fetch(healthUrl).catch(() => {});
  }
  await sleep(3000);
  return retryForward(route, body);
}
```

### 8.2 `internal_endpoint` 儲存策略

| Provider | `internal_endpoint` 值 | `public_endpoint` 值 | 說明 |
|----------|----------------------|---------------------|------|
| Fly.io | `{id}.vm.{app}.internal:8080` | `null` | 6PN 內網，低延遲 |
| Zeabur (同 project) | `{service}.zeabur.internal:18789` | `https://{domain}.zeabur.app` | 內網僅同 project 可用 |

> **重要設計決策**：Gatekeeper 運行在 Fly.io，Zeabur OpenClaw 運行在 Dedicated Server，兩者**不在同一 Zeabur Project 內**。因此 Gatekeeper 無法使用 Zeabur 內網路由，**必須走公網 (`public_endpoint`)**。
>
> 實際 Gatekeeper 轉發 Zeabur instance 時：
> - `internal_endpoint` 存為 `public_endpoint` 的值（`https://{domain}.zeabur.app`）
> - 或新增邏輯：若 `public_endpoint` 非 null 則優先使用
>
> **安全性**：現有的 `X-Telegram-Bot-Api-Secret-Token` header 在 webhook 轉發中已提供保護。sidecar configPatch 透過 `SIDECAR_ADMIN_TOKEN` header 保護。公網傳輸透過 TLS (HTTPS) 加密。

---

## 9. Portal API 變更

### 9.1 `POST /instances` 修改

```typescript
// routes/instances.ts

instanceRouter.post("/instances", async (c) => {
  const user = c.get("user");
  let body: PortalInstanceCreateRequest = {};
  try {
    body = await c.req.json<PortalInstanceCreateRequest>();
  } catch {}

  const provider = body.provider ?? "flyio";
  const defaultRegion = provider === "zeabur"
    ? ZEABUR_DEFAULTS.defaultRegion
    : process.env.OPENCLAW_DEFAULT_REGION ?? "ewr";

  const result = await orch.provisionInstance({
    memberId: user.id,
    region: body.region ?? defaultRegion,
    provider,
    spec: body.spec,
  });

  return c.json({
    id: result.instanceId,
    status: result.status,
    internalEndpoint: result.internalEndpoint,
    provider: result.provider,
  }, result.status === "provisioning" ? 202 : 201);
});
```

---

## 10. Portal Web 變更

### 10.1 Instance 建立表單設計

```mermaid
flowchart LR
    subgraph CreateForm ["Create Instance Form"]
        P["Provider Selector<br/>(Fly.io / Zeabur)"]
        R["Region Selector<br/>(dynamic by provider)"]
        S["Spec Selector<br/>(future: vCPU/RAM)"]
        Submit["Create Instance"]
    end
    
    P --> R
    R --> S
    S --> Submit
```

### 10.2 UI 實作位置

| 檔案 | 修改內容 |
|------|---------|
| `apps/portal-web/src/lib/api.ts` | `create(body)` 已支援 `PortalInstanceCreateRequest`，無需修改 |
| `apps/portal-web/src/hooks/use-onboarding.ts` | `requestInstance` 傳入 `{ provider, region }` |
| `apps/portal-web/src/components/onboarding/step-workspace.tsx` | 新增 Provider / Region 選擇 UI |
| `apps/portal-web/src/app/dashboard/page.tsx` | `handleProvision` 傳入選擇的 provider/region |

### 10.3 UI 元件設計 (概念)

```tsx
// step-workspace.tsx — Provider 選擇區塊

<div className="space-y-4">
  <div>
    <label>Infrastructure Provider</label>
    <select value={provider} onChange={setProvider}>
      <option value="flyio">Fly.io (Default)</option>
      <option value="zeabur">Zeabur</option>
    </select>
  </div>

  <div>
    <label>Region</label>
    <select value={region} onChange={setRegion}>
      {PROVIDER_REGIONS[provider].map(r => (
        <option key={r.code} value={r.code}>
          {r.label} ({r.cloud})
        </option>
      ))}
    </select>
  </div>

  {/* 未來擴充：Spec 選擇 */}
  {/* <div>
    <label>vCPU / Memory</label>
    <select>
      <option>1 vCPU / 2GB RAM (Default)</option>
      <option>2 vCPU / 4GB RAM</option>
    </select>
  </div> */}
</div>
```

---

## 11. 佈建流程比較圖

### 11.1 Fly.io 佈建流程

```mermaid
sequenceDiagram
    participant UI as Portal Web
    participant API as Portal API
    participant Orch as Orchestrator
    participant Fly as Fly Machines API
    participant DB as Supabase

    UI->>API: POST /instances {provider:"flyio", region:"iad"}
    API->>Orch: POST /instances {memberId, provider:"flyio", region:"iad"}
    Orch->>Fly: POST /apps/iclaw-openclaw/volumes
    Fly-->>Orch: volume {id}
    Orch->>Fly: POST /apps/iclaw-openclaw/machines
    Fly-->>Orch: machine {id, private_ip}
    Orch->>DB: INSERT instances (provider="flyio", fly_machine_id=...)
    Orch-->>API: {instanceId, status:"provisioning", provider:"flyio"}
    API-->>UI: 202

    rect rgb(200,220,255)
        Note over Orch,Fly: Background
        Orch->>Fly: waitForState("started")
        Orch->>Fly: exec (permissions)
        Orch->>Orch: sidecar configPatch (6PN internal)
        Orch->>DB: UPDATE status="running"
    end
```

### 11.2 Zeabur 佈建流程

```mermaid
sequenceDiagram
    participant UI as Portal Web
    participant API as Portal API
    participant Orch as Orchestrator
    participant Zea as Zeabur GraphQL API
    participant DB as Supabase

    UI->>API: POST /instances {provider:"zeabur", region:"hetzner-hil"}
    API->>Orch: POST /instances {memberId, provider:"zeabur", region:"hetzner-hil"}

    Note over Orch: provisioner.provision() 內部流程：
    Orch->>Zea: createPrebuiltService (rawSchema with image, volumes, env, ports)
    Zea-->>Orch: { _id: serviceId, name }
    Orch->>Zea: addDomain (serviceId, isGenerated=true, domain="openclaw-{id}")
    Zea-->>Orch: { domain: "openclaw-xxx.zeabur.app" }
    Orch->>Zea: query service.dnsName
    Zea-->>Orch: "openclaw-xxx.zeabur.internal"

    Orch->>DB: INSERT instances (provider="zeabur", zeabur_service_id, public_endpoint=...)
    Orch-->>API: {instanceId, status:"provisioning", provider:"zeabur"}
    API-->>UI: 202

    rect rgb(200,255,220)
        Note over Orch,Zea: Background (completeProvision)
        Orch->>Zea: Poll service.status(envId) == "RUNNING"
        Orch->>Zea: executeCommand (permissions setup)
        Orch->>Orch: sidecar configPatch via public endpoint (HTTPS)
        Orch->>Zea: executeCommand (openclaw onboard)
        Orch->>DB: UPDATE status="running"
    end
```

### 11.3 混合架構全景圖

```mermaid
flowchart TD
    subgraph Frontend ["Frontend (Cloudflare Pages)"]
        PortalWeb["Portal Web"]
        BackofficeWeb["Backoffice Web"]
    end

    subgraph ControlPlane ["Control Plane (Fly.io)"]
        PortalAPI["Portal API"]
        BackofficeAPI["Backoffice API"]
        GK["Gatekeeper"]
        Orchestrator["Orchestrator"]
    end

    subgraph FlyWorkers ["Fly.io Workers"]
        FlyOC1["OpenClaw (User A)"]
        FlyOC2["OpenClaw (User B)"]
    end

    subgraph ZeaburWorkers ["Zeabur Workers"]
        ZeaOC1["OpenClaw (User C)"]
        ZeaOC2["OpenClaw (User D)"]
    end

    subgraph External ["External Services"]
        Supabase["Supabase DB"]
        Redis["Upstash Redis"]
        TgAPI["Telegram API"]
    end

    PortalWeb -->|"API calls"| PortalAPI
    BackofficeWeb --> BackofficeAPI

    PortalAPI --> Orchestrator
    GK -->|"6PN internal"| FlyOC1
    GK -->|"6PN internal"| FlyOC2
    GK -->|"HTTPS public"| ZeaOC1
    GK -->|"HTTPS public"| ZeaOC2

    Orchestrator -.->|"Fly Machines API"| FlyOC1
    Orchestrator -.->|"Fly Machines API"| FlyOC2
    Orchestrator -.->|"Zeabur GraphQL"| ZeaOC1
    Orchestrator -.->|"Zeabur GraphQL"| ZeaOC2

    TgAPI -->|"Webhook"| GK

    PortalAPI --> Supabase
    Orchestrator --> Supabase
    GK --> Redis
```

---

## 12. 成本比較

### 12.1 單一 OpenClaw 實例資源需求

> **注意**：Zeabur Shared Cluster 已淘汰，以下僅比較 Fly.io vs Zeabur Dedicated Server。

每個 OpenClaw 實例在 Fly.io 上配置為 `shared-cpu-1x / 2048MB RAM / 1GB Volume`，其中 Node.js heap 上限設為 `--max-old-space-size=1536`。實際各 process 的 RSS 估算如下：

| Process | 閒置 RSS | 活躍 RSS (對話中) | 峰值 RSS |
|---------|---------|-----------------|---------|
| OpenClaw (Node.js Gateway) | ~150MB | ~400-600MB | ~1.2GB |
| Sidecar (Bun) | ~30MB | ~50-80MB | ~120MB |
| **單一實例合計** | **~180MB** | **~500-700MB** | **~1.3GB** |

Zeabur Dedicated Server 使用 K3s (輕量 Kubernetes) 管理容器，OS + K3s 本身需要額外 overhead：

| 元件 | 記憶體需求 |
|------|----------|
| OS (Linux base) | ~100-200MB |
| K3s (control plane + kubelet) | ~400-600MB |
| **系統 overhead 合計** | **~600-800MB** |

### 12.2 VPS 容量規劃 (Hetzner 為例)

基於上述資源估算，合理的 VPS 規格選擇：

> 假設每個 OpenClaw 實例預留 **800MB RAM**（含 overhead buffer），系統 overhead **800MB**。
> 可用 RAM = 總 RAM - 800MB (系統)，每實例分配 800MB。

| 會員數 | 所需 RAM | Hetzner 規格 | 月費 (EU) | 月費 (US, 透過 Zeabur) |
|--------|---------|-------------|----------|---------------------|
| 1 | ~1.6GB | CX23 (2vCPU / **4GB**) | €3.99 | ~$5-6 |
| 2-3 | ~3.2GB | CX23 (2vCPU / **4GB**) | €3.99 | ~$5-6 |
| 4-5 | ~4.8GB | CX33 (4vCPU / **8GB**) | €6.49 | ~$8-10 |
| 6-10 | ~8.8GB | CX43 (8vCPU / **16GB**) | €11.99 | ~$15-18 |
| 11-20 | ~16.8GB | CX53 (16vCPU / **32GB**) | €22.49 | ~$28-35 |
| 20-40 | ~32.8GB | CCX33 (8 dedicated / **32GB**) | €62.49 | ~$75 |
| 40+ | | 多台 CX43 分散 | × N 台 | |

> **重要**：2vCPU/2GB 的最低規格 **僅能跑 1 個 OpenClaw 實例** (扣掉 K3s overhead 後剩 ~1.2GB)。
> 要跑 5 個實例至少需要 **4vCPU/8GB** 以上。

### 12.3 與 Fly.io 的成本比較

| 場景 | Fly.io 成本 | Zeabur Hetzner 方案 | Zeabur 月費 | 節省 |
|------|-----------|-------------------|-----------|------|
| 1 會員 | $10.86/mo | CX23 4GB (1 台) | ~$6/mo | 45% |
| 5 會員 | $54.30/mo | CX33 8GB (1 台) | ~$10/mo | **82%** |
| 10 會員 | $108.60/mo | CX43 16GB (1 台) | ~$18/mo | **83%** |
| 20 會員 | $217.20/mo | CX53 32GB (1 台) | ~$35/mo | **84%** |
| 50 會員 | $543/mo | CX43 16GB × 3 台 | ~$54/mo | **90%** |

> **注意事項**：
> - Fly.io 的每個 Machine 天然隔離，且支援 **auto-stop/start**——閒置時不計費。若大部分會員是低頻用戶 (每天 <1hr)，Fly.io 實際成本可能遠低於上表的理論值 ($10.86 × N)。
> - Zeabur Dedicated Server 上的 OpenClaw 實例**共用 VPS 資源**，無天然隔離。一個實例的 OOM 或 CPU 暴衝會影響同 VPS 上的其他實例。需透過 K8s resource limits (requests/limits) 設定上限。
> - **Disk**：每個 OpenClaw Volume 預設 1GB。40GB SSD 的 VPS 理論上可支持 30+ 個實例的 Volume，但需預留 OS + K3s 空間。

### 12.4 Tencent Cloud 成本比較

Tencent Cloud 透過 Zeabur 有 -52% 折扣，適合亞太用戶：

| 場景 | Fly.io 成本 | Tencent Cloud 方案 | Zeabur 月費 | 節省 |
|------|-----------|------------------|-----------|------|
| 1 會員 | $10.86/mo | 2vCPU/4GB SG | ~$4/mo | 63% |
| 5 會員 | $54.30/mo | 4vCPU/8GB SG | ~$8/mo | **85%** |
| 10 會員 | $108.60/mo | 8vCPU/16GB SG | ~$16/mo | **85%** |

> Tencent Cloud 的中國大陸機房需 ICP 備案，國際機房 (Singapore/HK/Tokyo) 不需要。

### 12.5 推薦策略

| 使用模式 | 推薦 Provider | 理由 |
|---------|-------------|------|
| 低頻用戶 (<2hr/day) | **Fly.io** | auto-stop 節省閒置費用，閒置不計費 |
| 中頻用戶 (4-8hr/day) | Zeabur Hetzner/Tencent | 固定月費，用越多越划算 |
| 密集用戶 (>8hr/day) | Zeabur Dedicated | 完全固定成本，可滿載 VPS |
| 中國大陸用戶 | Zeabur Tencent Cloud (CN) | 延遲最低，需 ICP 備案 |
| 亞太用戶 | Zeabur Tencent Cloud (SG/HK) | 最低價，亞太延遲低 |
| 歐美用戶 | Zeabur Hetzner (Hillsboro/Ashburn) | 高 CP 值，US 東西岸覆蓋 |
| **MVP 測試** | **Zeabur Hetzner CX23 4GB** | **~$6/mo 跑 1-2 個實例驗證** |

---

## 13. 實作順序與 MVP

### 13.1 Phase 1: MVP (單一會員測試)

**目標**：驗證 Zeabur 端到端可行性，最小 code change。

| 步驟 | 工作內容 | 影響範圍 |
|------|---------|---------|
| 1 | `shared/types.ts`: 新增 `InfraProvider`, `ProviderSpec`, 修改 request/response types | shared |
| 2 | `shared/config.ts`: 新增 `ZEABUR_DEFAULTS`, `PROVIDER_REGIONS` | shared |
| 3 | DB Migration `00003_instances_provider.sql` | supabase |
| 4 | `orchestrator/providers/`: 建立 `IProvisioner`, `FlyProvisioner`, `ZeaburProvisioner` | orchestrator |
| 5 | `orchestrator/services/provision.ts`: 重構使用 `getProvisioner(provider)` | orchestrator |
| 6 | `orchestrator/services/lifecycle.ts`: `destroyInstance` 支援 provider 分支 | orchestrator |
| 7 | `gatekeeper/routes/webhook.ts`: 修改 `ensureWebhookPort` 和 `derivePublicHealthUrl` | gatekeeper |
| 8 | `portal-api/routes/instances.ts`: 傳遞 `provider` 到 orchestrator | portal-api |
| 9 | 手動在 Zeabur 建立 Project + 設定 API Token | ops |
| 10 | 透過 Portal 為測試會員建立 Zeabur 實例，驗證端到端流程 | e2e test |

### 13.2 Phase 2: Portal Web UI

| 步驟 | 工作內容 |
|------|---------|
| 1 | `step-workspace.tsx`: Provider / Region 選擇 UI |
| 2 | `dashboard/page.tsx`: 顯示 provider badge，建立時可選 |
| 3 | `use-onboarding.ts`: 傳遞 provider/region |

### 13.3 Phase 3: 後端控制面服務全面搬遷至 Zeabur 評估 (2026-04-11 updated)

#### 13.3.1 架構決策：Control Plane 專屬 Server (拆分架構)

基於 Zeabur Cluster 方案成本過高 ($136/mo) 且多台 Dedicated Server 之間無法透過內網 (VPC) 互通的限制，我們決定採用 **「多台 Dedicated Server 拆分架構」**。

我們將為 **Control Plane (4x Backend Services)** 建立一台專屬的 Dedicated Server，而 **Data Plane (OpenClaw 實例)** 則動態建立在其他的 Worker Servers 上。

**Control Plane 專屬 Server 資源需求評估：**
- 運行服務: `portal-api`, `gatekeeper`, `backoffice-api`, `orchestrator`
- K3s 系統 Overhead: ~800MB
- 4x Backend Services: 每個 Node/Bun process 約 150-250MB，共 ~1GB
- **總計需求**: ~1.8GB RAM
- **建議規格**：**2vCPU / 4GB RAM**（例如 Hetzner CX23 約 $5-$6/mo，或 Tencent Cloud 2v/4G）。這足以穩定運行控制面服務，且預留了充足的 Buffer 避免 OOM。

> **Vertical Scaling 官方確認**：Zeabur 支援透過 Dashboard → Service → Settings → Resources 調整 CPU / Memory 上限。新的資源配置在下一次部署時生效。Dedicated Server 提供 guaranteed resources，不存在 noisy-neighbor 問題。
> — 來源: [Zeabur Scaling](https://zeabur.com/docs/en-US/operations/resources/scaling) / [Zeabur Servers](https://zeabur.com/docs/en-US/server)

#### 13.3.2 拆分架構的優勢與網路通訊設計

將「後端控制面」與「OpenClaw 資料面」放在不同的 Dedicated Server (不同 Project) 帶來以下影響：

| 比較維度 | 拆分獨立 Server 架構 (本次決策) |
|---------|------------------------------|
| **成本** | 極低。Control Plane 專屬 Server 僅需 ~$5/mo，遠低於 Cluster 方案 ($136/mo)。 |
| **網路連線** | **跨 Server 必須走公網 (HTTPS + Domain)**。同 Server 內的 4 個後端服務可使用 Zeabur 內網 (`*.zeabur.internal`)。 |
| **資源隔離** | **極優**。OpenClaw 的 OOM 或 CPU 暴衝絕對不會拖垮 Gatekeeper 或 Orchestrator。 |
| **安全性** | 實體隔離，架構完全符合 Zero Trust (零信任網路) 標準。 |

**網路通訊具體調整：**
1. **同 Server 內網通訊 (Control Plane 內部)**：
   - `portal-api` 呼叫 `orchestrator`：維持使用內網 `http://orchestrator.zeabur.internal:8081`。
2. **跨 Server 公網通訊 (Control Plane ↔ Data Plane)**：
   - `gatekeeper` 轉發至 `openclaw`：必須改為 `https://<domain>.zeabur.app`。
   - `orchestrator` 呼叫 `openclaw sidecar`：必須改為 `https://<domain>.zeabur.app`。
   - **安全性保障**：依賴現有的 `GATEWAY_TOKEN` 與 `SIDECAR_ADMIN_TOKEN` 進行 Header 驗證，並透過 HTTPS 加密傳輸，確保公網通訊安全。

#### 13.3.3 服務連線位置與網路更新注意事項 (Private Networking 官方驗證)

若將後端服務搬遷至 Zeabur，網路連線需做以下調整：

> **官方確認**：Private Networking 允許同一 Project 內的服務透過固定的 hostname 進行連線。hostname 格式為 `{service-name}.zeabur.internal`，可在服務的 "Networking" 面板的 "Private" 區塊找到。**重要：更改服務名稱不會改變 hostname**（hostname 是在建立時決定的）。
> — 來源: [Zeabur Private Networking](https://zeabur.com/docs/en-US/deploy/networking/private-networking)

1. **同 Server 內網通訊 (Control Plane 內部)**：
   - Zeabur 提供 `*.zeabur.internal` 的內網 DNS。
   - `portal-api` 呼叫 `orchestrator`：從 `iclaw-orchestrator.internal:8081` 改為 `http://orchestrator.zeabur.internal:8081`。
   - ⚠️ **注意**：Spike PoC 實測中 `dnsName` 回傳的是 service name，非 `.internal` FQDN。Zeabur 也會自動注入 `{SERVICE_NAME}_HOST` 環境變數（值為 `service-{serviceID}`），可直接作為內網通訊地址。
2. **跨 Server 公網通訊 (Control Plane ↔ Data Plane)**：
   - 因為我們決定將 Control Plane 與 OpenClaw 拆分到不同的 Dedicated Server，**跨 Server 無法使用內網通訊**。
   - 必須為目標服務綁定公網 Domain (`addDomain` API)。
   - `gatekeeper` 轉發至 `openclaw`：改為 `https://<domain>.zeabur.app`。
   - 呼叫方式依賴 Header Token (如 `GATEWAY_TOKEN`) 進行驗證。

#### 13.3.4 暫時維持 execCommand 依賴 (不暴露 Public Port)

目前 Sidecar API 是透過 GraphQL `executeCommand` 來觸發，這在架構上是 workaround。在搬遷至 Zeabur 的 Phase 3 初期，我們決定**暫時維持此設計**：

1. **不暴露 Public Port**：
   - 為了安全性與架構簡潔，我們不為 `iclaw-openclaw` 呼叫 `addDomain` 產生公網入口。
   - `iclaw-openclaw` 的 `gateway` (18789) 與 `sidecar` (8787) ports 僅宣告為 `TCP` 或 `HTTP`，不對外開放。
2. **維持使用 GraphQL API 呼叫 Sidecar API**：
   - Orchestrator 跨 Server 呼叫 Sidecar 的管理 API (如 `/admin/config-patch`) 時，繼續使用 Zeabur 的 `executeCommand` GraphQL mutation。
   - 雖然這可能帶來些許 API 延遲，但在安全性考量下，這是目前跨 Server 通訊最安全的做法，避免了暴露內部管理端點到公網的風險。

#### 13.3.5 控制面自訂域名綁定與 Cloudflare CNAME 設定

為了讓 4 個後端服務 (`portal-api`, `gatekeeper`, `backoffice-api`, `orchestrator`) 能透過自訂域名 (`*.iclawagent.com`) 存取，並利用 Cloudflare 進行 DNS 與流量管理，需要進行以下設定：

1. **在 Zeabur 綁定 Custom Domain**：
   - 進入 Zeabur Dashboard，針對各個後端服務（例如 `portal-api`），切換到 **Domains** 面板。
   - 選擇 **Custom Domain**，輸入對應的子域名（例如 `api.iclawagent.com`），點擊 Create Domain。
   - Zeabur 會提供一組 CNAME 目標位址（例如 `hkg1.clusters.zeabur.com` 或專屬 Server 的特定 hostname）。

2. **在 Cloudflare 設定 CNAME 紀錄**：
   - 登入 Cloudflare，進入 `iclawagent.com` 的 DNS 設定頁面。
   - 新增 CNAME 紀錄：
     - Name: `api` (對應 `api.iclawagent.com`)
     - Target: 貼上 Zeabur 提供的 CNAME 位址。
     - Proxy status: **開啟 (Orange Cloud)** 以啟用 Cloudflare 的 CDN、DDoS 防護與 SSL 加密。

3. **⚠️ 關鍵注意事項 (Cloudflare SSL/TLS 設定)**：
   - 根據 Zeabur 官方文件，若 Cloudflare 開啟了 Proxy (Orange Cloud)，**絕對不能將 SSL/TLS 加密模式設定為「Full (Strict)」**。
   - 因為 Zeabur 內部可能使用自簽憑證，設定為 Strict 會導致 Cloudflare 無法驗證來源憑證而報錯（通常是 526 Invalid SSL certificate）。
   - **解決方案**：請將 Cloudflare 的 SSL/TLS 模式設定為 **「Full」** 或 **「Flexible」**。

#### 13.3.6 CI/CD 部署策略 (GitHub Integration 官方驗證)

Fly.io 使用 `fly deploy` CLI 進行部署。搬遷至 Zeabur 後，有兩種主要 CI/CD 策略：

> **官方確認**：Zeabur 提供原生 GitHub Integration。連結 GitHub 帳號後，只需 push code 即可自動觸發部署，提供 out-of-the-box CI/CD。安裝 Zeabur GitHub App 後可授權存取指定 repo。
> — 來源: [Zeabur GitHub Integration](https://zeabur.com/docs/en-US/deploy/methods/github-integration)

**方案 A: GitHub Integration (推薦)**
- 將 `iclawagent-app` repo 連結至 Zeabur 的 GitHub App。
- 對每個後端服務 (portal-api, gatekeeper, backoffice-api, orchestrator) 建立獨立的 Zeabur Service，各自設定 **Root Directory** (如 `apps/portal-api`/) 和 **Watch Paths**。
- Push to `main` branch → Zeabur 自動 build + deploy。
- ⚠️ **注意**：monorepo 架構下需為每個 service 設定 `Root Directory` 與 `Watch Paths` 以避免無關 push 也觸發重新部署。
- 來源: [Root Directory](https://zeabur.com/docs/en-US/deploy/config/root-directory) / [Watch Paths](https://zeabur.com/docs/en-US/deploy/config/watch-paths)

**方案 B: Custom Docker Image**
- 保持現有 CI/CD (GitHub Actions build Docker image → push to GHCR)。
- 在 Zeabur 中使用 `Custom Docker Image` 部署方式，引用 `ghcr.io/iclawagent/<service-name>:latest`。
- 更新時使用 `updateServiceImage` API 觸發 redeploy。
- 適合需要精細控制 build pipeline 的場景。
- 來源: [Custom Docker Image](https://zeabur.com/docs/en-US/deploy/methods/custom-docker-image)

**方案 C: Zeabur CLI**
- 使用 `npx zeabur deploy` 或 GitHub Actions 中整合 Zeabur CLI。
- 來源: [Zeabur CLI](https://zeabur.com/docs/en-US/developer/cli)

**建議**：初期使用 **方案 B** (與現有 Fly.io CI/CD 最相似，風險最低)，穩定後逐步切換到 **方案 A** (最簡化維護)。

#### 13.3.7 環境變數 (Secrets) 搬遷策略 (官方功能驗證)

> **官方確認**：Zeabur 支援在 Variables tab 設定環境變數，自動注入至服務。支援批次編輯 (Edit as Raw，使用 `.env` 格式)、變數引用 (`${VAR}` 語法)、以及跨服務 Expose 變數。
> — 來源: [Zeabur Environment Variables](https://zeabur.com/docs/en-US/deploy/config/environment-variables)

**搬遷步驟**：

1. **匯出 Fly.io Secrets**：
   ```bash
   fly secrets list -a iclaw-portal-api
   fly secrets list -a iclaw-gatekeeper
   fly secrets list -a iclaw-backoffice-api
   fly secrets list -a iclaw-orchestrator
   ```

2. **整理成 `.env` 格式**：依每個服務分類整理所有環境變數。

3. **批次匯入到 Zeabur**：使用 Dashboard 的 "Edit as Raw" 功能，直接貼上 `.env` 格式的內容，或透過 API：
   ```graphql
   mutation UpdateEnvironmentVariable(
     $environmentID: ObjectID!,
     $serviceID: ObjectID!,
     $data: Map!
   ) {
     updateEnvironmentVariable(
       environmentID: $environmentID,
       serviceID: $serviceID,
       data: $data
     )
   }
   ```
   - ⚠️ **注意**：`updateEnvironmentVariable` 更新後**需 restart 服務才能生效** (Spike PoC 已驗證)。

4. **Zeabur 特殊變數注意**：
   - `PORT`：Zeabur 對 Git 部署的服務預設使用 `8080`，可透過 `${PORT}` 讀取。
   - `${CONTAINER_HOSTNAME}`：當前服務的內網 hostname。
   - `${ZEABUR_SERVICE_ID}` / `${ZEABUR_PROJECT_ID}`：可用於動態識別。
   - `${PASSWORD}`：Zeabur 自動產生的隨機密碼。
   - 跨服務引用：使用 `${VAR}` 語法引用其他 Exposed 變數。

5. **關鍵差異 vs Fly.io**：
   | 項目 | Fly.io | Zeabur |
   |------|--------|--------|
   | 設定方式 | `fly secrets set KEY=VALUE` | Dashboard / API / CLI |
   | 加密儲存 | ✅ 所有 secrets 加密 | ✅ 加密儲存 |
   | 批次操作 | `fly secrets import < .env` | "Edit as Raw" (`.env` 格式) |
   | 跨服務引用 | 不支援 | ✅ `${VAR}` 語法 |
   | 變數優先順序 | N/A | 本服務 > Exposed 變數 > 特殊變數 |
   | 生效方式 | 自動 restart | **需手動 restart** |

#### 13.3.8 服務 Suspend / Resume 生命週期 (官方驗證)

> **官方確認**：Zeabur 支援 Suspend 個別服務。Suspended 狀態下：容器停止，不產生 compute 費用，但保留所有設定 (環境變數、域名綁定、Volume mounts)。Volume 資料同樣保留。Resume 時透過 Dashboard 點擊 "Restart Service"。
> — 來源: [Zeabur Suspend Service](https://zeabur.com/docs/en-US/operations/deployment/suspend-service)

**對搬遷的影響**：
- **節省成本**：不常用的後端服務（如 `backoffice-api`）可在低峰期 suspend 以減少資源消耗（但 Dedicated Server 固定費用不變，僅釋放 Server 上的 CPU/RAM 給其他服務）。
- **維護視窗**：搬遷過程中可先 suspend Fly.io 上的舊服務，確認 Zeabur 上的新服務穩定後再永久刪除。
- **域名行為**：suspended 服務綁定的域名會回傳 error page，需提前做 DNS 切換。
- **Suspension vs. Deletion**：`deleteService` 是軟刪除（有 2 小時恢復窗口），之後永久移除包含 volumes。如需暫停用 Suspend，不要 Delete。

#### 13.3.9 其他潛在問題與限制

1. **Zeabur 部署方式變更** (已在 13.3.6 詳述)：
   - 後端服務 (Gatekeeper, Orchestrator 等) 無法像 Fly.io 一樣用 `fly deploy`。需要改用 Zeabur CLI (`zeabur deploy`)、GitHub Integration 自動部署、或 Custom Docker Image。
2. **沒有 Auto-stop (Scale to Zero)**：
   - Zeabur Dedicated Server 上的服務會 24/7 運行。後端服務本來就需要常駐，這點影響不大，但需注意 Server 資源會被持續佔用。可透過 `suspendService` API 手動暫停不需要的服務。
3. **Supabase 連線 (IPv4/IPv6)**：
   - Fly.io 內部支援 IPv6，但 Zeabur Dedicated Server 預設對外是 IPv4。需確認 Supabase 資料庫的連線字串是否支援 IPv4 (Supabase 近期有 IPv4 收費/連線池改動)。
4. **Log 收集與監控**：
   - Fly.io 有 `fly logs` 與 Grafana 整合。Zeabur 提供 Dashboard 內建 Log 串流 ([Logging & Streaming](https://zeabur.com/docs/en-US/operations/monitoring/logging)) 和 Metrics 監控 ([Metrics](https://zeabur.com/docs/en-US/operations/monitoring/metrics))，但缺少進階的 Log forwarding / alerting 整合（無 Datadog, PagerDuty 等直接整合）。
5. **Rollback 支援**：
   - Zeabur 官方支援部署 Rollback ([Rollbacks](https://zeabur.com/docs/en-US/operations/deployment/rollbacks))，可回退到先前的部署版本。
6. **Health Checks**：
   - Zeabur 支援 Health Checks ([Health Checks](https://zeabur.com/docs/en-US/operations/monitoring/health-checks))，服務啟動後通過 health check 才開始接收流量。
7. **Backup & Restore (Volume)**：
   - Zeabur Developer Plan ($5/mo) 包含自動備份功能 ([Backup & Restore](https://zeabur.com/docs/en-US/operations/data/backup-restore))。後端 Control Plane 服務目前不需 volume（stateless），但 OpenClaw 使用 volume 需注意此限制。
8. **Dedicated Server 不支援 SSH**：
   - 從 Zeabur 購買的 Dedicated Server 只能透過 Zeabur Dashboard/API 管理，無法 SSH 登入。偵錯只能透過 `executeCommand` API 或 Dashboard console。

#### 13.3.10 Phase 3 搬遷執行檢查清單

| # | 項目 | Fly.io 來源 | Zeabur 對應 | 狀態 |
|---|------|-----------|------------|------|
| 1 | 購買 4v/8G Dedicated Server | N/A | Zeabur Dashboard → Purchase Server | 待執行 |
| 2 | 建立 Zeabur Project (Control Plane) | N/A | `createProject` API | 待執行 |
| 3 | 部署 portal-api | `fly deploy -a iclaw-portal-api` | GitHub Integration / Docker Image | 待執行 |
| 4 | 部署 gatekeeper | `fly deploy -a iclaw-gatekeeper` | GitHub Integration / Docker Image | 待執行 |
| 5 | 部署 backoffice-api | `fly deploy -a iclaw-backoffice-api` | GitHub Integration / Docker Image | 待執行 |
| 6 | 部署 orchestrator | `fly deploy -a iclaw-orchestrator` | GitHub Integration / Docker Image | 待執行 |
| 7 | 匯入環境變數 | `fly secrets list` → 匯出 | Dashboard "Edit as Raw" / API | 待執行 |
| 8 | 綁定域名 | Fly.io 自動 `*.fly.dev` | `addDomain` API (`*.iclawagent.com`) | 待執行 |
| 9 | 更新 DNS 指向 | Cloudflare → Fly.io | Cloudflare CNAME → Zeabur Target | 待執行 |
| 10 | 更新 OpenClaw Instance 連線設定 | 6PN 內網 | Private Networking `*.zeabur.internal` | 待執行 |
| 11 | 更新 Telegram Webhook URL | Fly.io gatekeeper URL | Zeabur gatekeeper Domain | 待執行 |
| 12 | 驗證 Supabase IPv4 連線 | `fly secrets` → DB URL | 確認 IPv4 相容性 | 待驗證 |
| 13 | 設定 Health Checks | `fly.toml` health checks | Zeabur Service Settings | 待執行 |
| 14 | 驗證 Log / Metrics | `fly logs` | Zeabur Dashboard Logging | 待驗證 |
| 15 | Suspend Fly.io 舊服務 | `fly scale count 0` | N/A | 搬遷完成後 |
| 16 | 更新 CI/CD pipeline | GitHub Actions → Fly.io | GitHub Actions → Zeabur (or GitHub Integration) | 待執行 |

#### 13.3.11 Phase 3 官方文件參考來源

| 主題 | 官方文件 URL |
|------|------------|
| Private Networking | https://zeabur.com/docs/en-US/deploy/networking/private-networking |
| Public Networking | https://zeabur.com/docs/en-US/deploy/networking/public-networking |
| Scaling (Vertical) | https://zeabur.com/docs/en-US/operations/resources/scaling |
| GitHub Integration (CI/CD) | https://zeabur.com/docs/en-US/deploy/methods/github-integration |
| Custom Docker Image | https://zeabur.com/docs/en-US/deploy/methods/custom-docker-image |
| Dockerfile 部署 | https://zeabur.com/docs/en-US/deploy/methods/dockerfile |
| Environment Variables | https://zeabur.com/docs/en-US/deploy/config/environment-variables |
| Root Directory (Monorepo) | https://zeabur.com/docs/en-US/deploy/config/root-directory |
| Watch Paths | https://zeabur.com/docs/en-US/deploy/config/watch-paths |
| Suspend Service | https://zeabur.com/docs/en-US/operations/deployment/suspend-service |
| Rollbacks | https://zeabur.com/docs/en-US/operations/deployment/rollbacks |
| Health Checks | https://zeabur.com/docs/en-US/operations/monitoring/health-checks |
| Logging & Streaming | https://zeabur.com/docs/en-US/operations/monitoring/logging |
| Metrics 監控 | https://zeabur.com/docs/en-US/operations/monitoring/metrics |
| Backup & Restore | https://zeabur.com/docs/en-US/operations/data/backup-restore |
| Purchase a Server | https://zeabur.com/docs/en-US/server/purchase |
| Migrate from Fly.io | https://zeabur.com/docs/en-US/get-started/migration/fly-io |
| Zeabur CLI | https://zeabur.com/docs/en-US/developer/cli |
| Firewall & Security | https://zeabur.com/docs/en-US/server/firewall |

#### 13.3.12 替代方案評估：控制面遷移至 Cloudflare Workers (Free Plan)

既然我們已經決定放棄全內網架構，將 Control Plane 與 Data Plane 拆分並透過公網通訊，是否能將 `portal-api`, `gatekeeper`, `backoffice-api`, `orchestrator` 這 4 個後端服務遷移至 Cloudflare Workers (Free Plan) 以節省 Dedicated Server 的 $5/mo 成本？

**優點 (Pros):**
1. **極致的成本效益 (Free)**：Free Plan 提供每天 100,000 次免費請求，對於初期 MVP 或 PoC 階段完全免費。
2. **全球邊緣節點與基礎設施級高可用性 (Infrastructure HA)**：自動部署至 Cloudflare 全球邊緣網路，自帶 BGP Anycast 路由與 Load Balancing。即使單一資料中心斷線，流量也會自動切換，完全沒有單點故障 (SPOF) 風險。相比之下，Zeabur $5/mo 的 Dedicated Server 屬於單節點 K3s (Single-Node)，若底層 VPS 硬體或網路故障，整個控制面就會停機。
3. **內建基礎防護**：享有 Cloudflare 原生的 DDoS 防護、WAF 與 SSL/TLS 加密。
4. **零維護成本**：Serverless 架構，完全不需要管理 K3s、OS 更新或擔心 OOM (Out of Memory) 導致整台 Server 崩潰。

> **補充說明：Zeabur Dedicated Server (K3s) 的 HA 限制**
> 雖然 Zeabur 底層使用 K3s，可以設定多個 Replicas 達成「**應用程式級 HA (Process-level HA)**」（例如：一個 Node.js process 崩潰，K3s 會自動重啟或導流到另一個健康的 Pod），但這台 $5/mo 的 Dedicated Server 本質上是一台**單節點 (Single-Node)** 的實體/虛擬機。
> 
> 如果底層的 Hetzner VPS 發生硬體故障、Kernel Panic 或資料中心網路中斷，整個 K3s 叢集就會一起下線。這與 Cloudflare Workers 這種具備「**基礎設施級 HA (Datacenter-level HA)**」的全球分散式架構有著根本上的差異。若要用 Zeabur 達成真正的 HA，必須購買昂貴的 Multi-node Cluster 方案 ($136/mo)。

**缺點與致命限制 (Cons & Limits):**
根據 [Cloudflare Workers 官方限制](https://developers.cloudflare.com/workers/platform/limits/#account-plan-limits)，有幾個對現有架構具**破壞性 (Breaking)** 的限制：

1. **背景任務執行時間限制 (致命傷)**：
   - **限制**：HTTP 請求結束後，透過 `ctx.executionCtx.waitUntil()` 執行的背景任務**最多只能延長 30 秒**。
   - **影響**：`orchestrator` 在建立實例時，會先回傳 `202 Accepted`，然後在背景執行 `waitForReady` (輪詢 Zeabur 狀態) 與 `configPatch`。Zeabur 建立服務通常需要 30 秒以上，這會導致 Cloudflare Worker 在佈建完成前就被強制終止 (Killed)，造成佈建流程中斷。
2. **CPU 執行時間限制 (10ms / request)**：
   - **限制**：Free Plan 每個請求的 CPU 運算時間上限為 **10 毫秒 (10ms)**（等待 API 或 DB 的 I/O 時間不計入）。
   - **影響**：若 `gatekeeper` 或 `orchestrator` 需要處理複雜的 JSON 解析、加解密 (Token 驗證) 或大量邏輯運算，極易觸發 `Error 1102: Worker exceeded resource limits`。
3. **同時對外連線數限制 (6 connections / request)**：
   - **限制**：每個請求最多只能有 **6 個**同時等待回應的對外連線 (Simultaneous open connections)。
   - **影響**：`gatekeeper` 作為 Proxy，若同時收到大量 Telegram Webhook 並需要併發轉發給多個 OpenClaw 實例，或 `orchestrator` 需要併發呼叫多個 Zeabur/Supabase API，可能會遇到瓶頸。
4. **Node.js 執行環境相容性**：
   - **限制**：Cloudflare Workers 運行在 V8 Isolates，而非標準的 Node.js/Bun 環境。
   - **影響**：現有程式碼若使用了 Node.js 原生模組 (如 `fs`, `child_process`) 或特定的 npm 套件，可能無法在 Worker 中編譯或執行，需要大幅重構或尋找 Polyfill。

**結論與建議：**
- **強烈不建議在初期將 Orchestrator 與 Gatekeeper 遷移至 Cloudflare Workers**。特別是 `orchestrator` 的長時間背景佈建任務，會直接撞到 Worker 的 30 秒生命週期限制。
- **未來優化方向**：若真要享受 Cloudflare Workers 的免費與 HA 優勢，必須將架構改為**事件驅動 (Event-driven)** 或引入 **Queue (如 Cloudflare Queues 或 Upstash Kafka)**，讓佈建任務拆分為多個短生命週期的 Worker 執行。在架構未大幅重構前，維持使用 $5/mo 的 Zeabur Dedicated Server 是最穩定且開發成本最低的選擇。

### 13.4 Phase 4: 進階功能

| 功能 | 說明 |
|------|------|
| Spec 選擇 (vCPU/RAM) | UI 下拉選單，API 傳遞 `spec` |
| Dedicated Server 支援 | Zeabur BYOS API 整合 |
| 更多 Provider | `InfraProvider` union type 擴充 (`"tencent"` / `"hetzner"`) |
| Health Monitor 擴充 | Orchestrator health monitor 支援 Zeabur service status |
| Image Registry 策略 | ✅ 已推到 GHCR public: `ghcr.io/iclawagent/iclaw-openclaw` |

---

## 14. 風險與限制

### 14.1 已確認風險

| 風險 | 等級 | 緩解方式 | 狀態 |
|------|------|---------|------|
| **Shared Cluster 已淘汰**——不能依賴 Serverless 模式 | **關鍵** | 直接走 Dedicated Server 模式；需購買 VPS | ✅ 已在設計中處理 |
| Dedicated Server 無 auto-stop/start——VPS 7x24 運行 | **高** | 接受固定費用；wakeAndRetry 改為 restart 策略 | ✅ 已設計分支邏輯 |
| ~~Zeabur GraphQL API 文件不完整~~ | ~~中~~ | 已從 CLI 原始碼逆向取得完整 API 清單 | ✅ 已解決 |
| 公網路由安全性 (Gatekeeper → Zeabur 走公網) | **中** | TLS + `GATEWAY_TOKEN` + sidecar admin token header | ✅ 已確認可行 |
| 域名綁定非自動——需明確呼叫 `addDomain` API | **中** | 整合到 `ZeaburProvisioner.provision()` 流程中 | ✅ 已設計 |
| Zeabur Volume 資料可靠性未經長期驗證 | **中** | MVP 開啟 Zeabur 自動備份 (Developer Plan) | 待驗證 |
| Volume 啟用後無 zero-downtime restart | **中** | 接受短暫停機；重啟時先完全關閉再啟動 | 已知限制 |
| 多 Provider 使 health monitor 邏輯複雜化 | **低** | Phase 3 處理 | 延後 |
| Dedicated Server 上多會員共用 VPS 的資源隔離 | **中** | 初期限制實例數 ≤ `maxInstances`；各 service env 天然隔離 | ✅ 已設計 |
| `DeployTemplate` 回傳 Project 非 Service | **已解決** | 改用 `createPrebuiltService` 直接回傳 `Service._id` | ✅ 已修正 |
| `ExecuteCommand` 的 `output` 無分離 stderr | **低** | `ExecResult.stderr` 在 Zeabur 側設為空字串 | ✅ 已設計 |
| Image Registry 需同步推送 | **中** | CI/CD 同步推送到 `registry.fly.io` + `ghcr.io` | 待實作 |

### 14.2 Zeabur 已知限制

- **Shared Cluster 已不接受新專案** (being phased out)——所有新部署必須使用 Dedicated Server。
- Dedicated Server 需購買 VPS (最低 $2/mo Tencent Cloud)，非 pay-per-use 模式。
- 中國大陸 Tencent Cloud 機房需 ICP 域名備案。
- `ExecuteCommand` mutation 的 timeout 行為需實測確認（Spike PoC 驗證項目）。
- Dedicated Server 上無原生 Serverless 休眠機制——VPS 持續運行。
- Zeabur Developer Plan ($5/mo) 才有自動備份、優先支援等功能。
- Volume 啟用後服務**無法 zero-downtime restart**——重啟時有短暫停機。
- 域名**必須明確綁定** (`addDomain` mutation)，不會自動產生公網 URL。
- 從 Zeabur 購買的 Dedicated Server **不支援 SSH 連線**——只能透過 Zeabur Dashboard/API 管理。

### 14.3 已從 Zeabur CLI 原始碼確認的完整 API 能力

> 來源：[zeabur/cli/pkg/api/interface.go](https://github.com/zeabur/cli/blob/main/pkg/api/interface.go)

| API 類別 | 已確認方法 | iClawAgent 需要 |
|---------|-----------|---------------|
| Service | `createPrebuiltService`, `suspendService`, `restartService`, `redeployService`, `deleteService`, `executeCommand`, `updateServiceImage` | ✅ 全部需要 |
| Domain | `addDomain`, `listDomains`, `removeDomain`, `checkDomainAvailable` | ✅ `addDomain` 必需 |
| Query | `service.status()`, `service.domains()`, `service.dnsName`, `services(projectID)` | ✅ 狀態輪詢 + DNS |
| Variable | `listVariables`, `updateVariables` | ⚠️ 可能需要動態更新 env |
| Server | `listServers`, `rentServer`, `listDedicatedServerPlans` | ❌ MVP 不需要（手動購買） |
| Deployment | `getLatestDeployment`, `listDeployments` | ⚠️ 追蹤部署狀態可能需要 |

---

## 15. Spike PoC：手動驗證 Zeabur 端到端佈建

> **目的**：在寫任何程式碼之前，透過 `curl` 手動呼叫 Zeabur GraphQL API 完成一次完整的佈建流程，驗證所有 API 假設。

### 15.1 前置準備

```bash
# 1. 在 Zeabur Dashboard 建立 API Key
# https://zeabur.com/dashboard → Settings → API Keys → Create

export ZEABUR_TOKEN="your-api-key"
export ZEABUR_API="https://api.zeabur.com/graphql"

# 2. 購買一台 Hetzner Hillsboro Dedicated Server (CX23 4GB, ~$5/mo)
#    或使用已有的 Dedicated Server

# 3. 在該 Server 上建立一個 Project，記錄 projectId 和 environmentId
# 可從 Dashboard URL 取得：https://zeabur.com/projects/{projectId}/envs/{environmentId}

export PROJECT_ID="your-project-id"
export ENV_ID="your-environment-id"
```

### 15.2 驗證步驟

#### Step 1: 建立 Prebuilt Service

> ⚠️ `rawSchema` 已棄用，改用 `schema: ServiceSpecSchemaInput!` (structured input)

```bash
curl -s -X POST "$ZEABUR_API" \
  -H "Authorization: Bearer $ZEABUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "query": "mutation CreatePrebuiltService($projectId: ObjectID!, $schema: ServiceSpecSchemaInput!) { createPrebuiltService(projectID: $projectId, schema: $schema) { _id name } }",
    "variables": {
      "projectId": "'$PROJECT_ID'",
      "schema": {
        "id": "spike-test",
        "name": "spike-test",
        "source": { "image": "nginx:latest" },
        "ports": [{ "id": "web", "port": 80, "type": "HTTP" }],
        "volumes": [{ "id": "data", "dir": "/data" }],
        "env": [{ "key": "TEST_VAR", "default": "hello" }]
      }
    }
  }' | jq .

# 記錄回傳的 serviceId
export SERVICE_ID="returned-service-id"
```

#### Step 2: 綁定域名

```bash
curl -s -X POST "$ZEABUR_API" \
  -H "Authorization: Bearer $ZEABUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "query": "mutation AddDomain($serviceId: ObjectID!, $environmentId: ObjectID!, $isGenerated: Boolean!, $domain: String!) { addDomain(serviceID: $serviceId, environmentID: $environmentId, isGenerated: $isGenerated, domain: $domain) { domain } }",
    "variables": {
      "serviceId": "'$SERVICE_ID'",
      "environmentId": "'$ENV_ID'",
      "isGenerated": true,
      "domain": "your-domain-prefix"
    }
  }' | jq .
```

#### Step 3: 輪詢服務狀態

```bash
curl -s -X POST "$ZEABUR_API" \
  -H "Authorization: Bearer $ZEABUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "query": "query ServiceStatus($serviceId: ObjectID!, $environmentId: ObjectID!) { service(_id: $serviceId) { _id name status(environmentID: $environmentId) dnsName domains(environmentID: $environmentId) { domain } } }",
    "variables": {
      "serviceId": "'$SERVICE_ID'",
      "environmentId": "'$ENV_ID'"
    }
  }' | jq .

# 預期結果：status = "RUNNING"，domains 包含 "spike-test.example.zeabur.app"
```

#### Step 4: 執行遠端命令

```bash
curl -s -X POST "$ZEABUR_API" \
  -H "Authorization: Bearer $ZEABUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "query": "mutation ExecuteCommand($serviceId: ObjectID!, $environmentId: ObjectID!, $command: [String!]!) { executeCommand(serviceID: $serviceId, environmentID: $environmentId, command: $command) { exitCode output } }",
    "variables": {
      "serviceId": "'$SERVICE_ID'",
      "environmentId": "'$ENV_ID'",
      "command": ["echo", "hello from zeabur"]
    }
  }' | jq .

# 預期結果：exitCode = 0, output = "hello from zeabur\n"
```

#### Step 5: 暫停 / 重啟服務

```bash
# 暫停
curl -s -X POST "$ZEABUR_API" \
  -H "Authorization: Bearer $ZEABUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "query": "mutation SuspendService($serviceId: ObjectID!, $environmentId: ObjectID!) { suspendService(serviceID: $serviceId, environmentID: $environmentId) }",
    "variables": { "serviceId": "'$SERVICE_ID'", "environmentId": "'$ENV_ID'" }
  }' | jq .

# 查詢狀態 → 預期 "SUSPENDED"

# 重啟（恢復）
curl -s -X POST "$ZEABUR_API" \
  -H "Authorization: Bearer $ZEABUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "query": "mutation RestartService($serviceId: ObjectID!, $environmentId: ObjectID!) { restartService(serviceID: $serviceId, environmentID: $environmentId) }",
    "variables": { "serviceId": "'$SERVICE_ID'", "environmentId": "'$ENV_ID'" }
  }' | jq .

# 查詢狀態 → 預期回到 "RUNNING"
```

#### Step 6: 清理（刪除服務）

```bash
curl -s -X POST "$ZEABUR_API" \
  -H "Authorization: Bearer $ZEABUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "query": "mutation DeleteService($id: ObjectID!) { deleteService(_id: $id) }",
    "variables": { "id": "'$SERVICE_ID'" }
  }' | jq .
```

### 15.3 驗證檢查清單

> **Spike 驗證日期**：2026-04-10
> **測試環境**：Zeabur Dedicated Server (Tencent Cloud, 2 Core CPU, 4 GB Memory)
> **Project**：iClawAgent (`zeabur-id-0002`)

| # | 驗證項目 | 預期結果 | 實測結果 |
|---|---------|---------|---------|
| 1 | `createPrebuiltService` + `schema` (structured input) | 回傳 `{_id, name}` | ✅ PASS — `rawSchema` 已**棄用**，必須用 `schema: ServiceSpecSchemaInput!` |
| 2 | `addDomain` (isGenerated=true) 能自動產生 `*.zeabur.app` 域名 | 回傳 `{domain: "xxx.zeabur.app"}` | ✅ PASS — `spike-test.example.zeabur.app` |
| 3 | `service.status(environmentID)` 能查詢服務狀態 | `"RUNNING"` | ✅ PASS |
| 4 | `service.dnsName` 回傳內網 DNS 名稱 | `"xxx.zeabur.internal"` | ⚠️ 修正 — 回傳 service name (`"spike-test"`)，非 `.internal` 格式。內網引用為 `service-{serviceID}`（自動注入環境變數） |
| 5 | `executeCommand` 能遠端執行命令 | `{exitCode: 0, output: "..."}` | ✅ PASS — output 使用 `\r\n` 行尾 |
| 6 | `executeCommand` timeout 行為（長時間命令） | 測試 `sleep 30 && echo done` | ✅ PASS — **無短 timeout 限制**，API 同步等待命令完成（sleep 30 耗時 31s） |
| 7 | `suspendService` 能暫停服務 | 狀態變 `"SUSPENDED"` | ✅ PASS |
| 8 | `restartService` 能從 SUSPENDED 恢復 | 狀態回到 `"RUNNING"` | ✅ PASS — 恢復約 3-5 秒 |
| 9 | 公網 URL (`*.zeabur.app`) 實際可訪問 | HTTP 200 | ✅ PASS — nginx 預設頁面正常 |
| 10 | `deleteService` 能清理服務 (含 volume 和域名) | 成功刪除 | ⚠️ 修正 — **軟刪除**，服務變 `SUSPENDED` 狀態但仍在 `services` 列表中 |
| 11 | 用 OpenClaw image 替換 nginx 重測完整流程 | 端到端可用 | ✅ PASS — 已推到 GHCR public (`ghcr.io/iclawagent/iclaw-openclaw`)，Zeabur 成功拉取 + RUNNING + sidecar health OK |
| 12 | `rawSchema` env 格式 | 確認哪種有效 | ✅ PASS — `rawSchema` 已棄用。`schema` input env 為 array `[{key, default}]`，`required`/`expose`/`readonly` 欄位在 GraphQL schema 中不存在 |

### 15.4 Spike PoC 額外發現

#### 15.4.1 API 變更（設計文件需修正）

| 項目 | 原始設計 | 實測結果 | 影響 |
|------|---------|---------|------|
| `createPrebuiltService` 參數 | `rawSchema: String` (JSON) | **已棄用**。改用 `schema: ServiceSpecSchemaInput!` (structured input) | 需更新 §4, §11 的 provision 流程 |
| `env` 格式 | object map `{"KEY": {"default": "val"}}` | array `[{key: "KEY", default: "val"}]`，不支援 `required`/`expose`/`readonly` | Template YAML → GraphQL 轉換邏輯需調整 |
| `dnsName` 語意 | `{name}.zeabur.internal` | 回傳 service name (`"spike-test"`)，不是 FQDN | 設計中的 `internal_endpoint` 邏輯需修正 |
| 內網服務發現 | 透過 `dnsName` | Zeabur 自動注入 `{SERVICE_NAME}_HOST` 環境變數，值為 `service-{serviceID}` | 同 project 內跨服務通訊使用環境變數 |
| `deleteService` 行為 | 永久刪除 | **軟刪除** — 服務變 `SUSPENDED`，仍在 services 列表 | rollback / cleanup 邏輯需考慮此行為 |
| Project ID 格式 | `project-{hex}` | 純 hex ID (`zeabur-id-0002`)，加 `project-` 前綴會 `UNAUTHORIZED` | DB 存儲格式需統一 |

#### 15.4.2 新確認的 API 能力

| API | 驗證結果 |
|-----|---------|
| `updateServiceImage(serviceID, environmentID, tag)` | ✅ 可熱更新 image tag（nginx:stable → nginx:latest） |
| `updateEnvironmentVariable(environmentID, serviceID, data: Map!)` | ✅ 可批量更新環境變數，但**需 restart 才能生效** |
| `listVariables` (exposed: true) | ✅ 回傳 `[{key, value}]`，包含 Zeabur 自動產生的變數 |

#### 15.4.3 Zeabur 自動產生的環境變數

| 變數 | 範例值 | 說明 |
|------|-------|------|
| `PASSWORD` | `<REDACTED_PASSWORD>` | 自動產生的隨機密碼 |
| `{SERVICE_NAME}_HOST` | `service-zeabur-id-0003` | 指向同 project 中其他服務的內網主機名 |

#### 15.4.4 Image Registry 設定

| 項目 | 值 |
|------|------|
| GHCR 路徑 | `ghcr.io/iclawagent/iclaw-openclaw` |
| 可用 Tags | `oc.0324.sidecar.0404`, `latest` |
| Visibility | **Public**（匿名拉取，Zeabur 驗證通過） |
| 來源同步 | 從 `registry.fly.io/iclaw-openclaw` 用 `crane copy` 推送 |

> **Spike 完成結論**：12 項全部 PASS。設計文件已轉為 `Ready for Implementation` 狀態，可按 §13 Phase 1 MVP 開始開發。

---

## 參考資料

### Zeabur 官方文件
- [Zeabur Public API (GraphQL)](https://studio.apollographql.com/public/zeabur/variant/main/explorer)
- [Zeabur Public API 文件](https://zeabur.com/docs/en-US/developer/public-api)
- [Zeabur Template YAML Schema](https://schema.zeabur.app/template.json)
- [Zeabur Prebuilt Service Spec Schema](https://schema.zeabur.app/prebuilt.json)
- [Zeabur Private Networking](https://zeabur.com/docs/en-US/deploy/private-networking)
- [Zeabur Public Networking / Domain Binding](https://zeabur.com/docs/en-US/networking/public)
- [Zeabur Volumes](https://zeabur.com/docs/en-US/data-management/volumes)
- [Zeabur Pricing](https://zeabur.com/pricing)
- [Zeabur Dedicated Server](https://zeabur.com/docs/en-US/dedicated-server)
- [Zeabur Purchase a Server](https://zeabur.com/docs/en-US/dedicated-server/purchase)
- [Zeabur Platform Overview](https://zeabur.com/docs/en-US/get-started/platform-overview) — Shared Cluster 淘汰公告
- [Zeabur Hetzner Provider](https://zeabur.com/providers/hetzner)
- [Zeabur Tencent Cloud Provider](https://zeabur.com/providers/tencent-cloud)

### Zeabur CLI 原始碼（API 逆向驗證來源）
- [CLI API Interface](https://github.com/zeabur/cli/blob/main/pkg/api/interface.go) — 完整 API 能力清單
- [CLI Service API](https://github.com/zeabur/cli/blob/main/pkg/api/service.go) — mutation 簽名
- [CLI Domain API](https://github.com/zeabur/cli/blob/main/pkg/api/domain.go) — 域名管理 mutation
- [CLI Template API](https://github.com/zeabur/cli/blob/main/pkg/api/template.go) — DeployTemplate mutation
- [CLI Service Model](https://github.com/zeabur/cli/blob/main/pkg/model/service.go) — ServiceDetail.Status 定義

### Fly.io
- [Fly.io Machines API](https://fly.io/docs/machines/api/)
- [Fly.io Pricing](https://fly.io/docs/about/pricing/)

