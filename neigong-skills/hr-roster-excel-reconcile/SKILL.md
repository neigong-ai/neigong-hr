---
name: hr-roster-excel-reconcile
description: 读取 HR 本机《录用名单.xlsx》或考勤表，对比 NeiGong-HR 各部门编制缺口与在岗花名册，输出编制核对报告与合规建议。
---

# 本地 Excel 与 HR 编制花名册核对技能

当 HR 在内功台桌面端拖入本地 Excel/CSV（如录用计划表、花名册更新表、考勤导出表）要求核对编制或异常时执行：

1. **读取本地表格**：解析用户提供的本机 `.xlsx` / `.csv` 文件，提取部门、姓名、岗位、职级或出勤列。
2. **拉取 HR 系统实时快照（只读）**：
   - 调用 `hr_cockpit_summary` 获取各部门 `headcount_budget`、`active_count`、`vacancy`（缺编/超编）。
   - 调用 `hr_list_candidates` 获取当前在招职位与候选人 Offer 审批进度。
   - 若涉及考勤核对，调用 `hr_ask_data` 查询 `hr_biz.attendance_monthly` 汇总。
3. **输出差异核对表**：
   - 明确标出：哪些部门尚有编制余额、哪些拟录用人选会导致超编、哪些字段缺失或不符合公司职级规范。
   - 涉及敏感字段（手机号、证件号、薪酬）时，遵守脱敏输出红线，不向外部会话明文泄露。
