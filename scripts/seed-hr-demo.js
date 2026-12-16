import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { hashPassword, parseDocument } from 'neigong-data';
import { ensureHrSchema } from '../src/core/hr-schema.js';
import { computeMonthlyPayrollRow } from '../src/core/payslip-pdf.js';
import { HR_STORAGE_DIR } from '../src/server/host.js';

const { Pool } = pg;

const DEFAULT_DB_URL =
  process.env.NEIGONG_HR_DATABASE_URL ||
  process.env.NEIGONG_DATABASE_URL ||
  'postgres://neigong@127.0.0.1:55439/neigong_hr';

function addDaysIso(daysOffset) {
  const d = new Date(Date.now() + daysOffset * 86400_000);
  return d.toISOString().slice(0, 10);
}

const DEPARTMENTS = [
  { code: 'ENG', name: '研发中心', leader: '陈默', budget: 12, cc: 'CC-1001' },
  { code: 'PROD', name: '产品设计部', leader: '苏晴', budget: 6, cc: 'CC-1002' },
  { code: 'OPS', name: '内容运营部', leader: '唐越', budget: 6, cc: 'CC-1003' },
  { code: 'GROWTH', name: '商业化增长部', leader: '何嘉', budget: 6, cc: 'CC-1004' },
  { code: 'FIN', name: '财务与法务部', leader: '许宁', budget: 4, cc: 'CC-1005' },
  { code: 'HR', name: '人力资源部', leader: '林舒', budget: 4, cc: 'CC-1006' },
];

// 100% fictionalized clean-room roster for 星河数智科技 (32 employees)
const EMPLOYEES = [
  // ENG (10 active + 1 resigned)
  ['EMP001', '陈默', 'chenmo', 'ENG', '研发中心负责人', 'M3', '正式', '在职', '北京', '2021-03-15', null, addDaysIso(420), 'CEO', '13810010001', 'chenmo@xinghe-demo.local', '110101198803150011', 52000, 'S'],
  ['EMP002', '林致远', 'employee', 'ENG', '资深后端工程师', 'P7', '正式', '在职', '北京', '2022-06-01', null, addDaysIso(180), '陈默', '13810010002', 'employee@xinghe-demo.local', '110101199306010022', 34000, 'A'],
  ['EMP003', '周景行', 'zhoujx', 'ENG', '前端架构师', 'P7', '正式', '在职', '上海', '2022-09-10', null, addDaysIso(310), '陈默', '13810010003', 'zhoujx@xinghe-demo.local', '310101199209100033', 33000, 'A'],
  ['EMP004', '顾南风', 'gunf', 'ENG', '数据平台工程师', 'P6', '正式', '在职', '北京', '2023-04-12', null, addDaysIso(28), '陈默', '13810010004', 'gunf@xinghe-demo.local', '110105199504120044', 26000, 'B+'],
  ['EMP005', '沈清河', 'shenqh', 'ENG', '算法工程师', 'P7', '正式', '在职', '北京', '2023-07-01', null, addDaysIso(540), '陈默', '13810010005', 'shenqh@xinghe-demo.local', '110108199407010055', 38000, 'S'],
  ['EMP006', '赵明澈', 'zhaomc', 'ENG', '测试开发工程师', 'P6', '正式', '在职', '北京', '2023-11-20', null, addDaysIso(620), '林致远', '13810010006', 'zhaomc@xinghe-demo.local', '110102199611200066', 23500, 'B+'],
  ['EMP007', '方屿', 'fangyu', 'ENG', '全栈开发工程师', 'P6', '正式', '试用期', '上海', addDaysIso(-165), addDaysIso(15), addDaysIso(930), '周景行', '13810010007', 'fangyu@xinghe-demo.local', '310104199708180077', 24000, 'A'],
  ['EMP008', '程望', 'chengwang', 'ENG', '运维与安全工程师', 'P6', '正式', '在职', '北京', '2024-02-18', null, addDaysIso(410), '陈默', '13810010008', 'chengwang@xinghe-demo.local', '110106199502180088', 25000, 'B+'],
  ['EMP009', '陆嘉禾', 'lujh', 'ENG', '后端开发实习生', 'P5', '实习', '在职', '北京', addDaysIso(-90), null, addDaysIso(90), '林致远', '13810010009', 'lujh@xinghe-demo.local', '110108200205100099', 8500, 'A'],
  ['EMP010', '温知夏', 'wenzx', 'ENG', '前端驻场工程师', 'P6', '外包', '在职', '上海', '2024-05-06', null, addDaysIso(42), '周景行', '13810010010', 'wenzx@xinghe-demo.local', '310105199605060101', 21000, 'B'],
  ['EMP011', '韩叙', 'hanxu', 'ENG', '后端开发工程师', 'P6', '正式', '离职', '北京', '2022-04-01', null, '2025-03-31', '陈默', '13810010011', 'hanxu@xinghe-demo.local', '110101199404010112', 27000, 'B'],

  // PROD (5 active)
  ['EMP012', '苏晴', 'suqing', 'PROD', '产品设计总监', 'M2', '正式', '在职', '北京', '2021-08-01', null, addDaysIso(380), 'CEO', '13810010012', 'suqing@xinghe-demo.local', '110105198908010123', 42000, 'A'],
  ['EMP013', '叶知秋', 'yezq', 'PROD', '高级产品经理', 'P7', '正式', '在职', '北京', '2022-10-15', null, addDaysIso(220), '苏晴', '13810010013', 'yezq@xinghe-demo.local', '110108199310150134', 31000, 'A'],
  ['EMP014', '姜晚', 'jiangwan', 'PROD', '交互与视觉设计师', 'P6', '正式', '在职', '上海', '2023-03-01', null, addDaysIso(35), '苏晴', '13810010014', 'jiangwan@xinghe-demo.local', '310106199603010145', 24500, 'S'],
  ['EMP015', '宋言', 'songyan', 'PROD', 'AI 产品经理', 'P6', '正式', '试用期', '北京', addDaysIso(-155), addDaysIso(25), addDaysIso(940), '苏晴', '13810010015', 'songyan@xinghe-demo.local', '110102199701220156', 26000, 'A'],
  ['EMP016', '白露', 'bailu', 'PROD', '用户研究专员', 'P5', '正式', '在职', '北京', '2024-07-08', null, addDaysIso(700), '叶知秋', '13810010016', 'bailu@xinghe-demo.local', '110101199907080167', 17500, 'B+'],

  // OPS (5 active + 1 resigned)
  ['EMP017', '唐越', 'tangyue', 'OPS', '内容运营负责人', 'M2', '正式', '在职', '上海', '2021-11-01', null, addDaysIso(510), 'CEO', '13810010017', 'tangyue@xinghe-demo.local', '310101199011010178', 36000, 'A'],
  ['EMP018', '钟灵', 'zhongling', 'OPS', '社区运营经理', 'P6', '正式', '在职', '上海', '2023-01-16', null, addDaysIso(195), '唐越', '13810010018', 'zhongling@xinghe-demo.local', '310104199501160189', 21000, 'B+'],
  ['EMP019', '谢安然', 'xiear', 'OPS', '新媒体内容主编', 'P6', '正式', '在职', '杭州', '2023-08-21', null, addDaysIso(490), '唐越', '13810010019', 'xiear@xinghe-demo.local', '330102199608210190', 22000, 'A'],
  ['EMP020', '黎昕', 'lixin', 'OPS', '活动策划专员', 'P5', '正式', '试用期', '上海', addDaysIso(-148), addDaysIso(32), addDaysIso(950), '钟灵', '13810010020', 'lixin@xinghe-demo.local', '310105199904150201', 16500, 'B+'],
  ['EMP021', '梁辰', 'liangchen', 'OPS', '内容审核外包专员', 'P5', '外包', '在职', '杭州', '2024-03-11', null, addDaysIso(140), '谢安然', '13810010021', 'liangchen@xinghe-demo.local', '330106199803110212', 13000, 'B'],
  ['EMP022', '董青', 'dongqing', 'OPS', '用户运营专员', 'P5', '正式', '离职', '上海', '2023-05-08', null, '2025-02-28', '唐越', '13810010022', 'dongqing@xinghe-demo.local', '310104199805080223', 16000, 'B'],

  // GROWTH (6 active — 满编!)
  ['EMP023', '何嘉', 'hejia', 'GROWTH', '商业化增长总监', 'M2', '正式', '在职', '北京', '2021-05-10', null, addDaysIso(460), 'CEO', '13810010023', 'hejia@xinghe-demo.local', '110105198905100234', 44000, 'S'],
  ['EMP024', '罗明宇', 'luomy', 'GROWTH', '企业大客户总监', 'M1', '正式', '在职', '北京', '2022-07-18', null, addDaysIso(290), '何嘉', '13810010024', 'luomy@xinghe-demo.local', '110101199107180245', 35000, 'A'],
  ['EMP025', '彭思源', 'pengsy', 'GROWTH', '解决方案架构师', 'P7', '正式', '在职', '深圳', '2023-02-06', null, addDaysIso(52), '何嘉', '13810010025', 'pengsy@xinghe-demo.local', '440304199202060256', 33000, 'A'],
  ['EMP026', '严可馨', 'yankx', 'GROWTH', '客户成功经理', 'P6', '正式', '在职', '上海', '2023-09-04', null, addDaysIso(560), '罗明宇', '13810010026', 'yankx@xinghe-demo.local', '310101199509040267', 23000, 'B+'],
  ['EMP027', '袁泽', 'yuanze', 'GROWTH', '渠道拓展经理', 'P6', '正式', '在职', '深圳', '2024-01-15', null, addDaysIso(640), '罗明宇', '13810010027', 'yuanze@xinghe-demo.local', '440305199401150278', 24000, 'B+'],
  ['EMP028', '田恬', 'tiantian', 'GROWTH', '商业分析专员', 'P5', '实习', '在职', '北京', addDaysIso(-60), null, addDaysIso(120), '何嘉', '13810010028', 'tiantian@xinghe-demo.local', '110108200209190289', 7500, 'A'],

  // FIN (2 active — 缺编!)
  ['EMP029', '许宁', 'xuning', 'FIN', '财务与法务总监', 'M2', '正式', '在职', '北京', '2021-06-01', null, addDaysIso(500), 'CEO', '13810010029', 'xuning@xinghe-demo.local', '110102198706010290', 40000, 'A'],
  ['EMP030', '高洁', 'gaojie', 'FIN', '高级税务与合规经理', 'P6', '正式', '在职', '北京', '2023-06-12', null, addDaysIso(390), '许宁', '13810010030', 'gaojie@xinghe-demo.local', '110105199306120301', 25000, 'B+'],

  // HR (2 active)
  ['EMP031', '林舒', 'hr_admin', 'HR', '人力资源总监', 'M2', '正式', '在职', '北京', '2021-04-01', null, addDaysIso(580), 'CEO', '13810010031', 'hr_admin@xinghe-demo.local', '110101198804010312', 39000, 'S'],
  ['EMP032', '夏晴', 'hrbp', 'HR', '高级 HRBP', 'P7', '正式', '在职', '北京', '2022-11-01', null, addDaysIso(340), '林舒', '13810010032', 'hrbp@xinghe-demo.local', '110108199311010323', 28000, 'A'],
];

