# iClawAgent 後端服務全遷移分析：Fly.io → Zeabur

> 日期：2026-04-04  
> 方向：**方案 A — 全遷 Zeabur**（控制面 + OpenClaw 資料面皆遷移至 Zeabur dedicated server）  
> 範圍：所有後端服務（portal-api、gatekeeper、backoffice-api、orchestrator、per-member iclaw-openclaw），不含 portal-web / backoffice-web（Cloudflare Pages）  
> 資料來源：Zeabur 官方文件（Context7）、Fly.io 官方文件（Context7）、Zeabur CLI GitHub、本專案現有架構文件

---

## 1. 現有 Fly.io 架構摘要

### 1.1 控制面（Control Plane）— 4 個 Fly Apps

| App | Port | 對外 | VM 規格 | 月成本 (iad) |
|-----|------|------|---------|-------------|
| `iclaw-portal-api` | 8080 | 公開 HTTPS (`api.iclawagent.com`) | shared-cpu-1x / 512MB | ~$3.19 |
| `iclaw-gatekeeper` | 8082 | 公開 HTTPS (`gk.iclawagent.com`) | shared-cpu-1x / 512MB | ~$3.19 |
| `iclaw-backoffice-api` | 8083 | 公開 HTTPS (`bo-api.iclawagent.com`) | shared-cpu-1x / 512MB | ~$3.19 |
| `iclaw-orchestrator` | 8081 | 僅內部 6PN | shared-cpu-1x / 512MB | ~$3.19 |
| **控制面小計** | | | | **~$12.76/mo** |

> 定價依據：Fly.io iad 區域 shared-cpu-1x / 512MB = $3.19/mo（持續運行）

### 1.2 資料面（Data Plane）— per-member OpenClaw Machines

- 每位會員由 Orchestrator 透過 **Fly Machines REST API** (`api.machines.dev/v1`) 動態建立一台 Machine
- Composite image（`Dockerfile.openclaw-sidecar`）：OpenClaw + Sidecar 兩個 process 在同一容器內
- 每台 Machine：**shared-cpu-1x / 2GB**（`OPENCLAW_DEFAULTS.guestCpus=1, guestMemoryMb=2048`）
- 每台 Machine 附帶 **1GB encrypted volume**（掛載在 `/data`）
- 內部定址：`{machineId}.vm.iclaw-openclaw.internal`
- 支援 auto_stop / auto_start（suspend 模式）

**單台 OpenClaw Machine 月成本 (iad, 持續運行)：**

| 項目 | 費用 |
|------|------|
| shared-cpu-1x / 2GB compute | $10.70/mo |
| 1GB volume | $0.15/mo |
| **小計** | **$10.85/mo** |

> 若啟用 auto_stop，stopped 狀態僅收 rootfs 費用（~$0.15/GB-mo），大幅降低閒置成本。

### 1.3 關鍵程式碼耦合點

| 檔案 | 耦合內容 |
|------|----------|
| `shared/src/config.ts` | `FLY_MACHINES_API_BASE`、`INTERNAL_HOSTS`、`buildInternalEndpoint()`、`buildSidecarUrl()`、`buildGatewayWsUrl()`、`getFlyApiHeaders()` |
| `orchestrator/src/clients/fly-machines.ts` | Fly Machines API 呼叫：`create`、`get`、`update`、`start`、`stop`、`destroy`、`exec`、`waitForState` |
| `orchestrator/src/clients/fly-volumes.ts` | Fly Volumes API 呼叫：`create`、`destroy` |
| `orchestrator/src/services/provision.ts` | 完整 provisioning 流程：建 volume → 建 machine → wait → exec onboarding |
| `orchestrator/src/services/lifecycle.ts` | start / stop / destroy / upgrade 流程 |

### 1.4 內部網路模型

- **Fly 6PN**（WireGuard-based private networking）
- 控制面服務間：`iclaw-orchestrator.internal:8081`、`iclaw-portal-api.internal:8080` 等
- 控制面 → 資料面：`{machineId}.vm.iclaw-openclaw.internal:{port}`
- 所有 6PN 通訊僅限同一 Fly organization 內

---

## 2. Zeabur 平台能力完整對照

### 2.1 API 能力對比表

