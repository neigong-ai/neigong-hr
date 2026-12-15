<div align="center">

# NeiGong-HR

**面向人力资源部的独立开源 AI 人力资源操作系统（AI HR Operating System）**

[![License](https://img.shields.io/badge/License-Apache--2.0-059669.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522-0f172a.svg)](https://nodejs.org)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4f46e5.svg)](https://www.postgresql.org)
[![Protocol](https://img.shields.io/badge/MCP-Streamable%20HTTP-059669.svg)](#5-双通道隔离-hr-mcp-服务接入内功台--octop--cursor)
[![Powered By](https://img.shields.io/badge/Engine-NeiGong--Data%20%2B%20DSH-0f172a.svg)](https://github.com/neigong-ai/neigong-data)

简体中文 | [English](./README_EN.md)

</div>

---

## 1. 项目定位：为什么做一个独立的 `NeiGong-HR`？

企业在推进人力资源 AI 化时，往往会陷入两个极端：要么拿通用对话机器人去直接连库，导致 **薪酬/身份证号泄露、越权查花名册、AI 误改主库**；要么把 HR 需求强塞进通用 BI/数据平台，导致界面充满技术术语、HR 团队根本用不起来、普通员工也无法自助办事。

**NeiGong-HR** 是 `neigong-ai` 开源矩阵中专为人力资源部门打造的 **独立垂直 AI 应用系统**：

- **HR 原生工作台 + 全员隔离自助门户**：一套系统、两重边界。人力总监与 HRBP 使用驾驶舱、脱敏花名册、制度库、智能人事助手与变更审批台；普通员工登录后自动隔离至清爽的 **员工自助门户（`/portal`）**，严禁触达任何花名册或薪酬明细。
- **敏感字段默认脱敏守卫**：手机号（`138****0007`）、证件号（`110101********0011`）、基本月薪（`¥20k–25k（受控脱敏）` / 仅聚合禁明细）在 API、花名册、NL2SQL 问数与 MCP 通道全链路强制脱敏。
- **写前人工复核闭环（Human-in-the-Loop）**：无论是智能人事助手、外部 MCP 客户端还是员工自助门户，**所有涉及转正、调岗、调薪、离职与证明签发的写操作一律只能起草 `pending` 待审批单**，绝不直接改写人事数据库；必须由 HR 在「变更审批台」核对前后快照后点击批准，方在数据库事务内执行并写入不可篡改审计日志。
- **混合解耦架构（独立内置 + 远端 NeiGong-Data MCP）**：默认单服务独立开箱即用（直接复用 [NeiGong-Data](https://github.com/neigong-ai/neigong-data) 语义问数与混合文档引擎）；同时支持在「MCP 与集成」中配置 `NEIGONG_DATA_URL` + `NEIGONG_DATA_API_KEY`，无缝切换至独立部署的企业级 `NeiGong-Data` 数据底座。
- **双通道权限隔离的标准 HR MCP Server**：原生暴露 `POST /api/hr/mcp/v1`（Streamable HTTP JSON-RPC 2.0），可直接被 **内功台（DSH-NeiGong）**、**Octop**、**Cursor** 或自研 Agent 接入，分别面向 HR 专属端与全员自助端下发完全隔离的工具集。

---

## 2. 产品实景截图

> 以下截图均来自本地真实运行的 `NeiGong-HR` 实例（使用 100% 虚构脱敏示范企业「星河数智科技」数据，零真实企业或个人隐私数据）。

### 人力经营驾驶舱（实时 KPI + 风险预警 + 编制/职级/绩效图谱）
![人力经营驾驶舱](./docs/screenshots/hr-cockpit.png)

### 智能人事助手（数据 + 制度双引擎并行协同 + 页码角标溯源）
![智能人事助手](./docs/screenshots/hr-assistant.png)

### 变更审批台（写前人工复核 + 前后档案快照对比 + 不可篡改审计）
![变更审批台](./docs/screenshots/hr-approvals.png)

### 员工自助门户与新人入职答疑专区（6 步通关清单 + 8 大高频 FAQ + 专属知识库溯源）
![员工自助门户与新人入职答疑专区](./docs/screenshots/hr-portal.png)

### 人事制度与多知识库管理（4 个专题库 + 全员可见 / 仅 HR 内部可见权限边界）
![人事制度与多知识库管理](./docs/screenshots/hr-policies.png)

---

## 3. 核心架构

```mermaid
flowchart TB
  subgraph Clients["多端接入层"]
    HRWeb["HR 管理台\n驾驶舱 / 花名册 / 制度库 / 审批台"]
    Portal["员工自助门户 /portal\n严格隔离 · 仅制度问答 + 自助申请"]
    ExtMCP["外部 AI 客户端\n内功台 / Octop / Cursor"]
  end

  subgraph Core["NeiGong-HR 服务层 (:8095)"]
    RBAC["三角色权限隔离守卫\nhr_admin / hrbp / employee"]
    Mask["PII 隐私脱敏层\n手机号 / 证件号 / 薪酬区间"]
    HITL["Human-in-the-Loop 事务审批引擎\npending → 人工核对快照 → 事务落库 + 审计日志"]
    MCP["双通道 HR MCP Server\nPOST /api/hr/mcp/v1 (JSON-RPC 2.0)"]
    Router["HR 混合智能路由\n人事问数 + 制度溯源并行协同"]
  end

  subgraph Engine["混合解耦底座（二选一可随时切换）"]
    Embedded["内置 NeiGong-Data 引擎\nMDL/Vanna NL2SQL + 多格式解析 + RRF 混合检索"]
    Remote["远端 NeiGong-Data MCP\nNEIGONG_DATA_URL + API Key"]
  end

  PG[("PostgreSQL 16\nhr_biz.* 人事主库 + 制度知识库 + 审批与审计表")]

  HRWeb --> RBAC
  Portal --> RBAC
  ExtMCP --> MCP
  RBAC --> Mask
  RBAC --> HITL
  RBAC --> Router
  MCP --> HITL
  MCP --> Router
  Router --> Embedded
  Router -. 可选远端代理 .-> Remote
  Embedded --> PG
  HITL --> PG
```

---

## 4. 快速启动

### 方式一：Docker Compose 一键启动（推荐）

```bash
git clone https://github.com/neigong-ai/neigong-hr.git
cd neigong-hr
docker compose up --build
```

启动完成后访问：**http://127.0.0.1:8095**

### 方式二：本地源码启动（Node.js ≥ 22 + PostgreSQL 16）

> 需先在同一父目录下克隆开源底座 [neigong-ai/neigong-data](https://github.com/neigong-ai/neigong-data)。

```bash
git clone https://github.com/neigong-ai/neigong-data.git
git clone https://github.com/neigong-ai/neigong-hr.git

cd neigong-hr
npm install
cd webui && npm install && npx vite build && cd ..

# 配置 PostgreSQL 连接串并启动（自动建表 + 幂等注入虚构示范数据）
export NEIGONG_HR_DATABASE_URL="postgres://neigong@127.0.0.1:55439/neigong_hr"
npm run start:local
```

### 预置演示账号（虚构企业：星河数智科技）

| 角色 | 用户名 | 密码 | 权限范围 |
| :--- | :--- | :--- | :--- |
| **人力总监（系统管理员）** | `hr_admin` | `HrAdmin@NeiGong2026!` | 完整 HR 管理台、审批执行、模型与远端底座配置、审计日志 |
| **高级 HRBP（项目维护者）** | `hrbp` | `Hrbp@NeiGong2026!` | 驾驶舱、脱敏花名册、制度库、智能人事助手、变更审批台 |
| **普通员工（门户隔离）** | `employee` | `Employee@NeiGong2026!` | 仅限员工自助门户 `/portal`（访问管理台接口一律返回 `403`） |

---

## 5. 双通道隔离 HR MCP 服务（接入内功台 / Octop / Cursor）

`NeiGong-HR` 原生提供符合 MCP `2025-03-26` 规范的 Streamable HTTP 接口：`POST /api/hr/mcp/v1`，内置两把权限完全隔离的令牌：

| MCP 服务通道 | 演示 Token | 允许调用的工具 | 安全边界 |
| :--- | :--- | :--- | :--- |
| **HR 经营分析与审批 MCP** | `ngk_hr_admin_2026` | `hr_ask_hybrid`, `hr_ask_data`, `hr_cockpit_summary`, `hr_list_pending_approvals`, `hr_ask_policy`, `hr_search_policies`, `hr_propose_change` | 面向 HR 专属端；查询自动脱敏；写操作仅生成 `pending` 审批单 |
| **全员制度与新人答疑 MCP** | `ngk_hr_employee_2026` | `hr_onboarding_qa`, `hr_ask_policy`, `hr_search_policies`, `hr_propose_change`（仅限证明/休假） | **彻底隔离组织、薪酬与 HR 内部库**；调用问数、驾驶舱、调薪或检索 HR 内部知识库一律返回 `-32003` |

### 客户端配置示例（内功台 / Octop / Cursor）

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

> 如需面向全员打包成企业内通用 HR 制度助手，仅需将上述 `Bearer` 替换为 `ngk_hr_employee_2026` 即可，底层服务端会自动收紧工具清单并拦截所有越权请求。

---

## 6. 环境变量说明

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `NEIGONG_HR_HOST` | `127.0.0.1` | 监听地址（Docker 中设为 `0.0.0.0`） |
| `NEIGONG_HR_PORT` | `8095` | 服务端口 |
| `NEIGONG_HR_DATABASE_URL` | `postgres://neigong@127.0.0.1:55439/neigong_hr` | PostgreSQL 连接串 |
| `NEIGONG_HR_JWT_SECRET` | `neigong-hr-oss-secret-change-me` | JWT 签名与密钥派生口令（生产环境务必修改） |
| `NEIGONG_DATA_URL` | *(留空使用内置引擎)* | 可选：远端独立部署的 `NeiGong-Data` 地址（如 `http://127.0.0.1:8094`） |
| `NEIGONG_DATA_PROJECT_ID` | *(留空)* | 可选：远端 `NeiGong-Data` 目标项目 ID |
| `NEIGONG_DATA_API_KEY` | *(留空)* | 可选：远端 `NeiGong-Data` MCP Bearer Token |

---

## 7. 自动化测试

```bash
npm test
```

自动化端到端测试（`test/neigong-hr.test.js`）完整覆盖：
- 三角色权限隔离（验证普通员工访问 `/api/hr/overview`、`/api/hr/employees`、审批执行与审计日志均返回 `403`）
- 员工花名册 PII 脱敏守卫（验证手机号、证件号、薪酬区间脱敏且不泄露原始字段）
- 花名册批量导入与幂等更新
- 写前人工复核审批闭环（验证提交审批前数据库零变更、HR 批准后事务落库并生成不可篡改审计日志）
- HR 混合助手并行路由（同时产出只读 SQL 结果与制度页码引用）
- 双通道 HR MCP 服务（验证 `ngk_hr_admin_2026` 与 `ngk_hr_employee_2026` 的动态工具清单与 `-32003` 越权拦截）

---

## 8. 开源协议与生态归属

- 本项目为 **100% 净室（Clean-Room）原创开源项目**，遵循 **[Apache-2.0](./LICENSE)** 开源协议。
- 所属开源组织：[neigong-ai](https://github.com/neigong-ai)
- 协同开源项目：
  - [neigong-ai/neigong-data](https://github.com/neigong-ai/neigong-data) — 通用 Agentic RAG + NL2SQL 语义问数与 MCP 底座
  - [neigong-ai/dsh-neigong](https://github.com/neigong-ai/dsh-neigong) — 企业级 AI 工作台「内功台」
