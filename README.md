<div align="center">

# NeiGong-HR

**面向人力资源部的独立开源 AI 人力资源操作系统 + 内功台原生自适应应用（`@dsh-neigong/hr-app`）**

[![License](https://img.shields.io/badge/License-Apache--2.0-059669.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522-0f172a.svg)](https://nodejs.org)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4f46e5.svg)](https://www.postgresql.org)
[![Protocol](https://img.shields.io/badge/MCP-13%20Tools%20Dual--Scope-059669.svg)](#4-标准-hr-mcp-工具矩阵13-个工具--双通道物理隔离)
[![NeiGong Plugin](https://img.shields.io/badge/NeiGong%20App-@dsh--neigong%2Fhr--app-0f172a.svg)](./neigong-app/README.md)

简体中文 | [English](./README_EN.md)

</div>

---

## 1. 产品架构：独立 HR 后台 + 内功台原生自适应应用（双形态）

企业在落地 AI 人力资源系统时，最常见的两个坑是：**直接拿通用大模型连库导致薪酬/身份证号泄露与 AI 误改主库**，或者 **简单用 iframe 把独立网站硬塞进企业桌面端导致双侧边栏、双登录与主题割裂**。

**NeiGong-HR** 采用 **「独立开源 HR 后台 + 纯 MCP 驱动内功台原生插件」** 的双层解耦设计：

| 归属层 | 定位与交付形态 | 负责的核心能力 |
| :--- | :--- | :--- |
| **基础层：`NeiGong-HR` 独立服务**<br>（本仓库根目录，`:8095`） | **HR 资产治理后台 + 双通道 MCP 服务端**<br>（可独立运行给任意企业使用，也可对接远端 [NeiGong-Data](https://github.com/neigong-ai/neigong-data)） | • 人事主库（`hr_biz.*`）与 CSV/Excel 批量花名册导入<br>• 字段级 PII 脱敏策略（手机号/证件号/月薪仅聚合禁明细）<br>• **多知识库运营**：按专题建库、多格式原件解析与分段、独立配置 **`全员可见`** 与 **`仅 HR 内部可见`**<br>• 写前人工审批状态机（Human-in-the-Loop）与不可篡改审计日志<br>• 大模型接入与 **13 工具标准 Streamable HTTP MCP Server** |
| **应用层：`@dsh-neigong/hr-app`**<br>（[neigong-app/](./neigong-app/README.md)，标准 `npm pack` 插件） | **内功台（DSH-NeiGong）原生自适应应用**<br>（**零 iframe、零硬编码 URL、零凭据落地**） | • 自动从内功台宿主 `ctx.tools` 发现当前员工获批的 `NeiGong-HR` MCP 连接，100% 跟随亮/暗双主题<br>• **按授权能力自动分身（Adaptive UI）**：<br>  — 普通员工/新人自动呈现「新人入职答疑 + 多知识库制度问答 + 在线办事与进度」<br>  — HR 部门成员在同一应用内自动解锁「经营驾驶舱 + 脱敏花名册 + 写前人工审批台」<br>• 支持原生对话框 **`/hr`** 斜杠命令与自然对话 MCP 工具富卡片渲染 |

---

## 2. 内功台原生应用实景（`@dsh-neigong/hr-app` 双角色自适应）

> 零 iframe 嵌套，零独立登录页。同一个 `@dsh-neigong/hr-app` 插件根据内功台后台授予当前员工的 MCP 令牌自动切换视角；以下截图全部基于 100% 虚构示范企业「星河数智科技」真实 MCP 调用录制。

### 全员 / 新人视角（仅获批全员 MCP · 自动隔离 HR 内部库与花名册）
左侧原生对话直接输入 `/hr 新人:...` 获得《新人入职指南》带页码溯源答复；右侧「HR 服务台」仅显示 **新人答疑 / 制度问答 / 在线办事** 三个全员安全标签，内置 6 步入职通关清单与高频 FAQ：
![内功台 HR 服务台 - 新人与全员视角](./docs/screenshots/neigong-hr-app-employee.png)

### HR 专属管理视角（获批 HR MCP · 自动解锁驾驶舱、花名册与审批台）
人力资源部成员打开同一应用，右侧自动解锁 **驾驶舱 / 审批台 / 花名册 / 新人答疑 / 制度库 / 在线办事**，左侧原生对话自动执行「只读脱敏 SQL + 制度依据」双引擎协同：
![内功台 HR 服务台 - HR 专属管理视角](./docs/screenshots/neigong-hr-app-admin.png)

---

## 3. 独立 HR 治理后台实景（`:8095`）

> HR 管理员可在独立 Web 后台维护组织花名册、多专题知识库、模型配置与双通道 MCP 发布。

| 人事制度与多知识库权限隔离（4 专题库：`全员可见` vs `仅 HR 内部可见`） | 人力经营驾驶舱（实时 KPI + 编制/职级/绩效图谱 + 风险预警） |
| :---: | :---: |
| ![多知识库管理](./docs/screenshots/hr-policies.png) | ![人力经营驾驶舱](./docs/screenshots/hr-cockpit.png) |

| 变更审批台（写前人工复核 + 前后快照对比 + 事务落库审计） | 独立员工自助门户与新人答疑专区（`/portal`） |
| :---: | :---: |
| ![变更审批台](./docs/screenshots/hr-approvals.png) | ![员工自助门户](./docs/screenshots/hr-portal.png) |

---

## 4. 标准 HR MCP 工具矩阵（13 个工具 · 双通道物理隔离）

端点：`POST /api/hr/mcp/v1`（MCP `2025-03-26` Streamable HTTP JSON-RPC 2.0）。
**制度问答、新人答疑与在线办事 100% 走标准 MCP，知识库路由与权限边界完全透明：**

| 通道与示范令牌 | MCP 工具名 | 对接知识库 / 数据源 | 安全与权限边界 |
| :--- | :--- | :--- | :--- |
| **全员通道**<br>`ngk_hr_employee_2026`<br>（7 个工具） | `hr_list_knowledge_bases` | 知识库元数据 | **仅返回 `all_employees` 库（3 个）**，物理隐藏 `仅 HR 内部可见` 库 |
| | `hr_onboarding_checklist` | `public.hr_onboarding_progress` | 读取/保存新员工 6 步入职通关清单进度与 8 大高频 FAQ |
| | `hr_onboarding_qa` | **显式锁定 `kb_hr_onboarding`**<br>（《新人入职与答疑手册》） | 专库专答（报到材料、工牌/VPN、导师制、试用期），带文档与页码角标 |
| | `hr_ask_policy` | 可传 `kb_id` 指定单库，或不传自动在 **3 个全员库** 路由 | 自动标注「命中知识库名 + 页码」；传入 `kb_hr_internal_sop` 返回 **`-32003`** |
| | `hr_search_policies` | 全员可见知识库混合检索 | BM25 + 向量 + 目录树 RRF 检索；自动隔离 HR 内部库 |
| | `hr_propose_change` | `public.hr_change_requests` | 全员令牌 **仅允许 `employment_cert`（在职证明）与 `leave_request`（休假）**，写入 `pending` 队列；尝试发起转正/调薪返回 **`-32003`** |
| | `hr_list_my_requests` | `public.hr_change_requests` | 仅返回本人提交的自助证明/休假进度与签发编号 |
| **HR 专属通道**<br>`ngk_hr_admin_2026`<br>（全部 13 个工具） | `hr_cockpit_summary` | `hr_biz.*` 实时聚合 | 在岗人数、编制执行率、出勤加班、各部门满编/缺编、试用期与合同预警 |
| | `hr_ask_hybrid` | 只读 NL2SQL + 全部 4 个知识库 | 并行执行组织问数（自动脱敏）与含 HR 内部指引的制度溯源 |
| | `hr_ask_data` | `hr_biz.*` 只读语义问数 | 手机号、证件号、基本月薪全链路强制脱敏 |
| | `hr_list_roster` | `hr_biz.employees` | 脱敏花名册条件筛选（仅返回掩码手机号、证件号与薪酬区间） |
| | `hr_list_pending_approvals` | `public.hr_change_requests` | 拉取待人工复核变更单（含变更前快照与拟执行内容） |
| | `hr_review_approval` | PostgreSQL 事务 + `hr_audit_logs` | 经 HR 人工核对后批准执行落库或驳回，并写入不可篡改审计日志 |

---

## 5. 新人怎么用？HR 管理员怎么上架到内功台？

### 新员工 3 步零门槛上手（无需记网址、无需注册新账号）
1. 入职第 1 天打开公司统一下发的 **内功台（DSH-NeiGong）**，点击对话栏右侧或输入栏左下角 **「HR 服务台」**（系统已通过企业连接自动发现全员 HR MCP，自动呈现「全员安全隔离视角」）。
2. 在 **「新人答疑」** 标签按阶段勾选 **6 步入职通关清单**（Day 1 报到工牌/VPN → Week 1 导师 1-on-1 → 考勤餐补 → 发薪日五险一金 → 信息安全 → 转正节奏），遇到不懂的问题直接点卡片或输入 `/hr 新人:试用期能请病假吗？`，秒出《新人入职手册》原文页码。
3. 切到 **「制度问答」** 可按 `新人入职 / 考勤休假 / 薪酬福利` 自由筛选知识库；需要开具签证/落户在职证明或请年假，直接在 **「在线办事」** 提交，并在下方实时跟踪 HR 审批进度与电子证明编号。

### HR / IT 管理员 2 步上架到内功台
1. **在内功台后台「企业连接」添加两套隔离 MCP**：
   - 全员连接：指向 `http://<your-neigong-hr-host>:8095/api/hr/mcp/v1`，Bearer 填 `ngk_hr_employee_2026`，**授权范围：全员**；
   - HR 专属连接：指向同一地址，Bearer 填 `ngk_hr_admin_2026`，**授权范围：仅人力资源部**。
2. **打包并上架原生应用插件 `@dsh-neigong/hr-app`**：
   ```bash
   cd neigong-app
   npm test
   npm pack   # 生成 dsh-neigong-hr-app-1.0.0.tgz
   ```
   在内功台「能力中心 → 分享插件」上传生成的 `.tgz` 并审核上架即可全员生效。

### 通用 MCP 客户端配置（Octop / Cursor / Claude Desktop）

```json
{
  "mcpServers": {
    "neigong-hr": {
      "transport": "streamable-http",
      "url": "http://127.0.0.1:8095/api/hr/mcp/v1",
      "headers": {
        "Authorization": "Bearer ngk_hr_admin_2026"
      }
    }
  }
}
```

> 面向全员分发时，将 `Authorization` 替换为 `Bearer ngk_hr_employee_2026` 即可自动收紧至 7 个全员安全工具。

---

## 6. 核心架构

```mermaid
flowchart TB
  subgraph Clients["多端原生接入层"]
    NGApp["内功台原生应用 @dsh-neigong/hr-app\n零 iframe · 自动识别全员/HR 角色分身 · /hr 斜杠命令"]
    HRWeb["NeiGong-HR 独立治理后台 (:8095)\n花名册导入 / 多知识库运营 / 审批台 / 模型治理"]
    ExtMCP["Octop / Cursor / 自研 Agent"]
  end

  subgraph Core["NeiGong-HR 服务层"]
    MCP["双通道 HR MCP Server\nPOST /api/hr/mcp/v1 (13 工具 · -32003 越权拦截)"]
    KBIso["多知识库可见范围守卫\nall_employees (3库) vs hr_only (内部指引)"]
    Mask["PII 隐私脱敏层\n手机号 / 证件号 / 薪酬区间"]
    HITL["Human-in-the-Loop 事务审批引擎\npending → 人工核对快照 → 事务落库 + 审计日志"]
  end

  subgraph Engine["混合解耦引擎（独立内置 / 远端 NeiGong-Data 二选一）"]
    Embedded["内置 NeiGong-Data 引擎\nMDL/Vanna NL2SQL + 多格式解析 + RRF 混合检索"]
    Remote["远端 NeiGong-Data MCP\nNEIGONG_DATA_URL + API Key"]
  end

  PG[("PostgreSQL 16\nhr_biz.* 人事主库 + 4 专题知识库 + 审批与审计表")]

  NGApp --> MCP
  ExtMCP --> MCP
  HRWeb --> KBIso
  HRWeb --> Mask
  HRWeb --> HITL
  MCP --> KBIso
  MCP --> Mask
  MCP --> HITL
  KBIso --> Embedded
  Embedded -. 可选切换远端代理 .-> Remote
  Embedded --> PG
  HITL --> PG
```

---

## 7. 快速启动与演示账号

### 方式一：Docker Compose 一键启动（推荐）

```bash
git clone https://github.com/neigong-ai/neigong-hr.git
cd neigong-hr
docker compose up --build
```

启动后访问 **http://127.0.0.1:8095**（MCP 端点 `http://127.0.0.1:8095/api/hr/mcp/v1`）。

### 方式二：本地源码启动（Node.js ≥ 22 + PostgreSQL 16）

```bash
git clone https://github.com/neigong-ai/neigong-data.git
git clone https://github.com/neigong-ai/neigong-hr.git

cd neigong-hr
npm install
cd webui && npm install && npx vite build && cd ..

export NEIGONG_HR_DATABASE_URL="postgres://neigong@127.0.0.1:55439/neigong_hr"
npm run start:local
```

### 预置演示账号（100% 虚构示范企业：星河数智科技）

| 角色 | 用户名 | 密码 | 权限范围 |
| :--- | :--- | :--- | :--- |
| **人力总监（系统管理员）** | `hr_admin` | `HrAdmin@NeiGong2026!` | 完整 HR 后台、4 个知识库（含 HR 内部库）、审批执行、审计日志 |
| **高级 HRBP（项目维护者）** | `hrbp` | `Hrbp@NeiGong2026!` | 驾驶舱、脱敏花名册、多知识库管理、智能助手、变更审批台 |
| **普通员工（门户隔离）** | `employee` | `Employee@NeiGong2026!` | 仅限员工自助门户 `/portal`（3 个全员知识库 + 新人答疑；管理接口一律 `403`） |

---

## 8. 环境变量与自动化测试

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `NEIGONG_HR_HOST` / `NEIGONG_HR_PORT` | `127.0.0.1` / `8095` | 监听地址与端口 |
| `NEIGONG_HR_DATABASE_URL` | `postgres://neigong@127.0.0.1:55439/neigong_hr` | PostgreSQL 16 连接串 |
| `NEIGONG_HR_JWT_SECRET` | `neigong-hr-oss-secret-change-me` | JWT 与加密密钥派生口令（生产务必修改） |
| `NEIGONG_DATA_URL` / `NEIGONG_DATA_PROJECT_ID` / `NEIGONG_DATA_API_KEY` | *(留空使用内置引擎)* | 可选：切换至独立部署的远端 `NeiGong-Data` MCP 底座 |

```bash
# 运行后端全链路 E2E 测试（三角色隔离、PII 脱敏、4 知识库隔离、HITL 事务审批、13 工具双通道 MCP）
npm test

# 运行内功台原生插件 @dsh-neigong/hr-app 单元测试
cd neigong-app && npm test
```

---

## 9. 开源协议与生态矩阵

- **100% 净室（Clean-Room）原创开源**，遵循 **[Apache-2.0](./LICENSE)** 协议。
- 所属开源组织：[neigong-ai](https://github.com/neigong-ai)
  - [neigong-ai/dsh-neigong](https://github.com/neigong-ai/dsh-neigong) — 企业级 AI 桌面工作台「内功台」
  - [neigong-ai/neigong-data](https://github.com/neigong-ai/neigong-data) — 通用 Agentic RAG + NL2SQL 语义问数与 MCP 底座
  - [neigong-ai/neigong-hr](https://github.com/neigong-ai/neigong-hr) — 独立 AI 人力资源操作系统与内功台原生应用 `@dsh-neigong/hr-app`