| 操作 | Fly.io | Zeabur | 對等性 |
|------|--------|--------|--------|
| **建立 container** | `POST /v1/apps/{app}/machines`（指定 image、guest、mounts、services） | GraphQL `DeployTemplate` mutation / CLI `deploy --create --name` / Dashboard "Docker Image" | 可行 — Zeabur 可從 Docker image 建立 service |
| **刪除 container** | `DELETE /v1/apps/{app}/machines/{id}` | GraphQL `deleteService(_id)` / CLI `service delete --id` | 可行 — 已知 bug：SUSPENDED 狀態 service 刪除回傳 500（[Issue #205](https://github.com/zeabur/cli/issues/205)） |
| **暫停** | `POST .../machines/{id}/stop` | CLI `service suspend --name`（對應 GraphQL mutation） | 可行 |
| **重啟** | `POST .../machines/{id}/start` | CLI `service restart --name` | 可行 — 無獨立 `start`，以 `restart` 替代 |
| **容器內 exec** | `POST .../machines/{id}/exec` | GraphQL `ExecuteCommand` mutation（`serviceID`, `environmentID`, `command[]`） | 可行 |
| **Volume 建立** | `POST /v1/apps/{app}/volumes`（獨立 API，指定 size、region、encrypted） | Template YAML `volumes: [{id, dir}]`（隨 service 建立） | 部分對等 — 無法獨立管理 volume，隨 service 生命週期綁定 |
| **Volume 銷毀** | `DELETE /v1/apps/{app}/volumes/{id}` | 隨 service 刪除自動移除 | 自動 — 無需額外 API |
| **Private networking** | 6PN `.internal` DNS（per-machine：`{machineId}.vm.{app}.internal`） | `<service-name>.zeabur.internal`（per-service，同 project 內） | 可行 — 命名規則不同（service name vs machine ID） |
| **環境變數** | `fly secrets set` / machine config env | CLI `variable create -k KEY=VALUE` / template YAML env | 可行 |
| **狀態輪詢** | `GET .../machines/{id}` → poll `state` field | 無直接等價 — 需 poll health endpoint 或 deployment logs | 需自行實作 |
| **Resource 配置** | `guest: {cpu_kind, cpus, memory_mb}` per machine | 無 per-service resource limit — 所有 service 共享 dedicated server 資源 | 不對等 — 無資源隔離 |
| **Image 更新** | `POST .../machines/{id}`（update config.image） | 重新 deploy service（CLI `deploy` 或 GraphQL） | 可行 — 流程不同 |
| **檔案上傳/下載** | 無內建（透過 exec + sidecar） | REST API `POST/GET /projects/{id}/services/{id}/files` | Zeabur 更方便 |
| **WebSocket terminal** | 無內建 | `wss://api.zeabur.com/exec/` | Zeabur 更方便 |
| **Logs** | `fly logs` | GraphQL `runtimeLogs` query / `runtimeLogReceived` subscription | 可行 |

### 2.2 Zeabur 重大政策變動

**自 2026/3/15 起，Zeabur 停止在共享叢集（Shared Cluster）建立新 project。**

- 所有新 project 必須使用 **Dedicated Server**
- 既有共享叢集 service 不受影響，可持續運行
- Zeabur 定位轉型：從 infrastructure provider 轉為 **AI DevOps Engineer 抽象層**，使用者自行選擇底層 server provider

來源：[Zeabur Changelog: phasing-out-shared-cluster](https://zeabur.com/changelogs/phasing-out-shared-cluster)

### 2.3 Zeabur Dedicated Server 規格與定價

> 來源：[Zeabur Pricing Page](https://zeabur.com/pricing)（2026-04 查詢）

**北美 Virginia 區域可用方案（與 Fly.io iad 對齊）：**

| Provider | 城市 | vCPU | Memory | SSD | 流量 | 月租 |
|----------|------|------|--------|-----|------|------|
| Hetzner | Ashburn | 2 | 2 GB | 40 GB | 1.0 TB | **$5/mo** |
| AWS | Virginia | 2 | 2 GB | 60 GB | 3.0 TB | **$12/mo** |
| DigitalOcean | New York | 1 | 2 GB | 50 GB | 2.0 TB | **$12/mo** |
| GCP | New York | 2 | 2 GB | 40 GB | 0.1 TB | **$15/mo** |

**較大規格（跨 provider 參考）：**

| Provider | vCPU | Memory | SSD | 月租 (估) |
|----------|------|--------|-----|-----------|
| Hetzner | 4 | 8 GB | 80 GB | ~$10–15/mo |
| Hetzner | 8 | 16 GB | 160 GB | ~$20–30/mo |
| AWS | 4 | 8 GB | 120 GB | ~$25–35/mo |

> 具體定價需從 Zeabur Dashboard 查詢篩選，以上為 Hetzner 官方定價推估。

**Zeabur 平台訂閱方案：**

| Plan | 月費 | 功能 |
|------|------|------|
| Free | $0 | Dashboard、基本監控、最多 1 server |
| Developer | **$5/mo** | 進階監控、自動備份、AI Agent、unlimited servers |
| Team | **$80/mo** | 團隊協作、優先建置、專屬支援 |

---

## 3. 方案 A 全遷架構設計

### 3.1 目標架構

```
┌─────────────────────────────────────────────────────────┐
│  Zeabur Dedicated Server (Hetzner / Virginia)            │
│                                                          │
│  ┌──────────────┐  ┌──────────────┐  ┌───────────────┐  │
│  │ portal-api   │  │ gatekeeper   │  │ backoffice-api│  │
│  │ :8080        │  │ :8082        │  │ :8083         │  │
│  └──────┬───────┘  └──────┬───────┘  └───────┬───────┘  │
│         │                 │                   │          │
│         └────────┬────────┘                   │          │
│                  ▼                            │          │
│         ┌──────────────┐                      │          │
│         │ orchestrator │◄─────────────────────┘          │
│         │ :8081        │                                 │
│         └──────┬───────┘                                 │
│                │ Zeabur GraphQL API                      │
│                ▼                                         │
│  ┌─────────────────────────────────────────────────┐     │
│  │ Per-member OpenClaw services (動態建立)          │     │
│  │                                                  │     │
│  │  ┌──────────┐  ┌──────────┐  ┌──────────┐      │     │
│  │  │oc-m001   │  │oc-m002   │  │oc-m003   │ ...  │     │
│  │  │:8080     │  │:8080     │  │:8080     │      │     │
│  │  │:18789    │  │:18789    │  │:18789    │      │     │
│  │  │/data vol │  │/data vol │  │/data vol │      │     │
│  │  └──────────┘  └──────────┘  └──────────┘      │     │
│  └─────────────────────────────────────────────────┘     │
│                                                          │
│  Private networking: <service>.zeabur.internal            │
└─────────────────────────────────────────────────────────┘
              │                           │
              ▼                           ▼
    ┌──────────────┐           ┌──────────────┐
    │ Supabase     │           │ Upstash Redis│
    │ (external)   │           │ (external)   │
    └──────────────┘           └──────────────┘
```

### 3.2 控制面遷移

4 個控制面服務遷移至 Zeabur dedicated server 上的 4 個獨立 service：

| 現有 Fly App | Zeabur Service Name | 部署方式 | 對外 |
|-------------|--------------------|---------|----|
| `iclaw-portal-api` | `portal-api` | Docker image（現有 Dockerfile） | 公開 HTTP → custom domain `api.iclawagent.com` |
| `iclaw-gatekeeper` | `gatekeeper` | Docker image | 公開 HTTP → custom domain `gk.iclawagent.com` |
| `iclaw-backoffice-api` | `backoffice-api` | Docker image | 公開 HTTP → custom domain `bo-api.iclawagent.com` |
| `iclaw-orchestrator` | `orchestrator` | Docker image | 無公開 domain（僅 private networking） |

**內部通訊改動：**
- `iclaw-orchestrator.internal:8081` → `orchestrator.zeabur.internal:8081`
- `iclaw-portal-api.internal:8080` → `portal-api.zeabur.internal:8080`
- Zeabur private networking 限定**同一 project** 內的 service

### 3.3 資料面遷移 — OpenClaw per-member service

#### 3.3.1 Orchestrator 改造：ZeaburProvider

建立 `ZeaburProvider`（或 `ZeaburServiceClient`）替代 `FlyMachinesClient` + `FlyVolumesClient`，透過 Zeabur GraphQL API 管理 per-member service。

**核心 API 對應：**

| FlyMachinesClient 方法 | ZeaburProvider 對應 |
|-----------------------|-------------------|
| `create(config)` | `deployTemplate(rawSpecYaml, projectId)` — 動態產生 YAML |
| `get(machineId)` | poll service health endpoint（無直接等價） |
| `start(machineId)` | `service restart --name` 或對應 GraphQL mutation |
| `stop(machineId)` | `service suspend --name` 或對應 GraphQL mutation |
| `destroy(machineId, force)` | `deleteService(_id)` GraphQL mutation |
| `exec(machineId, cmd)` | `ExecuteCommand` GraphQL mutation |
| `update(machineId, config)` | 重新 deploy service 或更新 image |
| `waitForState(id, state)` | 自行實作：poll health endpoint + timeout |

**FlyVolumesClient 方法不再需要**：Volume 在 template YAML 中宣告，隨 service 自動建立/銷毀。

#### 3.3.2 動態產生 Template YAML

Orchestrator 為每個 member 動態產生 Zeabur template YAML：

```yaml
apiVersion: zeabur.com/v1
kind: Template
metadata:
  name: oc-{memberId-prefix}
spec:
  services:
    - name: oc-{memberId-prefix}
      template: PREBUILT
      spec:
        source:
          image: ghcr.io/iclawagent/openclaw-sidecar:2026.3.24
        ports:
          - id: sidecar
            port: 8080
            type: TCP
          - id: gateway
            port: 18789
            type: TCP
          - id: webhook
            port: 8787
            type: TCP
        volumes:
          - id: ocdata
            dir: /data
        env:
          MEMBER_ID:
            default: "{memberId}"
          OPENCLAW_LLM_BASE_URL:
            default: "http://localhost:8080/v1"
          ADMIN_TOKEN:
            default: "{generatedToken}"
          UPSTASH_REDIS_REST_URL:
            default: "{redisUrl}"
          UPSTASH_REDIS_REST_TOKEN:
            default: "{redisToken}"
```

然後呼叫：

```graphql
mutation DeployTemplate($rawSpecYaml: String, $projectId: ObjectID) {
  deployTemplate(rawSpecYaml: $rawSpecYaml, projectID: $projectId) {
    _id
  }
}
```

#### 3.3.3 內部定址改動

| 現有 | 遷移後 |
|------|--------|
| `{machineId}.vm.iclaw-openclaw.internal:8080` | `oc-{memberId-prefix}.zeabur.internal:8080` |
| `buildInternalEndpoint(machineId, appName)` | `buildInternalEndpoint(serviceName)` |
| `buildSidecarUrl(machineId)` | `http://oc-{prefix}.zeabur.internal:8080` |
| `buildGatewayWsUrl(machineId)` | `ws://oc-{prefix}.zeabur.internal:18789` |
| `buildWebhookUrl(machineId)` | `http://oc-{prefix}.zeabur.internal:8787` |

**重要**：Zeabur private networking 的 hostname 在 service 建立時固定，**更名 service 不會改變 hostname**。

#### 3.3.4 Provisioning 流程對照

| 步驟 | Fly.io 現行 | Zeabur 遷移後 |
|------|------------|--------------|
| 1 | `FlyVolumesClient.create()` — 建 1GB encrypted volume | （不需要，volume 在 template 中宣告） |
| 2 | `FlyMachinesClient.create()` — 建 machine + mount volume | `DeployTemplate` mutation — 建 service + volume |
| 3 | `waitForState("started")` — poll machine state | 自行 poll `oc-{prefix}.zeabur.internal:8080/health` |
| 4 | `FlyMachinesClient.exec()` — fix permissions | `ExecuteCommand` mutation — 同樣指令 |
| 5 | `FlyMachinesClient.exec()` — openclaw onboard | `ExecuteCommand` mutation — 同樣指令 |
| 6 | Sidecar HTTP calls via 6PN | Sidecar HTTP calls via `<service>.zeabur.internal` |
| 7 | 儲存 `fly_machine_id` + `internal_endpoint` 到 Supabase | 儲存 `zeabur_service_id` + `service_name` 到 Supabase |

#### 3.3.5 Lifecycle 操作對照

| 操作 | Fly.io | Zeabur |
|------|--------|--------|
| **Start** | `machines.start(id)` → `waitForState("started")` | `service restart --name` → poll health |
| **Stop** | `machines.stop(id)` | `service suspend --name` |
| **Destroy** | `machines.stop()` → sleep 3s → `machines.destroy(id, force)` → `volumes.destroy(volId)` | `deleteService(_id)` mutation（volume 自動清除） |
| **Upgrade** | `machines.get(id)` → merge image → `machines.update(id, config)` → `waitForState` | 更新 service image（CLI deploy 或 API）→ 自動重新部署 |

#### 3.3.6 Image Registry 變更

| 項目 | 現行 | 遷移後 |
|------|------|--------|
| Registry | `registry.fly.io/iclaw-openclaw` | Docker Hub / GHCR（e.g. `ghcr.io/iclawagent/openclaw-sidecar`） |
| Push 方式 | `fly deploy --config fly.openclaw-sidecar.toml --remote-only` | `docker build` + `docker push` 到 GHCR |
| Orchestrator 引用 | `OPENCLAW_IMAGE_REF` env var | 同樣透過 env var，但指向 GHCR image |

---

## 4. iclaw-openclaw 架構差異

### 4.1 選項比較

| | 維持 Composite Image | 分離為兩個 Service |
|--|--------------------|--------------------|
| **容器數** | 1 個 service（OpenClaw + Sidecar 兩 process） | 2 個 service（各自獨立容器） |
| **Sidecar LLM proxy** | `http://localhost:8080/v1`（本機通訊） | `http://sidecar-{id}.zeabur.internal:8080/v1`（跨 service） |
| **Volume 共享** | 單一 volume `/data` | 需確認 Zeabur 是否支援兩個 service 掛同一 volume（文件未明確） |
| **Health check** | 只能監控一個 service 健康 | 各自獨立監控 |
| **資源占用** | 一個 service 的 overhead | 兩倍 service overhead |
| **建議** | **推薦** — 最少改動 | 不推薦 — 增加複雜度且 volume 共享不確定 |

### 4.2 推薦方案：維持 Composite Image

- 繼續使用 `Dockerfile.openclaw-sidecar` 建構 composite image
- Image push 到 GHCR 而非 Fly Registry
- Zeabur 以 PREBUILT Docker image 方式部署
- `OPENCLAW_LLM_BASE_URL` 維持 `http://localhost:8080/v1`（不需改動）
- Sidecar 的 catch-all reverse proxy（IPv6→IPv4）在 Zeabur 環境中可能不需要（Zeabur 使用 IPv4）

---

## 5. iclawagent-deployment 目錄規劃

### 5.1 方案一：集中式 `iclawagent-deployment/` 目錄

```
iclawagent-deployment/
├── README.md
├── Makefile                              # make deploy-zeabur / make deploy-flyio
├── scripts/
│   ├── deploy-zeabur.sh                  # zeabur CLI deploy wrapper
│   ├── deploy-flyio.sh                   # flyctl deploy wrapper
│   └── build-push-image.sh              # 建構 + push composite image 到 GHCR
├── platforms/
│   ├── flyio/
│   │   ├── gatekeeper.fly.toml
│   │   ├── orchestrator.fly.toml
│   │   ├── portal-api.fly.toml
│   │   ├── backoffice-api.fly.toml
│   │   └── openclaw-sidecar.fly.toml
│   └── zeabur/
│       ├── control-plane-template.yaml   # 4 個控制面 service 的 Zeabur template
│       ├── openclaw-member-template.yaml # per-member service 的 template 範本
│       ├── zbpack.portal-api.json
│       ├── zbpack.gatekeeper.json
│       ├── zbpack.orchestrator.json
│       └── zbpack.backoffice-api.json
├── docker/
│   ├── Dockerfile.gatekeeper             # symlink 或複製自 packages/
│   ├── Dockerfile.orchestrator
│   ├── Dockerfile.portal-api
│   ├── Dockerfile.backoffice-api
│   └── Dockerfile.openclaw-sidecar
├── .env.example
└── ci/
    ├── deploy-flyio.yml                  # GitHub Actions reusable workflow
    └── deploy-zeabur.yml
```

**優點：** 單一源頭管理、一鍵切換平台、CI/CD 統一入口  
**缺點：** 需從 `packages/*/fly.toml` 搬移，初始設定工作量大

### 5.2 方案二：原地擴展

在現有 `packages/*/` 下新增 Zeabur 配置：

```
packages/gatekeeper/
├── fly.toml                    # 保留
├── zbpack.json                # 新增
├── Dockerfile                 # 保留（共用）
└── ...

packages/orchestrator/
├── fly.toml
├── zbpack.json
└── ...
```

CI workflow 新增 Zeabur 部署 job，根據 `workflow_dispatch` 輸入選擇平台。

**優點：** 不打破現有結構、改動最小  
**缺點：** 平台配置散落各 package，無統一切換機制

### 5.3 建議

初期建議**方案二（原地擴展）**，降低遷移初始成本。等穩定後再評估是否集中至 `iclawagent-deployment/`。

### 5.4 CI/CD 整合

現有 `.github/workflows/ci.yml` 需擴展：

1. **新增 Zeabur deploy job** — 使用 `zeabur CLI` 非互動模式：
   ```bash
   ZEABUR_TOKEN=${{ secrets.ZEABUR_TOKEN }}
   npx zeabur deploy --service-id <id> --environment-id <env-id> -i=false
   ```
2. **workflow_dispatch 新增平台選擇** — `deploy_target: flyio | zeabur`
3. **Composite image build** — 從 `fly deploy --remote-only` 改為 `docker build` + `docker push ghcr.io/...`
4. **Smoke test** — 更新 URL 為 Zeabur domain

---

## 6. 會員規模情境分析（100 / 500 / 1000 人）

### 6.1 計算假設

| 假設 | 數值 | 說明 |
|------|------|------|
| 同時在線率 | 10% | 100 人中約 10 人同時使用 OpenClaw |
| OpenClaw 閒置模式 (Fly.io) | auto_stop = suspend | stopped Machine 僅收 rootfs |
| OpenClaw 閒置模式 (Zeabur) | service suspend | suspended service 不收費（依官方說明） |
| 每 member OpenClaw 資源需求 | 1 vCPU + 2GB RAM（活動中） | 與現行 `OPENCLAW_DEFAULTS` 一致 |
| 控制面固定成本 | 已含在各平台估算中 | |
| Fly.io 區域 | iad (Ashburn, Virginia) | |
| Zeabur provider | Hetzner (Ashburn) | 最低成本選項 |
| Volume | 1GB per member | |

### 6.2 Fly.io 成本公式

- **控制面**：4 × shared-cpu-1x/512MB = **$12.76/mo**（持續運行）
- **活動中 OpenClaw Machine**：shared-cpu-1x/2GB = $10.70/mo
- **Stopped OpenClaw Machine**：rootfs ~$0.15/mo（假設 ~1GB image）
- **Volume**：$0.15/GB-mo（無論 machine 是否運行）
- **活動中成本/台**：$10.70 + $0.15 = **$10.85/mo**
- **閒置成本/台**：$0.15 + $0.15 = **$0.30/mo**

### 6.3 Zeabur 成本公式

- **平台費**：Developer Plan = **$5/mo**
- **Dedicated server**：Hetzner Ashburn 2vCPU/2GB = **$5/mo per server**
- **Server 容量估算**：每台 server 2GB RAM，每個活動中 OpenClaw 約需 2GB，所以：
  - **1 台 server 只能跑 1 個活動中 OpenClaw**（加上控制面 4 service 更不可能共存）
  - 控制面需要獨立 server（4 service 共用 2GB 可行但偏緊）

**重要限制**：Zeabur dedicated server 上所有 service 共享資源，**無法為單一 service 分配固定 CPU/Memory**。每台 2GB server 實際可承載的 OpenClaw instance 數受限於 RAM。

### 6.4 情境分析

#### 6.4.1 情境 A：100 位會員

**Fly.io：**

| 項目 | 計算 | 費用 |
|------|------|------|
| 控制面 (4 service) | 固定 | $12.76/mo |
| 活動中 OpenClaw (10% = 10 台) | 10 × $10.85 | $108.50/mo |
| 閒置 OpenClaw (90 台) | 90 × $0.30 | $27.00/mo |
| **Fly.io 月總計** | | **$148.26/mo** |

**Zeabur：**

| 項目 | 計算 | 費用 |
|------|------|------|
| Developer Plan | 固定 | $5.00/mo |
| 控制面 server (1 台 Hetzner 2v/2G) | 1 × $5 | $5.00/mo |
| OpenClaw servers | 需承載 10 台同時活動 | 見下方分析 |

Zeabur dedicated server 資源分配問題：
- 每台 Hetzner 2vCPU/2GB server = $5/mo
- 每台只能承載 ~1 個 2GB 的 OpenClaw（RAM 瓶頸）
- 若選 4vCPU/8GB server (~$10-15/mo)，約可承載 3-4 個活動中 OpenClaw
- **10 台活動中 OpenClaw 需要 ~3 台 4v/8G server 或 ~10 台 2v/2G server**

| 方案 | Server 配置 | 月成本 |
|------|------------|--------|
| 小 server | 10 × Hetzner 2v/2G ($5) | $50/mo |
| 中 server | 3 × Hetzner 4v/8G (~$12) | $36/mo |
| 大 server | 2 × Hetzner 8v/16G (~$25) | $50/mo |

取中間方案（3 台 4v/8G）：

| 項目 | 費用 |
|------|------|
| Developer Plan | $5.00/mo |
| 控制面 server (1 × 2v/2G) | $5.00/mo |
| OpenClaw servers (3 × 4v/8G) | $36.00/mo |
| **Zeabur 月總計** | **$46.00/mo** |

> Zeabur suspended service 不收費，故 90 台閒置 OpenClaw 成本 ≈ $0（volume 費用含在 server SSD 中）

#### 6.4.2 情境 B：500 位會員

**Fly.io：**

| 項目 | 計算 | 費用 |
|------|------|------|
| 控制面 | 固定 | $12.76/mo |
| 活動中 OpenClaw (50 台) | 50 × $10.85 | $542.50/mo |
| 閒置 OpenClaw (450 台) | 450 × $0.30 | $135.00/mo |
| **Fly.io 月總計** | | **$690.26/mo** |

**Zeabur：**

50 台同時活動中 OpenClaw 需要大量 server 資源。

| 方案 | Server 配置 | 月成本 |
|------|------------|--------|
| 中 server | 13 × Hetzner 4v/8G (~$12) | $156/mo |
| 大 server | 7 × Hetzner 8v/16G (~$25) | $175/mo |

取中間方案：

| 項目 | 費用 |
|------|------|
| Developer Plan | $5.00/mo |
| 控制面 server (1 × 2v/2G) | $5.00/mo |
| OpenClaw servers (13 × 4v/8G) | $156.00/mo |
| **Zeabur 月總計** | **$166.00/mo** |

#### 6.4.3 情境 C：1000 位會員

**Fly.io：**

| 項目 | 計算 | 費用 |
|------|------|------|
| 控制面 | 固定 | $12.76/mo |
| 活動中 OpenClaw (100 台) | 100 × $10.85 | $1,085.00/mo |
| 閒置 OpenClaw (900 台) | 900 × $0.30 | $270.00/mo |
| **Fly.io 月總計** | | **$1,367.76/mo** |

**Zeabur：**

100 台同時活動中 OpenClaw：

| 方案 | Server 配置 | 月成本 |
|------|------------|--------|
| 中 server | 25 × Hetzner 4v/8G (~$12) | $300/mo |
| 大 server | 13 × Hetzner 8v/16G (~$25) | $325/mo |

| 項目 | 費用 |
|------|------|
| Developer Plan | $5.00/mo |
| 控制面 server (1 × 4v/8G) | $12.00/mo |
| OpenClaw servers (25 × 4v/8G) | $300.00/mo |
| **Zeabur 月總計** | **$317.00/mo** |

### 6.5 三情境總覽對比表

| | 100 人 | 500 人 | 1000 人 |
|--|--------|--------|---------|
| **Fly.io 月成本** | $148.26 | $690.26 | $1,367.76 |
| **Zeabur 月成本** | $46.00 | $166.00 | $317.00 |
| **Zeabur 節省** | $102.26 (69%) | $524.26 (76%) | $1,050.76 (77%) |
| **Zeabur server 台數** | 4 台 | 14 台 | 26 台 |
| **架構複雜度** | 低 | 中 | 高 |
| **管理複雜度** | 低 — 少量 server | 中 — 多 server 分配 | 高 — 大量 server + service 管理 |

**關鍵觀察：**

1. **成本差距隨規模放大** — Zeabur 的固定 server 租金顯著低於 Fly.io 的 per-second billing（尤其是閒置 Machine 的 rootfs + volume 費用）
2. **Zeabur 閒置成本幾乎為零** — suspended service 不計費、volume 含在 server SSD 中
3. **Fly.io 閒置成本不可忽視** — 900 台 stopped machine 每月仍需 $270（rootfs + volume）
4. **Zeabur 管理複雜度隨規模增加** — 需管理多台 server、分配 service 到哪台 server、跨 server networking

---

## 7. 全服務成本對比

### 7.1 控制面成本

| 平台 | 配置 | 月成本 |
|------|------|--------|
| Fly.io | 4 × shared-cpu-1x/512MB (iad) | $12.76 |
| Zeabur | 1 × Hetzner 2v/2G (Ashburn) + Dev Plan | $10.00 |
| **差額** | | **Zeabur 便宜 $2.76** |

### 7.2 單台 OpenClaw 資料面成本（持續運行 30 天）

| 平台 | 配置 | 月成本 |
|------|------|--------|
| Fly.io | shared-cpu-1x/2GB + 1GB volume (iad) | $10.85 |
| Zeabur | 需分攤 server 成本：1 台 Hetzner 2v/2G 跑 1 個 OpenClaw | $5.00 |
| **差額** | | **Zeabur 便宜 $5.85** |

### 7.3 成本模型差異

| 特性 | Fly.io | Zeabur |
|------|--------|--------|
| 計費模型 | **Per-second**（用多少付多少） | **Fixed monthly**（整台 server 包月） |
| 閒置成本 | 有（rootfs + volume） | 無（server 費用已付，suspended 不額外收費） |
| 規模折扣 | Machine reservation blocks（預付 40% off） | 多台 server 無折扣（但 Hetzner 本身便宜） |
| 資源浪費 | 極少（精確分配） | 可能有（server 資源未填滿時浪費） |
| 可預測性 | 變動（依使用量） | 固定（server 月租 + plan 月費） |

---

## 8. 關鍵差距與風險

### 8.1 技術差距

| 差距 | 影響 | 緩解方案 |
|------|------|----------|
| **啟動速度**：Fly Machine ~5s vs Zeabur template deploy ~30s | Provisioning UX 變慢 | 前端顯示進度、預先建立 warm pool |
| **無 `waitForState` 等價** | 無法精確知道 service 何時 ready | 自行 poll health endpoint + exponential backoff |
| **無 per-service 資源限制** | 單一 OpenClaw 可能吃掉整台 server 記憶體 | 在 OpenClaw/Sidecar 內設定記憶體上限（Node/Bun flags） |
| **`deleteService` SUSPENDED bug** | 無法刪除 suspended 狀態 service | 先 restart 再 delete，或透過 Dashboard 手動刪除 |
| **Private networking 僅限同 project** | 跨 project 的 service 無法互相存取 | 所有 service 必須在同一 Zeabur project |
| **跨 server private networking** | 不同 server 上的 service 能否互通待驗證 | 需實測 — 若不行則同 server 服務需同組部署 |
| **單 project service 數量上限** | Zeabur 未明確記載上限 | 需向 Zeabur 官方確認（1000+ service 的場景） |

### 8.2 架構風險

| 風險 | 等級 | 說明 |
|------|------|------|
| Zeabur API 穩定性 | 中 | Zeabur 仍在快速迭代，API 可能有 breaking changes |
| Server 容量規劃 | 中 | 需要監控每台 server 的資源使用率，手動擴容/縮容 |
| 多 server 管理複雜度 | 中-高 | 500+ 會員需要 14+ 台 server，需自動化分配邏輯 |
| Vendor lock-in | 低 | Zeabur 使用標準 Docker image，遷出門檻低 |
| 回退困難度 | 中 | 若 `ZeaburProvider` 做好抽象，可保留 `FlyProvider` 回退能力 |

### 8.3 營運風險

| 風險 | 說明 |
|------|------|
| 供應商依賴風險 | 需保留遷出能力 |
| 支援回應時間 | Free Plan 僅社群支援；Developer Plan 有優先支援 |
| SLA | Zeabur 未提供正式 SLA 承諾（dedicated server 依底層 provider） |
| 資料主權 | Server 在 Hetzner，需確認是否符合合規要求 |

---

## 附錄 A：shared/config.ts 需修改項目

| 現有 | 遷移後 | 說明 |
|------|--------|------|
| `FLY_MACHINES_API_BASE` | `ZEABUR_GRAPHQL_API` = `https://api.zeabur.com/graphql` | API endpoint |
| `getFlyApiHeaders()` | `getZeaburApiHeaders()` — Bearer token from `ZEABUR_API_TOKEN` | 認證方式 |
| `INTERNAL_HOSTS.orchestrator` = `iclaw-orchestrator.internal` | `orchestrator.zeabur.internal` | Private networking |
| `buildInternalEndpoint(machineId, appName)` | `buildInternalEndpoint(serviceName)` — 不再需要 machineId + appName 組合 | 定址方式簡化 |
| `OPENCLAW_DEFAULTS.flyAppName` | 移除或替換為 `ZEABUR_PROJECT_ID` | 平台概念改變 |

## 附錄 B：Supabase instances 表 schema 變更

| 現有欄位 | 遷移後 | 說明 |
|----------|--------|------|
| `fly_machine_id` | `zeabur_service_id` | Zeabur service ObjectID |
| `fly_app_name` | `zeabur_project_id` | Zeabur project ID |
| `fly_volume_id` | （移除或保留空） | Volume 隨 service 管理 |
| `internal_endpoint` | 改為 `oc-{prefix}.zeabur.internal:8080` 格式 | Private networking hostname |

## 附錄 C：官方文件參考連結

| 資源 | URL |
|------|-----|
| Zeabur Pricing | https://zeabur.com/pricing |
| Zeabur Dedicated Server 購買 | https://zeabur.com/docs/en-US/dedicated-server/purchase |
| Zeabur Private Networking | https://zeabur.com/docs/en-US/deploy/private-networking |
| Zeabur Public API | https://zeabur.com/docs/en-US/developer/public-api |
| Zeabur Template-in-Code | https://zeabur.com/docs/en-US/template/template-in-code |
| Zeabur CLI (GitHub) | https://github.com/zeabur/cli |
| Zeabur CLI Issue #205 (deleteService bug) | https://github.com/zeabur/cli/issues/205 |
| Zeabur Scaling | https://zeabur.com/docs/en-US/operations/scaling |
| Zeabur phasing-out-shared-cluster | https://zeabur.com/changelogs/phasing-out-shared-cluster |
| Fly.io Pricing | https://fly.io/docs/about/pricing/ |
| Fly.io Machines API | https://fly.io/docs/machines/api/ |
| 本專案 OpenClaw 整合架構 | `iclawagent-spec/system-design/openclaw-integration-architecture.md` |
