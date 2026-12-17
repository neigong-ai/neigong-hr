import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createSign, generateKeyPairSync } from 'node:crypto';
import pg from 'pg';
import XLSX from 'xlsx';
import { createHrHost } from '../src/server/host.js';
import { seedHrDemo } from '../scripts/seed-hr-demo.js';

function b64url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function signRs256Jwt(payload, privateKey, kid = 'test-kid-1') {
  const header = { alg: 'RS256', typ: 'JWT', kid };
  const body = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const signer = createSign('RSA-SHA256');
  signer.update(body);
  signer.end();
  const sig = signer.sign(privateKey);
  return `${body}.${b64url(sig)}`;
}

async function startMockJwksServer() {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-kid-1', use: 'sig', alg: 'RS256' };
  const server = http.createServer((req, res) => {
    if (req.url === '/.well-known/jwks.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ keys: [jwk] }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    issuer: `http://127.0.0.1:${port}`,
    sign: (claims) => signRs256Jwt(claims, privateKey, 'test-kid-1'),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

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
    assert.ok(adminTools.includes('hr_list_candidates'));
    assert.ok(adminTools.includes('hr_list_my_certificates'));
    assert.ok(adminTools.includes('hr_my_attendance'));
    assert.ok(adminTools.includes('hr_my_payslip'));
    assert.ok(adminTools.includes('hr_my_performance'));
    assert.ok(adminTools.includes('hr_perf_calibration_summary'));
    assert.ok(adminTools.includes('hr_review_approval'));
    assert.equal(adminTools.length, 19, 'HR Admin MCP must expose all 19 HR tools');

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
      'hr_list_my_certificates',
      'hr_list_my_requests',
      'hr_my_attendance',
      'hr_my_payslip',
      'hr_my_performance',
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

    // 9. MCP annotations.readOnlyHint + instructions + DSH-NeiGong `ee_jwt` RS256 JWKS Real-User Identity & Resignation Revocation
    const mcpInit = await apiJson(baseUrl, '/api/hr/mcp/v1', {
      method: 'POST',
      token: 'ngk_hr_admin_2026',
      body: { jsonrpc: '2.0', id: 90, method: 'initialize', params: {} },
    });
    assert.equal(mcpInit.status, 200);
    assert.ok(String(mcpInit.json.result.instructions || '').includes('NeiGong-HR'), 'initialize must return MCP instructions');

    const toolsByName = Object.fromEntries(mcpAdminList.json.result.tools.map((t) => [t.name, t]));
    for (const roName of [
      'hr_ask_hybrid', 'hr_ask_data', 'hr_cockpit_summary', 'hr_list_roster', 'hr_list_pending_approvals',
      'hr_list_candidates', 'hr_list_knowledge_bases', 'hr_list_my_requests', 'hr_list_my_certificates',
      'hr_ask_policy', 'hr_onboarding_qa', 'hr_search_policies',
    ]) {
      assert.equal(toolsByName[roName]?.annotations?.readOnlyHint, true, `${roName} must advertise readOnlyHint: true`);
    }
    for (const rwName of ['hr_review_approval', 'hr_onboarding_checklist', 'hr_propose_change']) {
      assert.equal(toolsByName[rwName]?.annotations?.readOnlyHint, false, `${rwName} must advertise readOnlyHint: false`);
    }

    const jwks = await startMockJwksServer();
    try {
      // Employee cannot access ee-jwt config
      const empCfgDeny = await apiJson(baseUrl, '/api/hr/ee-jwt-config', { token: empToken });
      assert.equal(empCfgDeny.status, 403);

      // Admin tests JWKS & saves ee-jwt config
      const jwksTest = await apiJson(baseUrl, '/api/hr/ee-jwt-config/test', {
        method: 'POST',
        token: adminToken,
        body: { issuer: jwks.issuer },
      });
      assert.equal(jwksTest.status, 200);
      assert.equal(jwksTest.json.data.reachable, true);
      assert.equal(jwksTest.json.data.key_count, 1);

      const saveJwt = await apiJson(baseUrl, '/api/hr/ee-jwt-config', {
        method: 'PUT',
        token: adminToken,
        body: { enabled: true, issuer: jwks.issuer, audience: 'neigong-hr', header_name: 'authorization' },
      });
      assert.equal(saveJwt.status, 200);
      assert.equal(saveJwt.json.data.enabled, true);

      const nowSec = Math.floor(Date.now() / 1000);
      const makeJwt = (extra) => jwks.sign({ iss: jwks.issuer, aud: 'neigong-hr', iat: nowSec, exp: nowSec + 300, ...extra });

      // 9a. System discovery token: tools/list returns all 13 tools, tools/call strictly blocked (-32003)
      const sysToken = makeJwt({ sub: 'system', sys: true });
      const sysList = await apiJson(baseUrl, '/api/hr/mcp/v1', {
        method: 'POST',
        token: sysToken,
        body: { jsonrpc: '2.0', id: 91, method: 'tools/list', params: {} },
      });
      assert.equal(sysList.status, 200);
      assert.equal(sysList.json.result.tools.length, 19);

      const sysCallBlocked = await apiJson(baseUrl, '/api/hr/mcp/v1', {
        method: 'POST',
        token: sysToken,
        body: { jsonrpc: '2.0', id: 92, method: 'tools/call', params: { name: 'hr_cockpit_summary', arguments: {} } },
      });
      assert.equal(sysCallBlocked.json.error.code, -32003);

      // 9b. Wrong audience rejected (401)
      const badAudToken = makeJwt({ sub: 'u_emp', preferred_username: 'employee', aud: 'wrong-app' });
      const badAudRes = await apiJson(baseUrl, '/api/hr/mcp/v1', {
        method: 'POST',
        token: badAudToken,
        body: { jsonrpc: '2.0', id: 93, method: 'tools/list', params: {} },
      });
      assert.equal(badAudRes.status, 401);

      // 9c. Resigned employee (EMP011 韩叙) Fail-Closed revoked immediately (403 / -32003)
      const resignedToken = makeJwt({ sub: 'u_hanxu', preferred_username: 'hanxu', email: 'hanxu@xinghe-demo.local' });
      const resignedRes = await apiJson(baseUrl, '/api/hr/mcp/v1', {
        method: 'POST',
        token: resignedToken,
        body: { jsonrpc: '2.0', id: 94, method: 'tools/list', params: {} },
      });
      assert.equal(resignedRes.status, 403);
      assert.equal(resignedRes.json.error.code, -32003);
      assert.ok(resignedRes.json.error.message.includes('离职'));

      // 9d. Ghost user not in HR roster -> Fail-Closed (403 / -32003)
      const ghostToken = makeJwt({ sub: 'u_ghost', preferred_username: 'ghost_intruder' });
      const ghostRes = await apiJson(baseUrl, '/api/hr/mcp/v1', {
        method: 'POST',
        token: ghostToken,
        body: { jsonrpc: '2.0', id: 95, method: 'tools/list', params: {} },
      });
      assert.equal(ghostRes.status, 403);
      assert.equal(ghostRes.json.error.code, -32003);

      // 9e. Active regular employee (EMP002 林致远): 7 tools only + Zero-IDOR forced identity binding
      const activeEmpToken = makeJwt({ sub: 'u_emp2', preferred_username: 'employee', email: 'employee@xinghe-demo.local' });
      const empJwtList = await apiJson(baseUrl, '/api/hr/mcp/v1', {
        method: 'POST',
        token: activeEmpToken,
        body: { jsonrpc: '2.0', id: 96, method: 'tools/list', params: {} },
      });
      assert.equal(empJwtList.status, 200);
      assert.equal(empJwtList.json.result.tools.length, 11);

      const empJwtKbs = await apiJson(baseUrl, '/api/hr/mcp/v1', {
        method: 'POST',
        token: activeEmpToken,
        body: { jsonrpc: '2.0', id: 97, method: 'tools/call', params: { name: 'hr_list_knowledge_bases', arguments: {} } },
      });
      assert.equal(empJwtKbs.json.result.structuredContent.caller.emp_no, 'EMP002');
      assert.equal(empJwtKbs.json.result.structuredContent.caller.full_name, '林致远');
      assert.equal(empJwtKbs.json.result.structuredContent.items.some((k) => k.audience === 'hr_only'), false);

      // Spoofing target_emp_no='EMP001' & requester_name='假冒陈默' MUST be overridden to EMP002 / 林致远!
      const idorPropose = await apiJson(baseUrl, '/api/hr/mcp/v1', {
        method: 'POST',
        token: activeEmpToken,
        body: {
          jsonrpc: '2.0',
          id: 98,
          method: 'tools/call',
          params: {
            name: 'hr_propose_change',
            arguments: {
              request_type: 'employment_cert',
              target_emp_no: 'EMP001',
              requester_name: '假冒陈默',
              reason: 'ee_jwt 防越权验证',
              payload: { purpose: '签证材料' },
            },
          },
        },
      });
      assert.equal(idorPropose.status, 200);
      const eeReqId = idorPropose.json.result.structuredContent.request_id;
      createdReqIds.push(eeReqId);
      assert.equal(idorPropose.json.result.structuredContent.target_emp_no, 'EMP002');
      assert.equal(idorPropose.json.result.structuredContent.requester_name, '林致远');

      const idorChecklist = await apiJson(baseUrl, '/api/hr/mcp/v1', {
        method: 'POST',
        token: activeEmpToken,
        body: {
          jsonrpc: '2.0',
          id: 99,
          method: 'tools/call',
          params: { name: 'hr_onboarding_checklist', arguments: { action: 'get', actor_id: 'EMP001' } },
        },
      });
      assert.equal(idorChecklist.json.result.structuredContent.actor_id, 'EMP002');

      // 9f. HR Director ee_jwt (EMP031 林舒): all 13 tools + verified reviewer_name in approval & audit log
      const hrDirToken = makeJwt({ sub: 'u_hrdir', preferred_username: 'hr_admin', email: 'hr_admin@xinghe-demo.local' });
      const hrDirList = await apiJson(baseUrl, '/api/hr/mcp/v1', {
        method: 'POST',
        token: hrDirToken,
        body: { jsonrpc: '2.0', id: 100, method: 'tools/list', params: {} },
      });
      assert.equal(hrDirList.json.result.tools.length, 19);

      const hrDirReview = await apiJson(baseUrl, '/api/hr/mcp/v1', {
        method: 'POST',
        token: hrDirToken,
        body: {
          jsonrpc: '2.0',
          id: 101,
          method: 'tools/call',
          params: {
            name: 'hr_review_approval',
            arguments: {
              request_id: eeReqId,
              decision: 'approve',
              review_note: 'ee_jwt 实名审批通过',
              reviewer_name: '伪造审批人',
            },
          },
        },
      });
      assert.equal(hrDirReview.status, 200);
      assert.equal(hrDirReview.json.result.structuredContent.reviewer_name, '林舒');
      const { rows: audRows } = await pool.query(
        `SELECT actor_name FROM public.hr_audit_logs WHERE target_id=$1 AND action='approval.approve.employment_cert' LIMIT 1`,
        [eeReqId],
      );
      assert.equal(audRows[0]?.actor_name, '林舒');

      // 10. Hardened Standard Printable Certificate PDF (NO query token, mandatory dual-factor verify, audit & revocation)
      const issuedCertNo = hrDirReview.json.result.structuredContent.payload_json?.cert_no;
      const issuedVerifyCode = hrDirReview.json.result.structuredContent.payload_json?.verify_code;
      assert.ok(issuedCertNo && issuedCertNo.startsWith('CERT-'), 'Approving employment_cert must issue real cert_no');
      assert.ok(issuedVerifyCode && issuedVerifyCode.startsWith('VFY-'), 'Approving employment_cert must issue real verify_code');

      // Security check 1: ?token= in URL query MUST be rejected (401)!
      const queryTokRes = await fetch(`${baseUrl}/api/hr/certificates/${issuedCertNo}/pdf?token=${encodeURIComponent(empToken)}`);
      assert.equal(queryTokRes.status, 401, 'JWT in URL query string MUST be rejected');

      // Security check 2: Authenticated Authorization header download succeeds & writes audit log
      const pdfRes = await fetch(`${baseUrl}/api/hr/certificates/${issuedCertNo}/pdf`, {
        headers: { Authorization: `Bearer ${empToken}` },
      });
      assert.equal(pdfRes.status, 200);
      assert.equal(pdfRes.headers.get('content-type'), 'application/pdf');
      const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
      assert.ok(pdfBuf.subarray(0, 5).toString() === '%PDF-', 'Downloaded certificate must be a real PDF binary');
      assert.ok(pdfBuf.length > 5000, `Expected real embedded-font PDF (>5KB), got ${pdfBuf.length} bytes`);

      const { rows: dlAud } = await pool.query(
        `SELECT action FROM public.hr_audit_logs WHERE target_id=$1 AND action='certificate.download' LIMIT 1`,
        [issuedCertNo],
      );
      assert.equal(dlAud.length, 1, 'Certificate PDF download must be audit logged');

      // Security check 3: verify WITHOUT code MUST fail (422) — zero enumeration!
      const verifyNoCode = await apiJson(baseUrl, `/api/hr/certificates/verify?cert_no=${issuedCertNo}`);
      assert.equal(verifyNoCode.status, 422, 'verify without code must be rejected to prevent enumeration');

      const verifyOk = await apiJson(baseUrl, `/api/hr/certificates/verify?cert_no=${issuedCertNo}&code=${issuedVerifyCode}`);
      assert.equal(verifyOk.status, 200);
      assert.equal(verifyOk.json.data.valid, true);
      assert.equal(verifyOk.json.data.holder_masked, '林**');

      const verifyBad = await apiJson(baseUrl, `/api/hr/certificates/verify?cert_no=${issuedCertNo}&code=WRONG-CODE`);
      assert.equal(verifyBad.json.data.valid, false);

      // Security check 4: HR revoking certificate immediately blocks both verify and PDF download (410 Gone)
      const revokeRes = await apiJson(baseUrl, `/api/hr/certificates/${issuedCertNo}/revoke`, {
        method: 'POST',
        token: adminToken,
        body: { reason: '测试作废' },
      });
      assert.equal(revokeRes.status, 200);
      const verifyAfterRevoke = await apiJson(baseUrl, `/api/hr/certificates/verify?cert_no=${issuedCertNo}&code=${issuedVerifyCode}`);
      assert.equal(verifyAfterRevoke.json.data.valid, false);
      assert.equal(verifyAfterRevoke.json.data.status, 'revoked');
      const pdfAfterRevoke = await fetch(`${baseUrl}/api/hr/certificates/${issuedCertNo}/pdf`, {
        headers: { Authorization: `Bearer ${empToken}` },
      });
      assert.equal(pdfAfterRevoke.status, 410);

      // 11. Real Recruiting Pipeline -> Resume Upload Extraction -> Interview Eval -> Offer HITL -> Auto Probation Onboarding
      const empRecruitDenied = await apiJson(baseUrl, '/api/hr/recruiting/candidates', { token: empToken });
      assert.equal(empRecruitDenied.status, 403);

      const resumeMd = '# 顾青崖\n姓名：顾青崖\n电话：13988776655\n邮箱：guqingya@example-cand.local\n城市：上海\n学历：硕士\n工作经验：5 年后端研发经验\n技术栈：Go, Node.js, PostgreSQL, Kubernetes, MCP';
      const fd = new FormData();
      fd.append('opening_id', 'job_eng_platform');
      fd.append('source', '员工内推');
      fd.append('file', new Blob([resumeMd], { type: 'text/markdown' }), '顾青崖_后端架构师简历.md');
      const candUploadRes = await fetch(`${baseUrl}/api/hr/recruiting/candidates`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: fd,
      });
      assert.equal(candUploadRes.status, 201);
      const candUploadJson = await candUploadRes.json();
      const candId = candUploadJson.data.id;
      assert.equal(candUploadJson.data.full_name, '顾青崖');
      assert.equal(candUploadJson.data.city, '上海');
      assert.ok(candUploadJson.data.skills.includes('Go') && candUploadJson.data.skills.includes('PostgreSQL'));
      assert.ok(candUploadJson.data.phone_masked.includes('****'));

      const evalRes = await apiJson(baseUrl, `/api/hr/recruiting/candidates/${candId}/evaluations`, {
        method: 'POST',
        token: adminToken,
        body: { round: '终面', score: 5, recommendation: '强烈推荐', comment: '架构能力突出，建议录用' },
      });
      assert.equal(evalRes.status, 201);
      assert.equal(evalRes.json.data.stage, 'interview');

      const offerProp = await apiJson(baseUrl, `/api/hr/recruiting/candidates/${candId}/propose-offer`, {
        method: 'POST',
        token: adminToken,
        body: { dept_code: 'ENG', job_title: '高级平台后端工程师', job_level: 'P7', base_salary: 35000, hire_date: '2026-12-25' },
      });
      assert.equal(offerProp.status, 201);
      const offerReqId = offerProp.json.data.id;
      createdReqIds.push(offerReqId);

      // Verify candidate is offer_pending and NOT yet inserted into hr_biz.employees before HR approval!
      const preHireEmp = await pool.query(`SELECT emp_no FROM hr_biz.employees WHERE full_name='顾青崖'`);
      assert.equal(preHireEmp.rows.length, 0);

      // Approve Offer HITL -> atomically creates new probationary employee + marks candidate hired!
      const offerApproved = await apiJson(baseUrl, `/api/hr/approvals/${offerReqId}/approve`, {
        method: 'POST',
        token: adminToken,
        body: { review_note: '核对编制与薪资定级无误，同意发放 Offer 并建档' },
      });
      assert.equal(offerApproved.status, 200);
      const hiredEmpNo = offerApproved.json.data.payload_json?.hired_emp_no;
      assert.ok(hiredEmpNo && hiredEmpNo.startsWith('EMP'), `Expected auto-generated emp_no, got ${hiredEmpNo}`);

      const postHireEmp = await pool.query(`SELECT emp_no, status, dept_code FROM hr_biz.employees WHERE emp_no=$1`, [hiredEmpNo]);
      assert.equal(postHireEmp.rows[0]?.status, '试用期');
      assert.equal(postHireEmp.rows[0]?.dept_code, 'ENG');

      const postCand = await pool.query(`SELECT stage, hired_emp_no FROM hr_biz.candidates WHERE id=$1`, [candId]);
      assert.equal(postCand.rows[0]?.stage, 'hired');
      assert.equal(postCand.rows[0]?.hired_emp_no, hiredEmpNo);

      // 12. External Attendance Sync/Import (DingTalk Webhook + Excel Upload) + Confidential Payroll & Zero-IDOR Payslip PDF
      const syncAttRes = await apiJson(baseUrl, '/api/hr/attendance/sync', {
        method: 'POST',
        token: adminToken,
        body: {
          source_system: 'dingtalk',
          stat_month: '2026-04',
          note: '钉钉考勤 2026-04 月结同步测试',
          records: [
            { emp_no: 'EMP002', work_days: 22, actual_days: 22, late_count: 1, leave_days: 0, absent_days: 0, overtime_hours: 12 },
            { emp_no: 'EMP001', work_days: 22, actual_days: 21, late_count: 4, leave_days: 1, absent_days: 0, overtime_hours: 4 },
            { emp_no: 'EMP_NOT_FOUND', work_days: 22, actual_days: 22 },
          ],
        },
      });
      assert.equal(syncAttRes.status, 200);
      assert.equal(syncAttRes.json.data.upserted, 2);
      assert.equal(syncAttRes.json.data.skipped, 1);

      // Real Excel (.xlsx) upload exported from external clock-in system
      const attWb = XLSX.utils.book_new();
      const attSheet = XLSX.utils.aoa_to_sheet([
        ['工号', '应出勤天数', '实出勤天数', '迟到次数', '请假天数', '旷工天数', '加班小时'],
        ['EMP002', 22, 22, 0, 0, 0, 14.5],
      ]);
      XLSX.utils.book_append_sheet(attWb, attSheet, '飞书考勤月结');
      const attBuf = XLSX.write(attWb, { type: 'buffer', bookType: 'xlsx' });
      const attFd = new FormData();
      attFd.append('source_system', 'feishu');
      attFd.append('stat_month', '2026-04');
      attFd.append('file', new Blob([attBuf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'feishu-2026-04.xlsx');
      const attImpRes = await fetch(`${baseUrl}/api/hr/attendance/import`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: attFd,
      });
      assert.equal(attImpRes.status, 200);
      const attImpJson = await attImpRes.json();
      assert.equal(attImpJson.data.upserted, 1);

      // Employee GET /api/hr/attendance is strictly self-scoped (EMP002 only)
      const empAttRes = await apiJson(baseUrl, '/api/hr/attendance', { token: empToken });
      assert.equal(empAttRes.status, 200);
      assert.ok(empAttRes.json.data.items.length >= 1);
      assert.ok(empAttRes.json.data.items.every((r) => r.emp_no === 'EMP002'));
      const aprAtt = empAttRes.json.data.items.find((r) => r.stat_month === '2026-04');
      assert.equal(Number(aprAtt.overtime_hours), 14.5);

      // HR CSV export returns UTF-8 CSV
      const csvExp = await fetch(`${baseUrl}/api/hr/attendance/export?month=2026-04`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(csvExp.status, 200);
      const csvText = await csvExp.text();
      assert.ok(csvText.includes('EMP002') && csvText.includes('14.5'));

      // Payroll: HRBP cannot view company payroll ledger (403); HR Admin generates 2026-04 draft
      const hrbpLogin = await apiJson(baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { username: 'hrbp', password: 'Hrbp@NeiGong2026!' },
      });
      const hrbpToken = hrbpLogin.json.data?.access_token || hrbpLogin.json.data?.token;
      const hrbpPayDenied = await apiJson(baseUrl, '/api/hr/payroll?month=2026-04', { token: hrbpToken });
      assert.equal(hrbpPayDenied.status, 403);

      const genPay = await apiJson(baseUrl, '/api/hr/payroll/generate', {
        method: 'POST',
        token: adminToken,
        body: { stat_month: '2026-04' },
      });
      assert.equal(genPay.status, 200);
      assert.ok(genPay.json.data.generated >= 20);

      const adminAprPay = await apiJson(baseUrl, '/api/hr/payroll?month=2026-04', { token: adminToken });
      assert.equal(adminAprPay.status, 200);
      const emp002AprSlip = adminAprPay.json.data.items.find((s) => s.emp_no === 'EMP002');
      const emp001AprSlip = adminAprPay.json.data.items.find((s) => s.emp_no === 'EMP001');
      assert.ok(emp002AprSlip && Number(emp002AprSlip.overtime_pay) > 0, 'EMP002 2026-04 slip must include overtime pay');
      assert.equal(emp002AprSlip.status, 'draft');

      // Zero-IDOR + Draft isolation: employee CANNOT see draft 2026-04 nor download draft or EMP001's slip
      const empMyBeforePub = await apiJson(baseUrl, '/api/hr/payroll/my', { token: empToken });
      assert.ok(!empMyBeforePub.json.data.items.some((s) => s.stat_month === '2026-04'));
      const draftDlBlocked = await fetch(`${baseUrl}/api/hr/payroll/${emp002AprSlip.id}/pdf`, {
        headers: { Authorization: `Bearer ${empToken}` },
      });
      assert.equal(draftDlBlocked.status, 403);
      const otherSlipBlocked = await fetch(`${baseUrl}/api/hr/payroll/${emp001AprSlip.id}/pdf`, {
        headers: { Authorization: `Bearer ${empToken}` },
      });
      assert.equal(otherSlipBlocked.status, 403);

      // Publish 2026-04 payslips -> employee sees it and downloads real confidential PDF (no ?token= allowed!)
      const pubPay = await apiJson(baseUrl, '/api/hr/payroll/publish', {
        method: 'POST',
        token: adminToken,
        body: { stat_month: '2026-04' },
      });
      assert.equal(pubPay.status, 200);
      assert.ok(pubPay.json.data.published_count >= 20);

      const empMyAfterPub = await apiJson(baseUrl, '/api/hr/payroll/my', { token: empToken });
      assert.ok(empMyAfterPub.json.data.items.some((s) => s.stat_month === '2026-04'));

      const payQueryTokRejected = await fetch(`${baseUrl}/api/hr/payroll/${emp002AprSlip.id}/pdf?token=${encodeURIComponent(empToken)}`);
      assert.equal(payQueryTokRejected.status, 401);

      const payPdfRes = await fetch(`${baseUrl}/api/hr/payroll/${emp002AprSlip.id}/pdf`, {
        headers: { Authorization: `Bearer ${empToken}` },
      });
      assert.equal(payPdfRes.status, 200);
      assert.equal(payPdfRes.headers.get('content-type'), 'application/pdf');
      const payPdfBuf = Buffer.from(await payPdfRes.arrayBuffer());
      assert.equal(payPdfBuf.subarray(0, 5).toString(), '%PDF-');
      assert.ok(payPdfBuf.length > 5000);

      // MCP ee_jwt hr_my_attendance & hr_my_payslip strictly self-scoped (EMP002)
      const mcpAtt = await apiJson(baseUrl, '/api/hr/mcp/v1', {
        method: 'POST',
        token: activeEmpToken,
        body: { jsonrpc: '2.0', id: 120, method: 'tools/call', params: { name: 'hr_my_attendance', arguments: { stat_month: '2026-04', emp_no: 'EMP001' } } },
      });
      assert.equal(mcpAtt.json.result.structuredContent.emp_no, 'EMP002');
      assert.equal(Number(mcpAtt.json.result.structuredContent.items[0].overtime_hours), 14.5);

      const mcpPay = await apiJson(baseUrl, '/api/hr/mcp/v1', {
        method: 'POST',
        token: activeEmpToken,
        body: { jsonrpc: '2.0', id: 121, method: 'tools/call', params: { name: 'hr_my_payslip', arguments: { stat_month: '2026-04' } } },
      });
      assert.equal(mcpPay.json.result.structuredContent.emp_no, 'EMP002');
      assert.equal(mcpPay.json.result.structuredContent.items.length, 1);
      assert.ok(Number(mcpPay.json.result.structuredContent.items[0].net_pay) > 0);

      // 13. Performance Review Cycle, Zero-Leakage Calibration & Atomic Publish Sync
      const newCyc = await apiJson(baseUrl, '/api/hr/performance/cycles', {
        method: 'POST',
        token: adminToken,
        body: { title: '2026-Q4 专项考核测试', period_code: '2026-Q4-TEST' },
      });
      assert.equal(newCyc.status, 201);
      const testCycleId = newCyc.json.data.id;

      // Employee submits self-evaluation
      const selfEvalRes = await apiJson(baseUrl, `/api/hr/performance/my/${testCycleId}/self-eval`, {
        method: 'PUT',
        token: empToken,
        body: { self_summary: '完成核心平台架构升级与高可用改造', self_score: 92 },
      });
      assert.equal(selfEvalRes.status, 200);

      // HR calibrates EMP002 to 'S' with manager comment BEFORE publish
      const cycRevs = await apiJson(baseUrl, `/api/hr/performance/cycles/${testCycleId}/reviews`, { token: adminToken });
      const emp002Rev = cycRevs.json.data.items.find((r) => r.emp_no === 'EMP002');
      assert.ok(emp002Rev);
      const calRes = await apiJson(baseUrl, `/api/hr/performance/reviews/${emp002Rev.id}`, {
        method: 'PUT',
        token: adminToken,
        body: { calibrated_rating: 'S', manager_comment: '核心突破表现卓越' },
      });
      assert.equal(calRes.status, 200);

      // Zero-leakage check: BEFORE cycle publish, employee MUST NOT see calibrated_rating or manager_comment!
      const myPerfBeforePub = await apiJson(baseUrl, '/api/hr/performance/my', { token: empToken });
      const emp002Before = myPerfBeforePub.json.data.items.find((r) => r.cycle_id === testCycleId);
      assert.equal(emp002Before.calibrated_rating, '');
      assert.equal(emp002Before.manager_comment, '');

      // HRBP cannot publish cycle (403); HR Admin publishes and atomically syncs roster perf_rating
      const hrbpPubDenied = await apiJson(baseUrl, `/api/hr/performance/cycles/${testCycleId}/publish`, {
        method: 'POST',
        token: hrbpToken,
        body: {},
      });
      assert.equal(hrbpPubDenied.status, 403);

      const prevEmp002Rating = (await pool.query(`SELECT perf_rating FROM hr_biz.employees WHERE emp_no='EMP002'`)).rows[0]?.perf_rating;
      const pubCyc = await apiJson(baseUrl, `/api/hr/performance/cycles/${testCycleId}/publish`, {
        method: 'POST',
        token: adminToken,
        body: {},
      });
      assert.equal(pubCyc.status, 200);
      assert.ok(pubCyc.json.data.synced_employees >= 20);

      // After publish: employee sees rating 'S' & manager_comment, AND MCP hr_my_performance & hr_perf_calibration_summary work
      const myPerfAfterPub = await apiJson(baseUrl, '/api/hr/performance/my', { token: empToken });
      const emp002After = myPerfAfterPub.json.data.items.find((r) => r.cycle_id === testCycleId);
      assert.equal(emp002After.calibrated_rating, 'S');
      assert.equal(emp002After.manager_comment, '核心突破表现卓越');

      const mcpMyPerf = await apiJson(baseUrl, '/api/hr/mcp/v1', {
        method: 'POST',
        token: activeEmpToken,
        body: { jsonrpc: '2.0', id: 122, method: 'tools/call', params: { name: 'hr_my_performance', arguments: { period_code: '2026-Q4-TEST' } } },
      });
      assert.equal(mcpMyPerf.json.result.structuredContent.items[0].calibrated_rating, 'S');

      const mcpCalSum = await apiJson(baseUrl, '/api/hr/mcp/v1', {
        method: 'POST',
        token: hrDirToken,
        body: { jsonrpc: '2.0', id: 123, method: 'tools/call', params: { name: 'hr_perf_calibration_summary', arguments: { cycle_id: testCycleId } } },
      });
      assert.equal(mcpCalSum.json.result.structuredContent.distribution.buckets.length, 5);

      // Restore EMP002 perf_rating & cleanup test cycle
      if (prevEmp002Rating) {
        await pool.query(`UPDATE hr_biz.employees SET perf_rating=$1 WHERE emp_no='EMP002'`, [prevEmp002Rating]);
      }
      await pool.query(`DELETE FROM hr_biz.perf_cycles WHERE period_code='2026-Q4-TEST'`);

      // 14. Unified Employee 360°, Evidence-Based Review Draft, Global ⌘K Search & HR → DSH-NeiGong Org/Offboard Sync
      const emp360Denied = await apiJson(baseUrl, '/api/hr/employees/EMP002/360', { token: empToken });
      assert.equal(emp360Denied.status, 403);

      const emp360 = await apiJson(baseUrl, '/api/hr/employees/EMP002/360', { token: adminToken });
      assert.equal(emp360.status, 200);
      assert.equal(emp360.json.data.employee.emp_no, 'EMP002');
      assert.ok(emp360.json.data.employee.phone_masked.includes('****'));
      assert.ok(Array.isArray(emp360.json.data.attendance) && emp360.json.data.attendance.length >= 1);
      assert.ok(Array.isArray(emp360.json.data.performance) && emp360.json.data.performance.length >= 1);

      const draftRes = await apiJson(baseUrl, '/api/hr/employees/EMP002/review-draft', {
        method: 'POST',
        token: adminToken,
        body: { purpose: 'performance' },
      });
      assert.equal(draftRes.status, 200);
      assert.ok(draftRes.json.data.evidence_points.length >= 3);
      assert.ok(draftRes.json.data.draft_text.includes('林致远'));

      const searchRes = await apiJson(baseUrl, '/api/hr/search?q=%E6%9E%97%E8%87%B4%E8%BF%9C', { token: adminToken });
      assert.equal(searchRes.status, 200);
      assert.ok(searchRes.json.data.employees.some((e) => e.emp_no === 'EMP002'));

      // HR → DSH-NeiGong Org & Offboard Sync against realistic mock DSH-NeiGong server
      const createdDepts = [];
      const createdUsers = [];
      const patchedUsers = [];
      const mockDsh = http.createServer(async (req, res) => {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const bodyTxt = Buffer.concat(chunks).toString('utf8');
        const bodyObj = bodyTxt ? JSON.parse(bodyTxt) : {};
        res.setHeader('Content-Type', 'application/json');
        if (req.method === 'POST' && req.url === '/api/auth/login') {
          res.setHeader('Set-Cookie', 'dsh_sess=mock-session; Path=/; HttpOnly');
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        if (req.method === 'GET' && req.url === '/api/org/directory') {
          res.end(JSON.stringify({ departments: [{ id: 1, name: '研发中心' }] }));
          return;
        }
        if (req.method === 'POST' && req.url === '/api/admin/org/departments') {
          const d = { id: 100 + createdDepts.length, name: bodyObj.name };
          createdDepts.push(d);
          res.writeHead(201);
          res.end(JSON.stringify(d));
          return;
        }
        if (req.method === 'GET' && req.url === '/api/admin/users') {
          res.end(JSON.stringify({
            users: [
              { id: 1, username: 'admin', display_name: 'IT Admin', department: '', disabled: false },
              { id: 2, username: 'hanxu', display_name: '韩叙', department: '研发中心', disabled: false },
              { id: 3, username: 'employee', display_name: '林致远', department: '旧部门', disabled: false },
            ],
          }));
          return;
        }
        if (req.method === 'POST' && req.url === '/api/admin/users') {
          createdUsers.push(bodyObj);
          res.writeHead(201);
          res.end(JSON.stringify({ id: 200 + createdUsers.length, ...bodyObj }));
          return;
        }
        if (req.method === 'PATCH' && req.url.startsWith('/api/admin/users/')) {
          const id = Number(req.url.split('/').pop());
          patchedUsers.push({ id, ...bodyObj });
          res.end(JSON.stringify({ id, ...bodyObj }));
          return;
        }
        res.writeHead(404);
        res.end(JSON.stringify({ error: 'not found' }));
      });
      await new Promise((r) => mockDsh.listen(0, '127.0.0.1', r));
      const mockDshUrl = `http://127.0.0.1:${mockDsh.address().port}`;
      try {
        const drySync = await apiJson(baseUrl, '/api/hr/org-sync/dsh-neigong', {
          method: 'POST',
          token: adminToken,
          body: { dsh_url: mockDshUrl, admin_username: 'admin', admin_password: 'test-password', dry_run: true },
        });
        assert.equal(drySync.status, 200);
        assert.equal(drySync.json.data.dry_run, true);
        assert.equal(drySync.json.data.users_disabled, 1); // EMP011 hanxu resigned!
        assert.equal(createdDepts.length, 0, 'Dry run must not mutate target');

        const realSync = await apiJson(baseUrl, '/api/hr/org-sync/dsh-neigong', {
          method: 'POST',
          token: adminToken,
          body: { dsh_url: mockDshUrl, admin_username: 'admin', admin_password: 'test-password', dry_run: false },
        });
        assert.equal(realSync.status, 200);
        assert.ok(createdDepts.length >= 4, 'Missing HR departments must be created in DSH-NeiGong');
        assert.ok(patchedUsers.some((p) => p.id === 2 && p.disabled === true), 'Resigned EMP011 hanxu must be auto-disabled');
        assert.ok(patchedUsers.some((p) => p.id === 3 && p.department === '研发中心'), 'Transferred employee dept must be synced');
      } finally {
        await new Promise((r) => mockDsh.close(r));
        await pool.query(`DELETE FROM public.hr_runtime_settings WHERE key='dsh_neigong_org_sync'`);
      }

      // Cleanup temporary certificate, candidate, auto-hired test employee, and 2026-04 attendance/payroll
      await pool.query(`DELETE FROM public.hr_certificates WHERE cert_no=$1`, [issuedCertNo]);
      await pool.query(`DELETE FROM hr_biz.candidates WHERE id=$1`, [candId]);
      await pool.query(`DELETE FROM hr_biz.employees WHERE emp_no=$1`, [hiredEmpNo]);
      await pool.query(`DELETE FROM hr_biz.payroll_slips WHERE stat_month='2026-04'`);
      await pool.query(`DELETE FROM hr_biz.attendance_monthly WHERE stat_month='2026-04'`);
      await pool.query(`DELETE FROM public.hr_attendance_sync_logs WHERE stat_month='2026-04'`);
    } finally {
      await jwks.close();
    }
  } finally {
    // Cleanup temporary test rows so demo DB stays spotless
    await pool.query(`DELETE FROM public.hr_runtime_settings WHERE key = 'neigong_ee_jwt'`);
    await pool.query(`DELETE FROM hr_biz.employees WHERE emp_no = 'EMP999' OR full_name = '顾青崖'`);
    await pool.query(`DELETE FROM hr_biz.candidates WHERE full_name = '顾青崖'`);
    await pool.query(`DELETE FROM hr_biz.payroll_slips WHERE stat_month = '2026-04'`);
    await pool.query(`DELETE FROM hr_biz.attendance_monthly WHERE stat_month = '2026-04'`);
    await pool.query(`DELETE FROM public.hr_attendance_sync_logs WHERE stat_month = '2026-04'`);
    await pool.query(`DELETE FROM hr_biz.perf_cycles WHERE period_code = '2026-Q4-TEST'`);
    if (createdReqIds.length) {
      await pool.query(`DELETE FROM public.hr_change_requests WHERE id = ANY($1::text[])`, [createdReqIds]);
    }
    await pool.end();
    await host.close();
  }
});
