import { randomUUID } from 'node:crypto';
import Busboy from 'busboy';
import XLSX from 'xlsx';
import { ok, fail, sendJson, readJsonBody, maskPhone, maskIdCard, maskSalaryBand } from '../core/http-helpers.js';
import { loadRemoteBridgeConfig, saveRemoteBridgeConfig, callRemoteMcp, testRemoteBridge } from '../core/remote-bridge.js';

const REQUEST_TYPE_META = {
  confirm_probation: { label: '试用期转正', selfService: false },
  transfer: { label: '部门调岗', selfService: false },
  salary_adjust: { label: '薪酬调整', selfService: false },
  offboard: { label: '离职办理', selfService: false },
  employment_cert: { label: '在职 / 收入证明', selfService: true },
  leave_request: { label: '年假 / 病假 / 调休申请', selfService: true },
};

const HR_DATA_INTENT_RE =
  /部门|人数|在岗|编制|执行率|离职率|试用期|合同|花名册|出勤|考勤率|加班|绩效|职级|薪资|薪酬|人均|平均|工龄|司龄|多少人|几人|名单|汇总|统计|排名|对比|趋势|占比|前\s*\d+|top\s*\d+/i;
const HR_POLICY_INTENT_RE =
  /制度|规定|办法|规范|标准|流程|审批|条件|年假|病假|婚假|产假|陪产假|育儿假|调休|打卡|迟到|加班费|补贴|晋升|调薪|转正|离职|证明|怎么申请|多少天|上限|扣除|试用期考核|福利/i;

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
    bb.on('file', (_name, stream, info) => {
      filename = info.filename || 'roster.csv';
      const chunks = [];
      stream.on('data', (c) => chunks.push(c));
      stream.on('end', () => {
        fileBuf = Buffer.concat(chunks);
      });
    });
    bb.on('error', reject);
    bb.on('finish', () => resolve({ filename, buffer: fileBuf }));
    req.pipe(bb);
  });
}

