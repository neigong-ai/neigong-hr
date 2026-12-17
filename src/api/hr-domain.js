import { randomUUID } from 'node:crypto';
import Busboy from 'busboy';
import XLSX from 'xlsx';
import { ok, fail, sendJson, readJsonBody, maskPhone, maskIdCard, maskSalaryBand } from '../core/http-helpers.js';
import { loadRemoteBridgeConfig, saveRemoteBridgeConfig, callRemoteMcp, testRemoteBridge } from '../core/remote-bridge.js';
import {
  loadEeJwtConfig,
  saveEeJwtConfig,
  testEeJwtIssuer,
  extractEeJwtCandidate,
  looksLikeJwt,
  verifyEeJwt,
} from '../core/ee-jwt.js';
import { generateCertificatePdfBuffer } from '../core/cert-pdf.js';
import { computeMonthlyPayrollRow, generatePayslipPdfBuffer } from '../core/payslip-pdf.js';
import { parseResumeBuffer } from '../core/resume-parser.js';
import { loadOrgSyncConfig, saveOrgSyncConfig, syncOrgToDshNeiGong } from '../core/org-sync.js';

const REQUEST_TYPE_META = {
  confirm_probation: { label: '试用期转正', selfService: false },
  transfer: { label: '部门调岗', selfService: false },
  salary_adjust: { label: '薪酬调整', selfService: false },
  offboard: { label: '离职办理', selfService: false },
  hire_offer: { label: '录用 Offer 与入职建档', selfService: false },
  employment_cert: { label: '在职 / 收入证明', selfService: true },
  leave_request: { label: '年假 / 病假 / 调休申请', selfService: true },
};

const CANDIDATE_STAGES = new Set(['new', 'screening', 'interview', 'offer_pending', 'hired', 'rejected']);

function maskCandidateRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    opening_id: row.opening_id || '',
    opening_title: row.opening_title || '',
    dept_code: row.dept_code || '',
    dept_name: row.dept_name || '',
    full_name: row.full_name,
    phone_masked: maskPhone(row.phone),
    email: row.email || '',
    city: row.city || '北京',
    education: row.education || '',
    experience_years: Number(row.experience_years || 0),
    current_company: row.current_company || '',
    skills: Array.isArray(row.skills_json) ? row.skills_json : [],
    resume_filename: row.resume_filename || '',
    stage: row.stage || 'new',
    source: row.source || '社招直投',
    evaluations: Array.isArray(row.evaluations_json) ? row.evaluations_json : [],
    offer_request_id: row.offer_request_id || '',
    hired_emp_no: row.hired_emp_no || '',
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

const HR_DATA_INTENT_RE =
  /部门|人数|在岗|编制|执行率|离职率|试用期|合同|花名册|出勤|考勤率|加班|绩效|职级|薪资|薪酬|人均|平均|工龄|司龄|多少人|几人|名单|汇总|统计|排名|对比|趋势|占比|前\s*\d+|top\s*\d+/i;
const HR_POLICY_INTENT_RE =
  /制度|规定|办法|规范|标准|流程|审批|条件|年假|病假|婚假|产假|陪产假|育儿假|调休|打卡|迟到|加班费|补贴|晋升|调薪|转正|离职|证明|怎么申请|多少天|上限|扣除|试用期考核|福利|新人|入职|报到|工牌|导师|mentor|vpn|邮箱|发薪日|五险一金|报销|餐补|打车/i;

const ONBOARDING_CHECKLIST = [
  {
    key: 'badge_it',
    stage: 'Day 1 · 报到日',
    title: '领取工牌、办公电脑并开通公司邮箱与 VPN',
    desc: '携带身份证与体检报告至前台办理报到；登录统一 SSO 激活飞书、企业邮箱与内网 VPN。',
    qa_prompt: '新员工报到第一天需要带什么材料？工牌、电脑和 VPN 怎么领取和开通？',
  },
  {
    key: 'mentor_sync',
    stage: 'Week 1 · 融入期',
    title: '与直属主管及入职导师（Mentor）完成首次 1-on-1',
    desc: '确认团队职责分工、代码/文档协作规范，并明确试用期前 30 天的小目标。',
    qa_prompt: '公司的新员工导师制（Mentor）怎么安排？试用期 30/60/90 天有什么目标要求？',
  },
  {
    key: 'attendance_rules',
    stage: 'Week 1 · 融入期',
    title: '熟悉弹性打卡窗口、年假及报销餐补规则',
    desc: '了解 09:00–10:00 弹性考勤、加班打车券与餐补申请路径，避免考勤异常。',
    qa_prompt: '弹性打卡时间、加班餐补、打车券和差旅报销怎么使用？',
  },
  {
    key: 'comp_benefits',
    stage: 'Week 2 · 熟悉期',
    title: '核对发薪日、工资卡登记与五险一金缴纳时间',
    desc: '在入职 5 个工作日内提交招商银行工资卡信息，了解每月 10 日发薪及 12% 公积金标准。',
    qa_prompt: '新员工什么时候发工资？五险一金什么时候开始缴纳、比例是多少？',
  },
  {
    key: 'security_compliance',
    stage: 'Month 1 · 规范期',
    title: '完成信息安全与数据保密红线学习',
    desc: '严禁将公司源码、客户或同事个人信息外传至外部公共网盘或非授权工具。',
    qa_prompt: '新员工在办公电脑、文档权限和信息安全方面有哪些必须遵守的规范？',
  },
  {
    key: 'probation_review',
    stage: 'Month 3–6 · 转正期',
    title: '准备试用期述职报告与转正评估',
    desc: '试用期满前 15 天提交述职材料，由直属主管与 HRBP 启动转正审批流程。',
    qa_prompt: '试用期有多长？转正考核流程和提前转正条件是什么？',
  },
];

const ONBOARDING_FAQS = [
  { title: '报到材料与工牌/VPN 开通', tag: 'Day 1', question: '新员工报到第一天需要带什么材料？工牌、电脑和 VPN 怎么领取和开通？' },
  { title: '发薪日与五险一金比例', tag: '薪酬福利', question: '新员工什么时候发工资？五险一金什么时候开始缴纳、比例是多少？' },
  { title: '试用期能请年假/病假吗？', tag: '考勤休假', question: '试用期员工可以请年假或带薪病假吗？请假怎么审批？' },
  { title: '导师制（Mentor）与 30/60/90 天目标', tag: '成长融入', question: '公司的新员工导师制（Mentor）怎么安排？试用期 30/60/90 天有什么目标要求？' },
  { title: '加班餐补、打车券与班车', tag: '行政福利', question: '晚上加班到几点可以领餐补和免费打车券？标准是多少？' },
  { title: 'IT 故障报修与软件采购申请', tag: '办公支持', question: '办公电脑故障或需要申请付费开发/设计软件怎么提工单？' },
  { title: '试用期转正评估与提前转正', tag: '转正必看', question: '试用期有多长？转正考核流程和提前转正条件是什么？' },
  { title: '在职证明与日常报销怎么走？', tag: '常用办事', question: '新员工怎么开在职证明？日常费用报销多久打款？' },
];

function maskEmployeeRow(row) {
  if (!row) return null;
  return {
    emp_no: row.emp_no,
    full_name: row.full_name,
    username: row.username || '',
    dept_code: row.dept_code,
    dept_name: row.dept_name || row.dept_code,
    job_title: row.job_title,
    job_level: row.job_level,
    employment_type: row.employment_type,
    status: row.status,
    city: row.city,
    hire_date: row.hire_date instanceof Date ? row.hire_date.toISOString().slice(0, 10) : String(row.hire_date || '').slice(0, 10),
    probation_end_date: row.probation_end_date
      ? (row.probation_end_date instanceof Date ? row.probation_end_date.toISOString().slice(0, 10) : String(row.probation_end_date).slice(0, 10))
      : null,
    contract_end_date: row.contract_end_date
      ? (row.contract_end_date instanceof Date ? row.contract_end_date.toISOString().slice(0, 10) : String(row.contract_end_date).slice(0, 10))
      : null,
    manager_name: row.manager_name || '',
    phone_masked: maskPhone(row.phone),
    email: row.email || '',
    id_card_masked: maskIdCard(row.id_card),
    salary_band: maskSalaryBand(row.base_salary),
    perf_rating: row.perf_rating,
  };
}

async function resolveDefaultProjectId(pool, requestedProjectId) {
  if (requestedProjectId) return requestedProjectId;
  const { rows } = await pool.query(
    `SELECT id FROM public.ng_projects ORDER BY (CASE WHEN id='proj_hr_main' THEN 0 ELSE 1 END), created_at ASC LIMIT 1`,
  );
  return rows[0]?.id || 'proj_hr_main';
}

async function resolveHrContext(pool, identity, headers, requestedProjectId) {
  const principal = await identity.authenticateRequest(headers);
  const projectId = await resolveDefaultProjectId(pool, requestedProjectId);
  let role = 'viewer';
  if (principal.user.isAdmin) {
    role = 'project_admin';
  } else {
    const { rows } = await pool.query(
      `SELECT role FROM public.ng_project_members WHERE project_id=$1 AND user_id=$2 LIMIT 1`,
      [projectId, principal.userId],
    );
    if (rows[0]?.role) role = rows[0].role;
  }
  const isHrAdmin = Boolean(principal.user.isAdmin || role === 'project_admin');
  const isHrManager = Boolean(isHrAdmin || role === 'project_maintainer');
  const hrRole = isHrAdmin ? 'hr_admin' : isHrManager ? 'hrbp' : 'employee';
  return {
    ...principal,
    projectId,
    role,
    hrRole,
    isHrAdmin,
    isHrManager,
  };
}

function assertHrManager(hrCtx) {
  if (!hrCtx.isHrManager) {
    throw Object.assign(new Error('权限不足：该操作仅限人力资源管理员或 HRBP 访问'), { status: 403 });
  }
}

function assertHrAdmin(hrCtx) {
  if (!hrCtx.isHrAdmin) {
    throw Object.assign(new Error('权限不足：该操作仅限 HR 系统管理员访问'), { status: 403 });
  }
}

async function writeAuditLog(pool, { projectId, actorId, actorName, actorRole, action, targetType, targetId, summary, detail }) {
  const id = `haud_${randomUUID().replace(/-/g, '').slice(0, 14)}`;
  await pool.query(
    `INSERT INTO public.hr_audit_logs
     (id, project_id, actor_id, actor_name, actor_role, action, target_type, target_id, summary, detail_json)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)`,
    [id, projectId, actorId || '', actorName || '', actorRole || '', action, targetType || '', targetId || '', summary || '', JSON.stringify(detail || {})],
  );
  return id;
}

async function computeHrOverview(pool, projectId) {
  const [empRes, deptRes, attRes, pendingRes] = await Promise.all([
    pool.query(`
      SELECT e.*, d.dept_name
      FROM hr_biz.employees e
      LEFT JOIN hr_biz.departments d ON d.dept_code = e.dept_code
      ORDER BY e.emp_no ASC
    `),
    pool.query(`SELECT * FROM hr_biz.departments ORDER BY headcount_budget DESC, dept_code ASC`),
    pool.query(`
      SELECT stat_month,
             ROUND(AVG(actual_days / NULLIF(work_days, 0) * 100)::numeric, 1) AS avg_attendance_rate,
             ROUND(AVG(overtime_hours)::numeric, 1) AS avg_overtime_hours,
             SUM(late_count)::int AS total_late_count,
             ROUND(SUM(leave_days)::numeric, 1) AS total_leave_days
      FROM hr_biz.attendance_monthly
      GROUP BY stat_month
      ORDER BY stat_month ASC
    `),
    pool.query(
      `SELECT count(*)::int AS cnt FROM public.hr_change_requests WHERE project_id=$1 AND status='pending'`,
      [projectId],
    ),
  ]);

  const employees = empRes.rows;
  const activeEmps = employees.filter((e) => e.status === '在职' || e.status === '试用期');
  const regularCount = employees.filter((e) => e.status === '在职').length;
  const probationCount = employees.filter((e) => e.status === '试用期').length;
  const resignedCount = employees.filter((e) => e.status === '离职').length;
  const totalBudget = deptRes.rows.reduce((sum, d) => sum + Number(d.headcount_budget || 0), 0);
  const budgetUtilization = totalBudget > 0 ? Number(((activeEmps.length / totalBudget) * 100).toFixed(1)) : 0;
  const turnoverPct = employees.length > 0 ? Number(((resignedCount / employees.length) * 100).toFixed(1)) : 0;

  const nowMs = Date.now();
  const avgTenureYears = activeEmps.length
    ? Number(
        (
          activeEmps.reduce((sum, e) => {
            const hd = new Date(e.hire_date).getTime();
            const yrs = Number.isFinite(hd) ? Math.max(0, (nowMs - hd) / (365.25 * 86400 * 1000)) : 0;
            return sum + yrs;
          }, 0) / activeEmps.length
        ).toFixed(1),
      )
    : 0;

  const departments = deptRes.rows.map((d) => {
    const deptActive = activeEmps.filter((e) => e.dept_code === d.dept_code);
    const deptProbation = deptActive.filter((e) => e.status === '试用期').length;
    const budget = Number(d.headcount_budget || 0);
    return {
      dept_code: d.dept_code,
      dept_name: d.dept_name,
      leader_name: d.leader_name,
      cost_center: d.cost_center,
      headcount_budget: budget,
      active_count: deptActive.length,
      probation_count: deptProbation,
      vacancy: budget - deptActive.length,
      utilization_pct: budget > 0 ? Number(((deptActive.length / budget) * 100).toFixed(1)) : 0,
    };
  });

  const countBy = (list, keyFn, order = []) => {
    const map = new Map();
    for (const item of list) {
      const k = keyFn(item) || '未分类';
      map.set(k, (map.get(k) || 0) + 1);
    }
    const keys = [...map.keys()];
    if (order.length) {
      keys.sort((a, b) => {
        const ia = order.indexOf(a);
        const ib = order.indexOf(b);
        return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
      });
    }
    return keys.map((name) => ({ name, value: map.get(name) }));
  };

  const levelDist = countBy(activeEmps, (e) => e.job_level, ['P5', 'P6', 'P7', 'P8', 'M1', 'M2', 'M3']);
  const empTypeDist = countBy(activeEmps, (e) => e.employment_type, ['正式', '实习', '外包']);
  const perfDist = countBy(activeEmps, (e) => e.perf_rating, ['S', 'A', 'B+', 'B', 'C']);

  // Live actionable alerts
  const alerts = [];
  const daysFromNow = (d) => {
    if (!d) return null;
    const ms = new Date(d).getTime();
    if (!Number.isFinite(ms)) return null;
    return Math.ceil((ms - nowMs) / 86400_000);
  };

  const probationDue = activeEmps
    .filter((e) => e.status === '试用期' && e.probation_end_date)
    .map((e) => ({
      emp_no: e.emp_no,
      full_name: e.full_name,
      dept_name: e.dept_name || e.dept_code,
      job_title: e.job_title,
      due_date: e.probation_end_date instanceof Date ? e.probation_end_date.toISOString().slice(0, 10) : String(e.probation_end_date).slice(0, 10),
      days_left: daysFromNow(e.probation_end_date),
    }))
    .filter((x) => x.days_left !== null && x.days_left <= 45)
    .sort((a, b) => a.days_left - b.days_left);

  if (probationDue.length) {
    alerts.push({
      id: 'probation_due',
      severity: 'warning',
      title: `${probationDue.length} 名员工试用期即将到期`,
      description: probationDue.map((x) => `${x.full_name}（${x.dept_name}，${x.days_left <= 0 ? '已到期' : `${x.days_left} 天后`}）`).join('、'),
      action_label: '查看花名册并办理转正',
      action_route: '/roster?status=试用期',
      items: probationDue,
    });
  }

  const contractDue = activeEmps
    .filter((e) => e.contract_end_date)
    .map((e) => ({
      emp_no: e.emp_no,
      full_name: e.full_name,
      dept_name: e.dept_name || e.dept_code,
      due_date: e.contract_end_date instanceof Date ? e.contract_end_date.toISOString().slice(0, 10) : String(e.contract_end_date).slice(0, 10),
      days_left: daysFromNow(e.contract_end_date),
    }))
    .filter((x) => x.days_left !== null && x.days_left <= 60)
    .sort((a, b) => a.days_left - b.days_left);

  if (contractDue.length) {
    alerts.push({
      id: 'contract_due',
      severity: 'info',
      title: `${contractDue.length} 份劳动合同 60 天内到期`,
      description: contractDue.map((x) => `${x.full_name}（${x.due_date}）`).join('、'),
      action_label: '向助手核查续签流程',
      action_route: '/assistant?q=' + encodeURIComponent('劳动合同到期续签需要提前多少天通知，审批流程是什么？'),
      items: contractDue,
    });
  }

  const tightDepts = departments.filter((d) => d.vacancy <= 0 || d.utilization_pct < 75);
  if (tightDepts.length) {
    alerts.push({
      id: 'budget_alert',
      severity: 'info',
      title: `${tightDepts.length} 个部门编制处于满编或缺编状态`,
      description: tightDepts
        .map((d) => (d.vacancy <= 0 ? `${d.dept_name}（已满编 ${d.active_count}/${d.headcount_budget}）` : `${d.dept_name}（缺编 ${d.vacancy} 人，执行率 ${d.utilization_pct}%）`))
        .join('、'),
      action_label: '分析各部门编制执行率',
      action_route: '/assistant?q=' + encodeURIComponent('统计各部门在岗人数、编制预算与编制执行率'),
    });
  }

  const pendingApprovals = pendingRes.rows[0]?.cnt || 0;
  if (pendingApprovals > 0) {
    alerts.unshift({
      id: 'pending_approvals',
      severity: 'urgent',
      title: `${pendingApprovals} 项人事变更申请待人工复核`,
      description: '包含 AI 助手起草与员工自助提交的变更单，需 HR 人工核对前后快照后批准执行。',
      action_label: '前往变更审批台',
      action_route: '/approvals',
    });
  }

  const latestAtt = attRes.rows[attRes.rows.length - 1] || null;
  return {
    kpis: {
      active_headcount: activeEmps.length,
      regular_count: regularCount,
      probation_count: probationCount,
      resigned_count: resignedCount,
      total_budget: totalBudget,
      budget_utilization_pct: budgetUtilization,
      turnover_pct: turnoverPct,
      avg_tenure_years: avgTenureYears,
      pending_approvals_count: pendingApprovals,
      avg_attendance_rate: latestAtt ? Number(latestAtt.avg_attendance_rate) : 98.5,
      avg_overtime_hours: latestAtt ? Number(latestAtt.avg_overtime_hours) : 8.2,
      latest_stat_month: latestAtt?.stat_month || '',
    },
    departments,
    level_distribution: levelDist,
    employment_distribution: empTypeDist,
    perf_distribution: perfDist,
    attendance_trend: attRes.rows.map((r) => ({
      stat_month: r.stat_month,
      avg_attendance_rate: Number(r.avg_attendance_rate || 0),
      avg_overtime_hours: Number(r.avg_overtime_hours || 0),
      total_late_count: Number(r.total_late_count || 0),
      total_leave_days: Number(r.total_leave_days || 0),
    })),
    alerts,
  };
}

function parseMultipartFile(req) {
  return new Promise((resolve, reject) => {
    const bb = Busboy({ headers: req.headers, limits: { fileSize: 20 * 1024 * 1024 } });
    let fileBuf = null;
    let filename = '';
    let mimeType = '';
    const fields = {};
    bb.on('field', (name, val) => {
      fields[name] = String(val || '');
    });
    bb.on('file', (_name, stream, info) => {
      filename = info.filename || 'upload.bin';
      mimeType = info.mimeType || '';
      const chunks = [];
      stream.on('data', (c) => chunks.push(c));
      stream.on('end', () => {
        fileBuf = Buffer.concat(chunks);
      });
    });
    bb.on('error', reject);
    bb.on('finish', () => resolve({ filename, mimeType, buffer: fileBuf, fields }));
    req.pipe(bb);
  });
}

async function listScopedKnowledgeBases(pool, projectId, { includeHrOnly = false } = {}) {
  const { rows } = await pool.query(
    `SELECT k.id, k.project_id, k.name, k.description, k.parse_strategy, k.created_at, k.updated_at,
            COALESCE(p.category, '通用制度') AS category,
            COALESCE(p.audience, 'all_employees') AS audience,
            COALESCE(p.sort_order, 100) AS sort_order,
            (SELECT count(*)::int FROM public.ng_documents d WHERE d.kb_id = k.id) AS doc_count,
            (SELECT count(*)::int FROM public.ng_doc_chunks c WHERE c.kb_id = k.id) AS chunk_count,
            (SELECT COALESCE(SUM(d.page_count), 0)::int FROM public.ng_documents d WHERE d.kb_id = k.id) AS total_pages
     FROM public.ng_knowledge_bases k
     LEFT JOIN public.hr_kb_profiles p ON p.kb_id = k.id
     WHERE k.project_id = $1
     ${includeHrOnly ? '' : "AND COALESCE(p.audience, 'all_employees') = 'all_employees'"}
     ORDER BY COALESCE(p.sort_order, 100) ASC, k.created_at ASC`,
    [projectId],
  );
  return rows;
}

async function runEmployeeScopedPolicyAsk(ctx, pool, { projectId, userId, question, kbId = '' }) {
  const allowedKbs = await listScopedKnowledgeBases(pool, projectId, { includeHrOnly: false });
  const allowedIds = new Set(allowedKbs.map((k) => k.id));

  if (kbId) {
    if (!allowedIds.has(kbId)) {
      throw Object.assign(new Error('权限不足：该知识库仅限 HR 内部访问，普通员工无权检索'), { status: 403 });
    }
    const out = await ctx.neigongAgent.askDoc({ projectId, userId, sessionId: null, question, kbId });
    return { ...out, kb_id: kbId, allowed_kb_count: allowedKbs.length };
  }

  // Search across all employee-visible KBs only (NEVER leaks hr_only chunks!)
  const perKbResults = await Promise.all(
    allowedKbs.map(async (kb) => {
      const hits = await ctx.neigongAgent.toolSearchDocChunks({
        project_id: projectId,
        kb_id: kb.id,
        query: question,
        top_k: 3,
      });
      return (hits.hits || []).map((h) => ({ ...h, kb_id: kb.id, kb_name: kb.name }));
    }),
  );

  const merged = perKbResults
    .flat()
    .filter((h) => Number(h.score || 0) > 0)
    .sort((a, b) => Number(b.score || 0) - Number(a.score || 0))
    .slice(0, 4);

  if (!merged.length) {
    return {
      content: '未在面向全员开放的知识库中找到直接匹配的制度或新人答疑条款，建议切换具体知识库（如「新人入职与答疑手册」）或联系 HRBP 人工咨询。',
      citations: [],
      followups: ['新员工报到第一天需要带什么材料？', '法定年假和司龄福利年假怎么计算？'],
      trace: [{ step: 1, tool: 'employee_kb_scope_guard', summary: `已限定仅检索 ${allowedKbs.length} 个全员可见知识库（已隔离 HR 内部库）` }],
    };
  }

  // Prefer calling askDoc on the top-matched employee-visible KB so LLM synthesis & citation formatting stay consistent
  const topKbId = merged[0].kb_id;
  const out = await ctx.neigongAgent.askDoc({ projectId, userId, sessionId: null, question, kbId: topKbId });
  // Ensure citations only reference allowed KBs
  const safeCitations = (out.citations || []).filter((c) => !c.kb_id || allowedIds.has(c.kb_id));
  return {
    ...out,
    citations: safeCitations,
    matched_kb_id: topKbId,
    matched_kb_name: merged[0].kb_name,
    trace: [
      { step: 0, tool: 'employee_kb_scope_guard', summary: `安全隔离守卫：仅检索 ${allowedKbs.length} 个全员可见知识库，最佳命中「${merged[0].kb_name}」` },
      ...(out.trace || []),
    ],
  };
}

