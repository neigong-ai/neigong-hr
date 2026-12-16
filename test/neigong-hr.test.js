import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createHrHost } from '../src/server/host.js';
import { seedHrDemo } from '../scripts/seed-hr-demo.js';

const { Pool } = pg;
const DB_URL =
  process.env.NEIGONG_HR_DATABASE_URL ||
  process.env.NEIGONG_DATABASE_URL ||
  'postgres://neigong@127.0.0.1:55439/neigong_hr';

async function apiJson(baseUrl, path, { method = 'GET', token = '', body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  return { status: res.status, json };
}

test('NeiGong-HR full E2E: role isolation, PII masking, HITL approval execution, hybrid ask & dual-scope HR MCP', async () => {
  await seedHrDemo(DB_URL);
  const host = await createHrHost({
    host: '127.0.0.1',
    port: 0,
    databaseUrl: DB_URL,
  });
  const baseUrl = host.url;
  const pool = new Pool({ connectionString: DB_URL });

  const createdReqIds = [];

  try {
    // 1. Health check
    const health = await apiJson(baseUrl, '/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.data.service, 'NeiGong-HR');
    assert.equal(health.json.data.db, 'connected');

    // 2. Login as HR Admin & Regular Employee
    const adminLogin = await apiJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { username: 'hr_admin', password: 'HrAdmin@NeiGong2026!' },
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.json.data.access_token || adminLogin.json.data.token;
    assert.ok(adminToken);

    const empLogin = await apiJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { username: 'employee', password: 'Employee@NeiGong2026!' },
    });
    assert.equal(empLogin.status, 200);
    const empToken = empLogin.json.data.access_token || empLogin.json.data.token;
    assert.ok(empToken);

    // 3. Strict 3-Role Isolation
    const empMe = await apiJson(baseUrl, '/api/hr/me', { token: empToken });
    assert.equal(empMe.status, 200);
    assert.equal(empMe.json.data.hr_role, 'employee');
    assert.equal(empMe.json.data.is_hr_manager, false);

    for (const forbiddenPath of ['/api/hr/overview', '/api/hr/employees', '/api/hr/audit-logs', '/api/hr/runtime-config']) {
      const r = await apiJson(baseUrl, forbiddenPath, { token: empToken });
      assert.equal(r.status, 403, `Expected 403 for employee on ${forbiddenPath}`);
    }

    const empForbiddenChange = await apiJson(baseUrl, '/api/hr/approvals', {
      method: 'POST',
      token: empToken,
      body: { request_type: 'salary_adjust', target_emp_no: 'EMP002', reason: '越权测试', payload: { new_salary: 99999 } },
    });
    assert.equal(empForbiddenChange.status, 403);

    // Employee CAN use policy portal & submit self-service employment_cert
    const adminKbs = await apiJson(baseUrl, '/api/hr/knowledge-bases', { token: adminToken });
    assert.equal(adminKbs.status, 200);
    assert.ok(adminKbs.json.data.items.length >= 4, 'HR admin must see all 4 HR KBs');
    assert.ok(adminKbs.json.data.items.some((k) => k.id === 'kb_hr_internal_sop' && k.audience === 'hr_only'));

    const empKbs = await apiJson(baseUrl, '/api/hr/knowledge-bases', { token: empToken });
    assert.equal(empKbs.status, 200);
    assert.equal(empKbs.json.data.items.some((k) => k.audience === 'hr_only'), false, 'Employee must NEVER see hr_only KBs');
    assert.ok(empKbs.json.data.items.some((k) => k.id === 'kb_hr_onboarding'), 'Employee must see New-Hire Onboarding KB');

    // Employee attempting to query hr_only KB directly MUST get 403
    const empInternalKbTry = await apiJson(baseUrl, '/api/hr/portal/ask', {
      method: 'POST',
      token: empToken,
      body: { question: 'PIP 绩效改进流程是什么？', kb_id: 'kb_hr_internal_sop' },
    });
    assert.equal(empInternalKbTry.status, 403);

    // New-Hire Onboarding checklist & Q&A
    const obGet = await apiJson(baseUrl, '/api/hr/portal/onboarding', { token: empToken });
    assert.equal(obGet.status, 200);
    assert.equal(obGet.json.data.onboarding_kb_id, 'kb_hr_onboarding');
    assert.ok(obGet.json.data.checklist.length >= 6);
    assert.ok(obGet.json.data.faqs.length >= 8);

    const obSave = await apiJson(baseUrl, '/api/hr/portal/onboarding', {
      method: 'PUT',
      token: empToken,
      body: { completed_keys: ['badge_it', 'mentor_sync'] },
    });
    assert.equal(obSave.status, 200);
    assert.deepEqual(obSave.json.data.completed_keys, ['badge_it', 'mentor_sync']);

    const obAsk = await apiJson(baseUrl, '/api/hr/portal/ask', {
      method: 'POST',
      token: empToken,
      body: { question: '新员工报到第一天需要带什么材料？工牌和 VPN 怎么开通？', kb_id: 'kb_hr_onboarding' },
    });
    assert.equal(obAsk.status, 200);
    assert.ok((obAsk.json.data.citations || []).length > 0, 'Onboarding Q&A must return citations');

    const portalAsk = await apiJson(baseUrl, '/api/hr/portal/ask', {
      method: 'POST',
      token: empToken,
      body: { question: '法定年假和司龄福利年假怎么计算？' },
    });
    assert.equal(portalAsk.status, 200);
    assert.ok((portalAsk.json.data.citations || []).length > 0, 'Portal Q&A must return policy citations');

    // Multi-KB CRUD by HR Admin
    const newKb = await apiJson(baseUrl, '/api/hr/knowledge-bases', {
      method: 'POST',
      token: adminToken,
      body: { name: '临时校招问答库', category: '校园招聘', audience: 'all_employees', description: '测试新建知识库' },
    });
    assert.equal(newKb.status, 201);
    const createdKbId = newKb.json.data.id;
    const updKb = await apiJson(baseUrl, `/api/hr/knowledge-bases/${createdKbId}`, {
      method: 'PUT',
      token: adminToken,
      body: { audience: 'hr_only' },
    });
    assert.equal(updKb.status, 200);
    assert.equal(updKb.json.data.audience, 'hr_only');
    const delKb = await apiJson(baseUrl, `/api/hr/knowledge-bases/${createdKbId}`, {
      method: 'DELETE',
      token: adminToken,
    });
    assert.equal(delKb.status, 200);

    const empCertReq = await apiJson(baseUrl, '/api/hr/approvals', {
      method: 'POST',
      token: empToken,
      body: { request_type: 'employment_cert', reason: '自动化测试申请在职证明', payload: { purpose: '购房按揭' } },
    });
    assert.equal(empCertReq.status, 201);
    createdReqIds.push(empCertReq.json.data.id);

    // Employee cannot approve requests
    const empApproveTry = await apiJson(baseUrl, `/api/hr/approvals/${empCertReq.json.data.id}/approve`, {
      method: 'POST',
      token: empToken,
      body: {},
    });
    assert.equal(empApproveTry.status, 403);

    // 4. Roster Privacy Masking & Cockpit Overview (HR Admin)
    const overview = await apiJson(baseUrl, '/api/hr/overview', { token: adminToken });
    assert.equal(overview.status, 200);
    assert.ok(overview.json.data.kpis.active_headcount >= 28);
    assert.ok(overview.json.data.departments.length >= 6);
    assert.ok(overview.json.data.alerts.length >= 1);

    const roster = await apiJson(baseUrl, '/api/hr/employees', { token: adminToken });
    assert.equal(roster.status, 200);
    assert.ok(roster.json.data.items.length >= 30);
    const sample = roster.json.data.items[0];
    assert.ok(sample.phone_masked.includes('****'), 'Phone must be masked');
    assert.ok(sample.id_card_masked.includes('****'), 'ID card must be masked');
    assert.ok(sample.salary_band.includes('脱敏'), 'Salary must be masked band');
    assert.equal(sample.base_salary, undefined, 'Raw base_salary must never be exposed');
    assert.equal(sample.phone, undefined, 'Raw phone must never be exposed');

    // 5. Batch Import Roster (JSON rows)
    const imp = await apiJson(baseUrl, '/api/hr/employees/import', {
      method: 'POST',
      token: adminToken,
      body: {
        rows: [
          {
            emp_no: 'EMP999',
            full_name: '测试临时员工',
            dept_code: 'ENG',
            job_title: '测试工程师',
            job_level: 'P6',
            status: '试用期',
            city: '北京',
            phone: '13999998888',
            base_salary: 22000,
          },
        ],
      },
    });
    assert.equal(imp.status, 200);
    assert.equal(imp.json.data.imported + imp.json.data.updated, 1);

    // 6. Human-in-the-Loop Approval Execution (EMP999 confirm_probation -> '在职' + audit log)
    const probReq = await apiJson(baseUrl, '/api/hr/approvals', {
      method: 'POST',
      token: adminToken,
      body: {
        request_type: 'confirm_probation',
        target_emp_no: 'EMP999',
        reason: '自动化测试验证转正审批执行',
        payload: { new_status: '在职' },
      },
    });
    assert.equal(probReq.status, 201);
    const probReqId = probReq.json.data.id;
    createdReqIds.push(probReqId);

    // Verify DB NOT mutated before approval!
    const beforeEmp = await pool.query(`SELECT status FROM hr_biz.employees WHERE emp_no='EMP999'`);
    assert.equal(beforeEmp.rows[0].status, '试用期');

    // Approve & Execute
    const approved = await apiJson(baseUrl, `/api/hr/approvals/${probReqId}/approve`, {
      method: 'POST',
      token: adminToken,
      body: { review_note: '测试审批通过' },
    });
    assert.equal(approved.status, 200);
    assert.equal(approved.json.data.status, 'approved');

    // Verify DB mutated cleanly after approval!
    const afterEmp = await pool.query(`SELECT status FROM hr_biz.employees WHERE emp_no='EMP999'`);
    assert.equal(afterEmp.rows[0].status, '在职');

    // Verify audit log recorded
    const audit = await apiJson(baseUrl, '/api/hr/audit-logs', { token: adminToken });
    assert.equal(audit.status, 200);
    assert.ok(audit.json.data.items.some((x) => x.target_id === probReqId && x.action === 'approval.approve.confirm_probation'));

    // 7. Hybrid HR Assistant (Composite SQL + Policy Citations)
    const hybrid = await apiJson(baseUrl, '/api/hr/assistant/ask', {
      method: 'POST',
      token: adminToken,
      body: { question: '查询当前试用期员工名单及到期日，并说明转正考核流程', mode: 'auto' },
    });
    assert.equal(hybrid.status, 200);
    assert.equal(hybrid.json.data.message.routed_mode, 'hybrid');
    assert.ok((hybrid.json.data.message.result_json?.rows || []).length >= 1, 'Hybrid HR ask must return SQL rows');
    assert.ok((hybrid.json.data.message.citations_json || []).length >= 1, 'Hybrid HR ask must return policy citations');

    // 8. Dual-Scope HR Streamable HTTP MCP Server
    const mcpAdminList = await apiJson(baseUrl, '/api/hr/mcp/v1', {
      method: 'POST',
      token: 'ngk_hr_admin_2026',
      body: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
    });
    assert.equal(mcpAdminList.status, 200);
    const adminTools = mcpAdminList.json.result.tools.map((t) => t.name);
    assert.ok(adminTools.includes('hr_cockpit_summary'));
    assert.ok(adminTools.includes('hr_ask_hybrid'));
    assert.ok(adminTools.includes('hr_propose_change'));
    assert.ok(adminTools.includes('hr_list_knowledge_bases'));
    assert.ok(adminTools.includes('hr_list_roster'));
    assert.ok(adminTools.includes('hr_review_approval'));
    assert.equal(adminTools.length, 13, 'HR Admin MCP must expose all 13 HR tools');

    const mcpAdminKbs = await apiJson(baseUrl, '/api/hr/mcp/v1', {
      method: 'POST',
      token: 'ngk_hr_admin_2026',
      body: { jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'hr_list_knowledge_bases', arguments: {} } },
    });
    assert.equal(mcpAdminKbs.status, 200);
    assert.ok(mcpAdminKbs.json.result.structuredContent.items.some((k) => k.audience === 'hr_only'));

    const mcpAdminRoster = await apiJson(baseUrl, '/api/hr/mcp/v1', {
      method: 'POST',
      token: 'ngk_hr_admin_2026',
      body: { jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'hr_list_roster', arguments: { status: '试用期' } } },
    });
    assert.equal(mcpAdminRoster.status, 200);
    assert.ok(mcpAdminRoster.json.result.structuredContent.items.length >= 1);
    assert.ok(mcpAdminRoster.json.result.structuredContent.items[0].phone_masked.includes('****'));

    const mcpAdminCockpit = await apiJson(baseUrl, '/api/hr/mcp/v1', {
      method: 'POST',
      token: 'ngk_hr_admin_2026',
      body: { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'hr_cockpit_summary', arguments: {} } },
    });
    assert.equal(mcpAdminCockpit.status, 200);
    assert.ok(mcpAdminCockpit.json.result.structuredContent.kpis.active_headcount >= 28);

    // Employee MCP Token MUST ONLY see policy/self-service tools and get -32003 on HR data/cockpit!
    const mcpEmpList = await apiJson(baseUrl, '/api/hr/mcp/v1', {
      method: 'POST',
      token: 'ngk_hr_employee_2026',
      body: { jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} },
    });
    assert.equal(mcpEmpList.status, 200);
    const empTools = mcpEmpList.json.result.tools.map((t) => t.name);
    assert.deepEqual(empTools.sort(), [
      'hr_ask_policy',
      'hr_list_knowledge_bases',
      'hr_list_my_requests',
      'hr_onboarding_checklist',
      'hr_onboarding_qa',
      'hr_propose_change',
      'hr_search_policies',
    ]);

    const mcpEmpKbs = await apiJson(baseUrl, '/api/hr/mcp/v1', {
      method: 'POST',
      token: 'ngk_hr_employee_2026',
      body: { jsonrpc: '2.0', id: 30, method: 'tools/call', params: { name: 'hr_list_knowledge_bases', arguments: {} } },
    });
    assert.equal(mcpEmpKbs.status, 200);
    assert.equal(mcpEmpKbs.json.result.structuredContent.items.some((k) => k.audience === 'hr_only'), false);

    const mcpEmpChecklist = await apiJson(baseUrl, '/api/hr/mcp/v1', {
      method: 'POST',
      token: 'ngk_hr_employee_2026',
      body: { jsonrpc: '2.0', id: 301, method: 'tools/call', params: { name: 'hr_onboarding_checklist', arguments: { action: 'get', actor_id: 'employee_mcp_test' } } },
    });
    assert.equal(mcpEmpChecklist.status, 200);
    assert.ok(mcpEmpChecklist.json.result.structuredContent.checklist.length >= 6);

    const mcpEmpRosterBlocked = await apiJson(baseUrl, '/api/hr/mcp/v1', {
      method: 'POST',
      token: 'ngk_hr_employee_2026',
      body: { jsonrpc: '2.0', id: 302, method: 'tools/call', params: { name: 'hr_list_roster', arguments: {} } },
    });
    assert.equal(mcpEmpRosterBlocked.json.error.code, -32003);

    const mcpOnboarding = await apiJson(baseUrl, '/api/hr/mcp/v1', {
      method: 'POST',
      token: 'ngk_hr_employee_2026',
      body: {
        jsonrpc: '2.0',
        id: 31,
        method: 'tools/call',
        params: { name: 'hr_onboarding_qa', arguments: { question: 'VPN 怎么登录？报到带什么材料？' } },
      },
    });
    assert.equal(mcpOnboarding.status, 200);
    assert.ok((mcpOnboarding.json.result.structuredContent.citations || []).length > 0);

    const mcpEmpBlockedInternalKb = await apiJson(baseUrl, '/api/hr/mcp/v1', {
      method: 'POST',
      token: 'ngk_hr_employee_2026',
      body: {
        jsonrpc: '2.0',
        id: 32,
        method: 'tools/call',
        params: { name: 'hr_ask_policy', arguments: { question: 'PIP 流程', kb_id: 'kb_hr_internal_sop' } },
      },
    });
    assert.equal(mcpEmpBlockedInternalKb.json.error.code, -32003);

    const mcpEmpBlocked = await apiJson(baseUrl, '/api/hr/mcp/v1', {
      method: 'POST',
      token: 'ngk_hr_employee_2026',
      body: { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'hr_cockpit_summary', arguments: {} } },
    });
    assert.equal(mcpEmpBlocked.json.error.code, -32003);

    const mcpEmpBlockedWrite = await apiJson(baseUrl, '/api/hr/mcp/v1', {
      method: 'POST',
      token: 'ngk_hr_employee_2026',
      body: {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: {
          name: 'hr_propose_change',
          arguments: { request_type: 'salary_adjust', target_emp_no: 'EMP002', reason: '越权调薪测试' },
        },
      },
    });
    assert.equal(mcpEmpBlockedWrite.json.error.code, -32003);

    const mcpEmpCert = await apiJson(baseUrl, '/api/hr/mcp/v1', {
      method: 'POST',
      token: 'ngk_hr_employee_2026',
      body: {
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: {
          name: 'hr_propose_change',
          arguments: { request_type: 'employment_cert', target_emp_no: 'EMP002', reason: 'MCP 自助证明申请', payload: { purpose: '落户材料' } },
        },
      },
    });
    assert.equal(mcpEmpCert.status, 200);
    assert.equal(mcpEmpCert.json.result.structuredContent.status, 'pending');
    createdReqIds.push(mcpEmpCert.json.result.structuredContent.request_id);
  } finally {
    // Cleanup temporary test rows so demo DB stays spotless
    await pool.query(`DELETE FROM hr_biz.employees WHERE emp_no = 'EMP999'`);
    if (createdReqIds.length) {
      await pool.query(`DELETE FROM public.hr_change_requests WHERE id = ANY($1::text[])`, [createdReqIds]);
    }
    await pool.end();
    await host.close();
  }
});
