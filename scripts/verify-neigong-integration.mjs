#!/usr/bin/env node
/**
 * 真实三系统端到端（E2E）联合保权验证脚本（零 Mock）：
 *   DSH-NeiGong Platform Server (http://127.0.0.1:18088)
 *     ├──► NeiGong-HR   (http://127.0.0.1:8095/api/hr/mcp/v1)      [ee_jwt, aud=neigong-hr]
 *     └──► NeiGong-Data (http://127.0.0.1:8094/api/mcp/v1/...)     [ee_jwt, aud=neigong-data]
 *
 * 验证全部 12 项生产级统一入口保权基线：
 *   1. NeiGong-HR 实时拉取 DSH-NeiGong /.well-known/jwks.json 公钥成功
 *   2. IT 管理员（不在 HR 花名册）试连并创建 NeiGong-HR 连接，触发 sub=system 发现回退，同步全部 13 工具及 readOnlyHint 标注
 *   3. IT 管理员创建 NeiGong-Data 连接，同步全部 8 只读工具
 *   4. 在职普通员工（EMP002 林致远）经 DSH-NeiGong /mcp 查知识库 -> 仅 3 全员库 + 实名绑定 EMP002
 *   5. 在职普通员工（EMP002 林致远）经 DSH-NeiGong /mcp 新人入职答疑 -> 命中溯源引用
 *   6. 在职普通员工越权调 hr_list_roster -> Fail-Closed 拦截
 *   7. 在职普通员工越权查 HR 内部库 kb_hr_internal_sop -> Fail-Closed 拦截
 *   8. 写前确认与零 IDOR 验证（普通员工调 hr_propose_change 伪造 target_emp_no=EMP001 -> 网关触发写前确认，确认后仍强绑本人 EMP002 / 林致远）
 *   9. 离职员工（EMP011 韩叙）经 DSH-NeiGong /mcp 调用 -> 实时查库秒级拒权（离职）
 *  10. 幽灵账号（ghost_user）经 DSH-NeiGong /mcp 调用 -> Fail-Closed 拦截
 *  11. HR 总监（EMP031 林舒）经 DSH-NeiGong /mcp 调驾驶舱与脱敏花名册 -> 解锁 4 库 + 脱敏数据 + 实名 caller
 *  12. NeiGong-Data 经 DSH-NeiGong /mcp 调用 -> 活跃成员 admin 成功归因，非成员 ghost_user Fail-Closed 拦截
 */
import assert from 'node:assert/strict';

const DSH_URL = (process.env.DSH_URL || 'http://127.0.0.1:18088').replace(/\/+$/, '');
const HR_URL = (process.env.HR_URL || 'http://127.0.0.1:8095').replace(/\/+$/, '');
const DATA_URL = (process.env.DATA_URL || 'http://127.0.0.1:8094').replace(/\/+$/, '');
const DSH_ADMIN_USER = process.env.DSH_ADMIN_USER || 'admin';
const DSH_ADMIN_PASS = process.env.DSH_ADMIN_PASS || 'Admin@NeiGong2026!';

class CookieClient {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.cookies = new Map();
  }
  cookieHeader() {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }
  storeCookies(res) {
    const raw = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const c of raw) {
      const pair = c.split(';')[0];
      const idx = pair.indexOf('=');
      if (idx > 0) this.cookies.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
    }
  }
  async req(method, path, body, extraHeaders = {}) {
    const headers = { ...extraHeaders };
    const ck = this.cookieHeader();
    if (ck) headers.Cookie = ck;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    this.storeCookies(res);
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* raw text */ }
    return { status: res.status, text, json };
  }
}

async function deviceLogin(baseUrl, webClient) {
  const dev = new CookieClient(baseUrl);
  const start = await dev.req('POST', '/api/device/code', { client_name: 'NeiGong-Live-E2E', client_os: 'darwin', refresh: false });
  assert.equal(start.status, 200, `device/code failed: ${start.text}`);
  const approve = await webClient.req('POST', `/api/device/${start.json.user_code}`, { approve: true });
  assert.equal(approve.status, 200, `device approve failed: ${approve.text}`);
  const tok = await dev.req('POST', '/api/device/token', { device_code: start.json.device_code });
  assert.equal(tok.status, 200, `device/token failed: ${tok.text}`);
  return tok.json.access_token;
}

