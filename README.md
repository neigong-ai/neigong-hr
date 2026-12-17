<div align="center">

# NeiGong-HR

**面向人力资源部的独立开源 AI 人力资源操作系统 + 内功台原生自适应应用（`@dsh-neigong/hr-app`）**

[![License](https://img.shields.io/badge/License-Apache--2.0-059669.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522-0f172a.svg)](https://nodejs.org)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4f46e5.svg)](https://www.postgresql.org)
[![Protocol](https://img.shields.io/badge/MCP-19%20Tools%20ee__jwt%20%2B%20Dual--Scope-059669.svg)](#4-标准-hr-mcp-工具矩阵19-个工具--实名保权与双通道隔离)
[![NeiGong Plugin](https://img.shields.io/badge/NeiGong%20App-@dsh--neigong%2Fhr--app-0f172a.svg)](./neigong-app/README.md)

简体中文 | [English](./README_EN.md) | [结构化文档中心（01–09）](./docs/README.md)

</div>

---

## 1. 产品架构：独立 HR 后台 + 内功台原生自适应应用（双形态）

**NeiGong-HR** 是专为人力资源部门设计的独立开源 AI 人力资源操作系统，采用 **「独立 HR 治理服务 + 标准 MCP 原生桌面插件」** 双层架构：既可独立部署供企业直接运行，也可通过标准 Streamable HTTP MCP 无缝接入 **内功台（DSH-NeiGong）**、**Octop** 或其他 AI 客户端。

| 归属层 | 定位与交付形态 | 负责的核心能力 |
| :--- | :--- | :--- |
| **基础层：`NeiGong-HR` 独立服务**<br>（本仓库根目录，`:8095`） | **AI-Native HR 治理后台 + 19 工具 MCP 服务端**<br>（可独立运行，亦支持对接远端 [NeiGong-Data](https://github.com/neigong-ai/neigong-data)） | • **组织花名册、可视化组织架构树（Org Chart）与员工 360° 全景档案**：基于考勤/绩效事实自动生成评语草稿，全站 `⌘K` 全局快搜，敏感字段全链路脱敏<br>• **招聘录用、外部打卡对接与保密电子工资条**：简历自动解析与 Offer 审批转入职、飞书/钉钉/企微/Excel 外部打卡汇总、Zero-IDOR 本人保密工资条 PDF、标准待盖章在职证明 PDF<br>• **绩效考核周期与强制分布校准**：S/A/B+/B/C 实时超配预警、未发布前严格防偷窥、管理员一键原子发布同步花名册<br>• **多知识库物理隔离 + 写前人工审批状态机（HITL） + Rippling 级 HR-IT 联动**：支持审批批准后自动同步部门与离职停用状态至内功台<br>• **19 工具标准 Streamable HTTP MCP Server**（支持内功台 RS256 JWKS `ee_jwt` 实名保权、离职秒级熔断与静态令牌双模式） |
| **应用层：`@dsh-neigong/hr-app`**<br>（[neigong-app/](./neigong-app/README.md)，标准 `npm pack` 插件） | **内功台（DSH-NeiGong）原生自适应应用**<br>（纯 MCP 协议驱动 · 零端侧凭据） | • 自动从内功台宿主 `ctx.tools` 发现当前员工获批的 `NeiGong-HR` 全部 19 项 MCP 能力，原生适配亮/暗双主题<br>• **按授权能力自动分身（Adaptive UI）**：<br>  — 普通员工/新人自动呈现「新人答疑 + 多知识库制度问答 + 在线办事 + 我的考勤与保密工资条 + 我的绩效」<br>  — HR 部门成员在同一应用内自动解锁「经营驾驶舱 + 脱敏花名册 + 写前人工审批台 + 绩效强制分布校准」<br>• 支持原生对话框 **`/hr`** 斜杠命令与自然对话 MCP 工具富卡片渲染 |

---

## 2. 内功台原生应用实景（`@dsh-neigong/hr-app` 双角色自适应）

> 同一个 `@dsh-neigong/hr-app` 原生插件依据内功台后台授予当前员工的 MCP 令牌自动切换视角；以下截图均基于 100% 虚构示范企业「星河数智科技」真实 MCP 调用录制。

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

| 变更审批台（写前人工复核 + 前后快照对比 + 事务落库审计） | 独立员工自助门户：保密工资条与外部同步考勤（`/portal`） |
| :---: | :---: |
| ![变更审批台](./docs/screenshots/hr-approvals.png) | ![员工保密工资条与考勤](./docs/screenshots/hr-portal-payslip.png) |

| 可视化组织架构树（Org Chart）+ 员工 360° 全景抽屉 + `⌘K` 全局快搜 | 绩效考核周期与 S/A/B+/B/C 强制分布配额校准台（`/performance`） |
| :---: | :---: |
| ![组织架构树](./docs/screenshots/hr-org-chart.png) | ![绩效强制分布校准台](./docs/screenshots/hr-performance.png) |

---

## 4. 标准 HR MCP 工具矩阵（19 个工具 · 实名保权与双通道隔离）

端点：`POST /api/hr/mcp/v1`（MCP `2025-03-26` Streamable HTTP JSON-RPC 2.0，全量标注 `annotations.readOnlyHint`：**16 只读 / 3 写前人工二次确认**）。
**支持内功台 `ee_jwt`（RS256 JWKS 实名保权、离职员工秒级熔断、Zero-IDOR 强制绑定本人）与静态分层令牌双鉴权模式：**

| 通道与示范令牌 | MCP 工具名 | 对接知识库 / 数据源 | 安全与权限边界 |
| :--- | :--- | :--- | :--- |
| **全员通道 / 普通员工 `ee_jwt`**<br>`ngk_hr_employee_2026`<br>（11 个工具） | `hr_list_knowledge_bases` | 知识库元数据 | **仅返回 `all_employees` 库（3 个）**，物理隐藏 `仅 HR 内部可见` 库 |
| | `hr_onboarding_checklist` | `public.hr_onboarding_progress` | 读取/保存新员工 6 步入职通关清单进度与 8 大高频 FAQ |
| | `hr_onboarding_qa` | **显式锁定 `kb_hr_onboarding`**<br>（《新人入职与答疑手册》） | 专库专答（报到材料、工牌/VPN、导师制、试用期），带文档与页码角标 |
| | `hr_ask_policy` | 可传 `kb_id` 指定单库，或不传自动在 **3 个全员库** 路由 | 自动标注「命中知识库名 + 页码」；传入 `kb_hr_internal_sop` 返回 **`-32003`** |
| | `hr_search_policies` | 全员可见知识库混合检索 | BM25 + 向量 + 目录树 RRF 检索；自动隔离 HR 内部库 |
| | `hr_propose_change` | `public.hr_change_requests` | 写工具（`readOnlyHint=false`）；普通员工 **仅允许 `employment_cert` 与 `leave_request`**，写入 `pending` 队列，绝不直接改库 |
| | `hr_list_my_requests` | `public.hr_change_requests` | 仅返回本人提交的自助证明/休假进度与签发编号（Zero-IDOR） |
| | `hr_list_my_certificates` | `public.hr_certificates` | 查询本人已批准的标准待盖章在职/收入证明清单与有效期（Zero-IDOR） |
| | `hr_my_attendance` | `hr_biz.attendance_monthly` | 查询本人来自飞书/钉钉/企微同步的月度考勤与加班汇总（Zero-IDOR） |
| | `hr_my_payslip` | `hr_biz.payroll_slips` | 仅返回本人已正式发放的保密月度工资条明细（草稿不可见，强 Zero-IDOR） |
| | `hr_my_performance` | `hr_biz.perf_reviews` | 查询本人考核自评状态与已发布绩效结果（未发布周期自动屏蔽校准等级） |
| **HR 专属通道 / HR 管理员 `ee_jwt`**<br>`ngk_hr_admin_2026`<br>（全部 19 个工具） | `hr_cockpit_summary` | `hr_biz.*` 实时聚合 | 在岗人数、编制执行率、出勤加班、各部门满编/缺编、试用期与合同预警 |
| | `hr_ask_hybrid` | 只读 NL2SQL + 全部 4 个知识库 | 并行执行组织问数（自动脱敏）与含 HR 内部指引的制度溯源 |
| | `hr_ask_data` | `hr_biz.*` 只读语义问数 | 手机号、证件号、基本月薪全链路强制脱敏 |
| | `hr_list_roster` | `hr_biz.employees` | 脱敏花名册条件筛选（仅返回掩码手机号、证件号与薪酬区间） |
| | `hr_list_candidates` | `hr_biz.job_openings` + `candidates` | 查询在招职位编制与脱敏候选人面试漏斗、评语与 Offer 审批状态 |
| | `hr_perf_calibration_summary` | `hr_biz.perf_cycles` + `perf_reviews` | 查询考核周期 S/A/B+/B/C 强制分布配额监控与超配预警 |
| | `hr_list_pending_approvals` | `public.hr_change_requests` | 拉取待人工复核变更单（含变更前快照与拟执行内容） |
| | `hr_review_approval` | PostgreSQL 事务 + `hr_audit_logs` | 写工具（`readOnlyHint=false`）；经 HR 人工核对后批准执行落库、写入不可篡改审计日志，并可自动触发内功台组织/离职状态同步 |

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

![NeiGong-HR 系统架构](./docs/screenshots/architecture.jpg)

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
