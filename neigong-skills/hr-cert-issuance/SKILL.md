---
name: hr-cert-issuance
description: 协助员工查询或申请官方电子在职/收入证明，或在 HR 批准后查询证明编号、防伪核验码与 PDF 下载地址。
---

# 电子在职证明申请与核验技能

当员工或 HR 在内功台询问「帮我开一份签证用在职证明」「查一下我之前开的证明编号和核验码」时执行：

1. **先查已签发证明（只读）**：
   - 调用 `hr_list_my_certificates` 查看是否已有近期签发的同用途正式 PDF 证明；如有，直接提供 `cert_no`、`verify_code` 与 PDF 下载路径。
2. **发起新证明申请（写前确认）**：
   - 若需新开具，先与员工确认证明用途（如境外签证、落户办理、银行开户），再调用 `hr_propose_change(request_type="employment_cert", reason=..., payload={ purpose })`。
   - 内功台启用 `ee_jwt` 时服务端自动绑定当前真实员工工号，严禁代他人发起申请。
3. **追踪审批状态**：
   - 调用 `hr_list_my_requests` 告知审批进度；HR 审批通过后将自动生成带电子公章与防伪核验码的标准 PDF。