async function runHrHybridAsk(ctx, pool, { projectId, userId, sessionId, question, mode = 'auto' }) {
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
    const out = await agent.askDoc({ projectId, userId, sessionId, question: q });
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
      agent.askDoc({ projectId, userId, sessionId, question: q }),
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
    const out = await agent.askDoc({ projectId, userId, sessionId, question: q });
    return {
      ...out,
      trace: [{ step: 0, tool: 'hr_intent_router', duration_ms: 1, summary: '识别为人事制度问答，调度制度知识库混合检索' }, ...(out.trace || [])],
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
  const targetName = emp?.full_name || payload.target_emp_name || requesterName || '';
  const finalTitle = title || `${meta.label}${targetName ? ` · ${targetName}` : ''}`;
  const beforeSnapshot = emp ? maskEmployeeRow(emp) : {};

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
  return rows[0];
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
        const reviewNote = String(body.review_note || '已核对前后快照，同意执行').trim();

        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const { rows } = await client.query(
            `SELECT * FROM public.hr_change_requests WHERE id=$1 AND project_id=$2 FOR UPDATE`,
            [params.id, hrCtx.projectId],
          );
          const item = rows[0];
          if (!item) {
            await client.query('ROLLBACK');
            return fail(res, 404, '审批单不存在');
          }
          if (item.status !== 'pending') {
            await client.query('ROLLBACK');
            return fail(res, 409, `该审批单当前状态为 ${item.status}，无法重复审批`);
          }

          const payload = item.payload_json || {};
          let executedSummary = '';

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
          } else if (item.request_type === 'employment_cert') {
            const certNo = `CERT-${new Date().getFullYear()}-${randomUUID().slice(0, 6).toUpperCase()}`;
            executedSummary = `已签发电子证明编号 ${certNo}（用途：${payload.purpose || '常规在职证明'}）`;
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
             SET status='approved', reviewer_id=$2, reviewer_name=$3, review_note=$4, executed_summary=$5, reviewed_at=now()
             WHERE id=$1
             RETURNING *`,
            [params.id, hrCtx.userId, hrCtx.user.full_name || hrCtx.username, reviewNote, executedSummary],
          );

          await client.query(
            `INSERT INTO public.hr_audit_logs
             (id, project_id, actor_id, actor_name, actor_role, action, target_type, target_id, summary, detail_json)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)`,
            [
              `haud_${randomUUID().replace(/-/g, '').slice(0, 14)}`,
              hrCtx.projectId,
              hrCtx.userId,
              hrCtx.user.full_name || hrCtx.username,
              hrCtx.hrRole,
              `approval.approve.${item.request_type}`,
              'hr_change_request',
              item.id,
              executedSummary,
              JSON.stringify({ review_note: reviewNote, target_emp_no: item.target_emp_no, payload }),
            ],
          );

          await client.query('COMMIT');
          return ok(res, {
            ...updatedRows[0],
            request_type_label: REQUEST_TYPE_META[item.request_type]?.label || item.request_type,
          }, executedSummary);
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        } finally {
          client.release();
        }
      });

      reg('POST', '/api/hr/approvals/:id/reject', async (req, res, params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const body = await readJsonBody(req);
        const reviewNote = String(body.review_note || '不符合当前制度条件，予以驳回').trim();

        const { rows } = await pool.query(
          `UPDATE public.hr_change_requests
           SET status='rejected', reviewer_id=$3, reviewer_name=$4, review_note=$5, reviewed_at=now()
           WHERE id=$1 AND project_id=$2 AND status='pending'
           RETURNING *`,
          [params.id, hrCtx.projectId, hrCtx.userId, hrCtx.user.full_name || hrCtx.username, reviewNote],
        );
        if (!rows.length) return fail(res, 404, '未找到待审批的变更单');

        await writeAuditLog(pool, {
          projectId: hrCtx.projectId,
          actorId: hrCtx.userId,
          actorName: hrCtx.user.full_name || hrCtx.username,
          actorRole: hrCtx.hrRole,
          action: 'approval.reject',
          targetType: 'hr_change_request',
          targetId: params.id,
          summary: `驳回变更单「${rows[0].title}」：${reviewNote}`,
          detail: { review_note: reviewNote },
        });
        return ok(res, rows[0], '已驳回该变更申请');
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

      // ==================== 5. HR Hybrid Assistant & Employee Portal Q&A ====================
      reg('POST', '/api/hr/assistant/ask', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        assertHrManager(hrCtx);
        const body = await readJsonBody(req);
        const question = String(body.question || '').trim();
        if (!question) return fail(res, 422, '请输入人事提问内容');
        const mode = String(body.mode || 'auto');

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

      // Employee Self-Service Policy Q&A (STRICTLY policy KB only — zero SQL access!)
      reg('POST', '/api/hr/portal/ask', async (req, res, _params, url) => {
        const hrCtx = await resolveHrContext(pool, ctx.identity, req.headers, url.searchParams.get('project_id'));
        const body = await readJsonBody(req);
        const question = String(body.question || '').trim();
        if (!question) return fail(res, 422, '请输入您想咨询的制度或流程问题');

        const out = await runHrHybridAsk(ctx, pool, {
          projectId: hrCtx.projectId,
          userId: hrCtx.userId,
          sessionId: null,
          question,
          mode: 'ask_doc',
        });

        return ok(res, {
          content: out.content,
          citations: out.citations || [],
          followups: out.followups || [],
          trace: out.trace || [],
          scope_notice: '全员自助门户仅检索已公开的人事制度文档库，严禁访问组织花名册或薪酬数据。',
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

      // ==================== 7. HR-Native Streamable HTTP MCP Server ====================
      const HR_MCP_TOOLS = [
        {
          name: 'hr_ask_hybrid',
          requiredScope: 'ask_data',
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
          description: '获取 HR 经营驾驶舱实时指标：在岗人数、编制执行率、各部门满编/缺编情况、试用期与合同到期风险预警、待审批单数。',
          inputSchema: { type: 'object', properties: {} },
        },
        {
          name: 'hr_list_pending_approvals',
          requiredScope: 'ask_data',
          description: '查询 HR 变更审批台中等待人工复核的变更单列表。',
          inputSchema: { type: 'object', properties: {} },
        },
        {
          name: 'hr_ask_policy',
          requiredScope: 'ask_doc',
          description: '查询企业人事制度知识库（考勤休假、薪酬晋升、入转调离等），返回带文档名称与页码角标的依据。',
          inputSchema: {
            type: 'object',
            properties: { question: { type: 'string', description: '人事制度或流程问题' } },
            required: ['question'],
          },
        },
        {
          name: 'hr_search_policies',
          requiredScope: 'ask_doc',
          description: '按关键词在人事制度知识库中执行混合检索，返回匹配度最高的制度分段与页码。',
          inputSchema: {
            type: 'object',
            properties: {
              query: { type: 'string', description: '检索关键词' },
              top_k: { type: 'number', description: '返回条数（默认 5）' },
            },
            required: ['query'],
          },
        },
        {
          name: 'hr_propose_change',
          requiredScope: 'ask_doc',
          description: '发起人事变更申请单（Human-in-the-Loop）：仅写入待审批队列（pending），绝不直接改写人事数据库。全员只读令牌仅限发起在职证明与休假申请。',
          inputSchema: {
            type: 'object',
            properties: {
              request_type: {
                type: 'string',
                enum: ['confirm_probation', 'transfer', 'salary_adjust', 'offboard', 'employment_cert', 'leave_request'],
                description: '变更类型',
              },
              target_emp_no: { type: 'string', description: '目标员工工号（如 EMP012）' },
              requester_name: { type: 'string', description: '发起人姓名或调用方名称' },
              reason: { type: 'string', description: '申请原因说明' },
              payload: { type: 'object', description: '变更参数（如 new_dept_code / new_job_title / days / purpose）' },
            },
            required: ['request_type', 'reason'],
          },
        },
      ];

      async function authenticateMcpGroup(req) {
        const auth = String(req.headers.authorization || '');
        const bearer = /^Bearer\s+([^\s]+)$/i.exec(auth)?.[1] || String(req.headers['x-api-key'] || '').trim();
        if (!bearer) return null;
        const { rows } = await pool.query(
          `SELECT * FROM public.ng_publish_groups WHERE api_key = $1 AND is_enabled = TRUE LIMIT 1`,
          [bearer],
        );
        return rows[0] || null;
      }

      reg('GET', '/api/hr/mcp/v1', async (req, res) => {
        const group = await authenticateMcpGroup(req);
        if (!group) return fail(res, 401, '请提供有效的 HR MCP Bearer Token');
        const scopes = Array.isArray(group.allowed_modes_json) ? group.allowed_modes_json : [];
        const allowed = HR_MCP_TOOLS.filter((t) => scopes.includes(t.requiredScope));
        return ok(res, {
          protocol: 'MCP Streamable HTTP (JSON-RPC 2.0)',
          protocolVersion: '2025-03-26',
          server: 'neigong-hr-mcp',
          service_name: group.name,
          scopes,
          tools: allowed.map(({ name, description }) => ({ name, description })),
        });
      });

      reg('POST', '/api/hr/mcp/v1', async (req, res) => {
        const rpcErr = (id, code, message, status = 200) =>
          sendJson(res, status, { jsonrpc: '2.0', id: id ?? null, error: { code, message } });

        const group = await authenticateMcpGroup(req);
        if (!group) return rpcErr(null, -32001, '未认证：缺少或无效的 HR MCP Bearer Token', 401);

        const body = await readJsonBody(req);
        const id = body.id ?? null;
        const method = String(body.method || '');
        const params = body.params && typeof body.params === 'object' ? body.params : {};
        const scopes = Array.isArray(group.allowed_modes_json) ? group.allowed_modes_json : [];
        const projectId = group.project_id;
        const started = Date.now();

        if (method === 'initialize') {
          return sendJson(res, 200, {
            jsonrpc: '2.0',
            id,
            result: {
              protocolVersion: '2025-03-26',
              capabilities: { tools: { listChanged: false } },
              serverInfo: { name: 'neigong-hr-mcp', version: '1.0.0', service: group.name },
            },
          });
        }
        if (method === 'notifications/initialized' || method === 'ping') {
          return sendJson(res, 200, { jsonrpc: '2.0', id, result: {} });
        }
        if (method === 'tools/list') {
          const tools = HR_MCP_TOOLS
            .filter((t) => scopes.includes(t.requiredScope))
            .map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
          return sendJson(res, 200, { jsonrpc: '2.0', id, result: { tools } });
        }

        if (method === 'tools/call') {
          const toolName = String(params.name || '');
          const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
          const spec = HR_MCP_TOOLS.find((t) => t.name === toolName);
          if (!spec) return rpcErr(id, -32601, `未知 HR MCP 工具: ${toolName}`);
          if (!scopes.includes(spec.requiredScope)) {
            return rpcErr(id, -32003, `权限不足：当前服务「${group.name}」未授权 ${spec.requiredScope}，禁止调用 ${toolName}`);
          }

          let structured = null;
          let textSummary = '';

          if (toolName === 'hr_ask_hybrid') {
            structured = await runHrHybridAsk(ctx, pool, { projectId, userId: null, sessionId: null, question: String(args.question || ''), mode: 'auto' });
            textSummary = structured.content || '';
          } else if (toolName === 'hr_ask_data') {
            structured = await runHrHybridAsk(ctx, pool, { projectId, userId: null, sessionId: null, question: String(args.question || ''), mode: 'ask_data' });
            textSummary = structured.content || '';
          } else if (toolName === 'hr_ask_policy') {
            structured = await runHrHybridAsk(ctx, pool, { projectId, userId: null, sessionId: null, question: String(args.question || ''), mode: 'ask_doc' });
            textSummary = structured.content || '';
          } else if (toolName === 'hr_search_policies') {
            const hits = await ctx.neigongAgent.toolSearchDocChunks({
              project_id: projectId,
              query: String(args.query || ''),
              top_k: Number(args.top_k || 5),
            });
            structured = hits;
            textSummary = (hits.hits || []).map((h, i) => `[${i + 1}] 《${h.filename}》P${h.page_no}：${h.snippet}`).join('\n') || '未检索到匹配的制度段落';
          } else if (toolName === 'hr_cockpit_summary') {
            structured = await computeHrOverview(pool, projectId);
            const k = structured.kpis;
            textSummary = `当前在岗 ${k.active_headcount} 人（正式 ${k.regular_count} / 试用期 ${k.probation_count}），总编制 ${k.total_budget}，编制执行率 ${k.budget_utilization_pct}%，待人工审批变更单 ${k.pending_approvals_count} 项，实时风险预警 ${structured.alerts.length} 条。`;
          } else if (toolName === 'hr_list_pending_approvals') {
            const { rows } = await pool.query(
              `SELECT id, request_type, title, target_emp_no, target_emp_name, requester_name, source, reason, created_at
               FROM public.hr_change_requests WHERE project_id=$1 AND status='pending' ORDER BY created_at DESC LIMIT 30`,
              [projectId],
            );
            structured = { count: rows.length, items: rows };
            textSummary = rows.length
              ? `当前共有 ${rows.length} 项待审批人事变更：\n` + rows.map((r) => `- [${r.id}] ${r.title}（发起人：${r.requester_name}，来源：${r.source}）`).join('\n')
              : '当前暂无待审批的人事变更单。';
          } else if (toolName === 'hr_propose_change') {
            const reqType = String(args.request_type || '').trim();
            const meta = REQUEST_TYPE_META[reqType];
            if (!meta) return rpcErr(id, -32602, `不支持的变更类型: ${reqType}`);
            // Enforce privilege separation: employee-scoped MCP token CANNOT propose HR admin writes!
            if (!scopes.includes('ask_data') && !meta.selfService) {
              return rpcErr(id, -32003, `权限不足：全员自助 MCP 令牌仅可发起在职证明或休假申请，禁止发起 ${meta.label}`);
            }
            const created = await createPendingChangeRequest(pool, {
              projectId,
              requestType: reqType,
              targetEmpNo: String(args.target_emp_no || '').trim(),
              requesterId: `mcp:${group.id}`,
              requesterName: String(args.requester_name || group.name),
              source: `mcp:${group.name}`,
              reason: String(args.reason || '').trim(),
              payload: args.payload && typeof args.payload === 'object' ? args.payload : {},
            });
            structured = {
              request_id: created.id,
              status: created.status,
              title: created.title,
              notice: '已创建待人工审批单（pending），不会直接修改人事数据库，请由 HR 在变更审批台复核后执行。',
            };
            textSummary = `已提交待审批变更单 ${created.id}（${created.title}），当前状态为 pending，等待 HR 人工复核后生效。`;
          }

          const latencyMs = Date.now() - started;
          await pool.query(
            `UPDATE public.ng_publish_groups SET call_count = call_count + 1, last_called_at = now(), updated_at = now() WHERE id = $1`,
            [group.id],
          );
          await writeAuditLog(pool, {
            projectId,
            actorId: `mcp:${group.id}`,
            actorName: group.name,
            actorRole: scopes.includes('ask_data') ? 'mcp_hr_admin' : 'mcp_employee',
            action: `mcp.${toolName}`,
            targetType: 'mcp_tool',
            targetId: toolName,
            summary: `MCP 服务「${group.name}」调用 ${toolName}（${latencyMs}ms）`,
            detail: { arguments: args },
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