const HR_KNOWLEDGE_BASES = [
  {
    id: 'kb_hr_onboarding',
    name: '新人入职与答疑手册',
    category: '新人答疑',
    audience: 'all_employees',
    sort_order: 10,
    description: '专为新员工打造：涵盖报到清单、工牌与 VPN/邮箱开通、导师制、30/60/90 天试用期目标以及 20+ 高频新人 FAQ。',
  },
  {
    id: 'kb_hr_attendance',
    name: '考勤休假与日常行政',
    category: '考勤与行政',
    audience: 'all_employees',
    sort_order: 20,
    description: '弹性打卡规则、法定与司龄年假、病假婚育假、加班调休、加班餐补打车与日常行政报销规范。',
  },
  {
    id: 'kb_hr_compensation',
    name: '薪酬福利与职级晋升',
    category: '薪酬与晋升',
    audience: 'all_employees',
    sort_order: 30,
    description: 'P/M 双通道职级体系、春秋两季晋升评审条件、发薪日、年终奖绩效系数与五险一金补贴标准。',
  },
  {
    id: 'kb_hr_internal_sop',
    name: 'HR 内部操作与合规指引',
    category: 'HR内部指引',
    audience: 'hr_only',
    sort_order: 40,
    description: '仅限 HR 内部查阅（全员自助门户与全员 MCP 自动隔离）：入转调离操作规范、劳动合同续签风控与敏感薪酬保密内控 SOP。',
  },
];

