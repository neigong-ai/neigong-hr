# 03-04 · 身份保权与内功台 `ee_jwt` 接入设计

> 本文档记录 `NeiGong-HR` 作为企业自治业务系统，接入 **内功台（DSH-NeiGong）统一入口** 时的生产级身份保权实现规范（**已实现并通过全量自动化 E2E 验证**，源码见 `src/core/ee-jwt.js` 与 `src/api/hr-domain.js`）。

## 1. 为什么从「双静态密钥」演进到「`ee_jwt` 实时员工身份验签」？

| 对比维度 | 静态 Bearer Token 模式（已支持） | 内功台 `ee_jwt` 模式（已上线 · 生产推荐） |
| :--- | :--- | :--- |
| **适用场景** | 独立运行、Octop、Cursor、快速演示 | 企业内功台统一入口生产部署 |
| **内功台连接配置** | 需维护两套连接（全员 Token + HR 专属 Token） | **只需配 1 条 `NeiGong-HR` 企业连接**，自动按当前登录员工分权 |
| **个人身份识别** | 仅知通道类型，需靠参数传 `emp_no`/`actor_id` | 从 JWKS 验签后的 JWT 载荷直接提取 `preferred_username` / `email` |
| **防 IDOR 越权** | 依赖调用方传本人信息 | 服务端强行绑定本人 `emp_no`，完全忽略请求体中伪造的他人 `emp_no` |
| **离职即时停权** | 需人工轮换或下架连接 | 每次调用实时查 `hr_biz.employees.status`，**花名册标记 `离职` 秒级拒权** |
| **审批审计留痕** | 记录为 MCP 服务名 | `hr_audit_logs.actor_name` 精确记录真实操作员工姓名（如 `林舒`） |

## 2. `ee_jwt` 验签与权限还原协议

完全对齐 `DSH-NEIGONG` 官方规范（`platform/docs/ee-jwt.md` 与 `platform/extensions/official/ee-jwt-adapter`）：

1. **配置环境变量**：
   - `NEIGONG_EE_ISSUER`：内功台访问地址（如 `https://ee.corp.com` 或 `http://127.0.0.1:8080`）；
   - `NEIGONG_EE_AUDIENCE`：本系统标识（默认 `neigong-hr`）。
2. **验签流程（`POST /api/hr/mcp/v1` 中间件）**：
   - 收到 `Authorization: Bearer <token>` 后：
     - 若匹配 `public.ng_publish_groups.api_key` → 走兼容静态 Token 链路；
     - 否则若配置了 `NEIGONG_EE_ISSUER` → 按 JWT 头部 `kid` 从 `${NEIGONG_EE_ISSUER}/.well-known/jwks.json` 缓存并验签（校验证书签名、`iss`、`aud`、`exp`、`nbf`）；
   - 验签通过后提取 `preferred_username` 与 `email`，按三级精确匹配：
     1. 查询 `hr_biz.employees`（匹配 `username` 或 `email`）：
        - **未匹配到员工（幽灵账号）** → Fail-Closed，拒绝访问（`-32003`），绝不降级成默认账号；
        - **匹配到员工但 `status = '离职'`** → 零延迟拒权（`-32003`，提示账号已离职停权）；
     2. 查询 `public.ng_users` + `public.ng_project_members` 判断该员工是否为 `hr_admin` / `hrbp`：
        - 是 → 动态授予 `['ask_data', 'ask_doc']`（13 工具 + 4 知识库）；
        - 否 → 动态授予 `['ask_doc']`（7 工具 + 3 全员知识库，并锁定 `boundEmpNo = employee.emp_no`）。
3. **自动化保权测试基线（已覆盖）**：
   - `test/neigong-hr.test.js` 第 9 节内置本地 RS256 JWKS 模拟服务，每次 `npm test` 自动验证：全 13 工具 `annotations.readOnlyHint` 声明、`initialize.instructions`、`sub=system` 系统发现只读隔离、错误 `aud` 拒签、离职员工（`EMP011 韩叙`）秒级拒权、幽灵账号 Fail-Closed、普通员工（`EMP002 林致远`）防 IDOR 强制绑定本人、HR 总监（`EMP031 林舒`）实名审批写入 `hr_audit_logs`。
   - WebUI「MCP 与生态集成」页面提供可视化 `ee_jwt` 配置卡（支持一键 `POST /api/hr/ee-jwt-config/test` 实测 JWKS 公钥拉取）。
