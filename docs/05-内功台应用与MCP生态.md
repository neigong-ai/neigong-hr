# 05 · 内功台应用与 MCP 生态

## 1. 标准 HR MCP Server 契约（`POST /api/hr/mcp/v1`）

遵循 MCP `2025-03-26` Streamable HTTP JSON-RPC 2.0 规范，支持 `initialize`、`notifications/initialized`、`ping`、`tools/list`、`tools/call`。

### 13 个工具与双通道隔离矩阵

| 工具名 | 最低授权域 | 全员通道 (`ngk_hr_employee_2026`) | HR 专属通道 (`ngk_hr_admin_2026`) | 说明 |
| :--- | :--- | :---: | :---: | :--- |
| `hr_list_knowledge_bases` | `ask_doc` | ✅（仅 3 全员库） | ✅（全部 4 库） | 动态返回已授权知识库清单 |
| `hr_onboarding_checklist` | `ask_doc` | ✅ | ✅ | 读取/更新 6 步新人入职通关清单与 8 大 FAQ |
| `hr_onboarding_qa` | `ask_doc` | ✅ | ✅ | 锁定检索 `kb_hr_onboarding`（《新人入职与答疑手册》） |
| `hr_ask_policy` | `ask_doc` | ✅（禁 `hr_only` 库） | ✅ | 制度问答（支持指定 `kb_id`，全员传 `hr_only` 返回 `-32003`） |
| `hr_search_policies` | `ask_doc` | ✅（禁 `hr_only` 库） | ✅ | 混合检索匹配制度分段与页码 |
| `hr_propose_change` | `ask_doc` | ✅（仅证明/休假） | ✅（全部 6 类型） | 起草 `pending` 审批单，绝不直接写库；越权类型返回 `-32003` |
| `hr_list_my_requests` | `ask_doc` | ✅（仅自助类） | ✅ | 查询自助申请审批状态与证明编号 |
| `hr_cockpit_summary` | `ask_data` | ❌ `-32003` | ✅ | 实时 KPI、部门编制对比、风险预警 |
| `hr_ask_hybrid` | `ask_data` | ❌ `-32003` | ✅ | HR 混合问数 + 制度溯源并行协同 |
| `hr_ask_data` | `ask_data` | ❌ `-32003` | ✅ | 只读 NL2SQL（强制字段脱敏） |
| `hr_list_roster` | `ask_data` | ❌ `-32003` | ✅ | 脱敏花名册条件筛选 |
| `hr_list_pending_approvals` | `ask_data` | ❌ `-32003` | ✅ | 待人工复核审批单队列（含前后快照） |
| `hr_review_approval` | `ask_data` | ❌ `-32003` | ✅ | HR 批准执行（事务落库+审计）或驳回 |

## 2. 内功台原生自适应应用插件（`neigong-app/` -> `@dsh-neigong/hr-app`）

完全对齐 `DSH-NEIGONG` 官方插件协议（参考 `@dsh-neigong/data-app`）：

- **包清单**：`package.json`、`cordis.patch.yml`、`index.js`、`client.js`、`lib/discovery.js`、`test/hr-app.test.js`、`README.md`。
- **零端侧密钥与自动发现**：`lib/discovery.js` 自动扫描内功台宿主 `ctx.tools` 中所有 `mcp__*__hr_*` 工具，自动判定 `isHrAdmin`：
  - 普通员工 / 新人：自动呈现 **3 标签（新人答疑 / 制度问答 / 在线办事）** 与新人快捷对话胶囊；
  - HR 管理员 / HRBP：自动解锁 **6 标签（驾驶舱 / 审批台 / 花名册 / 新人答疑 / 制度库 / 在线办事）**、轻量 SVG 编制对比图与审批二次确认。
- **深度融合内功台原生槽位**：
  - `conversation.chat.commandview`（`/hr` 斜杠命令富卡片渲染）
  - `conversation.chat.turnTail`（自然对话触发 `hr_*` MCP 工具后的回合末尾富卡片）
  - `conversation.input.left` / `conversation.hero.options` / `conversation.session.header.utilities`
  - `sidebar.right.pane.tab`（`@dsh-neigong/hr-app/studio` 右侧「HR 服务台」面板）
  - 原生适配 `body[data-ds-dark-theme]` 亮/暗双主题。

### 打包与上架命令

```bash
cd neigong-app
npm test
npm pack   # 生成 dsh-neigong-hr-app-1.0.0.tgz，上传至内功台「能力中心 → 分享插件」
```