const POLICY_DOCS = [
  {
    id: 'doc_hr_onboarding_guide_2026',
    kb_id: 'kb_hr_onboarding',
    filename: '2026新员工入职指南与30天成长手册.md',
    content: `# 星河数智科技 2026 新员工入职指南与 30 天成长手册

## 一、报到第一天（Day 1）必备材料与流程
1. **报到携带材料**：
   - 身份证原件及正反面复印件 1 份；
   - 学历学位证原件（应届生带三方协议或毕业证明）；
   - 近 3 个月二级及以上医院入职体检报告；
   - 上一家单位离职证明原件（社招必备）；
   - 招商银行 I 类储蓄卡（用于工资发放，如无卡可入职后 5 个工作日内补交）。
2. **工牌、门禁与办公电脑领取**：
   - 上午 09:30 至前台签到并领取 **临时访客卡与入职大礼包**，HRBP 协助办理劳动合同签署与工牌拍照（实体工牌当日下午制卡生效，兼具门禁、打印机刷卡与食堂消费功能）；
   - 10:30 前往 IT 服务台签领办公电脑（研发/设计默认配备高配 MacBook Pro，其他岗位提供轻薄本或 Mac 选配）。
3. **企业账号与 VPN 开通**：
   - 报到前 1 个工作日，系统会向个人预留邮箱发送 **统一单点登录（SSO）初始激活邮件**；
   - 激活后即可一键登录企业邮箱（\`name@xinghe-demo.local\`）、飞书协作套件、代码仓库与内网文档中心；
   - 居家或出差访问内网系统时，使用公司预装的 **ZeroTrust VPN 客户端** 扫码 SSO 登录即可，无需单独审批。

## 二、入职导师制（Mentor）与 30 / 60 / 90 天成长节奏
1. **1 对 1 导师配对**：每位新员工入职前，部门均会指派一位资深同事担任 **入职导师（Mentor）**，前两周每周至少进行 2 次 30 分钟同步，帮助快速熟悉业务上下文、代码/文档规范与团队协作者。
2. **试用期成长里程碑**：
   - **第 30 天（融入期）**：完成团队核心系统/文档通读、独立交付 1 个小型需求或项目模块，并与直属主管校准岗位期望；
   - **第 60 天（胜任期）**：能够独立承担常规核心任务，参加 1 次跨部门评审或内部分享，形成阶段性复盘；
   - **第 90–165 天（转正期）**：产出可量化的关键结果，并在试用期满前 15 天提交《试用期转正述职报告》。

## 三、办公生活、餐饮与交通指南
1. **工作日餐饮与加班保障**：公司一楼设有合作餐饮区，每月随工资发放 **600 元餐补与通讯交通补贴**；工作日加班至 **21:00 后**，可在企业打车平台自动领取 **免费打车券**，并享 **45 元/餐加班晚餐补助**（免贴票，按打卡记录次月随薪结算）。
2. **班车与工位行政支持**：工作日早晚高峰提供地铁口接驳班车（08:30–09:50 每 15 分钟一班；18:45–21:15 每 20 分钟一班）。工位增配人体工学椅、外接显示器或文具可在「行政服务台」直接申领。
`,
  },
  {
    id: 'doc_hr_onboarding_faq_2026',
    kb_id: 'kb_hr_onboarding',
    filename: '新员工高频问题FAQ答疑集.md',
    content: `# 星河数智科技 新员工高频问题 FAQ 答疑集

## 一、薪酬发放与五险一金常见问题
1. **Q：新员工什么时候发工资？当月入职怎么算？**
   - A：公司固定在每月 **10 日** 发放上月自然月工资（如遇周末或法定节假日，提前至前一工作日发放）。当月入职按实际出勤工作日折算当月薪资（月薪 ÷ 21.75 × 实际出勤天数）。
2. **Q：五险一金什么时候开始缴纳？公积金比例是多少？**
   - A：每月 **15 日（含）前入职** 的员工，当月即全额缴纳五险一金；15 日后入职的，次月起缴纳（若需衔接社保不断缴，可在报到当日联系 HR 薪酬专员登记）。公司按 **足额基数 + 12% 公积金比例** 顶格缴纳，另赠送全员年度商业补充医疗保险。

## 二、试用期休假、考勤与转正高频答疑
1. **Q：试用期员工可以请年假或带薪病假吗？**
   - A：可以！**带薪病假** 自入职当月起即可享受（每月 1 天全薪病假，需附医院挂号/诊断证明）；**法定带薪年假** 只要累计社会工龄满 1 年即可按本年度剩余日历天数折算使用（通过「员工自助门户 -> 提交休假申请」提交，3 天及以内由直属主管审批）。
2. **Q：忘记打卡或偶尔迟到怎么办？**
   - A：公司实行 **09:00–10:00 弹性打卡**，每月享有 **3 次 15 分钟内迟到免扣款豁免** 与 **2 次漏打卡补卡机会**（需在次月 2 日前提交补卡说明）。
3. **Q：试用期有多长？表现优秀能提前转正吗？**
   - A：标准劳动合同（3 年期）试用期为 **3–6 个月**（以录用通知书为准）。试用期满 **3 个月** 且阶段考核评定为 **A 及以上** 的新员工，可由直属主管提名申请 **提前转正**，经部门负责人与 HR 总监双签批准后立即生效。

## 三、IT 报修、报销与证明开具答疑
1. **Q：办公电脑故障或需要购买正版开发/设计软件怎么办？**
   - A：在飞书搜索「IT 助手」提交工单，硬件故障 **2 小时内响应** 并提供备用机；JetBrains、Figma、Adobe 等团队常用正版软件已采购企业许可，提单经直属主管确认后 1 个工作日内自动授权。
2. **Q：日常费用报销怎么提交？多久打款？**
   - A：差旅、团建及业务垫付费用在费用发生后 **30 天内** 通过财务系统提交电子发票，部门负责人与财务审核通过后，**每周五统一打款至工资卡**。
3. **Q：新员工需要开具在职证明、落户/签证材料怎么办理？**
   - A：直接登录 **NeiGong-HR 员工自助门户**，点击「申请在职 / 收入证明」填写用途即可，HR 人工复核后 **1 个工作日内** 签发带唯一防伪编号的电子证明。
4. **Q：办公电脑和信息安全有哪些红线？**
   - A：严禁关闭电脑磁盘加密与企业安全客户端；严禁将公司源码、设计稿、客户资料或员工个人信息上传至外部公共网盘或未经公司批准的外部 AI 工具。
`,
  },
  {
    id: 'doc_hr_attendance_2026',
    kb_id: 'kb_hr_attendance',
    filename: '2026员工考勤与休假制度.md',
    content: `# 星河数智科技 2026 员工考勤与休假制度

## 一、工作时间与弹性打卡规范
1. 公司实行标准工时与弹性考勤结合制度，标准工作日为每周一至周五，每日有效工时 8 小时（不含午休 1.5 小时）。
2. **弹性打卡窗口**：上午 09:00–10:00 签到，下午 18:30–19:30 签退，满足当日 8 小时有效工时即视为正常出勤。
3. **迟到与豁免规则**：超过 10:00 签到视为迟到；每位员工每月享有 **3 次 15 分钟内免扣款豁免**；单月累计迟到超过 3 次或单次迟到超过 30 分钟，按半小时事假折算。
4. 晚间工作至 21:00 后离岗，次日可顺延至 10:30 弹性签到，且享有免费企业打车券与 45 元/餐加班餐补。

## 二、法定年假与福利年假标准
1. **法定带薪年假**（按累计社会工龄核算）：
   - 累计工作满 1 年不满 10 年：**5 天/年**；
   - 累计工作满 10 年不满 20 年：**10 天/年**；
   - 累计工作满 20 年及以上：**15 天/年**。
2. **司龄福利年假**：在星河数智科技连续服务满 1 年后，每增加 1 年司龄额外赠送 **1 天福利年假**，福利年假最高上限 **5 天/年**（即最高合计 20 天带薪年假）。
3. **年假结转与审批**：当年未使用年假可顺延至次年 3 月 31 日前休完；单次请假 3 天（含）以内由直属主管审批，超过 3 天需加签部门负责人并抄送 HRBP 备案。

## 三、病假、婚假、产假与育儿假
1. **带薪病假**：员工每月享有 **1 天全薪病假**（年度累计最多 12 天），申请时须上传二级及以上医院挂号或诊断证明；超过 12 天部分按法定医疗期标准（基本工资 80%）发放。
2. **婚假**：在职正式员工依法登记结婚，享有 **10 天带薪婚假**（含法定 3 天及地方奖励假），须在领证后 12 个月内一次性休完。
3. **产假与陪产假**：女员工享有 **158 天带薪产假**（难产增加 15 天）；男员工享有 **15 天带薪陪产假**；子女 3 周岁以内，父母每年各享 **5 天带薪育儿假**。

## 四、加班与调休管理
1. 工作日延时加班优先安排调休或发放加班补贴；法定节假日经书面审批加班的，按国家规定支付 **300% 加班工资**；休息日经审批加班的，优先按 **1:1 核算调休假**（有效期 6 个月），未能安排调休的支付 200% 加班工资。
2. 调休最小申请单位为 **0.5 天（4 小时）**，可通过「员工自助门户 -> 提交休假申请」提交，HR 审批后自动同步月度考勤台账。
`,
  },
  {
    id: 'doc_hr_comp_2026',
    kb_id: 'kb_hr_compensation',
    filename: '2026薪酬福利与职级晋升办法.md',
    content: `# 星河数智科技 2026 薪酬福利与职级晋升办法

## 一、职级体系与双通道发展
1. 公司设立 **专业序列（P5–P8）** 与 **管理序列（M1–M3）** 双通道：
   - **P5 初级 / 实习**：在指导下完成模块任务；
   - **P6 骨干专员 / 工程师**：独立负责核心模块或项目交付；
   - **P7 资深专家 / 架构师**：主导跨团队复杂系统架构与关键指标突破；
   - **P8 首席专家**：制定公司级技术或业务中长期战略；
   - **M1–M3 管理序列**：分别对应团队主管、部门总监、中心负责人。
2. 职级晋升窗口每年开放两次，分别为 **4 月（春季评议）** 与 **10 月（秋季评议）**。

## 二、晋升资格与审批门槛
1. **在岗年限与绩效门槛**：
   - 申报晋升需当前职级在岗满 **12 个月**（近两次绩效连续为 S 者可破格满 6 个月申报）；
   - 最近两个考核周期绩效须达到 **至少一次 A 及以上，且无 B- 或 C 记录**。
2. **评审与人工复核机制**：晋升与调薪由部门负责人提名、职级委员会答辩评议，最终结果必须在 **NeiGong-HR 变更审批台** 提交调薪/晋升审批单，经 HR 总监人工复核签批后方可写入人事主库。

## 三、薪酬结构、年终奖与补贴福利
1. **月度固定薪酬**：每月 **10 日** 发放上月薪酬（遇节假日提前至前一工作日）；试用期薪资原则上不低于转正约定月薪的 **80%–100%**（核心校招与 P7 及以上岗位享试用期全薪）。
2. **绩效年终奖**：标准为 **2–4 个月月薪**，与年度绩效挂钩：
   - 绩效 **S**：系数 **1.5–2.0**；
   - 绩效 **A**：系数 **1.2–1.4**；
   - 绩效 **B+**：系数 **1.0**；
   - 绩效 **B**：系数 **0.6–0.8**；
   - 绩效 **C**：不发放年终奖并启动绩效改进计划（PIP）。
3. **福利补贴**：全员足额缴纳五险一金（公积金比例 12%）、年度商业补充医疗保险、每月 600 元餐补与通讯交通补贴、年度深度体检与 3000 元/年学习培训基金。
`,
  },
  {
    id: 'doc_hr_lifecycle_2026',
    kb_id: 'kb_hr_internal_sop',
    filename: '员工入转调离与合同管理规范.md',
    content: `# 星河数智科技 员工入转调离与合同管理规范（HR 内部操作手册）

## 一、试用期管理与转正流程
1. **试用期时长**：劳动合同期限 3 年的，试用期不超过 **6 个月**（标准执行 3–6 个月，具体以录用通知书为准）。
2. **转正考核时间线**：
   - **试用期满前 30 天**：NeiGong-HR 驾驶舱自动触发「试用期即将到期」预警，HRBP 提醒直属主管启动转正评估；
   - **试用期满前 15 天**：员工提交转正述职报告，直属主管完成 360 评估与面谈；
   - **试用期满前 5 天**：由 HRBP 或 AI 助手在「变更审批台」起草《试用期转正审批单》，核对工号、岗位、转正绩效与薪资快照，经 **HR 人工批准执行** 后，员工状态正式更新为「在职」。
3. **提前转正条件**：试用期满 3 个月且考核表现突出（直属主管评定 A 及以上）的，可申请提前转正，须部门负责人与 HR 总监双签。

## 二、内部调岗与活水机制
1. 在当前岗位连续服务满 **12 个月** 且最近一次绩效为 **B+ 及以上** 的正式员工，可申请公司内部活水调岗。
2. 调岗须经接收部门面试通过、原部门负责人确认交接周期（最长不超过 30 天），并由 HRBP 在变更审批台提交《部门调岗审批单》，审批通过后统一更新部门归属、直属主管与成本中心。

## 三、劳动合同续签与到期预警
1. 首次劳动合同期限一般为 **3 年**；连续订立二次固定期限劳动合同后，符合法定条件的签订无固定期限劳动合同。
2. **续签提前通知期**：HR 须在劳动合同到期前 **60 天** 启动续签意向确认（驾驶舱自动推送 60 天内到期预警），并在到期前 **30 天** 完成续签协议签署或书面不续签通知。

## 四、离职办理与档案交接
1. **主动离职通知期**：正式员工须提前 **30 天** 书面提出离职申请；试用期员工须提前 **3 天** 书面通知。离职当日完成工作交接、设备归还、权限回收与社保停缴确认，并在审批台完成《离职办理单》归档。
`,
  },
  {
    id: 'doc_hr_internal_compliance_2026',
    kb_id: 'kb_hr_internal_sop',
    filename: 'HR敏感数据保密与劳动合规内控SOP.md',
    content: `# HR 敏感数据保密与劳动合规内控 SOP（仅限 HR 内部）

## 一、敏感字段分级与脱敏红线
1. 员工个人基本月薪（base_salary）、身份证号（id_card）、手机号（phone）属于 **机密级（L3）敏感字段**。
2. 所有面向普通员工的自助门户与全员 MCP 通道，必须强制配置 \`audience = all_employees\` 隔离守卫，**严禁挂载花名册数据库，也严禁检索本内部指引知识库**。
3. HR 日常通过 AI 问数分析组织成本时，系统自动对明细列启用脱敏（手机号/证件号掩码、月薪仅聚合禁明细）；导出明文薪酬报税表须经 HR 总监书面审批并记录审计日志。

## 二、PIP 绩效改进与劳动争议预防指引
1. 针对考核评定为 C 的员工启动绩效改进计划（PIP）时，HRBP 须留存书面的改进目标确认函、双周辅导记录及客观交付物证据，严禁口头单方解除合同。
2. 涉及协商解除劳动合同的补偿方案（N / N+1），均须经法务与 HR 总监双重核准后方可开展离职面谈。
`,
  },
];

