/**
 * HR → DSH-NeiGong 组织架构与在职状态单向权威同步器（Rippling 风格 HR-IT 联动）：
 * - 以 NeiGong-HR 花名册（hr_biz.departments + hr_biz.employees）为权威源
 * - 支持 dry_run 变更预览与真实同步：
 *   1. 自动补齐 DSH-NeiGong 缺失的部门节点（POST /api/admin/org/departments）
 *   2. 自动为新入职在岗员工开通 DSH-NeiGong 账号并归属部门（POST /api/admin/users）
 *   3. 自动同步转岗/姓名变更（PATCH /api/admin/users/{id}）
 *   4. 离职员工自动停用 DSH-NeiGong 账号（disabled: true），杜绝离职权限残留
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const SETTING_KEY = 'dsh_neigong_org_sync';
const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/;

function secretKeyBuf() {
  return createHash('sha256').update(String(process.env.NEIGONG_SECRET_KEY || 'neigong-hr-local-secret-v1')).digest();
}

function encryptSecret(plain) {
  if (!plain) return '';
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', secretKeyBuf(), iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

function decryptSecret(raw) {
  if (!raw) return '';
  if (!String(raw).startsWith('enc:v1:')) return String(raw);
  try {
    const [, , ivB64, tagB64, dataB64] = String(raw).split(':');
    const decipher = createDecipheriv('aes-256-gcm', secretKeyBuf(), Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

class SimpleCookieClient {
  constructor(baseUrl) {
    this.baseUrl = String(baseUrl || '').replace(/\/+$/, '');
    this.cookies = new Map();
  }

  cookieHeader() {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  captureCookies(res) {
    const raw = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const c of raw) {
      const first = String(c).split(';')[0];
      const idx = first.indexOf('=');
      if (idx > 0) this.cookies.set(first.slice(0, idx).trim(), first.slice(idx + 1).trim());
    }
  }

  async req(method, path, body) {
    const headers = {};
    const cookie = this.cookieHeader();
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(12000),
    });
    this.captureCookies(res);
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, text, json };
  }
}

export async function loadOrgSyncConfig(pool, { includeSecret = false } = {}) {
  const { rows } = await pool.query(`SELECT value_json FROM public.hr_runtime_settings WHERE key=$1 LIMIT 1`, [SETTING_KEY]);
  const raw = rows[0]?.value_json || {};
  const decryptedPwd = raw.admin_password_enc ? decryptSecret(raw.admin_password_enc) : '';
  return {
    dsh_url: String(raw.dsh_url || process.env.NEIGONG_EE_ISSUER || 'http://127.0.0.1:18088').trim(),
    admin_username: String(raw.admin_username || 'admin').trim(),
    has_password: Boolean(decryptedPwd),
    ...(includeSecret ? { admin_password: decryptedPwd } : {}),
    auto_disable_resigned: raw.auto_disable_resigned !== false,
    auto_sync_on_approval: raw.auto_sync_on_approval !== false,
    default_init_password: String(raw.default_init_password || 'Xinghe@NeiGong2026!').trim(),
    last_sync_summary: raw.last_sync_summary || null,
  };
}

export async function saveOrgSyncConfig(pool, patch) {
  const current = await loadOrgSyncConfig(pool, { includeSecret: true });
  const nextPwd =
    patch.admin_password !== undefined && String(patch.admin_password).trim() !== ''
      ? String(patch.admin_password)
      : current.admin_password || '';
  const stored = {
    dsh_url: String(patch.dsh_url ?? current.dsh_url ?? '').trim().replace(/\/+$/, ''),
    admin_username: String(patch.admin_username ?? current.admin_username ?? 'admin').trim(),
    admin_password_enc: nextPwd ? encryptSecret(nextPwd) : '',
    auto_disable_resigned:
      typeof patch.auto_disable_resigned === 'boolean' ? patch.auto_disable_resigned : current.auto_disable_resigned,
    auto_sync_on_approval:
      typeof patch.auto_sync_on_approval === 'boolean' ? patch.auto_sync_on_approval : current.auto_sync_on_approval,
    default_init_password: String(patch.default_init_password ?? current.default_init_password ?? 'Xinghe@NeiGong2026!').trim(),
    last_sync_summary: patch.last_sync_summary !== undefined ? patch.last_sync_summary : current.last_sync_summary,
  };
  await pool.query(
    `INSERT INTO public.hr_runtime_settings (key, value_json, updated_at)
     VALUES ($1, $2::jsonb, now())
     ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_at = now()`,
    [SETTING_KEY, JSON.stringify(stored)],
  );
  return loadOrgSyncConfig(pool, { includeSecret: false });
}

function normalizeCandidateUsername(emp) {
  const raw = String(emp.username || '').trim().toLowerCase();
  if (raw && USERNAME_RE.test(raw)) return raw;
  const emailPrefix = String(emp.email || '').split('@')[0]?.trim().toLowerCase() || '';
  if (emailPrefix && USERNAME_RE.test(emailPrefix)) return emailPrefix;
  const empCode = String(emp.emp_no || '').trim().toLowerCase();
  if (empCode && USERNAME_RE.test(empCode)) return empCode;
  return '';
}

export async function syncOrgToDshNeiGong({ pool, config, dryRun = false }) {
  const dshUrl = String(config.dsh_url || '').trim().replace(/\/+$/, '');
  const adminUsername = String(config.admin_username || 'admin').trim();
  const adminPassword = String(config.admin_password || '');
  const autoDisableResigned = config.auto_disable_resigned !== false;
  const initPassword = String(config.default_init_password || 'Xinghe@NeiGong2026!').trim();

  if (!dshUrl) throw Object.assign(new Error('请先配置内功台服务端地址（dsh_url）'), { status: 422 });
  if (!adminUsername || !adminPassword) {
    throw Object.assign(new Error('请配置内功台管理员账号与密码以执行组织同步'), { status: 422 });
  }

  const client = new SimpleCookieClient(dshUrl);
  const loginRes = await client.req('POST', '/api/auth/login', {
    username: adminUsername,
    password: adminPassword,
  });
  if (loginRes.status !== 200) {
    throw Object.assign(new Error(`内功台管理员登录失败（HTTP ${loginRes.status}）：${loginRes.json?.error || loginRes.text}`), {
      status: 502,
    });
  }

  const [dirRes, usersRes, hrDeptsRes, hrEmpsRes] = await Promise.all([
    client.req('GET', '/api/org/directory'),
    client.req('GET', '/api/admin/users'),
    pool.query(`SELECT dept_code, dept_name, leader_name FROM hr_biz.departments ORDER BY dept_code`),
    pool.query(
      `SELECT e.emp_no, e.full_name, e.username, e.email, e.status, e.dept_code, d.dept_name
       FROM hr_biz.employees e
       LEFT JOIN hr_biz.departments d ON d.dept_code = e.dept_code
       ORDER BY e.emp_no`,
    ),
  ]);

  if (dirRes.status !== 200 || usersRes.status !== 200) {
    throw Object.assign(
      new Error(`读取内功台现有组织/用户列表失败（directory=${dirRes.status}, users=${usersRes.status}）`),
      { status: 502 },
    );
  }

  const remoteDepts = Array.isArray(dirRes.json?.departments) ? dirRes.json.departments : [];
  const deptByName = new Map(remoteDepts.map((d) => [String(d.name || '').trim(), d]));
  const remoteUsers = Array.isArray(usersRes.json?.users) ? usersRes.json.users : [];
  const userByUsername = new Map(remoteUsers.map((u) => [String(u.username || '').toLowerCase(), u]));

  const summary = {
    dry_run: Boolean(dryRun),
    dsh_url: dshUrl,
    departments_total: hrDeptsRes.rows.length,
    departments_created: 0,
    users_total: hrEmpsRes.rows.length,
    users_created: 0,
    users_updated: 0,
    users_disabled: 0,
    skipped: 0,
    errors: [],
    actions: [],
    synced_at: new Date().toISOString(),
  };

  // 1. Sync Departments
  for (const d of hrDeptsRes.rows) {
    const name = String(d.dept_name || '').trim();
    if (!name || deptByName.has(name)) continue;
    summary.actions.push({ type: 'department.create', target: name, detail: `创建部门「${name}」` });
    if (!dryRun) {
      const cr = await client.req('POST', '/api/admin/org/departments', { name, parent_id: null });
      if (cr.status === 201 || cr.status === 200) {
        deptByName.set(name, cr.json);
        summary.departments_created += 1;
      } else {
        summary.errors.push(`创建部门「${name}」失败: ${cr.json?.error || cr.text}`);
      }
    } else {
      summary.departments_created += 1;
    }
  }

  // 2. Sync Employees (Provision active, update dept/name, auto-disable resigned)
  for (const emp of hrEmpsRes.rows) {
    const uname = normalizeCandidateUsername(emp);
    if (!uname || uname === adminUsername.toLowerCase()) {
      summary.skipped += 1;
      continue;
    }
    const existing = userByUsername.get(uname);
    const isResigned = emp.status === '离职';
    const deptName = String(emp.dept_name || '').trim();
    const deptObj = deptByName.get(deptName) || null;

    if (isResigned) {
      if (existing && !existing.disabled && autoDisableResigned) {
        summary.actions.push({
          type: 'user.disable',
          target: uname,
          detail: `离职熔断停用账号 ${uname}（${emp.full_name} · ${emp.emp_no}）`,
        });
        if (!dryRun) {
          const upd = await client.req('PATCH', `/api/admin/users/${existing.id}`, { disabled: true });
          if (upd.status === 200) summary.users_disabled += 1;
          else summary.errors.push(`停用离职账号 ${uname} 失败: ${upd.json?.error || upd.text}`);
        } else {
          summary.users_disabled += 1;
        }
      } else {
        summary.skipped += 1;
      }
      continue;
    }

    if (!existing) {
      summary.actions.push({
        type: 'user.create',
        target: uname,
        detail: `开通内功台账号 ${uname}（${emp.full_name} · ${deptName || '未分配部门'}）`,
      });
      if (!dryRun) {
        const cr = await client.req('POST', '/api/admin/users', {
          username: uname,
          password: initPassword,
          display_name: emp.full_name,
          department: deptName,
          ...(deptObj?.id ? { department_id: deptObj.id } : {}),
          email: emp.email || '',
        });
        if (cr.status === 201 || cr.status === 200) {
          summary.users_created += 1;
        } else {
          summary.errors.push(`创建账号 ${uname} 失败: ${cr.json?.error || cr.text}`);
        }
      } else {
        summary.users_created += 1;
      }
      continue;
    }

    // Existing active user: sync changed display_name, department, or re-enable
    const patch = {};
    if (emp.full_name && existing.display_name !== emp.full_name) patch.display_name = emp.full_name;
    if (deptName && existing.department !== deptName) patch.department = deptName;
    if (existing.disabled) patch.disabled = false;

    if (Object.keys(patch).length > 0) {
      summary.actions.push({
        type: 'user.update',
        target: uname,
        detail: `同步变更 ${uname}：${JSON.stringify(patch)}`,
      });
      if (!dryRun) {
        const upd = await client.req('PATCH', `/api/admin/users/${existing.id}`, patch);
        if (upd.status === 200) summary.users_updated += 1;
        else summary.errors.push(`更新账号 ${uname} 失败: ${upd.json?.error || upd.text}`);
      } else {
        summary.users_updated += 1;
      }
    } else {
      summary.skipped += 1;
    }
  }

  return summary;
}