async function runHrHybridAsk(ctx, pool, { projectId, userId, sessionId, question, mode = 'auto', kbId = '' }) {
  const q = String(question || '').trim();
  const bridgeCfg = await loadRemoteBridgeConfig(pool);

  // If Remote NeiGong-Data MCP Bridge is active, delegate via Streamable HTTP MCP
  if (bridgeCfg.mode === 'remote') {
    const toolName = mode === 'ask_doc' ? 'ask_doc' : mode === 'ask_data' ? 'ask_data' : 'ask_hybrid';
    const remoteRes = await callRemoteMcp(bridgeCfg, 'tools/call', {
      name: toolName,
      arguments: { question: q },
    });
    const text = remoteRes?.content?.map((c) => c.text).filter(Boolean).join('\n') || '远端 NeiGong-Data 未返回内容';
    return {
      content: text,
      sql_query: remoteRes?.structuredContent?.sql_query || '',
      result: remoteRes?.structuredContent?.result || null,
      chart: remoteRes?.structuredContent?.chart || null,
      citations: remoteRes?.structuredContent?.citations || [],
      followups: remoteRes?.structuredContent?.followups || [],
      trace: [
        { step: 1, tool: 'remote_neigong_data_mcp', duration_ms: 0, summary: `通过远端 NeiGong-Data MCP (${bridgeCfg.url}) 调用 ${toolName}` },
        ...(remoteRes?.structuredContent?.trace || []),
      ],
      engine_mode: 'remote',
    };
  }

  // Embedded standalone mode: HR-domain smart router on bundled neigong-data runtime
  const agent = ctx.neigongAgent;
  if (mode === 'ask_doc') {
    const out = await agent.askDoc({ projectId, userId, sessionId, question: q, kbId: kbId || undefined });
    return { ...out, routed_mode: 'ask_doc', engine_mode: 'embedded' };
  }
  if (mode === 'ask_data') {
    const out = await agent.askData({ projectId, userId, sessionId, question: q });
    return { ...out, routed_mode: 'ask_data', engine_mode: 'embedded' };
  }

  const hasData = HR_DATA_INTENT_RE.test(q);
  const hasPolicy = HR_POLICY_INTENT_RE.test(q);

  if (hasData && hasPolicy) {
    const [dataRes, docRes] = await Promise.all([
      agent.askData({ projectId, userId, sessionId, question: q }),
      agent.askDoc({ projectId, userId, sessionId, question: q, kbId: kbId || undefined }),
    ]);
    const combinedContent = [
      `### 人事数据实时分析\n${dataRes.content}`,
      docRes.citations?.length ? `### 人事制度与政策依据\n${docRes.content}` : '',
    ].filter(Boolean).join('\n\n');
    return {
      content: combinedContent,
      sql_query: dataRes.sql_query || '',
      result: dataRes.result || null,
      chart: dataRes.chart || null,
      citations: docRes.citations || [],
      followups: [...(dataRes.followups || []).slice(0, 2), ...(docRes.followups || []).slice(0, 1)],
      trace: [
        { step: 1, tool: 'hr_intent_router', duration_ms: 2, summary: '识别为「人事数据 + 制度条款」复合问题，并行执行只读 SQL 与制度溯源' },
        ...(dataRes.trace || []).map((t, i) => ({ ...t, step: i + 2 })),
        ...(docRes.trace || []).map((t, i) => ({ ...t, step: (dataRes.trace?.length || 0) + i + 2 })),
      ],
      routed_mode: 'hybrid',
      engine_mode: 'embedded',
    };
  }

  if (hasPolicy && !hasData) {
    const out = await agent.askDoc({ projectId, userId, sessionId, question: q, kbId: kbId || undefined });
    return {
      ...out,
      trace: [{ step: 0, tool: 'hr_intent_router', duration_ms: 1, summary: '识别为人事制度/新人答疑问答，调度制度知识库混合检索' }, ...(out.trace || [])],
      routed_mode: 'ask_doc',
      engine_mode: 'embedded',
    };
  }

  const out = await agent.askData({ projectId, userId, sessionId, question: q });
  return {
    ...out,
    trace: [{ step: 0, tool: 'hr_intent_router', duration_ms: 1, summary: '识别为组织/花名册/考勤数据查询，调度只读 NL2SQL 引擎' }, ...(out.trace || [])],
    routed_mode: 'ask_data',
    engine_mode: 'embedded',
  };
}

async function createPendingChangeRequest(pool, {
  projectId,
  requestType,
  title,
  targetEmpNo,
  requesterId,
  requesterName,
  source = 'web',
  reason = '',
  payload = {},
}) {
  const meta = REQUEST_TYPE_META[requestType];
  if (!meta) {
    throw Object.assign(new Error(`不支持的变更类型: ${requestType}`), { status: 422 });
  }

  let emp = null;
  if (targetEmpNo) {
    const { rows } = await pool.query(
      `SELECT e.*, d.dept_name FROM hr_biz.employees e LEFT JOIN hr_biz.departments d ON d.dept_code=e.dept_code WHERE e.emp_no=$1 LIMIT 1`,
      [targetEmpNo],
    );
    emp = rows[0] || null;
  }

  const id = `hreq_${randomUUID().replace(/-/g, '').slice(0, 14)}`;
  let targetName = emp?.full_name || payload.target_emp_name || requesterName || '';
  let beforeSnapshot = emp ? maskEmployeeRow(emp) : {};

  if (requestType === 'hire_offer' && payload.candidate_id) {
    const { rows: candRows } = await pool.query(
      `SELECT c.*, o.title AS opening_title, o.dept_code, d.dept_name
       FROM hr_biz.candidates c
       LEFT JOIN hr_biz.job_openings o ON o.id = c.opening_id
       LEFT JOIN hr_biz.departments d ON d.dept_code = o.dept_code
       WHERE c.id = $1 LIMIT 1`,
      [payload.candidate_id],
    );
    if (candRows[0]) {
      targetName = candRows[0].full_name;
      beforeSnapshot = maskCandidateRow(candRows[0]);
    }
  }

  const finalTitle = title || `${meta.label}${targetName ? ` · ${targetName}` : ''}`;

  const { rows } = await pool.query(
    `INSERT INTO public.hr_change_requests
     (id, project_id, request_type, title, target_emp_no, target_emp_name, requester_id, requester_name, source, reason, before_snapshot, payload_json, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,'pending')
     RETURNING *`,
    [
      id,
      projectId,
      requestType,
      finalTitle,
      emp?.emp_no || targetEmpNo || '',
      targetName,
      requesterId || '',
      requesterName || '',
      source,
      reason || '',
      JSON.stringify(beforeSnapshot),
      JSON.stringify(payload || {}),
    ],
  );
  if (requestType === 'hire_offer' && payload.candidate_id) {
    await pool.query(
      `UPDATE hr_biz.candidates SET stage = 'offer_pending', offer_request_id = $2, updated_at = now() WHERE id = $1`,
      [payload.candidate_id, id],
    );
  }
  return rows[0];
}