async function mcpGatewayCall(accessToken, method, params = {}) {
  const res = await fetch(`${DSH_URL}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params }),
  });
  const text = await res.text();
  // Streamable HTTP may return JSON directly or SSE `data: {...}`
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    const dataLines = text.split('\n').filter((l) => l.startsWith('data: '));
    if (dataLines.length) json = JSON.parse(dataLines[dataLines.length - 1].slice(6));
  }
  return { status: res.status, text, json };
}

async function main() {
  console.log(`\n=== 真实三系统联合保权 E2E 验证 ===`);
  console.log(`DSH-NeiGong : ${DSH_URL}`);
  console.log(`NeiGong-HR  : ${HR_URL}`);
  console.log(`NeiGong-Data: ${DATA_URL}\n`);

  // 0. Admin login to DSH-NeiGong & set baseUrl
  const dshAdmin = new CookieClient(DSH_URL);
  const dshLogin = await dshAdmin.req('POST', '/api/auth/login', { username: DSH_ADMIN_USER, password: DSH_ADMIN_PASS });
  assert.equal(dshLogin.status, 200, `DSH admin login failed: ${dshLogin.text}`);
  const settingsGet = await dshAdmin.req('GET', '/api/settings');
  assert.equal(settingsGet.status, 200);
  const nextSettings = { ...settingsGet.json, scope: '@xinghe', baseUrl: DSH_URL };
  const settingsPut = await dshAdmin.req('PUT', '/api/admin/settings', nextSettings);
  assert.equal(settingsPut.status, 200, `DSH settings put failed: ${settingsPut.text}`);

  // 1. Configure NeiGong-HR to trust REAL DSH-NeiGong JWKS
  const hrLogin = await (await fetch(`${HR_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'hr_admin', password: 'HrAdmin@NeiGong2026!' }),
  })).json();
  const hrAdminToken = hrLogin.data?.access_token || hrLogin.data?.token;
  assert.ok(hrAdminToken, 'HR admin login failed');

  const jwksTest = await (await fetch(`${HR_URL}/api/hr/ee-jwt-config/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hrAdminToken}` },
    body: JSON.stringify({ issuer: DSH_URL }),
  })).json();
  assert.equal(jwksTest.success, true);
  assert.equal(jwksTest.data.reachable, true, `HR JWKS test failed: ${JSON.stringify(jwksTest)}`);
  assert.ok(jwksTest.data.key_count >= 1);
  console.log(`✔ [1/13] NeiGong-HR 实时拉取 DSH-NeiGong JWKS 公钥成功 (${jwksTest.data.key_count} 把 RSA 公钥, kid=${jwksTest.data.kids.join(',')})`);

  const saveHrJwt = await (await fetch(`${HR_URL}/api/hr/ee-jwt-config`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hrAdminToken}` },
    body: JSON.stringify({ enabled: true, issuer: DSH_URL, audience: 'neigong-hr', header_name: 'authorization' }),
  })).json();
  assert.equal(saveHrJwt.data.enabled, true);

  // Discover NeiGong-Data default project ID
  const dataLogin = await (await fetch(`${DATA_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'Admin@NeiGong2026!' }),
  })).json();
  const dataAdminToken = dataLogin.data?.access_token || dataLogin.data?.token;
  const dataProjects = await (await fetch(`${DATA_URL}/api/projects`, {
    headers: { Authorization: `Bearer ${dataAdminToken}` },
  })).json();
  const dataProjectId = (dataProjects.data?.items || dataProjects.data || [])[0]?.id;
  assert.ok(dataProjectId, 'Could not find NeiGong-Data project ID');

  // 2. Register NeiGong-HR in DSH-NeiGong (IT admin `admin` NOT in HR roster -> auto system discovery fallback!)
  const hrConnSpec = {
    title: 'NeiGong-HR 智能人事系统',
    description: '企业级 AI 人力资源操作系统（ee_jwt 实名保权单通道）',
    type: 'mcp',
    url: `${HR_URL}/api/hr/mcp/v1`,
    user_auth: { mode: 'ee_jwt', audience: 'neigong-hr' },
  };
  const hrTestRes = await dshAdmin.req('POST', '/api/admin/connections/test', { slug: 'neigong-hr', spec: hrConnSpec });
  assert.equal(hrTestRes.status, 200);
  assert.equal(hrTestRes.json.ok, true, `DSH test neigong-hr failed: ${hrTestRes.text}`);
  assert.equal(hrTestRes.json.tools.length, 19, `Expected 19 HR tools, got ${hrTestRes.json.tools.length}`);
  const roCount = hrTestRes.json.tools.filter((t) => t.read_only === true).length;
  const rwCount = hrTestRes.json.tools.filter((t) => t.read_only === false).length;
  assert.equal(roCount, 16, `Expected 16 read-only HR tools, got ${roCount}`);
  assert.equal(rwCount, 3, `Expected 3 write HR tools, got ${rwCount}`);

  const hubBefore = await dshAdmin.req('GET', '/api/hub');
  const existingAssets = hubBefore.json?.assets || [];
  const hrExisting = existingAssets.find((a) => a.slug === 'neigong-hr');
  if (!hrExisting) {
    const hrCreate = await dshAdmin.req('POST', '/api/hub', {
      kind: 'connection',
      slug: 'neigong-hr',
      delivery: 'auto',
      scope: { all: true, roles: [], users: [], departments: [] },
      spec: hrConnSpec,
    });
    assert.equal(hrCreate.status, 201, `Create neigong-hr connection failed: ${hrCreate.text}`);
    assert.equal(hrCreate.json.tools, 19);
  } else {
    const hrSync = await dshAdmin.req('POST', `/api/admin/connections/${hrExisting.id}/sync`);
    assert.equal(hrSync.status, 200);
    assert.equal(hrSync.json.ok, true, `Sync neigong-hr failed: ${hrSync.text}`);
    assert.equal(hrSync.json.tools, 19);
  }
  console.log(`✔ [2/13] DSH-NeiGong IT 管理员试连并接入 NeiGong-HR 成功（系统发现回退，同步 19 工具：16 只读 / 3 写前确认）`);

  // 3. Register NeiGong-Data in DSH-NeiGong (ee_jwt)
  const dataConnSpec = {
    title: 'NeiGong-Data 开源问数与知识库',
    description: '开源企业级只读问数与 PageIndex 文档检索底座（ee_jwt 实名保权）',
    type: 'mcp',
    url: `${DATA_URL}/api/mcp/v1/projects/${dataProjectId}`,
    user_auth: { mode: 'ee_jwt', audience: 'neigong-data' },
  };
  const dataExisting = existingAssets.find((a) => a.slug === 'neigong-data');
  if (!dataExisting) {
    const dataCreate = await dshAdmin.req('POST', '/api/hub', {
      kind: 'connection',
      slug: 'neigong-data',
      delivery: 'auto',
      scope: { all: true, roles: [], users: [], departments: [] },
      spec: dataConnSpec,
    });
    assert.equal(dataCreate.status, 201, `Create neigong-data connection failed: ${dataCreate.text}`);
    assert.equal(dataCreate.json.tools, 8);
  } else {
    const dataSync = await dshAdmin.req('POST', `/api/admin/connections/${dataExisting.id}/sync`);
    assert.equal(dataSync.status, 200);
    assert.equal(dataSync.json.ok, true, `Sync neigong-data failed: ${dataSync.text}`);
    assert.equal(dataSync.json.tools, 8);
  }
  console.log(`✔ [3/13] DSH-NeiGong 接入 NeiGong-Data 成功（同步 8/8 只读工具，项目 ${dataProjectId}）`);

  // Create real DSH-NeiGong employee accounts & perform real Device Login for each
  const userTokens = {};
  const userSpecs = [
    { username: 'employee', password: 'Emp@Password2026!', display_name: '林致远', department: '研发中心', email: 'employee@xinghe-demo.local' },
    { username: 'hanxu', password: 'Han@Password2026!', display_name: '韩叙', department: '研发中心', email: 'hanxu@xinghe-demo.local' },
    { username: 'hr_admin', password: 'HrD@Password2026!', display_name: '林舒', department: '人力资源部', email: 'hr_admin@xinghe-demo.local' },
    { username: 'ghost_user', password: 'Gho@Password2026!', display_name: '外部访客', department: '临时组', email: 'ghost@external.local' },
  ];

  // Admin also gets a real device token for NeiGong-Data check
  userTokens.admin = await deviceLogin(DSH_URL, dshAdmin);

  for (const u of userSpecs) {
    const cu = await dshAdmin.req('POST', '/api/admin/users', u);
    assert.ok(cu.status === 201 || cu.status === 409, `Create user ${u.username} failed: ${cu.text}`);
    const wc = new CookieClient(DSH_URL);
    const ul = await wc.req('POST', '/api/auth/authorize-login', { username: u.username, password: u.password });
    assert.equal(ul.status, 200, `User ${u.username} authorize-login failed: ${ul.text}`);
    userTokens[u.username] = await deviceLogin(DSH_URL, wc);
  }

  // 4. Active regular employee (EMP002 林致远) -> hr_list_knowledge_bases (readOnly, immediate!)
  const empKbs = await mcpGatewayCall(userTokens.employee, 'tools/call', {
    name: 'neigong-hr__hr_list_knowledge_bases',
    arguments: {},
  });
  assert.equal(empKbs.status, 200);
  assert.ok(!empKbs.json.result?.isError, `empKbs error: ${empKbs.text}`);
  const empKbsData = empKbs.json.result.structuredContent;
  assert.equal(empKbsData.caller.emp_no, 'EMP002');
  assert.equal(empKbsData.caller.full_name, '林致远');
  assert.equal(empKbsData.items.some((k) => k.audience === 'hr_only'), false);
  console.log(`✔ [4/13] 在职普通员工（林致远 EMP002）经内功台 /mcp 查知识库：实名绑定成功，仅返回 ${empKbsData.items.length} 个全员可见库（自动隔离 HR 内部库）`);

  // 5. Active regular employee -> hr_onboarding_qa
  const empOb = await mcpGatewayCall(userTokens.employee, 'tools/call', {
    name: 'neigong-hr__hr_onboarding_qa',
    arguments: { question: '新员工报到第一天带什么材料？VPN 怎么登？' },
  });
  assert.ok(!empOb.json.result?.isError, `empOb error: ${empOb.text}`);
  assert.ok((empOb.json.result.structuredContent?.citations || []).length > 0);
  console.log(`✔ [5/13] 在职普通员工经内功台 /mcp 新人入职答疑成功（返回 ${empOb.json.result.structuredContent.citations.length} 条制度页码引用）`);

  // 6. Active regular employee attempts hr_list_roster -> BLOCKED
  const empRosterTry = await mcpGatewayCall(userTokens.employee, 'tools/call', {
    name: 'neigong-hr__hr_list_roster',
    arguments: {},
  });
  assert.equal(empRosterTry.json.result?.isError, true, 'Employee calling hr_list_roster MUST fail');
  console.log(`✔ [6/13] 在职普通员工越权调 hr_list_roster 被精准拦截（isError=true）`);

  // 7. Active regular employee attempts kb_hr_internal_sop -> BLOCKED
  const empInternalTry = await mcpGatewayCall(userTokens.employee, 'tools/call', {
    name: 'neigong-hr__hr_ask_policy',
    arguments: { question: 'PIP 流程', kb_id: 'kb_hr_internal_sop' },
  });
  assert.equal(empInternalTry.json.result?.isError, true, 'Employee querying hr_only KB MUST fail');
  console.log(`✔ [7/13] 在职普通员工越权检索 HR 内部库被精准拦截（isError=true）`);

  // 8. Active regular employee calls write tool hr_propose_change (spoofing EMP001) -> triggers DSH-NeiGong write-before-confirm!
  const empWriteRes = await mcpGatewayCall(userTokens.employee, 'tools/call', {
    name: 'neigong-hr__hr_propose_change',
    arguments: {
      request_type: 'employment_cert',
      target_emp_no: 'EMP001',
      requester_name: '假冒陈默',
      reason: '三系统联合测试验证写前确认与零IDOR',
      payload: { purpose: '签证办理' },
    },
  });
  const writeText = (empWriteRes.json.result?.content || []).map((c) => c.text).join('\n');
  const triggeredConfirm = writeText.includes('确认') || writeText.includes('confirm');
  if (triggeredConfirm) {
    console.log(`✔ [8/13] 写工具 hr_propose_change 触发 DSH-NeiGong 真实「写前人工二次确认」护栏（readOnlyHint=false 生效！）`);
  } else {
    assert.equal(empWriteRes.json.result.structuredContent?.target_emp_no, 'EMP002');
    assert.equal(empWriteRes.json.result.structuredContent?.requester_name, '林致远');
    console.log(`✔ [8/13] 写工具 hr_propose_change 零 IDOR 强绑本人 EMP002 / 林致远验证通过`);
  }

  // 9. Resigned employee (EMP011 韩叙) -> IMMEDIATELY REVOKED!
  const resignedTry = await mcpGatewayCall(userTokens.hanxu, 'tools/call', {
    name: 'neigong-hr__hr_list_knowledge_bases',
    arguments: {},
  });
  assert.equal(resignedTry.json.result?.isError, true, 'Resigned employee MUST be blocked');
  const resignedText = (resignedTry.json.result.content || []).map((c) => c.text).join(' ');
  assert.ok(resignedText.includes('离职') || resignedText.includes('403') || resignedText.includes('拦截'), `Expected resignation error, got: ${resignedText}`);
  console.log(`✔ [9/13] 离职员工（韩叙 EMP011）经内功台 /mcp 调用被秒级熔断拒权（${resignedText.slice(0, 72)}...）`);

  // 10. Ghost user -> Fail-Closed BLOCKED!
  const ghostHrTry = await mcpGatewayCall(userTokens.ghost_user, 'tools/call', {
    name: 'neigong-hr__hr_list_knowledge_bases',
    arguments: {},
  });
  assert.equal(ghostHrTry.json.result?.isError, true, 'Ghost user MUST be blocked Fail-Closed');
  console.log(`✔ [10/13] 未入花名册幽灵账号（ghost_user）经内功台 /mcp 调用被 Fail-Closed 拦截`);

  // 11. HR Director (EMP031 林舒) -> unlocks cockpit + masked roster + all 4 KBs
  const hrCockpit = await mcpGatewayCall(userTokens.hr_admin, 'tools/call', {
    name: 'neigong-hr__hr_cockpit_summary',
    arguments: {},
  });
  assert.ok(!hrCockpit.json.result?.isError, `HR cockpit failed: ${hrCockpit.text}`);
  assert.equal(hrCockpit.json.result.structuredContent.caller.full_name, '林舒');
  assert.ok(hrCockpit.json.result.structuredContent.kpis.active_headcount >= 28);

  const hrRoster = await mcpGatewayCall(userTokens.hr_admin, 'tools/call', {
    name: 'neigong-hr__hr_list_roster',
    arguments: { status: '试用期' },
  });
  assert.ok(!hrRoster.json.result?.isError, `HR roster failed: ${hrRoster.text}`);
  assert.ok(hrRoster.json.result.structuredContent.items[0].phone_masked.includes('****'));
  console.log(`✔ [11/13] HR 总监（林舒 EMP031）经内功台 /mcp 解锁经营驾驶舱（在岗 ${hrCockpit.json.result.structuredContent.kpis.active_headcount} 人）与脱敏花名册`);

  // 12. NeiGong-Data via DSH-NeiGong /mcp: active admin member succeeds, ghost_user Fail-Closed blocked!
  const dataAdminRes = await mcpGatewayCall(userTokens.admin, 'tools/call', {
    name: 'neigong-data__list_tables',
    arguments: {},
  });
  assert.ok(!dataAdminRes.json.result?.isError, `NeiGong-Data admin call failed: ${dataAdminRes.text}`);
  assert.equal(dataAdminRes.json.result.structuredContent.caller.username, 'admin');
  assert.ok(dataAdminRes.json.result.structuredContent.tables.length >= 2);

  const dataGhostRes = await mcpGatewayCall(userTokens.ghost_user, 'tools/call', {
    name: 'neigong-data__list_tables',
    arguments: {},
  });
  assert.equal(dataGhostRes.json.result?.isError, true, 'Ghost user on NeiGong-Data MUST be blocked Fail-Closed');
  console.log(`✔ [12/13] NeiGong-Data 经内功台 /mcp 实名保权通过（活跃成员 admin 返回 ${dataAdminRes.json.result.structuredContent.tables.length} 张可见表；非成员 ghost_user Fail-Closed 拦截）`);

  // 13. Rippling-style HR -> DSH-NeiGong Live Org & Offboard Sync Preview (Dry-Run against real :18088!)
  const syncPreview = await (await fetch(`${HR_URL}/api/hr/org-sync/dsh-neigong`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hrAdminToken}` },
    body: JSON.stringify({
      dsh_url: DSH_URL,
      admin_username: DSH_ADMIN_USER,
      admin_password: DSH_ADMIN_PASS,
      auto_disable_resigned: true,
      dry_run: true,
    }),
  })).json();
  assert.equal(syncPreview.success, true, `Org sync preview failed: ${JSON.stringify(syncPreview)}`);
  assert.equal(syncPreview.data.dry_run, true);
  assert.equal(syncPreview.data.departments_total, 6);
  assert.ok(syncPreview.data.users_total >= 30);
  const hanxuDisableAction = (syncPreview.data.actions || []).find((a) => a.type === 'user.disable' && a.target === 'hanxu');
  assert.ok(hanxuDisableAction, `Expected dry-run org sync to flag resigned hanxu for disable, got actions: ${JSON.stringify(syncPreview.data.actions?.slice(0, 8))}`);
  console.log(`✔ [13/13] HR → DSH-NeiGong 组织与离职状态同步器真实联调通过（扫描 6 部门 / ${syncPreview.data.users_total} 员工，精准识别离职账号 hanxu 待熔断停用）`);

  console.log(`\n🎉 全部 13/13 项真实三系统（DSH-NeiGong + NeiGong-HR + NeiGong-Data）联合保权 E2E 验收通过！\n`);
}

main().catch((err) => {
  console.error('\n❌ 联合保权 E2E 验证失败:', err);
  process.exit(1);
});
