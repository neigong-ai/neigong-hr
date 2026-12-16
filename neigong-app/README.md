# `@dsh-neigong/hr-app` — 内功台 HR 服务台原生自适应应用

面向内功台（DSH Neigong）的原生 HR 应用插件，100% 通过标准 Streamable HTTP MCP 驱动独立部署的 **`NeiGong-HR`** 服务端，**零 iframe、零硬编码 URL、零密钥落地**。

## 核心特点

1. **单插件自适应角色分身（Adaptive Capability UI）**：
   - 自动扫描内功台宿主 `ctx.tools` 中当前员工获批的 `NeiGong-HR` MCP 工具：
   - **普通员工 / 新人**（仅获批全员 MCP `ngk_hr_employee_2026`）：自动呈现清爽的 **「新人答疑 · 制度问答 · 在线办事」** 三段式服务台；
   - **HR 总监 / HRBP**（获批 HR 专属 MCP `ngk_hr_admin_2026`）：在同一应用内自动解锁 **「经营驾驶舱 · 脱敏花名册 · 写前人工审批台」**，并支持检索全部 4 个知识库（含 `仅 HR 内部可见` 内部指引）。
2. **与内功台原生对话深度融合**：
   - 支持 **`/hr`** 斜杠命令直接提问（`/hr 报到第一天带什么`、`/hr cockpit`、`/hr 统计各部门编制执行率`）；
   - 监听自然对话中的 `hr_*` MCP 工具调用，回合末尾自动渲染带页码引用、脱敏盾牌与轻量 SVG 图表的原生卡片；
   - 原生跟随内功台 **`body[data-ds-dark-theme]` 亮 / 暗双主题**。

## 打包与上架内功台

```bash
# 运行插件单元测试
npm test

# 打包为标准 npm tarball，在内功台「能力中心 → 分享插件」上传并审核上架
npm pack
```

上架后，管理员在内功台后台「企业连接」中登记独立部署的 `NeiGong-HR` MCP 端点（`POST http://<host>:8095/api/hr/mcp/v1`）：
- 将全员令牌 `ngk_hr_employee_2026` 授权给全员；
- 将 HR 专属令牌 `ngk_hr_admin_2026` 仅授权给人力资源部。