async function executeApprovalDecision(pool, {
  projectId,
  requestId,
  decision,
  reviewerId,
  reviewerName,
  reviewerRole,
  reviewNote,
}) {
  if (decision === 'reject') {
    const note = String(reviewNote || '不符合当前制度条件，予以驳回').trim();
    const { rows } = await pool.query(
      `UPDATE public.hr_change_requests
       SET status='rejected', reviewer_id=$3, reviewer_name=$4, review_note=$5, reviewed_at=now()
       WHERE id=$1 AND project_id=$2 AND status='pending'
       RETURNING *`,
      [requestId, projectId, reviewerId || '', reviewerName || 'HR 审批人', note],
    );
    if (!rows.length) {
      throw Object.assign(new Error('未找到待审批的变更单'), { status: 404 });
    }
    if (rows[0].request_type === 'hire_offer' && rows[0].payload_json?.candidate_id) {
      await pool.query(
        `UPDATE hr_biz.candidates SET stage='interview', updated_at=now() WHERE id=$1 AND stage='offer_pending'`,
        [rows[0].payload_json.candidate_id],
      );
    }
    await writeAuditLog(pool, {
      projectId,
      actorId: reviewerId,
      actorName: reviewerName,
      actorRole: reviewerRole,
      action: 'approval.reject',
      targetType: 'hr_change_request',
      targetId: requestId,
      summary: `驳回变更单「${rows[0].title}」：${note}`,
      detail: { review_note: note },
    });
    return {
      record: { ...rows[0], request_type_label: REQUEST_TYPE_META[rows[0].request_type]?.label || rows[0].request_type },
      message: '已驳回该变更申请',
    };
  }

  const note = String(reviewNote || '已核对前后快照，同意执行').trim();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT * FROM public.hr_change_requests WHERE id=$1 AND project_id=$2 FOR UPDATE`,
      [requestId, projectId],
    );
    const item = rows[0];
    if (!item) {
      await client.query('ROLLBACK');
      throw Object.assign(new Error('审批单不存在'), { status: 404 });
    }
    if (item.status !== 'pending') {
      await client.query('ROLLBACK');
      throw Object.assign(new Error(`该审批单当前状态为 ${item.status}，无法重复审批`), { status: 409 });
    }

    const payload = { ...(item.payload_json || {}) };
    let executedSummary = '';
    let resolvedTargetEmpNo = item.target_emp_no || '';

    if (item.request_type === 'confirm_probation') {
      if (!item.target_emp_no) throw Object.assign(new Error('缺少目标员工工号'), { status: 422 });
      const newLevel = payload.new_level ? String(payload.new_level).trim() : null;
      const newSalary = payload.new_salary ? Number(payload.new_salary) : null;
      await client.query(
        `UPDATE hr_biz.employees
         SET status = '在职',
             job_level = COALESCE($2, job_level),
             base_salary = COALESCE($3, base_salary),
             updated_at = now()
         WHERE emp_no = $1`,
        [item.target_emp_no, newLevel, Number.isFinite(newSalary) && newSalary > 0 ? newSalary : null],
      );
      executedSummary = `已将员工 ${item.target_emp_name}（${item.target_emp_no}）状态从「试用期」正式更新为「在职」${newLevel ? `，职级调整为 ${newLevel}` : ''}`;
    } else if (item.request_type === 'transfer') {
      const newDeptCode = String(payload.new_dept_code || '').trim();
      if (!item.target_emp_no || !newDeptCode) throw Object.assign(new Error('调岗申请缺少员工工号或目标部门编码'), { status: 422 });
      const { rows: deptRows } = await client.query(`SELECT dept_name FROM hr_biz.departments WHERE dept_code=$1`, [newDeptCode]);
      if (!deptRows.length) throw Object.assign(new Error(`目标部门 ${newDeptCode} 不存在`), { status: 422 });
      await client.query(
        `UPDATE hr_biz.employees
         SET dept_code = $2,
             job_title = COALESCE(NULLIF($3, ''), job_title),
             manager_name = COALESCE(NULLIF($4, ''), manager_name),
             updated_at = now()
         WHERE emp_no = $1`,
        [item.target_emp_no, newDeptCode, String(payload.new_job_title || ''), String(payload.new_manager_name || '')],
      );
      executedSummary = `已将员工 ${item.target_emp_name}（${item.target_emp_no}）调入「${deptRows[0].dept_name}」${payload.new_job_title ? `，新岗位：${payload.new_job_title}` : ''}`;
    } else if (item.request_type === 'salary_adjust') {
      const newSalary = Number(payload.new_salary || 0);
      if (!item.target_emp_no || !Number.isFinite(newSalary) || newSalary <= 0) {
        throw Object.assign(new Error('调薪申请缺少有效的新月薪数额'), { status: 422 });
      }
      const newLevel = payload.new_level ? String(payload.new_level).trim() : null;
      await client.query(
        `UPDATE hr_biz.employees
         SET base_salary = $2,
             job_level = COALESCE($3, job_level),
             updated_at = now()
         WHERE emp_no = $1`,
        [item.target_emp_no, newSalary, newLevel],
      );
      executedSummary = `已更新员工 ${item.target_emp_name}（${item.target_emp_no}）薪酬档案（新薪资区间 ${maskSalaryBand(newSalary)}）${newLevel ? `，职级 ${newLevel}` : ''}`;
    } else if (item.request_type === 'offboard') {
      if (!item.target_emp_no) throw Object.assign(new Error('缺少目标员工工号'), { status: 422 });
      await client.query(`UPDATE hr_biz.employees SET status='离职', updated_at=now() WHERE emp_no=$1`, [item.target_emp_no]);
      executedSummary = `已完成员工 ${item.target_emp_name}（${item.target_emp_no}）离职状态归档`;
    } else if (item.request_type === 'hire_offer') {
      const candId = String(payload.candidate_id || '').trim();
      const { rows: candRows } = candId
        ? await client.query(
            `SELECT c.*, o.dept_code AS opening_dept, o.title AS opening_title, o.job_level AS opening_level, o.hiring_manager
             FROM hr_biz.candidates c
             LEFT JOIN hr_biz.job_openings o ON o.id = c.opening_id
             WHERE c.id = $1 FOR UPDATE OF c`,
            [candId],
          )
        : { rows: [] };
      const cand = candRows[0] || null;
      const fullName = String(payload.full_name || cand?.full_name || item.target_emp_name || '').trim();
      const deptCode = String(payload.dept_code || cand?.opening_dept || 'ENG').trim();
      const jobTitle = String(payload.job_title || cand?.opening_title || '高级工程师').trim();
      const jobLevel = String(payload.job_level || cand?.opening_level || 'P6').trim();
      const baseSalary = Number(payload.base_salary || 26000) || 26000;
      const city = String(payload.city || cand?.city || '北京').trim();
      const managerName = String(payload.manager_name || cand?.hiring_manager || '').trim();
      if (!fullName) throw Object.assign(new Error('录用审批单缺少候选人姓名'), { status: 422 });

      const { rows: deptCheck } = await client.query(`SELECT dept_name FROM hr_biz.departments WHERE dept_code=$1`, [deptCode]);
      if (!deptCheck.length) throw Object.assign(new Error(`目标部门 ${deptCode} 不存在`), { status: 422 });

      const { rows: maxEmpRows } = await client.query(
        `SELECT MAX(substring(emp_no from 4)::int) AS max_num FROM hr_biz.employees WHERE emp_no ~ '^EMP[0-9]+$'`,
      );
      const nextNum = Number(maxEmpRows[0]?.max_num || 32) + 1;
      const newEmpNo = `EMP${String(nextNum).padStart(3, '0')}`;
      const hireDateStr = String(payload.hire_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
      const hireDt = new Date(`${hireDateStr}T00:00:00Z`);
      const probEnd = new Date(hireDt.getTime() + 180 * 86400 * 1000).toISOString().slice(0, 10);
      const contractEnd = new Date(hireDt.getTime() + 365 * 3 * 86400 * 1000).toISOString().slice(0, 10);
      const usernameBase = (cand?.email ? cand.email.split('@')[0] : newEmpNo.toLowerCase()).replace(/[^a-zA-Z0-9_]/g, '').toLowerCase() || newEmpNo.toLowerCase();

      await client.query(
        `INSERT INTO hr_biz.employees
         (emp_no, full_name, username, dept_code, job_title, job_level, employment_type, status, city, hire_date, probation_end_date, contract_end_date, manager_name, phone, email, id_card, base_salary, perf_rating, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,'正式','试用期',$7,$8,$9,$10,$11,$12,$13,'待报到核验',$14,'B+',now())`,
        [
          newEmpNo,
          fullName,
          usernameBase,
          deptCode,
          jobTitle,
          jobLevel,
          city,
          hireDateStr,
          probEnd,
          contractEnd,
          managerName,
          cand?.phone || '13800000000',
          cand?.email || `${newEmpNo.toLowerCase()}@xinghe-demo.local`,
          baseSalary,
        ],
      );
      if (cand) {
        await client.query(
          `UPDATE hr_biz.candidates SET stage='hired', hired_emp_no=$2, offer_request_id=$3, updated_at=now() WHERE id=$1`,
          [cand.id, newEmpNo, item.id],
        );
      }
      resolvedTargetEmpNo = newEmpNo;
      payload.hired_emp_no = newEmpNo;
      payload.hire_date = hireDateStr;
      executedSummary = `已批准录用 ${fullName} 并自动建档为试用期员工 ${newEmpNo}（${deptCheck[0].dept_name} · ${jobTitle} ${jobLevel}，试用期至 ${probEnd}）`;
    } else if (item.request_type === 'employment_cert') {
      const certNo = `CERT-${new Date().getFullYear()}-${randomUUID().slice(0, 6).toUpperCase()}`;
      const verifyCode = `VFY-${randomUUID().replace(/-/g, '').slice(0, 4).toUpperCase()}-${randomUUID().replace(/-/g, '').slice(4, 8).toUpperCase()}`;
      let empRow = null;
      if (item.target_emp_no) {
        const { rows: eRows } = await client.query(
          `SELECT e.*, d.dept_name FROM hr_biz.employees e LEFT JOIN hr_biz.departments d ON d.dept_code = e.dept_code WHERE e.emp_no = $1 LIMIT 1`,
          [item.target_emp_no],
        );
        empRow = eRows[0] || null;
      }
      const includeSalary = Boolean(payload.include_salary);
      if (includeSalary && reviewerRole !== 'hr_admin' && reviewerRole !== 'ee_jwt_hr_admin' && reviewerRole !== 'mcp_hr_admin') {
        throw Object.assign(new Error('权限不足：含薪酬信息的收入证明仅限 HR 系统管理员审批'), { status: 403 });
      }
      const salaryStmt = includeSalary && empRow ? maskSalaryBand(empRow.base_salary) : '';
      const hireDate = empRow?.hire_date instanceof Date ? empRow.hire_date.toISOString().slice(0, 10) : String(empRow?.hire_date || '').slice(0, 10);
      const expiresAtIso = new Date(Date.now() + 30 * 86400 * 1000).toISOString();

      await client.query(
        `INSERT INTO public.hr_certificates
         (cert_no, verify_code, project_id, request_id, emp_no, full_name, dept_name, job_title, job_level, hire_date, id_card_masked, purpose, include_salary, salary_statement, company_name, issued_by, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'星河数智科技有限公司',$15,$16)`,
        [
          certNo,
          verifyCode,
          projectId,
          item.id,
          empRow?.emp_no || item.target_emp_no || 'EMP',
          empRow?.full_name || item.target_emp_name || item.requester_name || '在职员工',
          empRow?.dept_name || '',
          empRow?.job_title || '',
          empRow?.job_level || '',
          hireDate,
          empRow ? maskIdCard(empRow.id_card) : '',
          String(payload.purpose || '常规在职证明'),
          includeSalary,
          salaryStmt,
          reviewerName || '人力资源部',
          expiresAtIso,
        ],
      );
      payload.cert_no = certNo;
      payload.verify_code = verifyCode;
      payload.expires_at = expiresAtIso.slice(0, 10);
      payload.pdf_url = `/api/hr/certificates/${certNo}/pdf`;
      executedSummary = `已生成标准待盖章证明 PDF 编号 ${certNo}（有效期至 ${expiresAtIso.slice(0, 10)}，用途：${payload.purpose || '常规在职证明'}，请打印加盖实体公章或对接第三方 CA 签章）`;
    } else if (item.request_type === 'leave_request') {
      const days = Number(payload.days || 1);
      if (item.target_emp_no) {
        await client.query(
          `UPDATE hr_biz.attendance_monthly
           SET leave_days = leave_days + $2
           WHERE id = (SELECT id FROM hr_biz.attendance_monthly WHERE emp_no=$1 ORDER BY stat_month DESC LIMIT 1)`,
          [item.target_emp_no, Number.isFinite(days) ? days : 1],
        );
      }
      executedSummary = `已批准 ${item.target_emp_name} 的${payload.leave_type || '年假'}申请（共 ${days} 天），并同步更新考勤记录`;
    }

    const { rows: updatedRows } = await client.query(
      `UPDATE public.hr_change_requests
       SET status='approved', target_emp_no=$2, payload_json=$3::jsonb, reviewer_id=$4, reviewer_name=$5, review_note=$6, executed_summary=$7, reviewed_at=now()
       WHERE id=$1
       RETURNING *`,
      [requestId, resolvedTargetEmpNo, JSON.stringify(payload), reviewerId || '', reviewerName || 'HR 审批人', note, executedSummary],
    );

    await client.query(
      `INSERT INTO public.hr_audit_logs
       (id, project_id, actor_id, actor_name, actor_role, action, target_type, target_id, summary, detail_json)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)`,
      [
        `haud_${randomUUID().replace(/-/g, '').slice(0, 14)}`,
        projectId,
        reviewerId || '',
        reviewerName || 'HR 审批人',
        reviewerRole || 'hr_admin',
        `approval.approve.${item.request_type}`,
        'hr_change_request',
        item.id,
        executedSummary,
        JSON.stringify({ review_note: note, target_emp_no: item.target_emp_no, payload }),
      ],
    );

    await client.query('COMMIT');

    // Rippling-grade event-driven HR -> IT auto-sync (post-commit, non-blocking failure)
    let autoOrgSync = null;
    if (['offboard', 'hire_offer', 'transfer', 'confirm_probation'].includes(item.request_type)) {
      try {
        const syncCfg = await loadOrgSyncConfig(pool, { includeSecret: true });
        if (syncCfg.auto_sync_on_approval !== false && syncCfg.dsh_url && syncCfg.admin_password) {
          autoOrgSync = await syncOrgToDshNeiGong({ pool, config: syncCfg, dryRun: false });
          await saveOrgSyncConfig(pool, { last_sync_summary: autoOrgSync });
          await writeAuditLog(pool, {
            projectId,
            actorId: reviewerId || '',
            actorName: reviewerName || 'HR 审批人',
            actorRole: reviewerRole || 'hr_admin',
            action: 'org_sync.auto_on_approval',
            targetType: 'dsh_neigong',
            targetId: item.id,
            summary: `审批「${item.title}」后自动同步至内功台：新开 ${autoOrgSync.users_created} / 更新 ${autoOrgSync.users_updated} / 离职停用 ${autoOrgSync.users_disabled}`,
            detail: { request_type: item.request_type, target_emp_no: resolvedTargetEmpNo, summary: autoOrgSync },
          });
        }
      } catch (syncErr) {
        autoOrgSync = { ok: false, error: syncErr?.message || String(syncErr) };
      }
    }

    return {
      record: {
        ...updatedRows[0],
        request_type_label: REQUEST_TYPE_META[item.request_type]?.label || item.request_type,
        ...(autoOrgSync ? { auto_org_sync: autoOrgSync } : {}),
      },
      message: autoOrgSync && !autoOrgSync.error
        ? `${executedSummary}（已自动联动同步内功台组织与账号状态）`
        : executedSummary,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export function createHrDomainPlugin({ pool }) {
  return {
    name: 'neigong-hr-domain',
    inject: ['httpRoutes', 'identity', 'neigongAgent'],
    apply(ctx) {
      const reg = (method, pattern, handler) =>
        ctx.effect(() => ctx.httpRoutes.register(method, pattern, handler), `neigong.hr.${method}.${pattern}`);

      // ==================== 1. Current HR Identity & Role ====================
      reg('GET', '/api/hr/me', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        const { rows: empRows } = await pool.query(
          `SELECT e.*, d.dept_name
           FROM hr_biz.employees e
           LEFT JOIN hr_biz.departments d ON d.dept_code = e.dept_code
           WHERE lower(e.username) = lower($1) OR lower(e.email) = lower($2)
           LIMIT 1`,
          [hrCtx.username, hrCtx.user.email || ''],
        );
        const { rows: pendRows } = await pool.query(
          hrCtx.isHrManager
            ? `SELECT count(*)::int AS cnt FROM public.hr_change_requests WHERE project_id=$1 AND status='pending'`
            : `SELECT count(*)::int AS cnt FROM public.hr_change_requests WHERE project_id=$1 AND requester_id=$2`,
          hrCtx.isHrManager ? [hrCtx.projectId] : [hrCtx.projectId, hrCtx.userId],
        );
        const bridge = await loadRemoteBridgeConfig(pool);
        return ok(res, {
          user: hrCtx.user,
          project_id: hrCtx.projectId,
          project_role: hrCtx.role,
          hr_role: hrCtx.hrRole,
          is_hr_manager: hrCtx.isHrManager,
          is_hr_admin: hrCtx.isHrAdmin,
          employee_profile: maskEmployeeRow(empRows[0] || null),
          pending_approvals_count: hrCtx.isHrManager ? (pendRows[0]?.cnt || 0) : 0,
          my_requests_count: hrCtx.isHrManager ? 0 : (pendRows[0]?.cnt || 0),
          engine_mode: bridge.mode,
        });
      });

      // ==================== 2. HR Executive Cockpit ====================
      reg('GET', '/api/hr/overview', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const data = await computeHrOverview(pool, hrCtx.projectId);
        return ok(res, data);
      });

      // ==================== 3. Departments & Privacy-Masked Roster ====================
      reg('GET', '/api/hr/departments', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const overview = await computeHrOverview(pool, hrCtx.projectId);
        return ok(res, { items: overview.departments });
      });

      reg('GET', '/api/hr/employees', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const q = String(url.searchParams.get('q') || '').trim();
        const dept = String(url.searchParams.get('dept') || '').trim();
        const status = String(url.searchParams.get('status') || '').trim();
        const empType = String(url.searchParams.get('employment_type') || '').trim();

        const conds = [];
        const vals = [];
        if (q) {
          vals.push(`%${q}%`);
          const p = `$${vals.length}`;
          conds.push(`(e.emp_no ILIKE ${p} OR e.full_name ILIKE ${p} OR e.job_title ILIKE ${p} OR d.dept_name ILIKE ${p} OR e.city ILIKE ${p})`);
        }
        if (dept) {
          vals.push(dept);
          conds.push(`e.dept_code = $${vals.length}`);
        }
        if (status) {
          vals.push(status);
          conds.push(`e.status = $${vals.length}`);
        }
        if (empType) {
          vals.push(empType);
          conds.push(`e.employment_type = $${vals.length}`);
        }
        const whereSql = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
        const { rows } = await pool.query(
          `SELECT e.*, d.dept_name
           FROM hr_biz.employees e
           LEFT JOIN hr_biz.departments d ON d.dept_code = e.dept_code
           ${whereSql}
           ORDER BY (CASE e.status WHEN '试用期' THEN 0 WHEN '在职' THEN 1 ELSE 2 END), e.emp_no ASC`,
          vals,
        );
        return ok(res, {
          items: rows.map(maskEmployeeRow),
          total: rows.length,
          masked_fields: ['phone', 'id_card', 'base_salary'],
        });
      });

      reg('GET', '/api/hr/employees/:empNo', async (req, res, params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const { rows } = await pool.query(
          `SELECT e.*, d.dept_name
           FROM hr_biz.employees e
           LEFT JOIN hr_biz.departments d ON d.dept_code = e.dept_code
           WHERE e.emp_no = $1 LIMIT 1`,
          [params.empNo],
        );
        if (!rows.length) return fail(res, 404, '员工档案不存在');
        const [attRes, reqRes] = await Promise.all([
          pool.query(`SELECT * FROM hr_biz.attendance_monthly WHERE emp_no=$1 ORDER BY stat_month DESC LIMIT 6`, [params.empNo]),
          pool.query(`SELECT * FROM public.hr_change_requests WHERE target_emp_no=$1 ORDER BY created_at DESC LIMIT 10`, [params.empNo]),
        ]);
        return ok(res, {
          employee: maskEmployeeRow(rows[0]),
          attendance: attRes.rows,
          change_requests: reqRes.rows,
        });
      });

      reg('POST', '/api/hr/employees/import', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);

        let rawRows = [];
        const ct = String(req.headers['content-type'] || '');
        if (ct.includes('multipart/form-data')) {
          const { filename, buffer } = await parseMultipartFile(req);
          if (!buffer || !buffer.length) return fail(res, 422, '请上传有效的 CSV 或 Excel 文件');
          const wb = XLSX.read(buffer, { type: 'buffer' });
          const firstSheet = wb.SheetNames[0];
          if (!firstSheet) return fail(res, 422, `文件 ${filename} 中未找到有效工作表`);
          rawRows = XLSX.utils.sheet_to_json(wb.Sheets[firstSheet], { defval: '' });
        } else {
          const body = await readJsonBody(req);
          rawRows = Array.isArray(body.rows) ? body.rows : [];
        }

        if (!rawRows.length) return fail(res, 422, '未检测到可导入的员工行数据');

        let imported = 0;
        let updated = 0;
        let skipped = 0;

        for (const r of rawRows) {
          const empNo = String(r.emp_no || r['工号'] || '').trim();
          const fullName = String(r.full_name || r['姓名'] || '').trim();
          const deptCode = String(r.dept_code || r['部门编码'] || 'ENG').trim();
          const deptName = String(r.dept_name || r['部门'] || deptCode).trim();
          if (!empNo || !fullName) {
            skipped += 1;
            continue;
          }
          await pool.query(
            `INSERT INTO hr_biz.departments (dept_code, dept_name, leader_name, headcount_budget, cost_center)
             VALUES ($1,$2,'待指定',10,$3) ON CONFLICT (dept_code) DO NOTHING`,
            [deptCode, deptName, `CC-${deptCode}`],
          );
          const { rows: exists } = await pool.query(`SELECT emp_no FROM hr_biz.employees WHERE emp_no=$1`, [empNo]);
          const hireDate = String(r.hire_date || r['入职日期'] || new Date().toISOString().slice(0, 10)).slice(0, 10);
          const probationEnd = String(r.probation_end_date || r['试用期截止'] || '').trim() || null;
          const contractEnd = String(r.contract_end_date || r['合同到期日'] || '').trim() || null;
          await pool.query(
            `INSERT INTO hr_biz.employees
             (emp_no, full_name, username, dept_code, job_title, job_level, employment_type, status, city, hire_date, probation_end_date, contract_end_date, manager_name, phone, email, id_card, base_salary, perf_rating, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,now())
             ON CONFLICT (emp_no) DO UPDATE SET
               full_name=EXCLUDED.full_name,
               dept_code=EXCLUDED.dept_code,
               job_title=EXCLUDED.job_title,
               job_level=EXCLUDED.job_level,
               employment_type=EXCLUDED.employment_type,
               status=EXCLUDED.status,
               city=EXCLUDED.city,
               manager_name=EXCLUDED.manager_name,
               perf_rating=EXCLUDED.perf_rating,
               updated_at=now()`,
            [
              empNo,
              fullName,
              String(r.username || '').trim(),
              deptCode,
              String(r.job_title || r['岗位'] || '专员').trim(),
              String(r.job_level || r['职级'] || 'P6').trim(),
              String(r.employment_type || r['用工类型'] || '正式').trim(),
              String(r.status || r['状态'] || '在职').trim(),
              String(r.city || r['城市'] || '北京').trim(),
              hireDate,
              probationEnd,
              contractEnd,
              String(r.manager_name || r['直属主管'] || '').trim(),
              String(r.phone || r['手机号'] || '13800000000').trim(),
              String(r.email || r['邮箱'] || `${empNo.toLowerCase()}@xinghe-demo.local`).trim(),
              String(r.id_card || r['证件号'] || '110101199501010000').trim(),
              Number(r.base_salary || r['月薪'] || 20000) || 20000,
              String(r.perf_rating || r['绩效'] || 'B+').trim(),
            ],
          );
          if (exists.length) updated += 1;
          else imported += 1;
        }

        await writeAuditLog(pool, {
          projectId: hrCtx.projectId,
          actorId: hrCtx.userId,
          actorName: hrCtx.user.full_name || hrCtx.username,
          actorRole: hrCtx.hrRole,
          action: 'roster.import',
          targetType: 'employees',
          targetId: 'batch',
          summary: `批量导入花名册：新增 ${imported} 人、更新 ${updated} 人、跳过 ${skipped} 行`,
          detail: { imported, updated, skipped },
        });

        return ok(res, { imported, updated, skipped }, `花名册导入完成：新增 ${imported} 人，更新 ${updated} 人`);
      });

      // ==================== 4. Human-in-the-Loop Change Approvals & Audit ====================
      reg('GET', '/api/hr/approvals', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        const status = String(url.searchParams.get('status') || '').trim();
        const reqType = String(url.searchParams.get('type') || '').trim();

        const conds = ['project_id = $1'];
        const vals = [hrCtx.projectId];
        if (!hrCtx.isHrManager) {
          vals.push(hrCtx.userId);
          conds.push(`requester_id = $${vals.length}`);
        }
        if (status && status !== 'all') {
          vals.push(status);
          conds.push(`status = $${vals.length}`);
        }
        if (reqType && reqType !== 'all') {
          vals.push(reqType);
          conds.push(`request_type = $${vals.length}`);
        }
        const { rows } = await pool.query(
          `SELECT * FROM public.hr_change_requests WHERE ${conds.join(' AND ')} ORDER BY (CASE status WHEN 'pending' THEN 0 ELSE 1 END), created_at DESC LIMIT 100`,
          vals,
        );
        return ok(res, {
          items: rows.map((r) => ({
            ...r,
            request_type_label: REQUEST_TYPE_META[r.request_type]?.label || r.request_type,
          })),
        });
      });

      reg('POST', '/api/hr/approvals', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        const body = await readJsonBody(req);
        const requestType = String(body.request_type || '').trim();
        const meta = REQUEST_TYPE_META[requestType];
        if (!meta) return fail(res, 422, `不支持的申请类型: ${requestType}`);

        if (!hrCtx.isHrManager && !meta.selfService) {
          return fail(res, 403, '普通员工仅可发起自助申请（在职/收入证明、休假申请）');
        }

        let targetEmpNo = String(body.target_emp_no || '').trim();
        if (!hrCtx.isHrManager) {
          const { rows: selfRows } = await pool.query(
            `SELECT emp_no FROM hr_biz.employees WHERE lower(username)=lower($1) OR lower(email)=lower($2) LIMIT 1`,
            [hrCtx.username, hrCtx.user.email || ''],
          );
          targetEmpNo = selfRows[0]?.emp_no || targetEmpNo;
        }

        const created = await createPendingChangeRequest(pool, {
          projectId: hrCtx.projectId,
          requestType,
          title: String(body.title || '').trim(),
          targetEmpNo,
          requesterId: hrCtx.userId,
          requesterName: hrCtx.user.full_name || hrCtx.username,
          source: String(body.source || (hrCtx.isHrManager ? 'hr_web' : 'employee_portal')),
          reason: String(body.reason || '').trim(),
          payload: body.payload && typeof body.payload === 'object' ? body.payload : {},
        });

        await writeAuditLog(pool, {
          projectId: hrCtx.projectId,
          actorId: hrCtx.userId,
          actorName: hrCtx.user.full_name || hrCtx.username,
          actorRole: hrCtx.hrRole,
          action: 'approval.create',
          targetType: 'hr_change_request',
          targetId: created.id,
          summary: `提交待审批变更单「${created.title}」（状态：pending，未直接写库）`,
          detail: { request_type: requestType, target_emp_no: created.target_emp_no, payload: created.payload_json },
        });

        return ok(
          res,
          { ...created, request_type_label: meta.label },
          '变更申请已提交至 HR 变更审批台，需人工核对后批准生效',
          201,
        );
      });

      reg('POST', '/api/hr/approvals/:id/approve', async (req, res, params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const body = await readJsonBody(req);
        const result = await executeApprovalDecision(pool, {
          projectId: hrCtx.projectId,
          requestId: params.id,
          decision: 'approve',
          reviewerId: hrCtx.userId,
          reviewerName: hrCtx.user.full_name || hrCtx.username,
          reviewerRole: hrCtx.hrRole,
          reviewNote: body.review_note,
        });
        return ok(res, result.record, result.message);
      });

      reg('POST', '/api/hr/approvals/:id/reject', async (req, res, params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const body = await readJsonBody(req);
        const result = await executeApprovalDecision(pool, {
          projectId: hrCtx.projectId,
          requestId: params.id,
          decision: 'reject',
          reviewerId: hrCtx.userId,
          reviewerName: hrCtx.user.full_name || hrCtx.username,
          reviewerRole: hrCtx.hrRole,
          reviewNote: body.review_note,
        });
        return ok(res, result.record, result.message);
      });

      reg('GET', '/api/hr/audit-logs', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const limit = Math.min(200, Math.max(10, Number(url.searchParams.get('limit') || 80)));
        const { rows } = await pool.query(
          `SELECT * FROM public.hr_audit_logs WHERE project_id=$1 ORDER BY created_at DESC LIMIT $2`,
          [hrCtx.projectId, limit],
        );
        return ok(res, { items: rows });
      });

      // ==================== 4.5 Multi-KB Management & New-Hire Onboarding ====================
      reg('GET', '/api/hr/knowledge-bases', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        const items = await listScopedKnowledgeBases(pool, hrCtx.projectId, { includeHrOnly: hrCtx.isHrManager });
        return ok(res, { items });
      });

      reg('POST', '/api/hr/knowledge-bases', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const body = await readJsonBody(req);
        const name = String(body.name || '').trim();
        if (!name) return fail(res, 422, '请输入知识库名称');
        const id = `kb_hr_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
        const category = String(body.category || '专题制度').trim();
        const audience = body.audience === 'hr_only' ? 'hr_only' : 'all_employees';
        const sortOrder = Number(body.sort_order ?? 50);

        await pool.query(
          `INSERT INTO public.ng_knowledge_bases (id, project_id, name, description, parse_strategy, created_by)
           VALUES ($1,$2,$3,$4,'pageindex_hybrid',$5)`,
          [id, hrCtx.projectId, name, String(body.description || '').trim(), hrCtx.userId],
        );
        await pool.query(
          `INSERT INTO public.hr_kb_profiles (kb_id, project_id, category, audience, sort_order)
           VALUES ($1,$2,$3,$4,$5)`,
          [id, hrCtx.projectId, category, audience, sortOrder],
        );
        await writeAuditLog(pool, {
          projectId: hrCtx.projectId,
          actorId: hrCtx.userId,
          actorName: hrCtx.user.full_name || hrCtx.username,
          actorRole: hrCtx.hrRole,
          action: 'kb.create',
          targetType: 'knowledge_base',
          targetId: id,
          summary: `新建人事知识库「${name}」（分类：${category}，可见范围：${audience === 'hr_only' ? '仅 HR 内部可见' : '全员可见'}）`,
        });
        const items = await listScopedKnowledgeBases(pool, hrCtx.projectId, { includeHrOnly: true });
        return ok(res, items.find((x) => x.id === id) || { id, name, category, audience }, '知识库已创建', 201);
      });

      reg('PUT', '/api/hr/knowledge-bases/:kbId', async (req, res, params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const body = await readJsonBody(req);
        const { rows } = await pool.query(
          `SELECT * FROM public.ng_knowledge_bases WHERE id=$1 AND project_id=$2`,
          [params.kbId, hrCtx.projectId],
        );
        if (!rows.length) return fail(res, 404, '知识库不存在');
        const cur = rows[0];
        const nextName = body.name !== undefined ? String(body.name).trim() || cur.name : cur.name;
        const nextDesc = body.description !== undefined ? String(body.description) : cur.description;
        await pool.query(
          `UPDATE public.ng_knowledge_bases SET name=$3, description=$4, updated_at=now() WHERE id=$1 AND project_id=$2`,
          [params.kbId, hrCtx.projectId, nextName, nextDesc],
        );
        const audience = body.audience === 'hr_only' ? 'hr_only' : body.audience === 'all_employees' ? 'all_employees' : null;
        await pool.query(
          `INSERT INTO public.hr_kb_profiles (kb_id, project_id, category, audience, sort_order, updated_at)
           VALUES ($1,$2,$3,$4,$5,now())
           ON CONFLICT (kb_id) DO UPDATE SET
             category = COALESCE(NULLIF($3, ''), public.hr_kb_profiles.category),
             audience = COALESCE($6, public.hr_kb_profiles.audience),
             updated_at = now()`,
          [params.kbId, hrCtx.projectId, String(body.category || '通用制度'), audience || 'all_employees', Number(body.sort_order ?? 50), audience],
        );
        const items = await listScopedKnowledgeBases(pool, hrCtx.projectId, { includeHrOnly: true });
        return ok(res, items.find((x) => x.id === params.kbId), '知识库设置已更新');
      });

      reg('DELETE', '/api/hr/knowledge-bases/:kbId', async (req, res, params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        await pool.query(`DELETE FROM public.ng_knowledge_bases WHERE id=$1 AND project_id=$2`, [params.kbId, hrCtx.projectId]);
        await writeAuditLog(pool, {
          projectId: hrCtx.projectId,
          actorId: hrCtx.userId,
          actorName: hrCtx.user.full_name || hrCtx.username,
          actorRole: hrCtx.hrRole,
          action: 'kb.delete',
          targetType: 'knowledge_base',
          targetId: params.kbId,
          summary: `删除人事知识库 ${params.kbId}`,
        });
        return ok(res, { id: params.kbId }, '知识库已删除');
      });

      reg('GET', '/api/hr/portal/onboarding', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        const { rows } = await pool.query(
          `SELECT completed_keys FROM public.hr_onboarding_progress WHERE user_id=$1 LIMIT 1`,
          [hrCtx.userId],
        );
        const completedKeys = Array.isArray(rows[0]?.completed_keys) ? rows[0].completed_keys : [];
        const kbs = await listScopedKnowledgeBases(pool, hrCtx.projectId, { includeHrOnly: false });
        const onboardingKb = kbs.find((k) => k.id === 'kb_hr_onboarding' || k.category === '新人答疑') || kbs[0] || null;
        return ok(res, {
          onboarding_kb_id: onboardingKb?.id || '',
          onboarding_kb_name: onboardingKb?.name || '新人入职与答疑手册',
          checklist: ONBOARDING_CHECKLIST.map((item) => ({
            ...item,
            completed: completedKeys.includes(item.key),
          })),
          completed_keys: completedKeys,
          faqs: ONBOARDING_FAQS,
        });
      });

      reg('PUT', '/api/hr/portal/onboarding', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        const body = await readJsonBody(req);
        const validKeys = new Set(ONBOARDING_CHECKLIST.map((x) => x.key));
        const nextKeys = [...new Set((Array.isArray(body.completed_keys) ? body.completed_keys : []).filter((k) => validKeys.has(k)))];
        await pool.query(
          `INSERT INTO public.hr_onboarding_progress (user_id, completed_keys, updated_at)
           VALUES ($1, $2::jsonb, now())
           ON CONFLICT (user_id) DO UPDATE SET completed_keys = EXCLUDED.completed_keys, updated_at = now()`,
          [hrCtx.userId, JSON.stringify(nextKeys)],
        );
        return ok(res, { completed_keys: nextKeys }, '新人入职清单进度已保存');
      });

      // ==================== 5. HR Hybrid Assistant & Employee Portal Q&A ====================
      reg('POST', '/api/hr/assistant/ask', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const body = await readJsonBody(req);
        const question = String(body.question || '').trim();
        if (!question) return fail(res, 422, '请输入人事提问内容');
        const mode = String(body.mode || 'auto');
        const kbId = String(body.kb_id || '').trim();

        let sessionId = String(body.session_id || '').trim();
        if (!sessionId) {
          sessionId = `hrsess_${randomUUID().replace(/-/g, '').slice(0, 14)}`;
          await pool.query(
            `INSERT INTO public.ng_sessions (id, project_id, user_id, title, mode)
             VALUES ($1,$2,$3,$4,$5)`,
            [sessionId, hrCtx.projectId, hrCtx.userId, question.slice(0, 48), mode],
          );
        }

        const userMsgId = `hmsg_${randomUUID().replace(/-/g, '').slice(0, 14)}`;
        await pool.query(
          `INSERT INTO public.ng_messages (id, session_id, project_id, role, content) VALUES ($1,$2,$3,'user',$4)`,
          [userMsgId, sessionId, hrCtx.projectId, question],
        );

        const out = await runHrHybridAsk(ctx, pool, {
          projectId: hrCtx.projectId,
          userId: hrCtx.userId,
          sessionId,
          question,
          mode,
          kbId,
        });

        const asstMsgId = `hmsg_${randomUUID().replace(/-/g, '').slice(0, 14)}`;
        await pool.query(
          `INSERT INTO public.ng_messages
           (id, session_id, project_id, role, content, sql_query, result_json, chart_json, citations_json, trace_json)
           VALUES ($1,$2,$3,'assistant',$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9::jsonb)`,
          [
            asstMsgId,
            sessionId,
            hrCtx.projectId,
            out.content || '',
            out.sql_query || '',
            out.result ? JSON.stringify(out.result) : null,
            out.chart ? JSON.stringify(out.chart) : null,
            JSON.stringify(out.citations || []),
            JSON.stringify(out.trace || []),
          ],
        );
        await pool.query(`UPDATE public.ng_sessions SET updated_at=now() WHERE id=$1`, [sessionId]);

        return ok(res, {
          session_id: sessionId,
          message: {
            id: asstMsgId,
            role: 'assistant',
            content: out.content,
            sql_query: out.sql_query || '',
            result_json: out.result || null,
            chart_json: out.chart || null,
            citations_json: out.citations || [],
            trace_json: out.trace || [],
            followups: out.followups || [],
            routed_mode: out.routed_mode || mode,
            engine_mode: out.engine_mode || 'embedded',
          },
        });
      });

      // Employee Self-Service Policy & New-Hire Q&A (STRICTLY all_employees KBs only — zero SQL & zero hr_only KBs!)
      reg('POST', '/api/hr/portal/ask', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        const body = await readJsonBody(req);
        const question = String(body.question || '').trim();
        if (!question) return fail(res, 422, '请输入您想咨询的制度或新人答疑问题');
        const kbId = String(body.kb_id || '').trim();

        const out = await runEmployeeScopedPolicyAsk(ctx, pool, {
          projectId: hrCtx.projectId,
          userId: hrCtx.userId,
          question,
          kbId,
        });

        return ok(res, {
          content: out.content,
          citations: out.citations || [],
          followups: out.followups || [],
          trace: out.trace || [],
          matched_kb_name: out.matched_kb_name || '',
          scope_notice: '全员自助门户仅检索「全员可见」的人事制度与新人答疑知识库，严格隔离花名册、薪酬与 HR 内部指引。',
        });
      });

      // ==================== 6. Hybrid Decoupled Remote NeiGong-Data Bridge Settings ====================
      reg('GET', '/api/hr/runtime-config', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const cfg = await loadRemoteBridgeConfig(pool);
        return ok(res, {
          mode: cfg.mode,
          configured_mode: cfg.configured_mode,
          url: cfg.url,
          project_id: cfg.project_id,
          has_api_key: cfg.has_api_key,
        });
      });

      reg('PUT', '/api/hr/runtime-config', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrAdmin(hrCtx);
        const body = await readJsonBody(req);
        const saved = await saveRemoteBridgeConfig(pool, body);
        await writeAuditLog(pool, {
          projectId: hrCtx.projectId,
          actorId: hrCtx.userId,
          actorName: hrCtx.user.full_name || hrCtx.username,
          actorRole: hrCtx.hrRole,
          action: 'runtime.bridge.update',
          targetType: 'runtime_config',
          targetId: 'neigong_data_bridge',
          summary: `更新底座引擎模式为 ${saved.mode}${saved.url ? ` (${saved.url})` : ''}`,
          detail: { mode: saved.mode, url: saved.url, project_id: saved.project_id },
        });
        return ok(res, {
          mode: saved.mode,
          configured_mode: saved.configured_mode,
          url: saved.url,
          project_id: saved.project_id,
          has_api_key: saved.has_api_key,
        }, '引擎连接配置已保存');
      });

      reg('POST', '/api/hr/runtime-config/test', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrAdmin(hrCtx);
        const body = await readJsonBody(req);
        const current = await loadRemoteBridgeConfig(pool);
        const testCfg = {
          url: String(body.url || current.url || '').trim().replace(/\/+$/, ''),
          project_id: String(body.project_id || current.project_id || '').trim(),
          api_key: String(body.api_key || current.api_key || '').trim(),
        };
        const result = await testRemoteBridge(testCfg);
        return ok(res, result, result.reachable ? '远端 NeiGong-Data MCP 连接成功' : (result.error || '连接失败'));
      });

      // ==================== 6.5 DSH-NeiGong Unified Entrypoint (ee_jwt JWKS) Config ====================
      reg('GET', '/api/hr/ee-jwt-config', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const cfg = await loadEeJwtConfig(pool);
        return ok(res, cfg);
      });

      reg('PUT', '/api/hr/ee-jwt-config', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrAdmin(hrCtx);
        const body = await readJsonBody(req);
        const saved = await saveEeJwtConfig(pool, body);
        await writeAuditLog(pool, {
          projectId: hrCtx.projectId,
          actorId: hrCtx.userId,
          actorName: hrCtx.user.full_name || hrCtx.username,
          actorRole: hrCtx.hrRole,
          action: 'security.ee_jwt.update',
          targetType: 'ee_jwt_config',
          targetId: 'neigong_ee_jwt',
          summary: `${saved.enabled ? '启用' : '停用'}内功台 ee_jwt 真实员工保权通道（Issuer: ${saved.issuer || '未配置'}，Audience: ${saved.audience}）`,
          detail: saved,
        });
        return ok(res, saved, '内功台 ee_jwt 保权配置已保存');
      });

      reg('POST', '/api/hr/ee-jwt-config/test', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrAdmin(hrCtx);
        const body = await readJsonBody(req);
        const current = await loadEeJwtConfig(pool);
        const issuer = String(body.issuer || current.issuer || '').trim().replace(/\/+$/, '');
        const result = await testEeJwtIssuer(issuer);
        return ok(res, result, result.reachable ? `JWKS 公钥拉取成功（共 ${result.key_count} 把 RSA 公钥）` : (result.error || 'JWKS 连接失败'));
      });

      // ==================== 6.6 Standard Printable HR Certificates (Strict Security & Lifecycle) ====================
      reg('GET', '/api/hr/certificates/verify', async (_req, res, _params, url) => {
        const certNo = String(url.searchParams.get('cert_no') || '').trim();
        const code = String(url.searchParams.get('code') || '').trim();
        // Security hardening: BOTH cert_no and verify_code are mandatory to prevent enumeration
        if (!certNo || !code) {
          return fail(res, 422, '必须同时提供证明编号（cert_no）与核验码（code）');
        }
        const { rows } = await pool.query(
          `SELECT c.cert_no, c.verify_code, c.emp_no, c.full_name, c.dept_name, c.job_title, c.purpose,
                  c.company_name, c.issued_by, c.issued_at, c.expires_at, c.revoked_at, c.revoked_reason,
                  e.status AS emp_status
           FROM public.hr_certificates c
           LEFT JOIN hr_biz.employees e ON e.emp_no = c.emp_no
           WHERE c.cert_no = $1 LIMIT 1`,
          [certNo],
        );
        const c = rows[0];
        if (!c || c.verify_code.toUpperCase() !== code.toUpperCase()) {
          return ok(res, { valid: false, status: 'invalid', cert_no: certNo, message: '证明编号或核验码不匹配' });
        }
        if (c.revoked_at) {
          return ok(res, { valid: false, status: 'revoked', cert_no: certNo, message: `该证明已作废（${c.revoked_reason || 'HR 撤销'}）` });
        }
        if (c.emp_status === '离职') {
          return ok(res, { valid: false, status: 'resigned', cert_no: certNo, message: '该员工当前已离职，历史在职证明自动失效' });
        }
        if (c.expires_at && new Date(c.expires_at).getTime() < Date.now()) {
          return ok(res, { valid: false, status: 'expired', cert_no: certNo, message: '该证明已超过 30 天有效期，请重新申请' });
        }
        const holderMasked = c.full_name.length <= 1 ? '*' : `${c.full_name[0]}${'*'.repeat(c.full_name.length - 1)}`;
        return ok(res, {
          valid: true,
          status: 'active',
          cert_no: c.cert_no,
          company_name: c.company_name,
          holder_masked: holderMasked,
          dept_name: c.dept_name,
          job_title: c.job_title,
          purpose: c.purpose,
          issued_by: c.issued_by,
          issued_at: c.issued_at,
          expires_at: c.expires_at,
        });
      });

      reg('GET', '/api/hr/certificates', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        const mapCert = (r) => {
          const isRevoked = Boolean(r.revoked_at);
          const isResigned = r.emp_status === '离职';
          const isExpired = Boolean(r.expires_at && new Date(r.expires_at).getTime() < Date.now());
          const status = isRevoked ? 'revoked' : isResigned ? 'resigned' : isExpired ? 'expired' : 'active';
          return { ...r, status, pdf_url: `/api/hr/certificates/${r.cert_no}/pdf` };
        };
        if (hrCtx.isHrManager) {
          const { rows } = await pool.query(
            `SELECT c.*, e.status AS emp_status
             FROM public.hr_certificates c
             LEFT JOIN hr_biz.employees e ON e.emp_no = c.emp_no
             WHERE c.project_id=$1 ORDER BY c.issued_at DESC LIMIT 100`,
            [hrCtx.projectId],
          );
          return ok(res, { items: rows.map(mapCert) });
        }
        const { rows: selfEmp } = await pool.query(
          `SELECT emp_no FROM hr_biz.employees WHERE lower(username)=lower($1) OR lower(email)=lower($2) LIMIT 1`,
          [hrCtx.username, hrCtx.user.email || ''],
        );
        const myEmpNo = selfEmp[0]?.emp_no || '';
        const { rows } = myEmpNo
          ? await pool.query(
              `SELECT c.*, e.status AS emp_status
               FROM public.hr_certificates c
               LEFT JOIN hr_biz.employees e ON e.emp_no = c.emp_no
               WHERE c.project_id=$1 AND c.emp_no=$2 ORDER BY c.issued_at DESC LIMIT 50`,
              [hrCtx.projectId, myEmpNo],
            )
          : { rows: [] };
        return ok(res, { items: rows.map(mapCert) });
      });

      reg('POST', '/api/hr/certificates/:certNo/revoke', async (req, res, params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const body = await readJsonBody(req);
        const reason = String(body.reason || 'HR 手动作废').trim();
        const { rows } = await pool.query(
          `UPDATE public.hr_certificates
           SET revoked_at = now(), revoked_reason = $2
           WHERE cert_no = $1 AND project_id = $3 AND revoked_at IS NULL
           RETURNING *`,
          [params.certNo, reason, hrCtx.projectId],
        );
        if (!rows.length) return fail(res, 404, '未找到有效的证明档案或已作废');
        await writeAuditLog(pool, {
          projectId: hrCtx.projectId,
          actorId: hrCtx.userId,
          actorName: hrCtx.user.full_name || hrCtx.username,
          actorRole: hrCtx.hrRole,
          action: 'certificate.revoke',
          targetType: 'hr_certificate',
          targetId: params.certNo,
          summary: `作废证明档案 ${params.certNo}（原因：${reason}）`,
        });
        return ok(res, rows[0], '证明已作废');
      });

      reg('GET', '/api/hr/certificates/:certNo/pdf', async (req, res, params, url) => {
        // Security hardening: NEVER accept JWT in URL query string (?token=...) — require Authorization header strictly!
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        const { rows } = await pool.query(
          `SELECT c.*, e.status AS emp_status
           FROM public.hr_certificates c
           LEFT JOIN hr_biz.employees e ON e.emp_no = c.emp_no
           WHERE c.cert_no=$1 LIMIT 1`,
          [params.certNo],
        );
        const cert = rows[0];
        if (!cert) return fail(res, 404, '证明档案不存在');

        if (!hrCtx.isHrManager) {
          const { rows: selfEmp } = await pool.query(
            `SELECT emp_no FROM hr_biz.employees WHERE lower(username)=lower($1) OR lower(email)=lower($2) LIMIT 1`,
            [hrCtx.username, hrCtx.user.email || ''],
          );
          const myEmpNo = selfEmp[0]?.emp_no || '';
          if (!myEmpNo || cert.emp_no !== myEmpNo) {
            return fail(res, 403, '权限不足：普通员工仅可下载本人的在职证明');
          }
        }

        if (cert.revoked_at) {
          return fail(res, 410, `该证明已作废（${cert.revoked_reason || 'HR 撤销'}），禁止下载`);
        }
        if (cert.emp_status === '离职') {
          return fail(res, 410, '该员工已离职，历史在职证明自动失效，禁止下载');
        }
        if (cert.expires_at && new Date(cert.expires_at).getTime() < Date.now()) {
          return fail(res, 410, '该证明已超过 30 天有效期，请重新发起申请');
        }

        const pdfBuffer = await generateCertificatePdfBuffer(cert);
        await writeAuditLog(pool, {
          projectId: hrCtx.projectId,
          actorId: hrCtx.userId,
          actorName: hrCtx.user.full_name || hrCtx.username,
          actorRole: hrCtx.hrRole,
          action: 'certificate.download',
          targetType: 'hr_certificate',
          targetId: cert.cert_no,
          summary: `下载标准待盖章证明 PDF（${cert.cert_no} · 持有人 ${cert.full_name} · 用途 ${cert.purpose}）`,
        });

        res.writeHead(200, {
          'Content-Type': 'application/pdf',
          'Content-Length': String(pdfBuffer.length),
          'Content-Disposition': `attachment; filename="${cert.cert_no}.pdf"`,
          'Cache-Control': 'no-store',
        });
        res.end(pdfBuffer);
      });

      // ==================== 6.7 Recruiting Pipeline & Offer-to-Onboarding HITL ====================
      reg('GET', '/api/hr/recruiting/openings', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const { rows } = await pool.query(`
          SELECT o.*, d.dept_name, d.headcount_budget,
                 (SELECT count(*)::int FROM hr_biz.employees e WHERE e.dept_code = o.dept_code AND e.status IN ('在职','试用期')) AS dept_active_count,
                 (SELECT count(*)::int FROM hr_biz.candidates c WHERE c.opening_id = o.id) AS total_candidates,
                 (SELECT count(*)::int FROM hr_biz.candidates c WHERE c.opening_id = o.id AND c.stage IN ('screening','interview','offer_pending')) AS active_candidates,
                 (SELECT count(*)::int FROM hr_biz.candidates c WHERE c.opening_id = o.id AND c.stage = 'hired') AS hired_count
          FROM hr_biz.job_openings o
          LEFT JOIN hr_biz.departments d ON d.dept_code = o.dept_code
          ORDER BY (CASE o.status WHEN 'open' THEN 0 WHEN 'paused' THEN 1 ELSE 2 END), o.created_at DESC
        `);
        return ok(res, { items: rows });
      });

      reg('POST', '/api/hr/recruiting/openings', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const body = await readJsonBody(req);
        const title = String(body.title || '').trim();
        const deptCode = String(body.dept_code || 'ENG').trim();
        if (!title) return fail(res, 422, '请输入招聘职位名称');
        const id = `job_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
        const { rows } = await pool.query(
          `INSERT INTO hr_biz.job_openings
           (id, dept_code, title, job_level, city, headcount, salary_range, hiring_manager, status, requirements)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'open',$9) RETURNING *`,
          [
            id,
            deptCode,
            title,
            String(body.job_level || 'P6').trim(),
            String(body.city || '北京').trim(),
            Math.max(1, Number(body.headcount || 1)),
            String(body.salary_range || '22K–32K').trim(),
            String(body.hiring_manager || hrCtx.user.full_name || '').trim(),
            String(body.requirements || '').trim(),
          ],
        );
        await writeAuditLog(pool, {
          projectId: hrCtx.projectId,
          actorId: hrCtx.userId,
          actorName: hrCtx.user.full_name || hrCtx.username,
          actorRole: hrCtx.hrRole,
          action: 'recruiting.opening.create',
          targetType: 'job_opening',
          targetId: id,
          summary: `发布在招职位「${title}」（${deptCode} · ${rows[0].job_level} · 计划招 ${rows[0].headcount} 人）`,
        });
        return ok(res, rows[0], '招聘职位已发布', 201);
      });

      reg('PATCH', '/api/hr/recruiting/openings/:id', async (req, res, params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const body = await readJsonBody(req);
        const status = ['open', 'paused', 'closed'].includes(body.status) ? body.status : null;
        const headcount = body.headcount !== undefined ? Math.max(1, Number(body.headcount)) : null;
        const { rows } = await pool.query(
          `UPDATE hr_biz.job_openings
           SET status = COALESCE($2, status),
               headcount = COALESCE($3, headcount),
               salary_range = COALESCE(NULLIF($4, ''), salary_range),
               updated_at = now()
           WHERE id = $1 RETURNING *`,
          [params.id, status, headcount, String(body.salary_range || '')],
        );
        if (!rows.length) return fail(res, 404, '职位不存在');
        return ok(res, rows[0], '职位状态已更新');
      });

      reg('GET', '/api/hr/recruiting/candidates', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const openingId = String(url.searchParams.get('opening_id') || '').trim();
        const stage = String(url.searchParams.get('stage') || '').trim();
        const q = String(url.searchParams.get('q') || '').trim();
        const conds = [];
        const vals = [];
        if (openingId) {
          vals.push(openingId);
          conds.push(`c.opening_id = $${vals.length}`);
        }
        if (stage && stage !== 'all') {
          vals.push(stage);
          conds.push(`c.stage = $${vals.length}`);
        }
        if (q) {
          vals.push(`%${q}%`);
          const p = `$${vals.length}`;
          conds.push(`(c.full_name ILIKE ${p} OR c.current_company ILIKE ${p} OR o.title ILIKE ${p} OR c.skills_json::text ILIKE ${p})`);
        }
        const whereSql = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
        const { rows } = await pool.query(
          `SELECT c.*, o.title AS opening_title, o.dept_code, d.dept_name
           FROM hr_biz.candidates c
           LEFT JOIN hr_biz.job_openings o ON o.id = c.opening_id
           LEFT JOIN hr_biz.departments d ON d.dept_code = o.dept_code
           ${whereSql}
           ORDER BY (CASE c.stage WHEN 'offer_pending' THEN 0 WHEN 'interview' THEN 1 WHEN 'screening' THEN 2 WHEN 'new' THEN 3 WHEN 'hired' THEN 4 ELSE 5 END), c.updated_at DESC
           LIMIT 120`,
          vals,
        );
        return ok(res, { items: rows.map(maskCandidateRow), total: rows.length });
      });

      reg('POST', '/api/hr/recruiting/candidates', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const ct = String(req.headers['content-type'] || '');
        let extracted = null;
        let openingId = '';
        let source = '简历上传解析';

        if (ct.includes('multipart/form-data')) {
          const { filename, mimeType, buffer, fields } = await parseMultipartFile(req);
          if (!buffer || !buffer.length) return fail(res, 422, '请上传有效的 PDF、Word、Markdown 或文本简历');
          extracted = await parseResumeBuffer({ filename, buffer, mimeType });
          openingId = String(fields.opening_id || '').trim();
          source = String(fields.source || '简历上传解析').trim();
          if (fields.full_name) extracted.full_name = fields.full_name.trim();
        } else {
          const body = await readJsonBody(req);
          const fullName = String(body.full_name || '').trim();
          if (!fullName) return fail(res, 422, '请输入候选人姓名');
          extracted = {
            full_name: fullName,
            phone: String(body.phone || '').trim(),
            email: String(body.email || '').trim(),
            city: String(body.city || '北京').trim(),
            education: String(body.education || '本科').trim(),
            experience_years: Number(body.experience_years || 3) || 3,
            current_company: String(body.current_company || '').trim(),
            skills: Array.isArray(body.skills) ? body.skills : [],
            resume_filename: String(body.resume_filename || '').trim(),
            resume_text: String(body.resume_text || '').trim(),
          };
          openingId = String(body.opening_id || '').trim();
          source = String(body.source || '手动录入').trim();
        }

        const id = `cand_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
        await pool.query(
          `INSERT INTO hr_biz.candidates
           (id, opening_id, full_name, phone, email, city, education, experience_years, current_company, skills_json, resume_filename, resume_text, stage, source)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,'new',$13)`,
          [
            id,
            openingId || null,
            extracted.full_name,
            extracted.phone,
            extracted.email,
            extracted.city,
            extracted.education,
            extracted.experience_years,
            extracted.current_company,
            JSON.stringify(extracted.skills || []),
            extracted.resume_filename || '',
            extracted.resume_text || '',
            source,
          ],
        );

        const { rows } = await pool.query(
          `SELECT c.*, o.title AS opening_title, o.dept_code, d.dept_name
           FROM hr_biz.candidates c
           LEFT JOIN hr_biz.job_openings o ON o.id = c.opening_id
           LEFT JOIN hr_biz.departments d ON d.dept_code = o.dept_code
           WHERE c.id = $1 LIMIT 1`,
          [id],
        );
        await writeAuditLog(pool, {
          projectId: hrCtx.projectId,
          actorId: hrCtx.userId,
          actorName: hrCtx.user.full_name || hrCtx.username,
          actorRole: hrCtx.hrRole,
          action: 'recruiting.candidate.create',
          targetType: 'candidate',
          targetId: id,
          summary: `录入候选人「${extracted.full_name}」（来源：${source}${extracted.resume_filename ? `，已解析简历《${extracted.resume_filename}》` : ''}）`,
        });
        return ok(res, { ...maskCandidateRow(rows[0]), resume_text: rows[0]?.resume_text || '' }, '候选人简历已解析建档', 201);
      });

      reg('GET', '/api/hr/recruiting/candidates/:id', async (req, res, params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const { rows } = await pool.query(
          `SELECT c.*, o.title AS opening_title, o.dept_code, o.job_level AS opening_level, o.salary_range AS opening_salary, o.hiring_manager, d.dept_name
           FROM hr_biz.candidates c
           LEFT JOIN hr_biz.job_openings o ON o.id = c.opening_id
           LEFT JOIN hr_biz.departments d ON d.dept_code = o.dept_code
           WHERE c.id = $1 LIMIT 1`,
          [params.id],
        );
        if (!rows.length) return fail(res, 404, '候选人不存在');
        const row = rows[0];
        return ok(res, {
          ...maskCandidateRow(row),
          opening_level: row.opening_level || 'P6',
          opening_salary: row.opening_salary || '',
          hiring_manager: row.hiring_manager || '',
          resume_text: row.resume_text || '',
        });
      });

      reg('PATCH', '/api/hr/recruiting/candidates/:id/stage', async (req, res, params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const body = await readJsonBody(req);
        const stage = String(body.stage || '').trim();
        if (!CANDIDATE_STAGES.has(stage) || stage === 'hired') {
          return fail(res, 422, '非法阶段（录用入职必须通过 Offer 审批台批准执行，禁止直接改为 hired）');
        }
        const { rows } = await pool.query(
          `UPDATE hr_biz.candidates SET stage=$2, updated_at=now() WHERE id=$1 RETURNING *`,
          [params.id, stage],
        );
        if (!rows.length) return fail(res, 404, '候选人不存在');
        return ok(res, maskCandidateRow(rows[0]), '候选人阶段已更新');
      });

      reg('POST', '/api/hr/recruiting/candidates/:id/evaluations', async (req, res, params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const body = await readJsonBody(req);
        const comment = String(body.comment || '').trim();
        if (!comment) return fail(res, 422, '请输入面试评语');
        const { rows } = await pool.query(`SELECT * FROM hr_biz.candidates WHERE id=$1 LIMIT 1`, [params.id]);
        if (!rows.length) return fail(res, 404, '候选人不存在');
        const evals = Array.isArray(rows[0].evaluations_json) ? [...rows[0].evaluations_json] : [];
        const entry = {
          id: `eval_${randomUUID().replace(/-/g, '').slice(0, 10)}`,
          interviewer: String(body.interviewer || hrCtx.user.full_name || hrCtx.username).trim(),
          round: String(body.round || `第 ${evals.length + 1} 轮面试`).trim(),
          score: Math.min(5, Math.max(1, Number(body.score || 4))),
          recommendation: ['强烈推荐', '推荐录用', '待定', '不推荐'].includes(body.recommendation) ? body.recommendation : '推荐录用',
          comment,
          created_at: new Date().toISOString(),
        };
        evals.unshift(entry);
        const nextStage = rows[0].stage === 'new' || rows[0].stage === 'screening' ? 'interview' : rows[0].stage;
        await pool.query(
          `UPDATE hr_biz.candidates SET evaluations_json=$2::jsonb, stage=$3, updated_at=now() WHERE id=$1`,
          [params.id, JSON.stringify(evals), nextStage],
        );
        return ok(res, { evaluation: entry, evaluations: evals, stage: nextStage }, '面试评价已记录', 201);
      });

      reg('POST', '/api/hr/recruiting/candidates/:id/propose-offer', async (req, res, params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const body = await readJsonBody(req);
        const { rows } = await pool.query(
          `SELECT c.*, o.title AS opening_title, o.dept_code AS opening_dept, o.job_level AS opening_level, o.hiring_manager
           FROM hr_biz.candidates c
           LEFT JOIN hr_biz.job_openings o ON o.id = c.opening_id
           WHERE c.id = $1 LIMIT 1`,
          [params.id],
        );
        const cand = rows[0];
        if (!cand) return fail(res, 404, '候选人不存在');
        if (cand.stage === 'hired') return fail(res, 409, `该候选人已录用建档（工号 ${cand.hired_emp_no}）`);

        const payload = {
          candidate_id: cand.id,
          full_name: cand.full_name,
          dept_code: String(body.dept_code || cand.opening_dept || 'ENG').trim(),
          job_title: String(body.job_title || cand.opening_title || '工程师').trim(),
          job_level: String(body.job_level || cand.opening_level || 'P6').trim(),
          base_salary: Math.max(5000, Number(body.base_salary || 26000)),
          city: String(body.city || cand.city || '北京').trim(),
          manager_name: String(body.manager_name || cand.hiring_manager || '').trim(),
          hire_date: String(body.hire_date || new Date(Date.now() + 14 * 86400 * 1000).toISOString().slice(0, 10)).slice(0, 10),
        };

        const created = await createPendingChangeRequest(pool, {
          projectId: hrCtx.projectId,
          requestType: 'hire_offer',
          title: `录用 Offer 与入职建档 · ${cand.full_name}（${payload.job_title} ${payload.job_level}）`,
          targetEmpNo: '',
          requesterId: hrCtx.userId,
          requesterName: hrCtx.user.full_name || hrCtx.username,
          source: 'hr_recruiting',
          reason: String(body.reason || `面试评估通过，申请向候选人 ${cand.full_name} 发放 Offer 并在批准后自动建档入职`).trim(),
          payload,
        });

        await writeAuditLog(pool, {
          projectId: hrCtx.projectId,
          actorId: hrCtx.userId,
          actorName: hrCtx.user.full_name || hrCtx.username,
          actorRole: hrCtx.hrRole,
          action: 'recruiting.offer.propose',
          targetType: 'hr_change_request',
          targetId: created.id,
          summary: `为候选人「${cand.full_name}」发起录用 Offer 审批单（pending），批准后将自动写入试用期花名册`,
          detail: { candidate_id: cand.id, dept_code: payload.dept_code, job_title: payload.job_title, job_level: payload.job_level },
        });
        return ok(res, { ...created, request_type_label: REQUEST_TYPE_META.hire_offer.label }, 'Offer 审批单已提交至变更审批台，批准后自动建档入职', 201);
      });

      // ==================== 6.8 External Attendance Sync/Import & Confidential Payroll ====================
      const VALID_ATT_SOURCES = new Set(['feishu', 'dingtalk', 'wecom', 'hardware_gate', 'excel_import', 'api_webhook', 'manual']);
      const ATT_SOURCE_LABELS = {
        feishu: '飞书考勤',
        dingtalk: '钉钉考勤',
        wecom: '企微打卡',
        hardware_gate: '门禁考勤机',
        excel_import: 'Excel 考勤表导入',
        api_webhook: '外部 Webhook API',
        manual: '手工校准',
      };

      async function resolveOwnEmpNo(hrCtx) {
        const { rows } = await pool.query(
          `SELECT emp_no FROM hr_biz.employees WHERE lower(username)=lower($1) OR ($2 <> '' AND lower(email)=lower($2)) LIMIT 1`,
          [hrCtx.username || '', hrCtx.user?.email || ''],
        );
        return rows[0]?.emp_no || '';
      }

      async function upsertAttendanceBatch({ projectId, sourceSystem, statMonth, records, actorId, actorName, actorRole, note }) {
        const src = VALID_ATT_SOURCES.has(String(sourceSystem || '').trim()) ? String(sourceSystem).trim() : 'api_webhook';
        const batchId = `sync_${randomUUID().slice(0, 10)}`;
        let upserted = 0;
        let skipped = 0;
        const skippedReasons = [];

        for (const raw of records) {
          const empNo = String(raw.emp_no ?? raw['工号'] ?? raw['员工工号'] ?? '').trim();
          const rowMonth = String(raw.stat_month ?? raw['考勤月份'] ?? raw['月份'] ?? statMonth ?? '').trim();
          if (!empNo || !/^\d{4}-\d{2}$/.test(rowMonth)) {
            skipped += 1;
            skippedReasons.push(`缺少有效工号或月份（${empNo || '空'} / ${rowMonth || '空'}）`);
            continue;
          }
          const { rows: empRows } = await pool.query(`SELECT emp_no FROM hr_biz.employees WHERE emp_no=$1 LIMIT 1`, [empNo]);
          if (!empRows.length) {
            skipped += 1;
            skippedReasons.push(`花名册未匹配工号 ${empNo}`);
            continue;
          }
          const workDays = Math.max(0, Math.min(31, Number(raw.work_days ?? raw['应出勤天数'] ?? raw['应出勤'] ?? 21) || 21));
          const actualDays = Math.max(0, Math.min(31, Number(raw.actual_days ?? raw['实出勤天数'] ?? raw['实出勤'] ?? workDays)));
          const lateCount = Math.max(0, Number(raw.late_count ?? raw['迟到次数'] ?? raw['迟到'] ?? 0) || 0);
          const earlyLeave = Math.max(0, Number(raw.early_leave_count ?? raw['早退次数'] ?? raw['早退'] ?? 0) || 0);
          const missingPunch = Math.max(0, Number(raw.missing_punch_count ?? raw['缺卡次数'] ?? raw['缺卡'] ?? 0) || 0);
          const leaveDays = Math.max(0, Number(raw.leave_days ?? raw['请假天数'] ?? raw['请假'] ?? 0) || 0);
          const absentDays = Math.max(0, Number(raw.absent_days ?? raw['旷工天数'] ?? raw['旷工'] ?? 0) || 0);
          const overtimeHours = Math.max(0, Number(raw.overtime_hours ?? raw['加班小时'] ?? raw['加班工时'] ?? raw['加班'] ?? 0) || 0);

          await pool.query(
            `INSERT INTO hr_biz.attendance_monthly
             (emp_no, stat_month, work_days, actual_days, late_count, early_leave_count, missing_punch_count, leave_days, absent_days, overtime_hours, source_system, sync_batch_id, synced_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,now())
             ON CONFLICT (emp_no, stat_month) DO UPDATE SET
               work_days=EXCLUDED.work_days,
               actual_days=EXCLUDED.actual_days,
               late_count=EXCLUDED.late_count,
               early_leave_count=EXCLUDED.early_leave_count,
               missing_punch_count=EXCLUDED.missing_punch_count,
               leave_days=EXCLUDED.leave_days,
               absent_days=EXCLUDED.absent_days,
               overtime_hours=EXCLUDED.overtime_hours,
               source_system=EXCLUDED.source_system,
               sync_batch_id=EXCLUDED.sync_batch_id,
               synced_at=now()`,
            [empNo, rowMonth, workDays, actualDays, lateCount, earlyLeave, missingPunch, leaveDays, absentDays, overtimeHours, src, batchId],
          );
          upserted += 1;
        }

        const effectiveMonth = /^\d{4}-\d{2}$/.test(String(statMonth || ''))
          ? String(statMonth)
          : String(records[0]?.stat_month || records[0]?.['考勤月份'] || new Date().toISOString().slice(0, 7));

        await pool.query(
          `INSERT INTO public.hr_attendance_sync_logs
           (id, project_id, source_system, stat_month, total_rows, upserted_rows, skipped_rows, actor_name, note)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [batchId, projectId, src, effectiveMonth, records.length, upserted, skipped, actorName, note || `${ATT_SOURCE_LABELS[src] || src} 同步考勤记录`],
        );

        await writeAuditLog(pool, {
          projectId,
          actorId,
          actorName,
          actorRole,
          action: 'attendance.sync',
          targetType: 'attendance_batch',
          targetId: batchId,
          summary: `从「${ATT_SOURCE_LABELS[src] || src}」同步 ${effectiveMonth} 考勤：入库 ${upserted} 条、跳过 ${skipped} 条`,
          detail: { source_system: src, stat_month: effectiveMonth, upserted, skipped },
        });

        return { batch_id: batchId, source_system: src, source_label: ATT_SOURCE_LABELS[src] || src, stat_month: effectiveMonth, total: records.length, upserted, skipped, skipped_reasons: skippedReasons.slice(0, 10) };
      }

      reg('GET', '/api/hr/attendance', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        if (!hrCtx.isHrManager) {
          const myEmpNo = await resolveOwnEmpNo(hrCtx);
          if (!myEmpNo) return ok(res, { emp_no: '', items: [] });
          const { rows } = await pool.query(
            `SELECT a.*, e.full_name, d.dept_name
             FROM hr_biz.attendance_monthly a
             JOIN hr_biz.employees e ON e.emp_no = a.emp_no
             LEFT JOIN hr_biz.departments d ON d.dept_code = e.dept_code
             WHERE a.emp_no = $1
             ORDER BY a.stat_month DESC LIMIT 12`,
            [myEmpNo],
          );
          return ok(res, {
            emp_no: myEmpNo,
            items: rows.map((r) => ({ ...r, source_label: ATT_SOURCE_LABELS[r.source_system] || r.source_system })),
          });
        }

        const { rows: monthRows } = await pool.query(`SELECT DISTINCT stat_month FROM hr_biz.attendance_monthly ORDER BY stat_month DESC`);
        const months = monthRows.map((m) => m.stat_month);
        const month = String(url.searchParams.get('month') || months[0] || new Date().toISOString().slice(0, 7)).trim();
        const deptCode = String(url.searchParams.get('dept_code') || '').trim();
        const q = String(url.searchParams.get('q') || '').trim();

        const conds = ['a.stat_month = $1'];
        const vals = [month];
        if (deptCode) {
          vals.push(deptCode);
          conds.push(`e.dept_code = $${vals.length}`);
        }
        if (q) {
          vals.push(`%${q}%`);
          const p = `$${vals.length}`;
          conds.push(`(e.emp_no ILIKE ${p} OR e.full_name ILIKE ${p} OR d.dept_name ILIKE ${p})`);
        }

        const [rowsRes, syncLogsRes, leaveRes] = await Promise.all([
          pool.query(
            `SELECT a.*, e.full_name, e.dept_code, e.job_title, e.status AS emp_status, d.dept_name
             FROM hr_biz.attendance_monthly a
             JOIN hr_biz.employees e ON e.emp_no = a.emp_no
             LEFT JOIN hr_biz.departments d ON d.dept_code = e.dept_code
             WHERE ${conds.join(' AND ')}
             ORDER BY a.overtime_hours DESC, a.late_count DESC, a.emp_no ASC`,
            vals,
          ),
          pool.query(
            `SELECT * FROM public.hr_attendance_sync_logs WHERE project_id=$1 ORDER BY created_at DESC LIMIT 12`,
            [hrCtx.projectId],
          ),
          pool.query(
            `SELECT target_emp_no, count(*)::int AS approved_leave_reqs
             FROM public.hr_change_requests
             WHERE project_id=$1 AND request_type='leave_request' AND status='approved'
             GROUP BY target_emp_no`,
            [hrCtx.projectId],
          ),
        ]);

        const leaveMap = new Map(leaveRes.rows.map((r) => [r.target_emp_no, r.approved_leave_reqs]));
        const items = rowsRes.rows.map((r) => ({
          ...r,
          source_label: ATT_SOURCE_LABELS[r.source_system] || r.source_system,
          approved_leave_reqs: leaveMap.get(r.emp_no) || 0,
          attendance_rate_pct: Number(r.work_days) > 0 ? Math.round((Number(r.actual_days) / Number(r.work_days)) * 1000) / 10 : 100,
        }));

        const totalWork = items.reduce((s, r) => s + Number(r.work_days || 0), 0);
        const totalActual = items.reduce((s, r) => s + Number(r.actual_days || 0), 0);
        const totalOvertime = Math.round(items.reduce((s, r) => s + Number(r.overtime_hours || 0), 0) * 10) / 10;
        const totalLate = items.reduce((s, r) => s + Number(r.late_count || 0), 0);
        const abnormalCount = items.filter((r) => Number(r.late_count) > 3 || Number(r.absent_days) > 0 || Number(r.missing_punch_count) > 2).length;

        return ok(res, {
          month,
          months,
          kpis: {
            employee_count: items.length,
            avg_attendance_rate_pct: totalWork > 0 ? Math.round((totalActual / totalWork) * 1000) / 10 : 100,
            total_overtime_hours: totalOvertime,
            total_late_count: totalLate,
            abnormal_count: abnormalCount,
          },
          items,
          sync_logs: syncLogsRes.rows.map((l) => ({ ...l, source_label: ATT_SOURCE_LABELS[l.source_system] || l.source_system })),
        });
      });

      reg('POST', '/api/hr/attendance/sync', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const body = await readJsonBody(req);
        const records = Array.isArray(body.records) ? body.records : [];
        if (!records.length) return fail(res, 422, '请提供待同步的考勤记录数组（records）');
        const result = await upsertAttendanceBatch({
          projectId: hrCtx.projectId,
          sourceSystem: body.source_system || 'api_webhook',
          statMonth: body.stat_month || '',
          records,
          actorId: hrCtx.userId,
          actorName: hrCtx.user.full_name || hrCtx.username,
          actorRole: hrCtx.hrRole,
          note: String(body.note || '').trim(),
        });
        return ok(res, result, `考勤同步完成：入库 ${result.upserted} 条，跳过 ${result.skipped} 条`);
      });

      reg('POST', '/api/hr/attendance/import', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const ct = String(req.headers['content-type'] || '');
        if (!ct.includes('multipart/form-data')) {
          return fail(res, 422, '请使用 multipart/form-data 上传 .xlsx 或 .csv 考勤汇总表');
        }
        const { fields, filename, buffer } = await parseMultipartFile(req);
        if (!buffer || !buffer.length) return fail(res, 422, '上传的考勤文件为空');
        const wb = XLSX.read(buffer, { type: 'buffer' });
        const firstSheet = wb.SheetNames[0];
        if (!firstSheet) return fail(res, 422, `文件 ${filename} 未包含有效工作表`);
        const rawRows = XLSX.utils.sheet_to_json(wb.Sheets[firstSheet], { defval: '' });
        if (!rawRows.length) return fail(res, 422, '考勤表中未读取到有效数据行');

        const result = await upsertAttendanceBatch({
          projectId: hrCtx.projectId,
          sourceSystem: fields.source_system || 'excel_import',
          statMonth: fields.stat_month || '',
          records: rawRows,
          actorId: hrCtx.userId,
          actorName: hrCtx.user.full_name || hrCtx.username,
          actorRole: hrCtx.hrRole,
          note: `导入外部打卡文件「${filename}」`,
        });
        return ok(res, result, `已导入「${filename}」：入库 ${result.upserted} 条，跳过 ${result.skipped} 条`);
      });

      reg('GET', '/api/hr/attendance/export', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const month = String(url.searchParams.get('month') || '2026-03').trim();
        const { rows } = await pool.query(
          `SELECT a.emp_no, e.full_name, d.dept_name, a.stat_month, a.work_days, a.actual_days, a.late_count, a.early_leave_count, a.missing_punch_count, a.leave_days, a.absent_days, a.overtime_hours, a.source_system
           FROM hr_biz.attendance_monthly a
           JOIN hr_biz.employees e ON e.emp_no = a.emp_no
           LEFT JOIN hr_biz.departments d ON d.dept_code = e.dept_code
           WHERE a.stat_month = $1
           ORDER BY d.dept_code, a.emp_no`,
          [month],
        );
        const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const header = ['工号', '姓名', '部门', '月份', '应出勤天数', '实出勤天数', '迟到次数', '早退次数', '缺卡次数', '请假天数', '旷工天数', '加班小时', '数据来源'];
        const csvLines = [
          header.map(esc).join(','),
          ...rows.map((r) => [
            r.emp_no, r.full_name, r.dept_name || '', r.stat_month, r.work_days, r.actual_days,
            r.late_count, r.early_leave_count, r.missing_punch_count, r.leave_days, r.absent_days,
            r.overtime_hours, ATT_SOURCE_LABELS[r.source_system] || r.source_system,
          ].map(esc).join(',')),
        ];
        const buf = Buffer.from('\uFEFF' + csvLines.join('\r\n'), 'utf8');
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Length': String(buf.length),
          'Content-Disposition': `attachment; filename="attendance-${month}.csv"`,
          'Cache-Control': 'no-store',
        });
        res.end(buf);
      });

      // ---- Confidential Payroll Ledger (hr_admin) & Zero-IDOR Personal Payslips ----
      reg('GET', '/api/hr/payroll', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        if (hrCtx.hrRole !== 'hr_admin') {
          return fail(res, 403, '权限不足：全员薪酬台账仅限 HR 系统管理员（hr_admin）查阅；员工本人请访问 /api/hr/payroll/my');
        }
        const { rows: monthRows } = await pool.query(`SELECT DISTINCT stat_month FROM hr_biz.payroll_slips ORDER BY stat_month DESC`);
        const months = monthRows.map((m) => m.stat_month);
        const month = String(url.searchParams.get('month') || months[0] || new Date().toISOString().slice(0, 7)).trim();
        const { rows } = await pool.query(
          `SELECT p.*, e.full_name, e.dept_code, e.job_title, e.job_level, e.city, d.dept_name
           FROM hr_biz.payroll_slips p
           JOIN hr_biz.employees e ON e.emp_no = p.emp_no
           LEFT JOIN hr_biz.departments d ON d.dept_code = e.dept_code
           WHERE p.stat_month = $1
           ORDER BY d.dept_code, p.emp_no`,
          [month],
        );
        const sum = (fn) => Math.round(rows.reduce((acc, r) => acc + Number(fn(r) || 0), 0) * 100) / 100;
        return ok(res, {
          month,
          months,
          summary: {
            employee_count: rows.length,
            published_count: rows.filter((r) => r.status === 'published').length,
            draft_count: rows.filter((r) => r.status !== 'published').length,
            total_gross_pay: sum((r) => r.gross_pay),
            total_social_housing: sum((r) => Number(r.social_security) + Number(r.housing_fund)),
            total_income_tax: sum((r) => r.income_tax),
            total_net_pay: sum((r) => r.net_pay),
          },
          items: rows.map((r) => ({ ...r, pdf_url: `/api/hr/payroll/${r.id}/pdf` })),
        });
      });

      reg('GET', '/api/hr/payroll/my', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        const myEmpNo = await resolveOwnEmpNo(hrCtx);
        if (!myEmpNo) return ok(res, { emp_no: '', items: [] });
        const { rows } = await pool.query(
          `SELECT p.*, e.full_name, e.job_title, e.job_level, e.city, d.dept_name
           FROM hr_biz.payroll_slips p
           JOIN hr_biz.employees e ON e.emp_no = p.emp_no
           LEFT JOIN hr_biz.departments d ON d.dept_code = e.dept_code
           WHERE p.emp_no = $1 AND p.status = 'published'
           ORDER BY p.stat_month DESC LIMIT 12`,
          [myEmpNo],
        );
        return ok(res, {
          emp_no: myEmpNo,
          items: rows.map((r) => ({ ...r, pdf_url: `/api/hr/payroll/${r.id}/pdf` })),
        });
      });

      reg('POST', '/api/hr/payroll/generate', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        if (hrCtx.hrRole !== 'hr_admin') return fail(res, 403, '权限不足：仅 HR 系统管理员可核算月度薪酬草稿');
        const body = await readJsonBody(req);
        const month = String(body.stat_month || new Date().toISOString().slice(0, 7)).trim();
        if (!/^\d{4}-\d{2}$/.test(month)) return fail(res, 422, 'stat_month 须为 YYYY-MM 格式');

        const [empsRes, attsRes] = await Promise.all([
          pool.query(`SELECT * FROM hr_biz.employees WHERE status <> '离职' ORDER BY emp_no`),
          pool.query(`SELECT * FROM hr_biz.attendance_monthly WHERE stat_month = $1`, [month]),
        ]);
        const attByEmp = new Map(attsRes.rows.map((a) => [a.emp_no, a]));
        let generated = 0;
        let skippedPublished = 0;

        for (const emp of empsRes.rows) {
          const { rows: exist } = await pool.query(
            `SELECT id, status FROM hr_biz.payroll_slips WHERE emp_no=$1 AND stat_month=$2 LIMIT 1`,
            [emp.emp_no, month],
          );
          if (exist[0]?.status === 'published') {
            skippedPublished += 1;
            continue;
          }
          const att = attByEmp.get(emp.emp_no) || null;
          const calc = computeMonthlyPayrollRow({ emp, att, bonus: 0 });
          await pool.query(
            `INSERT INTO hr_biz.payroll_slips
             (emp_no, stat_month, base_salary, overtime_pay, allowance, bonus, attendance_deduction, social_security, housing_fund, income_tax, gross_pay, net_pay, status, remark, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'draft',$13,now())
             ON CONFLICT (emp_no, stat_month) DO UPDATE SET
               base_salary=EXCLUDED.base_salary,
               overtime_pay=EXCLUDED.overtime_pay,
               allowance=EXCLUDED.allowance,
               attendance_deduction=EXCLUDED.attendance_deduction,
               social_security=EXCLUDED.social_security,
               housing_fund=EXCLUDED.housing_fund,
               income_tax=EXCLUDED.income_tax,
               gross_pay=EXCLUDED.gross_pay,
               net_pay=EXCLUDED.net_pay,
               remark=EXCLUDED.remark,
               updated_at=now()
             WHERE hr_biz.payroll_slips.status <> 'published'`,
            [
              emp.emp_no, month, calc.base_salary, calc.overtime_pay, calc.allowance, calc.bonus,
              calc.attendance_deduction, calc.social_security, calc.housing_fund, calc.income_tax,
              calc.gross_pay, calc.net_pay,
              att ? `依据${ATT_SOURCE_LABELS[att.source_system] || att.source_system}月结考勤自动核算` : '按标准满勤核算（待同步外部打卡考勤）',
            ],
          );
          generated += 1;
        }

        await writeAuditLog(pool, {
          projectId: hrCtx.projectId,
          actorId: hrCtx.userId,
          actorName: hrCtx.user.full_name || hrCtx.username,
          actorRole: hrCtx.hrRole,
          action: 'payroll.generate',
          targetType: 'payroll_month',
          targetId: month,
          summary: `核算 ${month} 月度工资单草稿：生成/更新 ${generated} 份，保留已发布 ${skippedPublished} 份`,
        });

        return ok(res, { stat_month: month, generated, skipped_published: skippedPublished }, `已核算 ${month} 薪酬草稿（${generated} 人）`);
      });

      reg('POST', '/api/hr/payroll/publish', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        if (hrCtx.hrRole !== 'hr_admin') return fail(res, 403, '权限不足：仅 HR 系统管理员可发放月度工资条');
        const body = await readJsonBody(req);
        const month = String(body.stat_month || '').trim();
        if (!/^\d{4}-\d{2}$/.test(month)) return fail(res, 422, '请指定待发布的发薪月份（YYYY-MM）');

        const { rows } = await pool.query(
          `UPDATE hr_biz.payroll_slips
           SET status='published', published_at=now(), published_by=$2, updated_at=now()
           WHERE stat_month=$1 AND status='draft'
           RETURNING id`,
          [month, hrCtx.user.full_name || hrCtx.username],
        );

        await writeAuditLog(pool, {
          projectId: hrCtx.projectId,
          actorId: hrCtx.userId,
          actorName: hrCtx.user.full_name || hrCtx.username,
          actorRole: hrCtx.hrRole,
          action: 'payroll.publish',
          targetType: 'payroll_month',
          targetId: month,
          summary: `正式发放 ${month} 电子工资条（共发布 ${rows.length} 份，员工本人可在自助门户加密查阅）`,
        });

        return ok(res, { stat_month: month, published_count: rows.length }, `已发布 ${month} 电子工资条（${rows.length} 人）`);
      });

      reg('GET', '/api/hr/payroll/:id/pdf', async (req, res, params, url) => {
        // Strict Authorization Bearer header ONLY (no ?token= leak!)
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        const slipId = Number(params.id);
        if (!Number.isInteger(slipId) || slipId <= 0) return fail(res, 400, '无效的工资单编号');

        const { rows } = await pool.query(
          `SELECT p.*, e.full_name, e.job_title, e.job_level, e.city, d.dept_name
           FROM hr_biz.payroll_slips p
           JOIN hr_biz.employees e ON e.emp_no = p.emp_no
           LEFT JOIN hr_biz.departments d ON d.dept_code = e.dept_code
           WHERE p.id = $1 LIMIT 1`,
          [slipId],
        );
        const slip = rows[0];
        if (!slip) return fail(res, 404, '工资单不存在');

        if (hrCtx.hrRole !== 'hr_admin') {
          const myEmpNo = await resolveOwnEmpNo(hrCtx);
          if (!myEmpNo || slip.emp_no !== myEmpNo) {
            return fail(res, 403, '权限拦截（Zero-IDOR）：仅允许本人下载自己的已发放电子工资单');
          }
          if (slip.status !== 'published') {
            return fail(res, 403, '该月度工资单尚未正式发放，暂不可下载');
          }
        }

        const pdfBuffer = await generatePayslipPdfBuffer({ ...slip, company_name: '星河数智科技有限公司' });
        await writeAuditLog(pool, {
          projectId: hrCtx.projectId,
          actorId: hrCtx.userId,
          actorName: hrCtx.user.full_name || hrCtx.username,
          actorRole: hrCtx.hrRole,
          action: 'payroll.pdf_download',
          targetType: 'payroll_slip',
          targetId: String(slip.id),
          summary: `下载保密电子工资单 PDF（${slip.stat_month} · ${slip.full_name} ${slip.emp_no}）`,
        });

        res.writeHead(200, {
          'Content-Type': 'application/pdf',
          'Content-Length': String(pdfBuffer.length),
          'Content-Disposition': `attachment; filename="payslip-${slip.emp_no}-${slip.stat_month}.pdf"`,
          'Cache-Control': 'no-store',
        });
        res.end(pdfBuffer);
      });

      // ==================== 6.9 Performance Review Cycles & Forced-Distribution Calibration ====================
      const VALID_PERF_RATINGS = new Set(['S', 'A', 'B+', 'B', 'C']);

      function computePerfDistribution(reviews, targetDist = { S: 10, A: 25, 'B+': 45, B: 15, C: 5 }) {
        const ratings = ['S', 'A', 'B+', 'B', 'C'];
        const counts = { S: 0, A: 0, 'B+': 0, B: 0, C: 0 };
        let ratedCount = 0;
        let selfSubmittedCount = 0;
        let calibratedCount = 0;
        const byDeptMap = new Map();

        for (const r of reviews) {
          if (r.self_submitted_at || String(r.self_summary || '').trim()) selfSubmittedCount += 1;
          if (r.status === 'calibrated' || r.status === 'published') calibratedCount += 1;
          const eff = r.calibrated_rating || r.manager_rating || '';
          if (VALID_PERF_RATINGS.has(eff)) {
            counts[eff] += 1;
            ratedCount += 1;
          }
          const dk = r.dept_code || 'OTHER';
          if (!byDeptMap.has(dk)) {
            byDeptMap.set(dk, { dept_code: dk, dept_name: r.dept_name || dk, total: 0, S: 0, A: 0, 'B+': 0, B: 0, C: 0 });
          }
          const dEntry = byDeptMap.get(dk);
          dEntry.total += 1;
          if (VALID_PERF_RATINGS.has(eff)) dEntry[eff] += 1;
        }

        const denom = ratedCount || reviews.length || 1;
        const buckets = ratings.map((grade) => {
          const count = counts[grade];
          const actualPct = Math.round((count / denom) * 1000) / 10;
          const targetPct = Number(targetDist?.[grade] ?? 0);
          const overQuota = (grade === 'S' || grade === 'A') && actualPct > targetPct + 2;
          return { grade, count, actual_pct: actualPct, target_pct: targetPct, over_quota: overQuota };
        });

        const warnings = [];
        for (const b of buckets) {
          if (b.over_quota) {
            warnings.push(`${b.grade} 档实际占比 ${b.actual_pct}% 超出建议上限 ${b.target_pct}%，请校准部门配额`);
          }
        }
        const saActual = Math.round(((counts.S + counts.A) / denom) * 1000) / 10;
        const saTarget = Number(targetDist?.S ?? 10) + Number(targetDist?.A ?? 25);
        if (saActual > saTarget + 3) {
          warnings.push(`高绩效（S+A）合计占比 ${saActual}% 超出基准 ${saTarget}%`);
        }

        return {
          total: reviews.length,
          rated_count: ratedCount,
          self_submitted_count: selfSubmittedCount,
          calibrated_count: calibratedCount,
          buckets,
          warnings,
          by_department: [...byDeptMap.values()],
        };
      }

      reg('GET', '/api/hr/performance/cycles', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        const { rows } = await pool.query(
          `SELECT c.*,
             (SELECT count(*)::int FROM hr_biz.perf_reviews r WHERE r.cycle_id = c.id) AS total_reviews,
             (SELECT count(*)::int FROM hr_biz.perf_reviews r WHERE r.cycle_id = c.id AND r.self_submitted_at IS NOT NULL) AS self_submitted_count,
             (SELECT count(*)::int FROM hr_biz.perf_reviews r WHERE r.cycle_id = c.id AND r.status IN ('calibrated', 'published')) AS calibrated_count
           FROM hr_biz.perf_cycles c
           ORDER BY c.period_code DESC, c.created_at DESC`,
        );
        const items = hrCtx.isHrManager ? rows : rows.filter((c) => c.status === 'open' || c.status === 'calibrating' || c.status === 'published');
        return ok(res, { items });
      });

      reg('POST', '/api/hr/performance/cycles', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const body = await readJsonBody(req);
        const title = String(body.title || '').trim();
        const periodCode = String(body.period_code || '').trim();
        if (!title || !periodCode) return fail(res, 422, '考核周期名称（title）与周期编码（period_code）必填');

        const cycleId = `cyc_${periodCode.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${randomUUID().slice(0, 6)}`;
        const targetDist = body.target_dist && typeof body.target_dist === 'object'
          ? body.target_dist
          : { S: 10, A: 25, 'B+': 45, B: 15, C: 5 };

        const { rows: cycRows } = await pool.query(
          `INSERT INTO hr_biz.perf_cycles (id, title, period_code, status, start_date, end_date, target_dist_json)
           VALUES ($1,$2,$3,'open',$4,$5,$6::jsonb) RETURNING *`,
          [
            cycleId,
            title,
            periodCode,
            String(body.start_date || new Date().toISOString().slice(0, 10)).slice(0, 10),
            String(body.end_date || new Date(Date.now() + 30 * 86400 * 1000).toISOString().slice(0, 10)).slice(0, 10),
            JSON.stringify(targetDist),
          ],
        );

        const { rows: emps } = await pool.query(`SELECT emp_no, perf_rating FROM hr_biz.employees WHERE status <> '离职'`);
        for (const emp of emps) {
          await pool.query(
            `INSERT INTO hr_biz.perf_reviews (cycle_id, emp_no, status) VALUES ($1,$2,'pending_self') ON CONFLICT DO NOTHING`,
            [cycleId, emp.emp_no],
          );
        }

        await writeAuditLog(pool, {
          projectId: hrCtx.projectId,
          actorId: hrCtx.userId,
          actorName: hrCtx.user.full_name || hrCtx.username,
          actorRole: hrCtx.hrRole,
          action: 'performance.cycle.create',
          targetType: 'perf_cycle',
          targetId: cycleId,
          summary: `开启绩效考核周期「${title}」（覆盖 ${emps.length} 名在职员工）`,
        });

        return ok(res, { ...cycRows[0], total_reviews: emps.length }, '绩效考核周期已创建', 201);
      });

      reg('GET', '/api/hr/performance/cycles/:cycleId/reviews', async (req, res, params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const { rows: cRows } = await pool.query(`SELECT * FROM hr_biz.perf_cycles WHERE id=$1 LIMIT 1`, [params.cycleId]);
        if (!cRows.length) return fail(res, 404, '绩效考核周期不存在');
        const cycle = cRows[0];

        const deptCode = String(url.searchParams.get('dept_code') || '').trim();
        const q = String(url.searchParams.get('q') || '').trim();
        const conds = ['r.cycle_id = $1'];
        const vals = [params.cycleId];
        if (deptCode) {
          vals.push(deptCode);
          conds.push(`e.dept_code = $${vals.length}`);
        }
        if (q) {
          vals.push(`%${q}%`);
          const p = `$${vals.length}`;
          conds.push(`(e.emp_no ILIKE ${p} OR e.full_name ILIKE ${p} OR d.dept_name ILIKE ${p})`);
        }

        const { rows } = await pool.query(
          `SELECT r.*, e.full_name, e.dept_code, e.job_title, e.job_level, e.perf_rating AS current_roster_rating, d.dept_name
           FROM hr_biz.perf_reviews r
           JOIN hr_biz.employees e ON e.emp_no = r.emp_no
           LEFT JOIN hr_biz.departments d ON d.dept_code = e.dept_code
           WHERE ${conds.join(' AND ')}
           ORDER BY d.dept_code, r.emp_no`,
          vals,
        );
        const distribution = computePerfDistribution(rows, cycle.target_dist_json);
        return ok(res, { cycle, distribution, items: rows });
      });

      reg('PUT', '/api/hr/performance/reviews/:reviewId', async (req, res, params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const reviewId = Number(params.reviewId);
        if (!Number.isInteger(reviewId) || reviewId <= 0) return fail(res, 400, '无效的绩效评估编号');
        const body = await readJsonBody(req);
        const rating = String(body.calibrated_rating ?? body.manager_rating ?? '').trim();
        if (rating && !VALID_PERF_RATINGS.has(rating)) {
          return fail(res, 422, '绩效等级仅允许 S / A / B+ / B / C');
        }

        const { rows: curRows } = await pool.query(
          `SELECT r.*, c.status AS cycle_status FROM hr_biz.perf_reviews r JOIN hr_biz.perf_cycles c ON c.id=r.cycle_id WHERE r.id=$1 LIMIT 1`,
          [reviewId],
        );
        if (!curRows.length) return fail(res, 404, '绩效记录不存在');
        if (curRows[0].cycle_status === 'published') return fail(res, 409, '该考核周期已正式发布锁定，不可修改');

        const { rows } = await pool.query(
          `UPDATE hr_biz.perf_reviews
           SET manager_comment = COALESCE($2, manager_comment),
               manager_rating = COALESCE($3, manager_rating),
               calibrated_rating = COALESCE($4, calibrated_rating),
               status = CASE WHEN COALESCE($4, calibrated_rating) <> '' THEN 'calibrated' ELSE status END,
               updated_at = now()
           WHERE id = $1 RETURNING *`,
          [
            reviewId,
            body.manager_comment !== undefined ? String(body.manager_comment).trim() : null,
            body.manager_rating !== undefined ? String(body.manager_rating).trim() : rating || null,
            rating || null,
          ],
        );

        await writeAuditLog(pool, {
          projectId: hrCtx.projectId,
          actorId: hrCtx.userId,
          actorName: hrCtx.user.full_name || hrCtx.username,
          actorRole: hrCtx.hrRole,
          action: 'performance.review.calibrate',
          targetType: 'perf_review',
          targetId: String(reviewId),
          summary: `校准员工 ${rows[0].emp_no} 绩效等级为 ${rows[0].calibrated_rating || '未评级'}`,
        });

        return ok(res, rows[0], '绩效校准结果已保存');
      });

      reg('POST', '/api/hr/performance/cycles/:cycleId/publish', async (req, res, params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        if (hrCtx.hrRole !== 'hr_admin') return fail(res, 403, '权限不足：仅 HR 系统管理员可发布绩效结果并同步花名册');

        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const { rows: cRows } = await client.query(`SELECT * FROM hr_biz.perf_cycles WHERE id=$1 FOR UPDATE`, [params.cycleId]);
          if (!cRows.length) {
            await client.query('ROLLBACK');
            return fail(res, 404, '绩效考核周期不存在');
          }
          if (cRows[0].status === 'published') {
            await client.query('ROLLBACK');
            return fail(res, 409, '该考核周期已发布');
          }
          const { rows: revs } = await client.query(`SELECT * FROM hr_biz.perf_reviews WHERE cycle_id=$1`, [params.cycleId]);
          let synced = 0;
          for (const r of revs) {
            const finalGrade = VALID_PERF_RATINGS.has(r.calibrated_rating)
              ? r.calibrated_rating
              : VALID_PERF_RATINGS.has(r.manager_rating)
                ? r.manager_rating
                : 'B+';
            await client.query(
              `UPDATE hr_biz.perf_reviews SET calibrated_rating=$2, status='published', updated_at=now() WHERE id=$1`,
              [r.id, finalGrade],
            );
            await client.query(
              `UPDATE hr_biz.employees SET perf_rating=$2, updated_at=now() WHERE emp_no=$1`,
              [r.emp_no, finalGrade],
            );
            synced += 1;
          }
          await client.query(
            `UPDATE hr_biz.perf_cycles SET status='published', published_at=now(), published_by=$2 WHERE id=$1`,
            [params.cycleId, hrCtx.user.full_name || hrCtx.username],
          );
          await client.query('COMMIT');

          await writeAuditLog(pool, {
            projectId: hrCtx.projectId,
            actorId: hrCtx.userId,
            actorName: hrCtx.user.full_name || hrCtx.username,
            actorRole: hrCtx.hrRole,
            action: 'performance.cycle.publish',
            targetType: 'perf_cycle',
            targetId: params.cycleId,
            summary: `正式发布绩效周期「${cRows[0].title}」并将 ${synced} 名员工绩效等级同步至花名册`,
          });

          return ok(res, { cycle_id: params.cycleId, synced_employees: synced, status: 'published' }, `已发布绩效周期并同步 ${synced} 人花名册评级`);
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        } finally {
          client.release();
        }
      });

      reg('GET', '/api/hr/performance/my', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        const myEmpNo = await resolveOwnEmpNo(hrCtx);
        if (!myEmpNo) return ok(res, { emp_no: '', items: [] });

        const { rows } = await pool.query(
          `SELECT r.id, r.cycle_id, r.emp_no, r.self_summary, r.self_score, r.self_submitted_at,
                  r.manager_comment, r.calibrated_rating, r.status, r.updated_at,
                  c.title AS cycle_title, c.period_code, c.status AS cycle_status, c.start_date, c.end_date, c.published_at
           FROM hr_biz.perf_reviews r
           JOIN hr_biz.perf_cycles c ON c.id = r.cycle_id
           WHERE r.emp_no = $1
           ORDER BY c.period_code DESC`,
          [myEmpNo],
        );
        // Zero-leakage guard: hide unfinalized manager comments & calibrated ratings until cycle is published!
        const items = rows.map((r) => {
          const isPublished = r.cycle_status === 'published';
          return {
            ...r,
            manager_comment: isPublished ? r.manager_comment : '',
            calibrated_rating: isPublished ? r.calibrated_rating : '',
          };
        });
        return ok(res, { emp_no: myEmpNo, items });
      });

      reg('PUT', '/api/hr/performance/my/:cycleId/self-eval', async (req, res, params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        const myEmpNo = await resolveOwnEmpNo(hrCtx);
        if (!myEmpNo) return fail(res, 403, '未匹配到本人花名册工号，无法提交自评');

        const body = await readJsonBody(req);
        const selfSummary = String(body.self_summary || '').trim();
        const selfScore = body.self_score !== undefined && body.self_score !== '' ? Number(body.self_score) : null;
        if (!selfSummary) return fail(res, 422, '请填写个人工作总结与业绩亮点');
        if (selfScore !== null && (Number.isNaN(selfScore) || selfScore < 0 || selfScore > 100)) {
          return fail(res, 422, '自评分须在 0–100 之间');
        }

        const { rows: cRows } = await pool.query(`SELECT * FROM hr_biz.perf_cycles WHERE id=$1 LIMIT 1`, [params.cycleId]);
        if (!cRows.length) return fail(res, 404, '考核周期不存在');
        if (cRows[0].status === 'published') return fail(res, 409, '该考核周期已发布结束，不可修改自评');

        const { rows } = await pool.query(
          `INSERT INTO hr_biz.perf_reviews (cycle_id, emp_no, self_summary, self_score, self_submitted_at, status, updated_at)
           VALUES ($1,$2,$3,$4,now(),'pending_manager',now())
           ON CONFLICT (cycle_id, emp_no) DO UPDATE SET
             self_summary=EXCLUDED.self_summary,
             self_score=EXCLUDED.self_score,
             self_submitted_at=now(),
             status=CASE WHEN hr_biz.perf_reviews.status='pending_self' THEN 'pending_manager' ELSE hr_biz.perf_reviews.status END,
             updated_at=now()
           RETURNING id, cycle_id, emp_no, self_summary, self_score, self_submitted_at, status`,
          [params.cycleId, myEmpNo, selfSummary, selfScore],
        );

        await writeAuditLog(pool, {
          projectId: hrCtx.projectId,
          actorId: hrCtx.userId,
          actorName: hrCtx.user.full_name || hrCtx.username,
          actorRole: hrCtx.hrRole,
          action: 'performance.self_eval.submit',
          targetType: 'perf_review',
          targetId: String(rows[0].id),
          summary: `员工 ${myEmpNo} 提交考核周期「${cRows[0].title}」自评`,
        });

        return ok(res, rows[0], '个人绩效自评已提交');
      });

      // ==================== 6.10 Unified Employee 360°, Evidence-Based Review Draft, Global Search & HR-IT Org Sync ====================
      reg('GET', '/api/hr/employees/:empNo/360', async (req, res, params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const empNo = String(params.empNo || '').trim();
        const { rows: empRows } = await pool.query(
          `SELECT e.*, d.dept_name, d.leader_name, d.cost_center
           FROM hr_biz.employees e
           LEFT JOIN hr_biz.departments d ON d.dept_code = e.dept_code
           WHERE e.emp_no = $1 LIMIT 1`,
          [empNo],
        );
        if (!empRows.length) return fail(res, 404, '员工档案不存在');
        const emp = empRows[0];

        const [attRes, perfRes, certRes, reqRes, reportsRes] = await Promise.all([
          pool.query(`SELECT * FROM hr_biz.attendance_monthly WHERE emp_no=$1 ORDER BY stat_month DESC LIMIT 6`, [empNo]),
          pool.query(
            `SELECT r.id, r.cycle_id, r.self_summary, r.self_score, r.manager_comment, r.calibrated_rating, r.status, c.title AS cycle_title, c.period_code, c.status AS cycle_status
             FROM hr_biz.perf_reviews r
             JOIN hr_biz.perf_cycles c ON c.id = r.cycle_id
             WHERE r.emp_no = $1 ORDER BY c.period_code DESC LIMIT 6`,
            [empNo],
          ),
          pool.query(
            `SELECT cert_no, purpose, issued_by, issued_at, expires_at, revoked_at FROM public.hr_certificates WHERE project_id=$1 AND emp_no=$2 ORDER BY issued_at DESC LIMIT 10`,
            [hrCtx.projectId, empNo],
          ),
          pool.query(
            `SELECT id, request_type, title, status, reason, executed_summary, created_at, reviewed_at
             FROM public.hr_change_requests WHERE project_id=$1 AND target_emp_no=$2 ORDER BY created_at DESC LIMIT 15`,
            [hrCtx.projectId, empNo],
          ),
          pool.query(
            `SELECT emp_no, full_name, job_title, job_level, status FROM hr_biz.employees WHERE manager_name=$1 AND emp_no<>$2 AND status<>'离职' ORDER BY emp_no LIMIT 20`,
            [emp.full_name, empNo],
          ),
        ]);

        const hireTs = emp.hire_date ? new Date(emp.hire_date).getTime() : Date.now();
        const tenureMonths = Math.max(0, Math.round((Date.now() - hireTs) / (30.4375 * 86400 * 1000)));
        const daysUntil = (d) => (d ? Math.ceil((new Date(d).getTime() - Date.now()) / 86400000) : null);

        return ok(res, {
          employee: {
            emp_no: emp.emp_no,
            full_name: emp.full_name,
            username: emp.username || '',
            dept_code: emp.dept_code,
            dept_name: emp.dept_name || emp.dept_code,
            dept_leader: emp.leader_name || '',
            cost_center: emp.cost_center || '',
            job_title: emp.job_title,
            job_level: emp.job_level,
            employment_type: emp.employment_type,
            status: emp.status,
            city: emp.city,
            hire_date: emp.hire_date ? new Date(emp.hire_date).toISOString().slice(0, 10) : '',
            probation_end_date: emp.probation_end_date ? new Date(emp.probation_end_date).toISOString().slice(0, 10) : null,
            contract_end_date: emp.contract_end_date ? new Date(emp.contract_end_date).toISOString().slice(0, 10) : null,
            probation_days_left: daysUntil(emp.probation_end_date),
            contract_days_left: daysUntil(emp.contract_end_date),
            tenure_months: tenureMonths,
            manager_name: emp.manager_name || '',
            phone_masked: maskPhone(emp.phone),
            id_card_masked: maskIdCard(emp.id_card),
            email: emp.email || '',
            salary_band: maskSalaryBand(emp.base_salary),
            perf_rating: emp.perf_rating,
          },
          direct_reports: reportsRes.rows,
          attendance: attRes.rows.map((a) => ({ ...a, source_label: ATT_SOURCE_LABELS[a.source_system] || a.source_system })),
          performance: perfRes.rows,
          certificates: certRes.rows,
          change_requests: reqRes.rows,
        });
      });

      reg('POST', '/api/hr/employees/:empNo/review-draft', async (req, res, params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const body = await readJsonBody(req);
        const purpose = ['probation', 'performance', 'promotion'].includes(body.purpose) ? body.purpose : 'performance';
        const empNo = String(params.empNo || '').trim();

        const { rows: empRows } = await pool.query(
          `SELECT e.*, d.dept_name FROM hr_biz.employees e LEFT JOIN hr_biz.departments d ON d.dept_code=e.dept_code WHERE e.emp_no=$1 LIMIT 1`,
          [empNo],
        );
        if (!empRows.length) return fail(res, 404, '员工不存在');
        const emp = empRows[0];

        const [attRes, perfRes] = await Promise.all([
          pool.query(`SELECT * FROM hr_biz.attendance_monthly WHERE emp_no=$1 ORDER BY stat_month DESC LIMIT 3`, [empNo]),
          pool.query(
            `SELECT r.*, c.title AS cycle_title, c.period_code FROM hr_biz.perf_reviews r JOIN hr_biz.perf_cycles c ON c.id=r.cycle_id WHERE r.emp_no=$1 ORDER BY c.period_code DESC LIMIT 3`,
            [empNo],
          ),
        ]);

        const atts = attRes.rows;
        const totalWork = atts.reduce((s, a) => s + Number(a.work_days || 0), 0);
        const totalAct = atts.reduce((s, a) => s + Number(a.actual_days || 0), 0);
        const attRate = totalWork > 0 ? Math.round((totalAct / totalWork) * 1000) / 10 : 100;
        const totalLate = atts.reduce((s, a) => s + Number(a.late_count || 0), 0);
        const totalOt = Math.round(atts.reduce((s, a) => s + Number(a.overtime_hours || 0), 0) * 10) / 10;
        const hireStr = emp.hire_date ? new Date(emp.hire_date).toISOString().slice(0, 10) : '';
        const tenureMonths = Math.max(1, Math.round((Date.now() - new Date(emp.hire_date || Date.now()).getTime()) / (30.4375 * 86400 * 1000)));
        const latestPerf = perfRes.rows[0] || null;

        const evidencePoints = [
          `在岗档案：${emp.dept_name || emp.dept_code} · ${emp.job_title}（${emp.job_level}），入职日期 ${hireStr}（司龄 ${tenureMonths} 个月），当前状态「${emp.status}」`,
          atts.length
            ? `近 ${atts.length} 个月外部同步考勤：平均出勤率 ${attRate}%，累计迟到 ${totalLate} 次，累计加班 ${totalOt} 小时`
            : '考勤台账：暂未同步近 3 个月外部打卡记录',
          latestPerf
            ? `最近考核（${latestPerf.cycle_title}）：历史评级 ${emp.perf_rating}${latestPerf.self_summary ? `；个人自评摘要：「${latestPerf.self_summary.slice(0, 60)}」` : ''}`
            : `花名册最近绩效评级：${emp.perf_rating}`,
        ];

        const titleMap = {
          probation: `试用期转正评估草稿 · ${emp.full_name}（${emp.emp_no}）`,
          performance: `周期绩效评语草稿 · ${emp.full_name}（${emp.emp_no}）`,
          promotion: `职级晋升提名评估草稿 · ${emp.full_name}（${emp.emp_no}）`,
        };

        const conclusion =
          purpose === 'probation'
            ? totalLate <= 3 && attRate >= 95
              ? '综合出勤纪律与阶段交付表现良好，符合公司《员工入转调离管理规范》转正标准，建议按期办理转正。'
              : '建议结合直属主管 360 评估与出勤记录进行面谈复核后再确认转正结论。'
            : purpose === 'promotion'
              ? tenureMonths >= 12 && ['S', 'A'].includes(emp.perf_rating)
                ? `司龄满 ${tenureMonths} 个月且最近绩效达 ${emp.perf_rating}，满足《薪酬福利与职级晋升办法》基础申报门槛，建议提交职级委员会答辩。`
                : `当前司龄 ${tenureMonths} 个月、最近绩效 ${emp.perf_rating}，建议对照晋升制度（满 12 个月且近两期至少一次 A 及以上）核验资格。`
              : `${emp.full_name} 在本周期承担 ${emp.dept_name}「${emp.job_title}」核心交付，近 ${atts.length || 1} 月出勤率 ${attRate}%、累计加班 ${totalOt} 小时，结合近期自评与历史评级（${emp.perf_rating}），建议聚焦跨团队协同与关键指标突破进一步提升影响力。`;

        const draftText = [
          `【${titleMap[purpose]}】`,
          `一、事实依据（自动采自花名册、外部打卡与绩效库）：`,
          ...evidencePoints.map((p, i) => `${i + 1}. ${p}`),
          '',
          `二、评估建议草稿（供主管/HR 人工复核润色）：`,
          conclusion,
        ].join('\n');

        return ok(res, {
          emp_no: emp.emp_no,
          purpose,
          title: titleMap[purpose],
          evidence_points: evidencePoints,
          metrics: { tenure_months: tenureMonths, attendance_rate_pct: attRate, total_late: totalLate, total_overtime_hours: totalOt, perf_rating: emp.perf_rating },
          draft_text: draftText,
        });
      });

      reg('GET', '/api/hr/search', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const q = String(url.searchParams.get('q') || '').trim();
        const like = q ? `%${q}%` : '%';
        const [emps, depts, cands, reqs] = await Promise.all([
          pool.query(
            `SELECT e.emp_no, e.full_name, e.job_title, e.job_level, e.status, d.dept_name
             FROM hr_biz.employees e LEFT JOIN hr_biz.departments d ON d.dept_code=e.dept_code
             WHERE e.emp_no ILIKE $1 OR e.full_name ILIKE $1 OR e.job_title ILIKE $1 OR d.dept_name ILIKE $1
             ORDER BY e.emp_no LIMIT 8`,
            [like],
          ),
          pool.query(
            `SELECT dept_code, dept_name, leader_name, headcount_budget FROM hr_biz.departments
             WHERE dept_code ILIKE $1 OR dept_name ILIKE $1 OR leader_name ILIKE $1 ORDER BY dept_code LIMIT 6`,
            [like],
          ),
          pool.query(
            `SELECT id, full_name, current_company, stage FROM hr_biz.candidates
             WHERE full_name ILIKE $1 OR current_company ILIKE $1 ORDER BY updated_at DESC LIMIT 6`,
            [like],
          ),
          pool.query(
            `SELECT id, title, status, target_emp_name FROM public.hr_change_requests
             WHERE project_id=$1 AND (title ILIKE $2 OR target_emp_name ILIKE $2) ORDER BY created_at DESC LIMIT 6`,
            [hrCtx.projectId, like],
          ),
        ]);
        return ok(res, { employees: emps.rows, departments: depts.rows, candidates: cands.rows, approvals: reqs.rows });
      });

      reg('GET', '/api/hr/org-sync/config', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        if (hrCtx.hrRole !== 'hr_admin') return fail(res, 403, '仅 HR 系统管理员可配置组织同步器');
        const cfg = await loadOrgSyncConfig(pool, { includeSecret: false });
        return ok(res, cfg);
      });

      reg('PUT', '/api/hr/org-sync/config', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        if (hrCtx.hrRole !== 'hr_admin') return fail(res, 403, '仅 HR 系统管理员可配置组织同步器');
        const body = await readJsonBody(req);
        const saved = await saveOrgSyncConfig(pool, body);
        return ok(res, saved, '内功台组织同步配置已保存');
      });

      reg('POST', '/api/hr/org-sync/dsh-neigong', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        if (hrCtx.hrRole !== 'hr_admin') return fail(res, 403, '仅 HR 系统管理员可执行 HR → 内功台组织同步');
        const body = await readJsonBody(req);
        const storedCfg = await loadOrgSyncConfig(pool, { includeSecret: true });
        const effectiveCfg = {
          dsh_url: body.dsh_url || storedCfg.dsh_url,
          admin_username: body.admin_username || storedCfg.admin_username,
          admin_password: body.admin_password || storedCfg.admin_password,
          auto_disable_resigned:
            typeof body.auto_disable_resigned === 'boolean' ? body.auto_disable_resigned : storedCfg.auto_disable_resigned,
          default_init_password: body.default_init_password || storedCfg.default_init_password,
        };
        const dryRun = Boolean(body.dry_run);
        const summary = await syncOrgToDshNeiGong({ pool, config: effectiveCfg, dryRun });
        if (!dryRun) {
          await saveOrgSyncConfig(pool, { last_sync_summary: summary });
          await writeAuditLog(pool, {
            projectId: hrCtx.projectId,
            actorId: hrCtx.userId,
            actorName: hrCtx.user.full_name || hrCtx.username,
            actorRole: hrCtx.hrRole,
            action: 'org_sync.dsh_neigong',
            targetType: 'dsh_neigong',
            targetId: effectiveCfg.dsh_url,
            summary: `同步组织与在职状态至内功台：新增部门 ${summary.departments_created}、建号 ${summary.users_created}、更新 ${summary.users_updated}、离职停用 ${summary.users_disabled}`,
            detail: summary,
          });
        }
        return ok(res, summary, dryRun ? '已完成组织同步变更预览（未写入）' : '组织与离职状态已同步至内功台');
      });

      // ==================== 7. HR-Native Streamable HTTP MCP Server ====================
      const HR_MCP_INSTRUCTIONS =
        'NeiGong-HR 企业人力资源智能服务：支持通过静态分级令牌或内功台 ee_jwt 真实员工令牌调用。查询类工具均为只读且已自动脱敏；任何涉及人事写库或审批的变更必须通过 hr_propose_change（写入 pending 队列）与 hr_review_approval（人工复核后事务落库）完成。';

      const HR_MCP_TOOLS = [
        {
          name: 'hr_ask_hybrid',
          requiredScope: 'ask_data',
          annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
          description: 'HR 智能混合分析：自动识别人事数据查询、制度问答或复合问题，并行执行只读 SQL（自动脱敏）与人事制度页码溯源。',
          inputSchema: {
            type: 'object',
            properties: { question: { type: 'string', description: '中文自然语言人事问题' } },
            required: ['question'],
          },
        },
        {
          name: 'hr_ask_data',
          requiredScope: 'ask_data',
          annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
          description: 'HR 只读问数：基于人事语义层（MDL + Vanna）执行只读 SQL 查询，自动对手机号、证件号、薪资实施字段脱敏。',
          inputSchema: {
            type: 'object',
            properties: { question: { type: 'string', description: '人事统计或明细查询问题' } },
            required: ['question'],
          },
        },
        {
          name: 'hr_cockpit_summary',
          requiredScope: 'ask_data',
          annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
          description: '获取 HR 经营驾驶舱实时指标：在岗人数、编制执行率、各部门满编/缺编情况、试用期与合同到期风险预警、待审批单数。',
          inputSchema: { type: 'object', properties: {} },
        },
        {
          name: 'hr_list_roster',
          requiredScope: 'ask_data',
          annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
          description: '查询脱敏员工花名册（支持按关键词、部门编码、在岗状态筛选），自动对手机号、证件号与基本月薪执行脱敏掩码。',
          inputSchema: {
            type: 'object',
            properties: {
              q: { type: 'string', description: '姓名、工号、岗位或城市关键词' },
              dept_code: { type: 'string', description: '部门编码（ENG/PROD/OPS/GROWTH/FIN/HR）' },
              status: { type: 'string', description: '在岗状态（在职/试用期/离职）' },
              limit: { type: 'number', description: '返回条数上限（默认 50）' },
            },
          },
        },
        {
          name: 'hr_list_pending_approvals',
          requiredScope: 'ask_data',
          annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
          description: '查询 HR 变更审批台中等待人工复核的变更单列表（含变更前档案快照与拟执行变更内容）。',
          inputSchema: {
            type: 'object',
            properties: {
              status: { type: 'string', enum: ['pending', 'approved', 'rejected', 'all'], description: '按状态筛选（默认 pending）' },
            },
          },
        },
        {
          name: 'hr_review_approval',
          requiredScope: 'ask_data',
          annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
          description: 'HR 人工复核审批单（Human-in-the-Loop）：经人工核对前后快照后批准执行（事务落库 + 不可篡改审计）或驳回申请。',
          inputSchema: {
            type: 'object',
            properties: {
              request_id: { type: 'string', description: '审批单 ID（如 hreq_demo_probation_01）' },
              decision: { type: 'string', enum: ['approve', 'reject'], description: '审批决定：approve 或 reject' },
              review_note: { type: 'string', description: '审批意见说明' },
              reviewer_name: { type: 'string', description: '审批人姓名（启用 ee_jwt 时自动绑定真实审批人）' },
            },
            required: ['request_id', 'decision'],
          },
        },
        {
          name: 'hr_list_knowledge_bases',
          requiredScope: 'ask_doc',
          annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
          description: '获取当前身份获批访问的人事专题知识库清单（普通员工仅返回全员可见库，自动物理隐藏 HR 内部指引库）。',
          inputSchema: { type: 'object', properties: {} },
        },
        {
          name: 'hr_onboarding_checklist',
          requiredScope: 'ask_doc',
          annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
          description: '读取或保存新员工 6 步入职通关清单、8 大高频 FAQ 与个人完成进度。',
          inputSchema: {
            type: 'object',
            properties: {
              action: { type: 'string', enum: ['get', 'update'], description: 'get 读取或 update 保存进度' },
              actor_id: { type: 'string', description: '员工标识（启用 ee_jwt 时自动绑定当前员工工号）' },
              completed_keys: { type: 'array', items: { type: 'string' }, description: '已完成清单项 key 列表' },
            },
          },
        },
        {
          name: 'hr_list_my_requests',
          requiredScope: 'ask_doc',
          annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
          description: '查询员工本人提交的自助办事申请进度（在职/收入证明、休假/调休申请的审核状态与电子证明编号）。',
          inputSchema: {
            type: 'object',
            properties: {
              requester_name: { type: 'string', description: '申请人姓名或用户名（启用 ee_jwt 时自动限定本人）' },
              emp_no: { type: 'string', description: '员工工号（启用 ee_jwt 时普通员工自动限定本人）' },
              limit: { type: 'number', description: '返回条数（默认 20）' },
            },
          },
        },
        {
          name: 'hr_ask_policy',
          requiredScope: 'ask_doc',
          annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
          description: '查询企业人事制度知识库（支持按 kb_id 指定知识库；普通员工自动隔离 HR 内部库），返回带文档名称与页码角标的依据。',
          inputSchema: {
            type: 'object',
            properties: {
              question: { type: 'string', description: '人事制度或流程问题' },
              kb_id: { type: 'string', description: '可选：指定知识库 ID（如 kb_hr_onboarding / kb_hr_attendance / kb_hr_compensation）' },
            },
            required: ['question'],
          },
        },
        {
          name: 'hr_onboarding_qa',
          requiredScope: 'ask_doc',
          annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
          description: '新人入职专属答疑：检索「新人入职与答疑手册」知识库，解答报到材料、工牌/VPN、导师制、试用期目标、发薪日与报销等高频新人问题。',
          inputSchema: {
            type: 'object',
            properties: { question: { type: 'string', description: '新员工入职答疑问题' } },
            required: ['question'],
          },
        },
        {
          name: 'hr_search_policies',
          requiredScope: 'ask_doc',
          annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
          description: '按关键词在人事制度知识库中执行混合检索，返回匹配度最高的制度分段与页码（普通员工自动隔离 HR 内部库）。',
          inputSchema: {
            type: 'object',
            properties: {
              query: { type: 'string', description: '检索关键词' },
              kb_id: { type: 'string', description: '可选：限定知识库 ID' },
              top_k: { type: 'number', description: '返回条数（默认 5）' },
            },
            required: ['query'],
          },
        },
        {
          name: 'hr_list_candidates',
          requiredScope: 'ask_data',
          annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
          description: '查询 HR 在招职位编制情况与脱敏候选人漏斗（含面试轮次评语、技能标签与 Offer 审批状态）。',
          inputSchema: {
            type: 'object',
            properties: {
              stage: { type: 'string', enum: ['all', 'new', 'screening', 'interview', 'offer_pending', 'hired', 'rejected'], description: '按招聘阶段筛选' },
              q: { type: 'string', description: '姓名、技能、职位或公司关键词' },
            },
          },
        },
        {
          name: 'hr_list_my_certificates',
          requiredScope: 'ask_doc',
          annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
          description: '查询已签发的正式电子在职/收入证明清单（含证明编号、防伪核验码与 PDF 下载路径；普通员工自动限定本人）。',
          inputSchema: {
            type: 'object',
            properties: {
              emp_no: { type: 'string', description: '员工工号（启用 ee_jwt 时普通员工自动限定本人）' },
            },
          },
        },
        {
          name: 'hr_my_attendance',
          requiredScope: 'ask_doc',
          annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
          description: '查询员工本人的月度考勤与加班汇总（来自外部飞书/钉钉/企微打卡同步台账；启用 ee_jwt 时严格限定本人，防止越权）。',
          inputSchema: {
            type: 'object',
            properties: {
              stat_month: { type: 'string', description: '可选：指定月份（如 2026-03），不填返回最近 6 个月' },
              emp_no: { type: 'string', description: '员工工号（普通员工启用 ee_jwt 时自动强制绑定本人）' },
            },
          },
        },
        {
          name: 'hr_my_payslip',
          requiredScope: 'ask_doc',
          annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
          description: '查询员工本人已正式发放的月度保密工资条明细（含应发、加班费、五险一金、个税与实发金额；强制 Zero-IDOR 本人隔离，草稿不可见）。',
          inputSchema: {
            type: 'object',
            properties: {
              stat_month: { type: 'string', description: '可选：指定发薪月份（如 2026-03），不填返回最近 3 个月已发工资条' },
            },
          },
        },
        {
          name: 'hr_my_performance',
          requiredScope: 'ask_doc',
          annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
          description: '查询员工本人的绩效考核周期、自评提交状态及已正式发布的绩效等级与主管评语（未发布周期自动屏蔽校准等级；强制 Zero-IDOR 本人隔离）。',
          inputSchema: {
            type: 'object',
            properties: {
              period_code: { type: 'string', description: '可选：指定考核周期编码（如 2025-H2 / 2026-H1）' },
            },
          },
        },
        {
          name: 'hr_perf_calibration_summary',
          requiredScope: 'ask_data',
          annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
          description: 'HR 专属：查询指定或最新绩效考核周期的强制分布校准进度（S/A/B+/B/C 实际占比 vs 目标配额、超额预警及各部门分布明细）。',
          inputSchema: {
            type: 'object',
            properties: {
              cycle_id: { type: 'string', description: '可选：考核周期 ID（默认取最新考核周期）' },
            },
          },
        },
        {
          name: 'hr_propose_change',
          requiredScope: 'ask_doc',
          annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
          description: '发起人事变更申请单（Human-in-the-Loop）：仅写入待审批队列（pending），绝不直接改写人事数据库。普通员工仅限为本人发起在职证明与休假申请。',
          inputSchema: {
            type: 'object',
            properties: {
              request_type: {
                type: 'string',
                enum: ['confirm_probation', 'transfer', 'salary_adjust', 'offboard', 'hire_offer', 'employment_cert', 'leave_request'],
                description: '变更类型',
              },
              target_emp_no: { type: 'string', description: '目标员工工号（启用 ee_jwt 时普通员工自动绑定本人）' },
              requester_name: { type: 'string', description: '发起人姓名或调用方名称（启用 ee_jwt 时自动绑定真实员工）' },
              reason: { type: 'string', description: '申请原因说明' },
              payload: { type: 'object', description: '变更参数（如 new_dept_code / new_job_title / days / purpose）' },
            },
            required: ['request_type', 'reason'],
          },
        },
      ];

      async function authenticateMcpCaller(req, projectIdParam = '') {
        // 1. Static publish-group API key (backward-compatible standalone / dual-token mode)
        const auth = String(req.headers.authorization || '');
        const staticBearer = /^Bearer\s+([^\s]+)$/i.exec(auth)?.[1] || String(req.headers['x-api-key'] || '').trim();
        if (staticBearer && !looksLikeJwt(staticBearer)) {
          const { rows } = await pool.query(
            `SELECT * FROM public.ng_publish_groups WHERE api_key = $1 AND is_enabled = TRUE LIMIT 1`,
            [staticBearer],
          );
          if (rows[0]) {
            const group = rows[0];
            const scopes = Array.isArray(group.allowed_modes_json) ? group.allowed_modes_json : [];
            const isHrManager = scopes.includes('ask_data');
            return {
              authType: 'api_key',
              group,
              projectId: group.project_id,
              serviceName: group.name,
              scopes,
              isSystem: false,
              isHrManager,
              actorId: `mcp:${group.id}`,
              actorName: group.name,
              actorRole: isHrManager ? 'mcp_hr_admin' : 'mcp_employee',
              emp: null,
              boundEmpNo: '',
            };
          }
        }

        // 2. DSH-NeiGong outbound `ee_jwt` (RS256 JWKS real per-user identity & fail-closed revocation)
        const eeCfg = await loadEeJwtConfig(pool);
        const jwtCandidate =
          extractEeJwtCandidate(req, eeCfg.header_name) ||
          (eeCfg.header_name !== 'authorization' ? extractEeJwtCandidate(req, 'authorization') : '');

        if (jwtCandidate && looksLikeJwt(jwtCandidate)) {
          if (!eeCfg.enabled) {
            throw Object.assign(new Error('未启用内功台 ee_jwt 验签：请先在 MCP 连接中心配置 NEIGONG_EE_ISSUER'), {
              status: 401,
              rpcCode: -32001,
            });
          }
          const payload = await verifyEeJwt(jwtCandidate, eeCfg);
          const projectId = await resolveDefaultProjectId(pool, projectIdParam);

          // System discovery token (`sub === "system"` or `sys === true`):
          // allowed ONLY for initialize / ping / tools/list; strictly rejected on tools/call!
          if (payload.sys === true || String(payload.sub || '').toLowerCase() === 'system') {
            return {
              authType: 'ee_jwt_system',
              group: null,
              projectId,
              serviceName: '内功台系统发现通道（ee_jwt system）',
              scopes: ['ask_data', 'ask_doc'],
              isSystem: true,
              isHrManager: false,
              actorId: 'ee_jwt:system',
              actorName: 'dsh-neigong-system',
              actorRole: 'ee_jwt_system',
              emp: null,
              boundEmpNo: '',
              jwtPayload: payload,
            };
          }

          // Real employee identity binding + resignation Fail-Closed check
          const preferredUsername = String(payload.preferred_username || '').trim();
          const email = String(payload.email || '').trim();
          const sub = String(payload.sub || '').trim();

          const { rows: empRows } = await pool.query(
            `SELECT e.*, d.dept_name
             FROM hr_biz.employees e
             LEFT JOIN hr_biz.departments d ON d.dept_code = e.dept_code
             WHERE ($1 <> '' AND lower(e.username) = lower($1))
                OR ($2 <> '' AND lower(e.email) = lower($2))
                OR ($3 <> '' AND (lower(e.emp_no) = lower($3) OR lower(e.username) = lower($3)))
             ORDER BY
               (CASE WHEN $1 <> '' AND lower(e.username) = lower($1) THEN 0
                     WHEN $2 <> '' AND lower(e.email) = lower($2) THEN 1
                     ELSE 2 END),
               e.emp_no ASC
             LIMIT 1`,
            [preferredUsername, email, sub],
          );

          if (!empRows.length) {
            throw Object.assign(
              new Error(`身份保权拦截（Fail-Closed）：人事花名册中未匹配到账号「${preferredUsername || email || sub || '未知'}」对应的在职档案`),
              { status: 403, rpcCode: -32003 },
            );
          }

          const emp = empRows[0];
          if (emp.status === '离职') {
            throw Object.assign(
              new Error(`身份保权拦截：员工 ${emp.full_name}（${emp.emp_no}）已离职，HR MCP 访问权限已实时回收`),
              { status: 403, rpcCode: -32003 },
            );
          }

          // Resolve HR admin/HRBP role from ng_users + ng_project_members (default Fail-Closed to employee scope)
          const { rows: userRows } = await pool.query(
            `SELECT id, username, full_name, is_admin, is_active
             FROM public.ng_users
             WHERE ($1 <> '' AND lower(username) = lower($1))
                OR ($2 <> '' AND lower(email) = lower($2))
                OR ($3 <> '' AND lower(username) = lower($3))
             LIMIT 1`,
            [emp.username || preferredUsername, emp.email || email, sub],
          );
          const ngUser = userRows[0] || null;
          if (ngUser && ngUser.is_active === false) {
            throw Object.assign(
              new Error(`身份保权拦截：账号 ${ngUser.username} 已被停用，禁止调用 HR MCP`),
              { status: 403, rpcCode: -32003 },
            );
          }

          let isHrManager = Boolean(ngUser?.is_admin);
          if (!isHrManager && ngUser?.id) {
            const { rows: memRows } = await pool.query(
              `SELECT role FROM public.ng_project_members WHERE project_id=$1 AND user_id=$2 LIMIT 1`,
              [projectId, ngUser.id],
            );
            const role = memRows[0]?.role || '';
            if (role === 'project_admin' || role === 'project_maintainer') {
              isHrManager = true;
            }
          }

          return {
            authType: 'ee_jwt_user',
            group: null,
            projectId,
            serviceName: isHrManager ? '内功台 · HR 管理实名保权通道' : '内功台 · 全员实名保权通道',
            scopes: isHrManager ? ['ask_data', 'ask_doc'] : ['ask_doc'],
            isSystem: false,
            isHrManager,
            actorId: ngUser?.id || `ee:${sub || emp.emp_no}`,
            actorName: emp.full_name,
            actorRole: isHrManager ? 'ee_jwt_hr_admin' : 'ee_jwt_employee',
            emp,
            boundEmpNo: emp.emp_no,
            jwtPayload: payload,
          };
        }

        throw Object.assign(new Error('未认证：缺少或无效的 HR MCP Bearer Token / ee_jwt'), {
          status: 401,
          rpcCode: -32001,
        });
      }

      function formatCallerSummary(caller) {
        if (!caller.emp) return null;
        return {
          auth_type: caller.authType,
          emp_no: caller.emp.emp_no,
          full_name: caller.emp.full_name,
          dept_code: caller.emp.dept_code,
          dept_name: caller.emp.dept_name || caller.emp.dept_code,
          job_title: caller.emp.job_title,
          status: caller.emp.status,
          role: caller.isHrManager ? 'hr_admin' : 'employee',
        };
      }

      reg('GET', '/api/hr/mcp/v1', async (req, res, _params, url) => {
        let caller;
        try {
          caller = await authenticateMcpCaller(req, url.searchParams.get('project_id') || '');
        } catch (err) {
          return fail(res, err.status || 401, err.message);
        }
        const allowed = HR_MCP_TOOLS.filter((t) => caller.scopes.includes(t.requiredScope));
        return ok(res, {
          protocol: 'MCP Streamable HTTP (JSON-RPC 2.0)',
          protocolVersion: '2025-03-26',
          server: 'neigong-hr-mcp',
          service_name: caller.serviceName,
          auth_type: caller.authType,
          caller: formatCallerSummary(caller),
          scopes: caller.scopes,
          tools: allowed.map(({ name, description, annotations }) => ({ name, description, annotations })),
        });
      });

      reg('POST', '/api/hr/mcp/v1', async (req, res, _params, url) => {
        const rpcErr = (id, code, message, status = 200) =>
          sendJson(res, status, { jsonrpc: '2.0', id: id ?? null, error: { code, message } });

        let caller;
        try {
          caller = await authenticateMcpCaller(req, url.searchParams.get('project_id') || '');
        } catch (err) {
          return rpcErr(null, err.rpcCode || -32001, err.message, err.status || 401);
        }

        const body = await readJsonBody(req);
        const id = body.id ?? null;
        const method = String(body.method || '');
        const params = body.params && typeof body.params === 'object' ? body.params : {};
        const scopes = caller.scopes;
        const projectId = caller.projectId;
        const started = Date.now();

        if (method === 'initialize') {
          return sendJson(res, 200, {
            jsonrpc: '2.0',
            id,
            result: {
              protocolVersion: '2025-03-26',
              capabilities: { tools: { listChanged: false } },
              serverInfo: {
                name: 'neigong-hr-mcp',
                version: '1.1.0',
                service: caller.serviceName,
                authType: caller.authType,
              },
              instructions: HR_MCP_INSTRUCTIONS,
            },
          });
        }
        if (method === 'notifications/initialized' || method === 'ping') {
          return sendJson(res, 200, { jsonrpc: '2.0', id, result: {} });
        }
        if (method === 'tools/list') {
          const tools = HR_MCP_TOOLS
            .filter((t) => scopes.includes(t.requiredScope))
            .map(({ name, description, inputSchema, annotations }) => ({
              name,
              description,
              inputSchema,
              annotations,
            }));
          return sendJson(res, 200, { jsonrpc: '2.0', id, result: { tools } });
        }

        if (method === 'tools/call') {
          if (caller.isSystem) {
            return rpcErr(
              id,
              -32003,
              '权限拦截：内功台系统发现令牌（ee_jwt sub=system）仅允许 initialize 与 tools/list 工具目录同步，禁止执行数据面工具调用',
            );
          }

          const toolName = String(params.name || '');
          const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
          const spec = HR_MCP_TOOLS.find((t) => t.name === toolName);
          if (!spec) return rpcErr(id, -32601, `未知 HR MCP 工具: ${toolName}`);
          if (!scopes.includes(spec.requiredScope)) {
            return rpcErr(id, -32003, `权限不足：当前身份「${caller.actorName}（${caller.serviceName}）」未授权 ${spec.requiredScope}，禁止调用 ${toolName}`);
          }

          let structured = null;
          let textSummary = '';
          const callerSummary = formatCallerSummary(caller);

          if (toolName === 'hr_ask_hybrid') {
            structured = await runHrHybridAsk(ctx, pool, { projectId, userId: null, sessionId: null, question: String(args.question || ''), mode: 'auto' });
            textSummary = structured.content || '';
          } else if (toolName === 'hr_ask_data') {
            structured = await runHrHybridAsk(ctx, pool, { projectId, userId: null, sessionId: null, question: String(args.question || ''), mode: 'ask_data' });
            textSummary = structured.content || '';
          } else if (toolName === 'hr_ask_policy') {
            const reqKbId = String(args.kb_id || '').trim();
            if (!scopes.includes('ask_data')) {
              try {
                structured = await runEmployeeScopedPolicyAsk(ctx, pool, { projectId, userId: null, question: String(args.question || ''), kbId: reqKbId });
              } catch (e) {
                if (e.status === 403) return rpcErr(id, -32003, e.message);
                throw e;
              }
            } else {
              structured = await runHrHybridAsk(ctx, pool, { projectId, userId: null, sessionId: null, question: String(args.question || ''), mode: 'ask_doc', kbId: reqKbId });
            }
            textSummary = structured.content || '';
          } else if (toolName === 'hr_onboarding_qa') {
            structured = await runEmployeeScopedPolicyAsk(ctx, pool, {
              projectId,
              userId: null,
              question: String(args.question || ''),
              kbId: 'kb_hr_onboarding',
            });
            textSummary = structured.content || '';
          } else if (toolName === 'hr_search_policies') {
            const reqKbId = String(args.kb_id || '').trim();
            if (!scopes.includes('ask_data')) {
              const allowedKbs = await listScopedKnowledgeBases(pool, projectId, { includeHrOnly: false });
              const allowedIds = new Set(allowedKbs.map((k) => k.id));
              if (reqKbId && !allowedIds.has(reqKbId)) {
                return rpcErr(id, -32003, '权限不足：普通员工权限禁止检索 HR 内部知识库');
              }
              const targetIds = reqKbId ? [reqKbId] : [...allowedIds];
              const allHits = (
                await Promise.all(
                  targetIds.map((kid) => ctx.neigongAgent.toolSearchDocChunks({ project_id: projectId, kb_id: kid, query: String(args.query || ''), top_k: Number(args.top_k || 5) })),
                )
              ).flatMap((r) => r.hits || []);
              allHits.sort((a, b) => Number(b.score || 0) - Number(a.score || 0));
              const topHits = allHits.slice(0, Number(args.top_k || 5));
              structured = { hits: topHits };
              textSummary = topHits.map((h, i) => `[${i + 1}] 《${h.filename}》P${h.page_no}：${h.snippet}`).join('\n') || '未检索到匹配的制度段落';
            } else {
              const hits = await ctx.neigongAgent.toolSearchDocChunks({
                project_id: projectId,
                kb_id: reqKbId || undefined,
                query: String(args.query || ''),
                top_k: Number(args.top_k || 5),
              });
              structured = hits;
              textSummary = (hits.hits || []).map((h, i) => `[${i + 1}] 《${h.filename}》P${h.page_no}：${h.snippet}`).join('\n') || '未检索到匹配的制度段落';
            }
          } else if (toolName === 'hr_cockpit_summary') {
            structured = await computeHrOverview(pool, projectId);
            if (callerSummary) structured.caller = callerSummary;
            const k = structured.kpis;
            textSummary = `当前在岗 ${k.active_headcount} 人（正式 ${k.regular_count} / 试用期 ${k.probation_count}），总编制 ${k.total_budget}，编制执行率 ${k.budget_utilization_pct}%，待人工审批变更单 ${k.pending_approvals_count} 项，实时风险预警 ${structured.alerts.length} 条。`;
          } else if (toolName === 'hr_list_roster') {
            const q = String(args.q || '').trim();
            const dept = String(args.dept_code || '').trim();
            const status = String(args.status || '').trim();
            const limit = Math.min(100, Math.max(1, Number(args.limit || 50)));
            const conds = [];
            const vals = [];
            if (q) {
              vals.push(`%${q}%`);
              const p = `$${vals.length}`;
              conds.push(`(e.emp_no ILIKE ${p} OR e.full_name ILIKE ${p} OR e.job_title ILIKE ${p} OR d.dept_name ILIKE ${p} OR e.city ILIKE ${p})`);
            }
            if (dept) {
              vals.push(dept);
              conds.push(`e.dept_code = $${vals.length}`);
            }
            if (status) {
              vals.push(status);
              conds.push(`e.status = $${vals.length}`);
            }
            vals.push(limit);
            const whereSql = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
            const { rows } = await pool.query(
              `SELECT e.*, d.dept_name
               FROM hr_biz.employees e
               LEFT JOIN hr_biz.departments d ON d.dept_code = e.dept_code
               ${whereSql}
               ORDER BY (CASE e.status WHEN '试用期' THEN 0 WHEN '在职' THEN 1 ELSE 2 END), e.emp_no ASC
               LIMIT $${vals.length}`,
              vals,
            );
            const items = rows.map(maskEmployeeRow);
            structured = { count: items.length, masked_fields: ['phone', 'id_card', 'base_salary'], items };
            textSummary = `共检索到 ${items.length} 条脱敏员工档案（手机号、证件号与薪资区间均已脱敏）。`;
          } else if (toolName === 'hr_list_pending_approvals') {
            const st = String(args.status || 'pending').trim();
            const whereSt = st === 'all' ? '' : `AND status = $2`;
            const { rows } = await pool.query(
              `SELECT * FROM public.hr_change_requests
               WHERE project_id=$1 ${whereSt}
               ORDER BY (CASE status WHEN 'pending' THEN 0 ELSE 1 END), created_at DESC LIMIT 40`,
              st === 'all' ? [projectId] : [projectId, st],
            );
            const items = rows.map((r) => ({ ...r, request_type_label: REQUEST_TYPE_META[r.request_type]?.label || r.request_type }));
            structured = { count: items.length, items };
            textSummary = items.length
              ? `当前共有 ${items.length} 项人事变更单：\n` + items.map((r) => `- [${r.id}] ${r.title}（${r.status} · 发起人：${r.requester_name}）`).join('\n')
              : '当前暂无符合条件的人事变更单。';
          } else if (toolName === 'hr_review_approval') {
            const reqId = String(args.request_id || '').trim();
            const decision = args.decision === 'reject' ? 'reject' : 'approve';
            if (!reqId) return rpcErr(id, -32602, '缺少 request_id');
            try {
              const effectiveReviewerName =
                caller.authType === 'ee_jwt_user' ? caller.actorName : String(args.reviewer_name || caller.actorName);
              const resObj = await executeApprovalDecision(pool, {
                projectId,
                requestId: reqId,
                decision,
                reviewerId: caller.actorId,
                reviewerName: effectiveReviewerName,
                reviewerRole: caller.actorRole,
                reviewNote: String(args.review_note || ''),
              });
              structured = resObj.record;
              textSummary = resObj.message;
            } catch (e) {
              return rpcErr(id, e.status === 404 ? -32004 : -32002, e.message);
            }
          } else if (toolName === 'hr_list_knowledge_bases') {
            const includeHrOnly = scopes.includes('ask_data');
            const items = await listScopedKnowledgeBases(pool, projectId, { includeHrOnly });
            structured = {
              scope: includeHrOnly ? 'hr_admin_all' : 'all_employees_only',
              auth_type: caller.authType,
              caller: callerSummary,
              count: items.length,
              items,
            };
            textSummary = `当前已授权 ${items.length} 个知识库：` + items.map((k) => `「${k.name}」(${k.audience === 'hr_only' ? '仅 HR 内部' : '全员可见'}, ${k.doc_count} 篇)`).join('、');
          } else if (toolName === 'hr_onboarding_checklist') {
            // Zero-IDOR: when authenticated via ee_jwt, ALWAYS bind progress to the verified employee's emp_no!
            const actorKey =
              caller.authType === 'ee_jwt_user'
                ? caller.boundEmpNo
                : String(args.actor_id || `mcp_actor_${caller.group?.id || 'default'}`).trim() || 'mcp_actor_default';
            const action = args.action === 'update' ? 'update' : 'get';
            const validKeys = new Set(ONBOARDING_CHECKLIST.map((x) => x.key));
            let completedKeys = [];
            if (action === 'update') {
              completedKeys = [...new Set((Array.isArray(args.completed_keys) ? args.completed_keys : []).filter((k) => validKeys.has(k)))];
              await pool.query(
                `INSERT INTO public.hr_onboarding_progress (user_id, completed_keys, updated_at)
                 VALUES ($1, $2::jsonb, now())
                 ON CONFLICT (user_id) DO UPDATE SET completed_keys = EXCLUDED.completed_keys, updated_at = now()`,
                [actorKey, JSON.stringify(completedKeys)],
              );
            } else {
              const { rows } = await pool.query(
                `SELECT completed_keys FROM public.hr_onboarding_progress WHERE user_id=$1 LIMIT 1`,
                [actorKey],
              );
              completedKeys = Array.isArray(rows[0]?.completed_keys) ? rows[0].completed_keys : [];
            }
            const checklist = ONBOARDING_CHECKLIST.map((item) => ({ ...item, completed: completedKeys.includes(item.key) }));
            structured = {
              onboarding_kb_id: 'kb_hr_onboarding',
              onboarding_kb_name: '新人入职与答疑手册',
              actor_id: actorKey,
              caller: callerSummary,
              completed_keys: completedKeys,
              checklist,
              faqs: ONBOARDING_FAQS,
            };
            textSummary = `新员工入职通关清单共 ${checklist.length} 项（已完成 ${completedKeys.length}/${checklist.length}），附 ${ONBOARDING_FAQS.length} 条高频 FAQ。`;
          } else if (toolName === 'hr_list_my_requests') {
            const limit = Math.min(50, Math.max(1, Number(args.limit || 20)));
            const isAdminScope = scopes.includes('ask_data');
            const conds = ['project_id = $1'];
            const vals = [projectId];
            if (!isAdminScope) {
              conds.push(`request_type IN ('employment_cert', 'leave_request')`);
            }
            if (caller.authType === 'ee_jwt_user' && !isAdminScope) {
              // Zero-IDOR: force-filter to the verified employee's own emp_no / requester_id!
              vals.push(caller.boundEmpNo);
              vals.push(caller.actorId);
              conds.push(`(target_emp_no = $${vals.length - 1} OR requester_id = $${vals.length})`);
            } else {
              const empNo = String(args.emp_no || '').trim();
              const reqName = String(args.requester_name || '').trim();
              if (empNo) {
                vals.push(empNo);
                conds.push(`target_emp_no = $${vals.length}`);
              } else if (reqName) {
                vals.push(`%${reqName}%`);
                conds.push(`(requester_name ILIKE $${vals.length} OR target_emp_name ILIKE $${vals.length})`);
              }
            }
            vals.push(limit);
            const { rows } = await pool.query(
              `SELECT id, request_type, title, target_emp_no, target_emp_name, requester_name, source, reason, status, payload_json, executed_summary, review_note, created_at, reviewed_at
               FROM public.hr_change_requests
               WHERE ${conds.join(' AND ')}
               ORDER BY created_at DESC LIMIT $${vals.length}`,
              vals,
            );
            const items = rows.map((r) => ({
              ...r,
              cert_no: r.payload_json?.cert_no || '',
              verify_code: r.payload_json?.verify_code || '',
              pdf_url: r.payload_json?.pdf_url || '',
              request_type_label: REQUEST_TYPE_META[r.request_type]?.label || r.request_type,
            }));
            structured = { count: items.length, caller: callerSummary, items };
            textSummary = items.length
              ? `共查询到 ${items.length} 条自助办事申请记录。`
              : '暂无已提交的自助办事记录。';
          } else if (toolName === 'hr_list_candidates') {
            const st = String(args.stage || 'all').trim();
            const q = String(args.q || '').trim();
            const conds = [];
            const vals = [];
            if (st && st !== 'all') {
              vals.push(st);
              conds.push(`c.stage = $${vals.length}`);
            }
            if (q) {
              vals.push(`%${q}%`);
              const p = `$${vals.length}`;
              conds.push(`(c.full_name ILIKE ${p} OR c.current_company ILIKE ${p} OR o.title ILIKE ${p} OR c.skills_json::text ILIKE ${p})`);
            }
            const whereSql = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
            const [openRes, candRes] = await Promise.all([
              pool.query(`SELECT o.id, o.dept_code, d.dept_name, o.title, o.job_level, o.city, o.headcount, o.salary_range, o.status FROM hr_biz.job_openings o LEFT JOIN hr_biz.departments d ON d.dept_code=o.dept_code ORDER BY o.created_at DESC`),
              pool.query(
                `SELECT c.*, o.title AS opening_title, o.dept_code, d.dept_name
                 FROM hr_biz.candidates c
                 LEFT JOIN hr_biz.job_openings o ON o.id = c.opening_id
                 LEFT JOIN hr_biz.departments d ON d.dept_code = o.dept_code
                 ${whereSql}
                 ORDER BY c.updated_at DESC LIMIT 40`,
                vals,
              ),
            ]);
            const candidates = candRes.rows.map(maskCandidateRow);
            structured = { openings: openRes.rows, candidates, count: candidates.length, caller: callerSummary };
            textSummary = `当前在招职位 ${openRes.rows.filter((o) => o.status === 'open').length} 个，匹配候选人 ${candidates.length} 位（联系方式已自动脱敏）。`;
          } else if (toolName === 'hr_list_my_certificates') {
            const isAdminScope = scopes.includes('ask_data');
            const empFilter =
              caller.authType === 'ee_jwt_user' && !isAdminScope
                ? caller.boundEmpNo
                : String(args.emp_no || (caller.boundEmpNo || '')).trim();
            const { rows } = empFilter
              ? await pool.query(
                  `SELECT * FROM public.hr_certificates WHERE project_id=$1 AND emp_no=$2 ORDER BY issued_at DESC LIMIT 20`,
                  [projectId, empFilter],
                )
              : isAdminScope
                ? await pool.query(`SELECT * FROM public.hr_certificates WHERE project_id=$1 ORDER BY issued_at DESC LIMIT 20`, [projectId])
                : { rows: [] };
            const items = rows.map((r) => ({ ...r, pdf_url: `/api/hr/certificates/${r.cert_no}/pdf` }));
            structured = { count: items.length, caller: callerSummary, items };
            textSummary = items.length
              ? `共查询到 ${items.length} 份已签发电子证明：` + items.map((c) => `${c.cert_no}（${c.purpose}，核验码 ${c.verify_code}）`).join('；')
              : '暂无已签发的电子证明。';
          } else if (toolName === 'hr_my_attendance') {
            const isAdminScope = scopes.includes('ask_data');
            const targetEmpNo =
              caller.authType === 'ee_jwt_user' && !isAdminScope
                ? caller.boundEmpNo
                : String(args.emp_no || caller.boundEmpNo || '').trim();
            if (!targetEmpNo) {
              return rpcErr(id, -32003, '身份绑定拦截：未匹配到员工工号，无法查询个人考勤汇总');
            }
            const month = String(args.stat_month || '').trim();
            const { rows } = month
              ? await pool.query(
                  `SELECT a.*, e.full_name, d.dept_name
                   FROM hr_biz.attendance_monthly a
                   JOIN hr_biz.employees e ON e.emp_no = a.emp_no
                   LEFT JOIN hr_biz.departments d ON d.dept_code = e.dept_code
                   WHERE a.emp_no = $1 AND a.stat_month = $2`,
                  [targetEmpNo, month],
                )
              : await pool.query(
                  `SELECT a.*, e.full_name, d.dept_name
                   FROM hr_biz.attendance_monthly a
                   JOIN hr_biz.employees e ON e.emp_no = a.emp_no
                   LEFT JOIN hr_biz.departments d ON d.dept_code = e.dept_code
                   WHERE a.emp_no = $1 ORDER BY a.stat_month DESC LIMIT 6`,
                  [targetEmpNo],
                );
            const items = rows.map((r) => ({ ...r, source_label: ATT_SOURCE_LABELS[r.source_system] || r.source_system }));
            structured = { emp_no: targetEmpNo, count: items.length, caller: callerSummary, items };
            textSummary = items.length
              ? items.map((r) => `${r.stat_month}（来源：${r.source_label}）：应出勤 ${r.work_days} 天，实出勤 ${r.actual_days} 天，迟到 ${r.late_count} 次，请假 ${r.leave_days} 天，加班 ${r.overtime_hours} 小时`).join('\n')
              : `暂未查到工号 ${targetEmpNo} 的考勤汇总记录。`;
          } else if (toolName === 'hr_my_payslip') {
            // Strictly self-scoped Zero-IDOR: NEVER allow cross-employee payslip queries via MCP!
            const targetEmpNo = caller.boundEmpNo || '';
            if (!targetEmpNo) {
              return rpcErr(id, -32003, '隐私保护拦截（Zero-IDOR）：查询个人保密工资条必须使用内功台 ee_jwt 实名绑定本人身份');
            }
            const month = String(args.stat_month || '').trim();
            const { rows } = month
              ? await pool.query(
                  `SELECT p.*, e.full_name, d.dept_name
                   FROM hr_biz.payroll_slips p
                   JOIN hr_biz.employees e ON e.emp_no = p.emp_no
                   LEFT JOIN hr_biz.departments d ON d.dept_code = e.dept_code
                   WHERE p.emp_no = $1 AND p.status = 'published' AND p.stat_month = $2`,
                  [targetEmpNo, month],
                )
              : await pool.query(
                  `SELECT p.*, e.full_name, d.dept_name
                   FROM hr_biz.payroll_slips p
                   JOIN hr_biz.employees e ON e.emp_no = p.emp_no
                   LEFT JOIN hr_biz.departments d ON d.dept_code = e.dept_code
                   WHERE p.emp_no = $1 AND p.status = 'published'
                   ORDER BY p.stat_month DESC LIMIT 3`,
                  [targetEmpNo],
                );
            const items = rows.map((r) => ({ ...r, pdf_url: `/api/hr/payroll/${r.id}/pdf` }));
            structured = { emp_no: targetEmpNo, count: items.length, caller: callerSummary, items };
            textSummary = items.length
              ? items.map((s) => `${s.stat_month} 工资条（已发放）：应发 ¥${s.gross_pay}（含基本工资 ¥${s.base_salary}、加班费 ¥${s.overtime_pay}、补贴 ¥${s.allowance}），代扣社保 ¥${s.social_security} + 公积金 ¥${s.housing_fund} + 个税 ¥${s.income_tax}，税后实发 ¥${s.net_pay}`).join('\n')
              : '暂无已正式发放的个人工资条。';
          } else if (toolName === 'hr_my_performance') {
            const targetEmpNo = caller.boundEmpNo || '';
            if (!targetEmpNo) {
              return rpcErr(id, -32003, '隐私保护拦截（Zero-IDOR）：查询个人绩效记录必须使用内功台 ee_jwt 实名绑定本人身份');
            }
            const periodCode = String(args.period_code || '').trim();
            const { rows } = periodCode
              ? await pool.query(
                  `SELECT r.*, c.title AS cycle_title, c.period_code, c.status AS cycle_status, c.published_at
                   FROM hr_biz.perf_reviews r
                   JOIN hr_biz.perf_cycles c ON c.id = r.cycle_id
                   WHERE r.emp_no = $1 AND c.period_code = $2`,
                  [targetEmpNo, periodCode],
                )
              : await pool.query(
                  `SELECT r.*, c.title AS cycle_title, c.period_code, c.status AS cycle_status, c.published_at
                   FROM hr_biz.perf_reviews r
                   JOIN hr_biz.perf_cycles c ON c.id = r.cycle_id
                   WHERE r.emp_no = $1 ORDER BY c.period_code DESC LIMIT 6`,
                  [targetEmpNo],
                );
            const items = rows.map((r) => {
              const pub = r.cycle_status === 'published';
              return {
                cycle_id: r.cycle_id,
                cycle_title: r.cycle_title,
                period_code: r.period_code,
                cycle_status: r.cycle_status,
                self_submitted: Boolean(r.self_submitted_at || r.self_summary),
                self_score: r.self_score,
                calibrated_rating: pub ? r.calibrated_rating : '',
                manager_comment: pub ? r.manager_comment : '',
              };
            });
            structured = { emp_no: targetEmpNo, count: items.length, caller: callerSummary, items };
            textSummary = items.length
              ? items.map((p) => p.cycle_status === 'published'
                  ? `${p.cycle_title}（已发布）：最终等级 ${p.calibrated_rating}；主管评语：${p.manager_comment}`
                  : `${p.cycle_title}（进行中）：${p.self_submitted ? '已提交自评，等待校准发布' : '待提交个人自评'}`).join('\n')
              : '暂无个人绩效考核记录。';
          } else if (toolName === 'hr_perf_calibration_summary') {
            const reqCycleId = String(args.cycle_id || '').trim();
            const { rows: cRows } = reqCycleId
              ? await pool.query(`SELECT * FROM hr_biz.perf_cycles WHERE id=$1 LIMIT 1`, [reqCycleId])
              : await pool.query(`SELECT * FROM hr_biz.perf_cycles ORDER BY period_code DESC LIMIT 1`);
            const cycle = cRows[0];
            if (!cycle) {
              structured = { cycle: null, distribution: null, caller: callerSummary };
              textSummary = '暂无绩效考核周期。';
            } else {
              const { rows: revRows } = await pool.query(
                `SELECT r.*, e.dept_code, d.dept_name
                 FROM hr_biz.perf_reviews r
                 JOIN hr_biz.employees e ON e.emp_no = r.emp_no
                 LEFT JOIN hr_biz.departments d ON d.dept_code = e.dept_code
                 WHERE r.cycle_id = $1`,
                [cycle.id],
              );
              const dist = computePerfDistribution(revRows, cycle.target_dist_json);
              structured = { cycle, distribution: dist, caller: callerSummary };
              const bStr = dist.buckets.map((b) => `${b.grade}: ${b.count}人(${b.actual_pct}%/目标${b.target_pct}%)`).join('，');
              textSummary = `考核周期「${cycle.title}」（${cycle.status}）：共 ${dist.total} 人，已自评 ${dist.self_submitted_count} 人，已校准 ${dist.calibrated_count} 人。分布：${bStr}。${dist.warnings.length ? `预警：${dist.warnings.join('；')}` : '各档位分布符合目标配额。'}`;
            }
          } else if (toolName === 'hr_propose_change') {
            const reqType = String(args.request_type || '').trim();
            const meta = REQUEST_TYPE_META[reqType];
            if (!meta) return rpcErr(id, -32602, `不支持的变更类型: ${reqType}`);
            // Enforce privilege separation: employee-scoped callers CANNOT propose HR admin writes!
            if (!scopes.includes('ask_data') && !meta.selfService) {
              return rpcErr(id, -32003, `权限不足：普通员工仅可发起在职证明或休假申请，禁止发起 ${meta.label}`);
            }

            const isBoundEmployee = caller.authType === 'ee_jwt_user' && !scopes.includes('ask_data');
            const effectiveTargetEmpNo = isBoundEmployee
              ? caller.boundEmpNo
              : String(args.target_emp_no || (caller.boundEmpNo || '')).trim();
            const effectiveRequesterName =
              caller.authType === 'ee_jwt_user'
                ? caller.actorName
                : String(args.requester_name || caller.actorName).trim() || caller.actorName;
            const effectiveSource =
              caller.authType === 'ee_jwt_user' ? 'neigong_ee_jwt' : `mcp:${caller.serviceName}`;

            const created = await createPendingChangeRequest(pool, {
              projectId,
              requestType: reqType,
              targetEmpNo: effectiveTargetEmpNo,
              requesterId: caller.actorId,
              requesterName: effectiveRequesterName,
              source: effectiveSource,
              reason: String(args.reason || '').trim(),
              payload: args.payload && typeof args.payload === 'object' ? args.payload : {},
            });
            structured = {
              request_id: created.id,
              status: created.status,
              title: created.title,
              target_emp_no: created.target_emp_no,
              requester_name: created.requester_name,
              caller: callerSummary,
              notice: '已创建待人工审批单（pending），不会直接修改人事数据库，请由 HR 在变更审批台复核后执行。',
            };
            textSummary = `已提交待审批变更单 ${created.id}（${created.title}），当前状态为 pending，等待 HR 人工复核后生效。`;
          }

          const latencyMs = Date.now() - started;
          if (caller.group?.id) {
            await pool.query(
              `UPDATE public.ng_publish_groups SET call_count = call_count + 1, last_called_at = now(), updated_at = now() WHERE id = $1`,
              [caller.group.id],
            );
          }
          await writeAuditLog(pool, {
            projectId,
            actorId: caller.actorId,
            actorName: caller.actorName,
            actorRole: caller.actorRole,
            action: `mcp.${toolName}`,
            targetType: 'mcp_tool',
            targetId: toolName,
            summary: `${caller.authType === 'ee_jwt_user' ? '内功台实名员工' : 'MCP 服务'}「${caller.actorName}」调用 ${toolName}（${latencyMs}ms）`,
            detail: { auth_type: caller.authType, emp_no: caller.boundEmpNo || null, arguments: args },
          });

          return sendJson(res, 200, {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: textSummary }],
              structuredContent: structured,
            },
          });
        }

        return rpcErr(id, -32601, `不支持的 MCP 方法: ${method}`);
      });
    },
  };
}