export async function seedHrDemo(databaseUrl = DEFAULT_DB_URL) {
  const pool = new Pool({ connectionString: databaseUrl });
  try {
    await ensureHrSchema(pool);

    // 1. Seed 3 HR Roles (hr_admin, hrbp, employee)
    const users = [
      ['usr_hr_admin', 'hr_admin', '林舒 · 人力总监', 'hr_admin@xinghe-demo.local', 'HrAdmin@NeiGong2026!', true, true],
      ['usr_hrbp', 'hrbp', '夏晴 · 高级 HRBP', 'hrbp@xinghe-demo.local', 'Hrbp@NeiGong2026!', false, true],
      ['usr_employee', 'employee', '林致远 · 研发工程师', 'employee@xinghe-demo.local', 'Employee@NeiGong2026!', false, false],
    ];
    for (const [id, username, fullName, email, pwd, isAdmin, canCreate] of users) {
      await pool.query(
        `INSERT INTO public.ng_users (id, username, full_name, email, password_hash, is_admin, can_create_project, is_active)
         VALUES ($1,$2,$3,$4,$5,$6,$7,true)
         ON CONFLICT (username) DO UPDATE SET full_name=EXCLUDED.full_name, email=EXCLUDED.email, is_admin=EXCLUDED.is_admin`,
        [id, username, fullName, email, hashPassword(pwd), isAdmin, canCreate],
      );
    }

    // 2. Seed HR Project Workspace
    const projectId = 'proj_hr_main';
    await pool.query(
      `INSERT INTO public.ng_projects (id, name, description, created_by)
       VALUES ($1,$2,$3,'usr_hr_admin')
       ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, description=EXCLUDED.description`,
      [projectId, '星河数智科技 · 人力资源中心', '独立 AI 人力资源操作系统工作区：覆盖组织花名册、考勤与编制分析、人事制度知识库、变更审批台与全员自助门户。'],
    );

    const memberships = [
      ['mem_hr_admin', 'usr_hr_admin', 'project_admin'],
      ['mem_hrbp', 'usr_hrbp', 'project_maintainer'],
      ['mem_hr_emp', 'usr_employee', 'viewer'],
    ];
    for (const [mid, uid, role] of memberships) {
      await pool.query(
        `INSERT INTO public.ng_project_members (id, project_id, user_id, role)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (project_id, user_id) DO UPDATE SET role=EXCLUDED.role`,
        [mid, projectId, uid, role],
      );
    }

    // 3. Seed HR Departments, 32 Fictional Employees & 3 Months Attendance
    for (const d of DEPARTMENTS) {
      await pool.query(
        `INSERT INTO hr_biz.departments (dept_code, dept_name, leader_name, headcount_budget, cost_center)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (dept_code) DO UPDATE SET dept_name=EXCLUDED.dept_name, leader_name=EXCLUDED.leader_name, headcount_budget=EXCLUDED.headcount_budget`,
        [d.code, d.name, d.leader, d.budget, d.cc],
      );
    }

    for (const e of EMPLOYEES) {
      await pool.query(
        `INSERT INTO hr_biz.employees
         (emp_no, full_name, username, dept_code, job_title, job_level, employment_type, status, city, hire_date, probation_end_date, contract_end_date, manager_name, phone, email, id_card, base_salary, perf_rating)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
         ON CONFLICT (emp_no) DO NOTHING`,
        e,
      );
    }

    const months = ['2026-01', '2026-02', '2026-03'];
    for (let idx = 0; idx < EMPLOYEES.length; idx++) {
      const emp = EMPLOYEES[idx];
      if (emp[7] === '离职') continue;
      for (let mIdx = 0; mIdx < months.length; mIdx++) {
        const workDays = mIdx === 1 ? 18 : 22;
        const leaveDays = (idx + mIdx) % 7 === 0 ? 1 : (idx + mIdx) % 11 === 0 ? 0.5 : 0;
        const lateCount = (idx + mIdx) % 6 === 0 ? 1 : 0;
        const overtime = emp[3] === 'ENG' || emp[3] === 'GROWTH' ? 8 + ((idx * 3 + mIdx * 2) % 12) : 3 + ((idx + mIdx) % 6);
        await pool.query(
          `INSERT INTO hr_biz.attendance_monthly (emp_no, stat_month, work_days, actual_days, late_count, leave_days, overtime_hours)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT (emp_no, stat_month) DO NOTHING`,
          [emp[0], months[mIdx], workDays, Math.max(10, workDays - leaveDays), lateCount, leaveDays, overtime],
        );
      }
    }

    // 4. Register HR Core PostgreSQL Datasource with Strict Column-Level Privacy Masking!
    const parsedDb = new URL(databaseUrl);
    const dsId = 'ds_hr_core_pg';
    await pool.query(
      `INSERT INTO public.ng_datasources
       (id, project_id, name, db_type, host, port, database_name, username, password, description, status, created_by)
       VALUES ($1,$2,$3,'postgresql',$4,$5,$6,$7,$8,$9,'ready','usr_hr_admin')
       ON CONFLICT (id) DO UPDATE SET host=EXCLUDED.host, port=EXCLUDED.port, database_name=EXCLUDED.database_name`,
      [
        dsId,
        projectId,
        '人事主库（hr_biz · 已启用脱敏守卫）',
        parsedDb.hostname || '127.0.0.1',
        Number(parsedDb.port || 5432),
        parsedDb.pathname.replace(/^\//, '') || 'neigong_hr',
        decodeURIComponent(parsedDb.username || 'neigong'),
        decodeURIComponent(parsedDb.password || ''),
        '包含组织编制表、员工花名册表与月度考勤表；默认对手机号、身份证号、基本月薪开启字段级脱敏。',
      ],
    );

    const tableSchemas = [
      {
        id: 'tbl_hr_departments',
        table_name: 'departments',
        display_name: '部门与编制预算表',
        description: '记录各部门名称、负责人、年度编制预算（headcount_budget）与成本中心。',
        row_count: 6,
        columns: [
          { name: 'dept_code', type: 'text', comment: '部门编码（主键）', mask_rule: 'none' },
          { name: 'dept_name', type: 'text', comment: '部门名称', mask_rule: 'none' },
          { name: 'leader_name', type: 'text', comment: '部门负责人', mask_rule: 'none' },
          { name: 'headcount_budget', type: 'integer', comment: '编制预算人数', mask_rule: 'none' },
          { name: 'cost_center', type: 'text', comment: '成本中心编码', mask_rule: 'none' },
        ],
      },
      {
        id: 'tbl_hr_employees',
        table_name: 'employees',
        display_name: '员工花名册表',
        description: '企业人员在岗、试用期、离职、职级、绩效、合同与薪酬主表（敏感列已强制脱敏）。',
        row_count: 32,
        columns: [
          { name: 'emp_no', type: 'text', comment: '员工工号（主键）', mask_rule: 'none' },
          { name: 'full_name', type: 'text', comment: '员工姓名', mask_rule: 'none' },
          { name: 'dept_code', type: 'text', comment: '所属部门编码', mask_rule: 'none' },
          { name: 'job_title', type: 'text', comment: '岗位名称', mask_rule: 'none' },
          { name: 'job_level', type: 'text', comment: '职级（P5-P8 / M1-M3）', mask_rule: 'none' },
          { name: 'employment_type', type: 'text', comment: '用工类型（正式/实习/外包）', mask_rule: 'none' },
          { name: 'status', type: 'text', comment: '在岗状态（在职/试用期/离职）', mask_rule: 'none' },
          { name: 'city', type: 'text', comment: '工作城市', mask_rule: 'none' },
          { name: 'hire_date', type: 'date', comment: '入职日期', mask_rule: 'none' },
          { name: 'probation_end_date', type: 'date', comment: '试用期到期日', mask_rule: 'none' },
          { name: 'contract_end_date', type: 'date', comment: '劳动合同到期日', mask_rule: 'none' },
          { name: 'phone', type: 'text', comment: '手机号（受控脱敏）', mask_rule: 'phone' },
          { name: 'id_card', type: 'text', comment: '证件号（受控脱敏）', mask_rule: 'id_card' },
          { name: 'base_salary', type: 'numeric', comment: '基本月薪（仅允许聚合，禁明细输出）', mask_rule: 'hide_detail' },
          { name: 'perf_rating', type: 'text', comment: '最近绩效等级（S/A/B+/B/C）', mask_rule: 'none' },
        ],
      },
      {
        id: 'tbl_hr_attendance',
        table_name: 'attendance_monthly',
        display_name: '月度考勤与加班汇总表',
        description: '按月记录员工应出勤天数、实出勤天数、迟到次数、请假天数与加班工时。',
        row_count: 90,
        columns: [
          { name: 'emp_no', type: 'text', comment: '员工工号', mask_rule: 'none' },
          { name: 'stat_month', type: 'text', comment: '考勤月份（YYYY-MM）', mask_rule: 'none' },
          { name: 'work_days', type: 'integer', comment: '应出勤天数', mask_rule: 'none' },
          { name: 'actual_days', type: 'numeric', comment: '实际出勤天数', mask_rule: 'none' },
          { name: 'late_count', type: 'integer', comment: '迟到次数', mask_rule: 'none' },
          { name: 'leave_days', type: 'numeric', comment: '请假天数', mask_rule: 'none' },
          { name: 'overtime_hours', type: 'numeric', comment: '月度加班小时数', mask_rule: 'none' },
        ],
      },
    ];

    for (const t of tableSchemas) {
      await pool.query(
        `INSERT INTO public.ng_table_schemas
         (id, project_id, datasource_id, schema_name, table_name, display_name, description, is_enabled, columns_json, row_count)
         VALUES ($1,$2,$3,'hr_biz',$4,$5,$6,true,$7::jsonb,$8)
         ON CONFLICT (id) DO UPDATE SET display_name=EXCLUDED.display_name, description=EXCLUDED.description, columns_json=EXCLUDED.columns_json`,
        [t.id, projectId, dsId, t.table_name, t.display_name, t.description, JSON.stringify(t.columns), t.row_count],
      );
    }

    // 5. Seed HR Semantic Layer (MDL Relations, Metrics, Vanna SQL Examples, Glossary)
    const relations = [
      ['rel_hr_emp_dept', 'employees', 'dept_code', 'departments', 'dept_code', 'N:1', '员工归属部门及编制'],
      ['rel_hr_att_emp', 'attendance_monthly', 'emp_no', 'employees', 'emp_no', 'N:1', '月度考勤关联员工信息'],
    ];
    for (const [id, ft, fc, tt, tc, jtype, desc] of relations) {
      await pool.query(
        `INSERT INTO public.ng_table_relations (id, project_id, datasource_id, from_table, from_column, to_table, to_column, join_type, description)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (id) DO NOTHING`,
        [id, projectId, dsId, ft, fc, tt, tc, jtype, desc],
      );
    }

    const metrics = [
      ['met_hr_budget_rate', '编制执行率', ['满编率', 'HC执行率'], '组织编制', "ROUND(COUNT(CASE WHEN e.status IN ('在职','试用期') THEN 1 END)::numeric / NULLIF(d.headcount_budget,0) * 100, 1)", '各部门当前在岗（含试用期）人数占编制预算百分比', ['departments', 'employees']],
      ['met_hr_turnover', '部门离职率', ['离职率'], '人才流失', "ROUND(COUNT(CASE WHEN status='离职' THEN 1 END)::numeric / NULLIF(COUNT(*),0) * 100, 1)", '离职人员占总历史在册人数比例', ['employees']],
      ['met_hr_avg_overtime', '人均月加班工时', ['平均加班时长'], '考勤工时', 'ROUND(AVG(overtime_hours)::numeric, 1)', '月度考勤表中员工人均加班小时数', ['attendance_monthly']],
      ['met_hr_active_count', '在岗总人数', ['在职人数', 'Headcount'], '组织编制', "COUNT(*) FILTER (WHERE status IN ('在职','试用期'))", '当前在职及试用期在岗员工总数', ['employees']],
    ];
    for (const [id, name, aliases, category, formula, desc, relatedTables] of metrics) {
      await pool.query(
        `INSERT INTO public.ng_metrics (id, project_id, datasource_id, name, aliases_json, category, sql_formula, description, related_tables_json, is_verified, is_active)
         VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9::jsonb,true,true)
         ON CONFLICT (id) DO NOTHING`,
        [id, projectId, dsId, name, JSON.stringify(aliases), category, formula, desc, JSON.stringify(relatedTables)],
      );
    }

    const sqlExamples = [
      [
        'ex_hr_dept_budget',
        '统计各部门在岗人数、编制预算与编制执行率',
        `SELECT d.dept_name AS 部门, d.headcount_budget AS 编制预算, COUNT(e.emp_no) FILTER (WHERE e.status IN ('在职','试用期')) AS 在岗人数, ROUND(COUNT(e.emp_no) FILTER (WHERE e.status IN ('在职','试用期'))::numeric / NULLIF(d.headcount_budget,0) * 100, 1) AS 编制执行率_pct FROM hr_biz.departments d LEFT JOIN hr_biz.employees e ON e.dept_code = d.dept_code GROUP BY d.dept_code, d.dept_name, d.headcount_budget ORDER BY 在岗人数 DESC`,
        '按部门汇总在岗（含试用期）人数与年度编制预算对比',
        ['部门', '编制', '人数', '执行率'],
      ],
      [
        'ex_hr_probation_list',
        '查询当前试用期员工名单及试用期到期日',
        `SELECT e.emp_no AS 工号, e.full_name AS 姓名, d.dept_name AS 部门, e.job_title AS 岗位, e.job_level AS 职级, e.probation_end_date AS 试用期到期日, e.perf_rating AS 阶段绩效 FROM hr_biz.employees e JOIN hr_biz.departments d ON d.dept_code = e.dept_code WHERE e.status = '试用期' ORDER BY e.probation_end_date ASC`,
        '筛选当前试用期员工并按到期日期升序排列',
        ['试用期', '转正', '名单'],
      ],
      [
        'ex_hr_level_dist',
        '统计在岗员工的职级分布人数',
        `SELECT job_level AS 职级, COUNT(*) AS 人数 FROM hr_biz.employees WHERE status IN ('在职','试用期') GROUP BY job_level ORDER BY 人数 DESC`,
        '按职级统计当前在岗人数分布',
        ['职级', '分布', '金字塔'],
      ],
      [
        'ex_hr_overtime_dept',
        '按部门统计最近一个月人均加班时长与迟到次数',
        `SELECT d.dept_name AS 部门, ROUND(AVG(a.overtime_hours)::numeric, 1) AS 人均加班小时, SUM(a.late_count) AS 迟到总次数 FROM hr_biz.attendance_monthly a JOIN hr_biz.employees e ON e.emp_no = a.emp_no JOIN hr_biz.departments d ON d.dept_code = e.dept_code WHERE a.stat_month = (SELECT MAX(stat_month) FROM hr_biz.attendance_monthly) GROUP BY d.dept_name ORDER BY 人均加班小时 DESC`,
        '统计最新考勤月份各部门人均加班工时与迟到次数',
        ['考勤', '加班', '迟到', '部门'],
      ],
      [
        'ex_hr_perf_dist',
        '统计各绩效等级的在岗员工人数占比',
        `SELECT perf_rating AS 绩效等级, COUNT(*) AS 人数, ROUND(COUNT(*)::numeric * 100 / NULLIF(SUM(COUNT(*)) OVER(), 0), 1) AS 占比_pct FROM hr_biz.employees WHERE status IN ('在职','试用期') GROUP BY perf_rating ORDER BY 人数 DESC`,
        '按绩效评级统计在岗人数与分布比例',
        ['绩效', '分布', '占比'],
      ],
    ];
    for (const [id, question, sql, explanation, tags] of sqlExamples) {
      await pool.query(
        `INSERT INTO public.ng_sql_examples (id, project_id, datasource_id, question, sql_query, explanation, tags_json, source, is_active)
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,'seed',true)
         ON CONFLICT (id) DO NOTHING`,
        [id, projectId, dsId, question, sql, explanation, JSON.stringify(tags)],
      );
    }

    const glossary = [
      ['glo_hr_active', '在岗员工', ['在职人员', '现有人数', 'Headcount'], "hr_biz.employees 中 status IN ('在职', '试用期') 的全部员工，不包含已离职员工。", "status IN ('在职', '试用期')"],
      ['glo_hr_budget', '编制执行率', ['满编率', 'HC 达成率'], '部门在岗人数 ÷ 部门年度编制预算（headcount_budget）× 100%。', ''],
      ['glo_hr_mask', '敏感字段脱敏', ['隐私保护', '薪酬脱敏'], 'phone、id_card、base_salary 均受脱敏守卫保护，严禁明文下发给普通员工或外部通道。', ''],
    ];
    for (const [id, term, synonyms, definition, filterSql] of glossary) {
      await pool.query(
        `INSERT INTO public.ng_glossary (id, project_id, term, synonyms_json, definition, filter_sql, scope, is_active)
         VALUES ($1,$2,$3,$4::jsonb,$5,$6,'project',true)
         ON CONFLICT (id) DO NOTHING`,
        [id, projectId, term, JSON.stringify(synonyms), definition, filterSql],
      );
    }

    // 6. Seed 4 Specialized HR Knowledge Bases (with Audience Visibility Isolation) & 6 Rich Documents
    // Cleanly migrate legacy single kb_hr_policies if present from older seed
    await pool.query(`DELETE FROM public.ng_knowledge_bases WHERE id='kb_hr_policies' AND project_id=$1`, [projectId]);

    for (const kb of HR_KNOWLEDGE_BASES) {
      await pool.query(
        `INSERT INTO public.ng_knowledge_bases (id, project_id, name, description, parse_strategy, created_by)
         VALUES ($1,$2,$3,$4,'pageindex_hybrid','usr_hr_admin')
         ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, description=EXCLUDED.description`,
        [kb.id, projectId, kb.name, kb.description],
      );
      await pool.query(
        `INSERT INTO public.hr_kb_profiles (kb_id, project_id, category, audience, sort_order)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (kb_id) DO UPDATE SET category=EXCLUDED.category, audience=EXCLUDED.audience, sort_order=EXCLUDED.sort_order`,
        [kb.id, projectId, kb.category, kb.audience, kb.sort_order],
      );
    }

    fs.mkdirSync(HR_STORAGE_DIR, { recursive: true });
    for (const doc of POLICY_DOCS) {
      const targetKbId = doc.kb_id;
      const { rows: existingDoc } = await pool.query(`SELECT id, kb_id FROM public.ng_documents WHERE id=$1`, [doc.id]);
      if (existingDoc.length && existingDoc[0].kb_id === targetKbId) continue;
      if (existingDoc.length) {
        await pool.query(`DELETE FROM public.ng_documents WHERE id=$1`, [doc.id]);
      }

      const buf = Buffer.from(doc.content, 'utf8');
      const fileHash = createHash('sha256').update(buf).digest('hex');
      const savedPath = path.join(HR_STORAGE_DIR, `${doc.id}_${doc.filename}`);
      fs.writeFileSync(savedPath, buf);

      const parsed = await parseDocument({
        filename: doc.filename,
        buffer: buf,
        mimeType: 'text/markdown',
        filePath: savedPath,
        chunkConfig: { strategy: 'semantic', chunk_size: 480, chunk_overlap: 60, preserve_tables: true, render_pages: false },
      });

      await pool.query(
        `INSERT INTO public.ng_documents
         (id, project_id, kb_id, filename, mime_type, file_size, page_count, pages_json, tree_index_json, status, file_path, file_hash, parse_stage, parse_progress, parse_meta_json, created_by)
         VALUES ($1,$2,$3,$4,'text/markdown',$5,$6,$7::jsonb,$8::jsonb,'ready',$9,$10,'ready',100,$11::jsonb,'usr_hr_admin')`,
        [
          doc.id,
          projectId,
          targetKbId,
          doc.filename,
          buf.length,
          parsed.pageCount,
          JSON.stringify(parsed.pages),
          JSON.stringify(parsed.tree),
          savedPath,
          fileHash,
          JSON.stringify(parsed.meta || {}),
        ],
      );

      for (const ch of parsed.chunks) {
        await pool.query(
          `INSERT INTO public.ng_doc_chunks (id, project_id, kb_id, document_id, page_no, chunk_index, heading, content, keywords, section_path, chunk_type, token_count)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [
            `chk_${doc.id}_${ch.chunk_index}`,
            projectId,
            targetKbId,
            doc.id,
            ch.page_no,
            ch.chunk_index,
            ch.heading || '',
            ch.content,
            ch.keywords || '',
            ch.section_path || '',
            ch.chunk_type || 'text',
            ch.token_count || 0,
          ],
        );
      }
    }

    // 7. Seed 2 Isolated HR MCP Services (HR Admin vs All-Employee Policy Self-Service)
    const allKbIds = HR_KNOWLEDGE_BASES.map((k) => k.id);
    const employeeKbIds = HR_KNOWLEDGE_BASES.filter((k) => k.audience === 'all_employees').map((k) => k.id);
    const mcpGroups = [
      [
        'pub_hr_admin_mcp',
        'HR 经营分析与审批 MCP',
        '面向内功台 HR 专属应用、HRBP 桌面端与 Cursor：开放组织问数（自动脱敏）、驾驶舱指标、全部 4 个知识库溯源及待审批单起草能力。',
        'ngk_hr_admin_2026',
        ['ask_data', 'ask_doc'],
        [dsId],
        allKbIds,
      ],
      [
        'pub_hr_employee_mcp',
        '全员制度与新人答疑 MCP',
        '面向全员内功台 / Octop 自助助手：开放新人入职答疑、考勤与薪酬全员知识库及证明/休假申请，彻底隔离花名册、薪酬与 HR 内部库。',
        'ngk_hr_employee_2026',
        ['ask_doc'],
        [],
        employeeKbIds,
      ],
    ];
    for (const [id, name, desc, apiKey, modes, dsIds, kbIds] of mcpGroups) {
      await pool.query(
        `INSERT INTO public.ng_publish_groups
         (id, project_id, name, description, api_key, allowed_modes_json, bound_datasource_ids_json, bound_kb_ids_json, is_enabled, created_by)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,true,'usr_hr_admin')
         ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, description=EXCLUDED.description, allowed_modes_json=EXCLUDED.allowed_modes_json`,
        [id, projectId, name, desc, apiKey, JSON.stringify(modes), JSON.stringify(dsIds), JSON.stringify(kbIds)],
      );
    }

    // 8. Seed Default Demo LLM Model Entry & HR Agent Settings
    await pool.query(
      `INSERT INTO public.ng_models (id, project_id, name, provider, category, model_name, api_base, api_key, is_default, is_enabled)
       VALUES ('mdl_hr_deepseek', $1, 'DeepSeek-V3（可配置 API Key 启用流式推理）', 'deepseek', 'llm', 'deepseek-chat', 'https://api.deepseek.com/v1', '', true, true)
       ON CONFLICT (id) DO NOTHING`,
      [projectId],
    );

    await pool.query(
      `INSERT INTO public.ng_agent_settings (project_id, system_rules, output_format, preset_questions_json, default_llm_model_id)
       VALUES ($1, $2, $3, $4::jsonb, 'mdl_hr_deepseek')
       ON CONFLICT (project_id) DO NOTHING`,
      [
        projectId,
        '你是星河数智科技的人力资源智能助手。所有结构化查询严格遵循只读与敏感字段脱敏守卫；涉及转正、调岗、调薪等写操作一律只能起草待审批单（pending），绝不可直接写库。',
        '优先输出清晰结论、关键数据表与政策页码角标，并给出下一步管理建议。',
        JSON.stringify([
          '统计各部门在岗人数、编制预算与编制执行率',
          '查询当前试用期员工名单及试用期到期日，并说明转正考核流程',
          '按部门统计最近一个月人均加班时长与迟到次数',
          '员工年假天数和司龄福利年假怎么计算？',
        ]),
      ],
    );

    // 9. Seed 3 Realistic Human-in-the-Loop Change Requests (2 pending + 1 historical approved)
    const { rows: reqCount } = await pool.query(`SELECT count(*)::int AS c FROM public.hr_change_requests WHERE project_id=$1`, [projectId]);
    if ((reqCount[0]?.c || 0) === 0) {
      await pool.query(
        `INSERT INTO public.hr_change_requests
         (id, project_id, request_type, title, target_emp_no, target_emp_name, requester_id, requester_name, source, reason, before_snapshot, payload_json, status)
         VALUES
         ('hreq_demo_probation_01', $1, 'confirm_probation', '试用期转正 · 方屿', 'EMP007', '方屿', 'usr_hrbp', '夏晴 · 高级 HRBP', 'hr_web',
          '方屿试用期满前 15 天述职评定为 A，直属主管周景行建议按期转正。',
          '{"emp_no":"EMP007","full_name":"方屿","dept_name":"研发中心","job_title":"全栈开发工程师","job_level":"P6","status":"试用期"}'::jsonb,
          '{"new_status":"在职","new_level":"P6"}'::jsonb, 'pending'),
         ('hreq_demo_transfer_02', $1, 'transfer', '内部活水调岗 · 白露', 'EMP016', '白露', 'usr_hrbp', '夏晴 · 高级 HRBP', 'mcp:HR 经营分析与审批 MCP',
          '员工通过内容运营部内部活水面试，双方负责人确认 2 周内完成交接。',
          '{"emp_no":"EMP016","full_name":"白露","dept_name":"产品设计部","job_title":"用户研究专员","job_level":"P5","status":"在职"}'::jsonb,
          '{"new_dept_code":"OPS","new_dept_name":"内容运营部","new_job_title":"高级用户增长专员","new_manager_name":"唐越"}'::jsonb, 'pending'),
         ('hreq_demo_cert_03', $1, 'employment_cert', '在职 / 收入证明 · 林致远', 'EMP002', '林致远', 'usr_employee', '林致远 · 研发工程师', 'employee_portal',
          '个人办理境外商务签证需提供中英文在职证明。',
          '{"emp_no":"EMP002","full_name":"林致远","dept_name":"研发中心","job_title":"资深后端工程师","job_level":"P7","status":"在职"}'::jsonb,
          '{"purpose":"商务签证办理","include_salary":false}'::jsonb, 'pending')`,
        [projectId],
      );

      await pool.query(
        `INSERT INTO public.hr_audit_logs
         (id, project_id, actor_id, actor_name, actor_role, action, target_type, target_id, summary, detail_json)
         VALUES
         ('haud_demo_init_01', $1, 'usr_hr_admin', '林舒 · 人力总监', 'hr_admin', 'system.seed', 'workspace', $1,
          '初始化星河数智科技 HR 工作区：导入 6 个部门、32 份脱敏花名册档案、3 份核心人事制度与双隔离 MCP 服务', '{}'::jsonb),
         ('haud_demo_init_02', $1, 'usr_hrbp', '夏晴 · 高级 HRBP', 'hrbp', 'approval.create', 'hr_change_request', 'hreq_demo_probation_01',
          '提交待审批变更单「试用期转正 · 方屿」（需人工核对前后快照后生效）', '{"target_emp_no":"EMP007"}'::jsonb)`,
        [projectId],
      );
    }

    // 10. Seed Realistic Clean-Room Recruiting Openings, Candidates & Sample Verified Certificate
    const openings = [
      ['job_eng_platform', 'ENG', '高级平台后端工程师（Go / Node）', 'P7', '北京', 2, '30K–42K', '陈默', 'open', '熟悉分布式后端、PostgreSQL、MCP/Agent 协议与企业权限治理，5年以上研发经验。'],
      ['job_prod_ai', 'PROD', '企业级 AI 产品经理', 'P6', '北京', 1, '24K–34K', '苏晴', 'open', '具备 B 端 SaaS 或企业效率工具产品设计经验，熟悉 RAG 与工作流编排。'],
      ['job_fin_compliance', 'FIN', '高级法务与数据合规经理', 'P6', '北京', 1, '24K–32K', '许宁', 'open', '熟悉劳动法、个人信息保护法与企业内控审计，具备互联网或软件行业经验。'],
    ];
    for (const o of openings) {
      await pool.query(
        `INSERT INTO hr_biz.job_openings (id, dept_code, title, job_level, city, headcount, salary_range, hiring_manager, status, requirements)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (id) DO NOTHING`,
        o,
      );
    }

    const candidates = [
      [
        'cand_demo_01',
        'job_eng_platform',
        '沈砚舟',
        '13910020101',
        'shenyanzhou@example-cand.local',
        '北京',
        '硕士',
        6.5,
        '云脉智联科技',
        ['Go', 'Node.js', 'PostgreSQL', 'Kubernetes', 'MCP'],
        '沈砚舟_高级后端工程师简历.pdf',
        '姓名：沈砚舟\n城市：北京\n学历：硕士（计算机科学）\n工作经验：6.5 年后端架构与企业网关研发经验\n技术栈：Go、Node.js、PostgreSQL、Redis、Kubernetes、MCP 协议。\n曾主导企业级统一身份网关与多租户权限体系建设。',
        'interview',
        '内推',
        [
          {
            id: 'eval_demo_01',
            interviewer: '陈默 · 研发中心负责人',
            round: '技术终面',
            score: 5,
            recommendation: '强烈推荐',
            comment: '分布式与安全鉴权功底扎实，对 JWT/JWKS 与多系统权限隔离理解透彻，建议直接发起 Offer 审批。',
            created_at: new Date(Date.now() - 86400 * 1000).toISOString(),
          },
        ],
      ],
      [
        'cand_demo_02',
        'job_prod_ai',
        '江疏影',
        '13910020102',
        'jiangsy@example-cand.local',
        '上海',
        '本科',
        5.0,
        '明途协作软件',
        ['RAG', 'Agent', 'Figma', 'SQL'],
        '江疏影_AI产品经理.pdf',
        '姓名：江疏影\n城市：上海\n学历：本科\n工作经验：5 年企业协作与知识库产品经验\n熟悉 PageIndex 文档解析、多知识库权限隔离与企业审批流设计。',
        'screening',
        '社招直投',
        [],
      ],
      [
        'cand_demo_03',
        'job_fin_compliance',
        '陆明远',
        '13910020103',
        'lumy@example-cand.local',
        '北京',
        '硕士',
        4.5,
        '恒信合规咨询',
        ['劳动法', '风控', '财务合规'],
        '陆明远_合规经理简历.docx',
        '姓名：陆明远\n城市：北京\n学历：法学硕士\n工作经验：4.5 年企业劳动合规、数据脱敏与审计内控经验。',
        'new',
        '猎头推荐',
        [],
      ],
    ];
    for (const c of candidates) {
      await pool.query(
        `INSERT INTO hr_biz.candidates
         (id, opening_id, full_name, phone, email, city, education, experience_years, current_company, skills_json, resume_filename, resume_text, stage, source, evaluations_json)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15::jsonb)
         ON CONFLICT (id) DO NOTHING`,
        [...c.slice(0, 9), JSON.stringify(c[9]), c[10], c[11], c[12], c[13], JSON.stringify(c[14])],
      );
    }

    await pool.query(
      `INSERT INTO public.hr_certificates
       (cert_no, verify_code, project_id, request_id, emp_no, full_name, dept_name, job_title, job_level, hire_date, id_card_masked, purpose, include_salary, salary_statement, company_name, issued_by)
       VALUES
       ('CERT-2026-DEMO02', 'VFY-7X4K-9M2Q', $1, 'hreq_demo_cert_hist_01', 'EMP002', '林致远', '研发中心', '资深后端工程师', 'P7', '2022-06-01', '110101********0022', '居住证积分办理', false, '', '星河数智科技有限公司', '林舒 · 人力总监')
       ON CONFLICT (cert_no) DO NOTHING`,
      [projectId],
    );

    // 11. Seed External Attendance Sync Log + Published Monthly Payslips (2026-02 & 2026-03)
    const { rows: activeEmps } = await pool.query(`SELECT * FROM hr_biz.employees WHERE status <> '离职' ORDER BY emp_no`);
    const { rows: attRows } = await pool.query(`SELECT * FROM hr_biz.attendance_monthly WHERE stat_month IN ('2026-02', '2026-03')`);
    const attByKey = new Map(attRows.map((a) => [`${a.emp_no}:${a.stat_month}`, a]));

    await pool.query(
      `INSERT INTO public.hr_attendance_sync_logs
       (id, project_id, source_system, stat_month, total_rows, upserted_rows, skipped_rows, actor_name, note)
       VALUES
       ('sync_demo_feishu_202602', $1, 'feishu', '2026-02', $2, $2, 0, '飞书考勤同步通道', '月结自动拉取 2026-02 飞书打卡汇总并核对已批请假单'),
       ('sync_demo_feishu_202603', $1, 'feishu', '2026-03', $2, $2, 0, '飞书考勤同步通道', '月结自动拉取 2026-03 飞书打卡汇总并核对已批请假单')
       ON CONFLICT (id) DO NOTHING`,
      [projectId, activeEmps.length],
    );

    for (const month of ['2026-02', '2026-03']) {
      for (const emp of activeEmps) {
        const att = attByKey.get(`${emp.emp_no}:${month}`) || null;
        const calc = computeMonthlyPayrollRow({ emp, att, bonus: month === '2026-03' && emp.perf_rating === 'S' ? 2000 : 0 });
        await pool.query(
          `INSERT INTO hr_biz.payroll_slips
           (emp_no, stat_month, base_salary, overtime_pay, allowance, bonus, attendance_deduction, social_security, housing_fund, income_tax, gross_pay, net_pay, status, published_at, published_by, remark)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'published',now(),'林舒 · 人力总监','已结合飞书考勤月结汇总核算发放')
           ON CONFLICT (emp_no, stat_month) DO NOTHING`,
          [
            emp.emp_no,
            month,
            calc.base_salary,
            calc.overtime_pay,
            calc.allowance,
            calc.bonus,
            calc.attendance_deduction,
            calc.social_security,
            calc.housing_fund,
            calc.income_tax,
            calc.gross_pay,
            calc.net_pay,
          ],
        );
      }
    }

    // 12. Seed Performance Review Cycles (2025-H2 Published + 2026-H1 Active Calibration)
    await pool.query(
      `INSERT INTO hr_biz.perf_cycles (id, title, period_code, status, start_date, end_date, target_dist_json, published_at, published_by)
       VALUES
       ('cyc_2025_h2', '2025-H2 年度绩效考核', '2025-H2', 'published', '2025-12-15', '2026-01-15', '{"S":10,"A":25,"B+":45,"B":15,"C":5}'::jsonb, '2026-01-20T10:00:00Z', '林舒 · 人力总监'),
       ('cyc_2026_h1', '2026-H1 半年度绩效考核', '2026-H1', 'calibrating', '2026-06-15', '2026-07-15', '{"S":10,"A":25,"B+":45,"B":15,"C":5}'::jsonb, NULL, '')
       ON CONFLICT (id) DO NOTHING`,
    );

    for (const emp of activeEmps) {
      const rating = ['S', 'A', 'B+', 'B', 'C'].includes(emp.perf_rating) ? emp.perf_rating : 'B+';
      const scoreMap = { S: 96, A: 90, 'B+': 84, B: 76, C: 62 };
      const selfText = emp.emp_no === 'EMP002'
        ? '主导完成核心网关鉴权与多租户隔离改造，线上零 P0 故障，辅导 2 名新人顺利度过试用期。'
        : `按期完成 ${emp.job_title} 季度核心目标与跨团队协作交付。`;
      const mgrText = emp.emp_no === 'EMP002'
        ? '技术深度与工程质量表现突出，系统稳定性与安全规范推进扎实，建议保持并加强跨部门架构影响力。'
        : '目标达成度良好，执行稳定可靠，建议下周期继续提升关键指标突破能力。';

      await pool.query(
        `INSERT INTO hr_biz.perf_reviews
         (cycle_id, emp_no, self_summary, self_score, self_submitted_at, manager_comment, manager_rating, calibrated_rating, status)
         VALUES ('cyc_2025_h2', $1, $2, $3, '2025-12-28T09:00:00Z', $4, $5, $5, 'published')
         ON CONFLICT (cycle_id, emp_no) DO NOTHING`,
        [emp.emp_no, selfText, scoreMap[rating] || 84, mgrText, rating],
      );

      const isSelfPending = emp.emp_no === 'EMP002';
      await pool.query(
        `INSERT INTO hr_biz.perf_reviews
         (cycle_id, emp_no, self_summary, self_score, self_submitted_at, manager_comment, manager_rating, calibrated_rating, status)
         VALUES ('cyc_2026_h1', $1, $2, $3, $4, $5, $6, $6, $7)
         ON CONFLICT (cycle_id, emp_no) DO NOTHING`,
        [
          emp.emp_no,
          isSelfPending ? '' : selfText,
          isSelfPending ? null : scoreMap[rating] || 84,
          isSelfPending ? null : '2026-06-22T09:00:00Z',
          isSelfPending ? '' : mgrText,
          rating,
          isSelfPending ? 'pending_self' : 'calibrated',
        ],
      );
    }

    console.log('[NeiGong-HR] Clean-room demo seed complete (星河数智科技 · 32 fictional employees · 4 KBs / 6 docs · 3 openings · 2 isolated MCPs).');
  } finally {
    await pool.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  seedHrDemo().catch((err) => {
    console.error('[NeiGong-HR] Seed failed:', err);
    process.exit(1);
  });
}
