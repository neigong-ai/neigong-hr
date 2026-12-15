/**
 * Hybrid Decoupled Bridge to an optional remote NeiGong-Data instance via Streamable HTTP MCP.
 *
 * Modes:
 * - "embedded" (default): Runs standalone using the bundled neigong-data core engine directly.
 * - "remote": Delegates structured SQL / Policy RAG queries to a separately deployed NeiGong-Data
 *             instance over JSON-RPC 2.0 Streamable HTTP MCP (POST /api/mcp/v1/projects/:projectId).
 */

export async function loadRemoteBridgeConfig(pool) {
  const envUrl = String(process.env.NEIGONG_DATA_URL || '').trim();
  const envProjectId = String(process.env.NEIGONG_DATA_PROJECT_ID || '').trim();
  const envApiKey = String(process.env.NEIGONG_DATA_API_KEY || '').trim();

  let dbCfg = {};
  if (pool) {
    try {
      const { rows } = await pool.query(
        `SELECT value_json FROM public.hr_runtime_settings WHERE key = 'neigong_data_bridge' LIMIT 1`,
      );
      if (rows[0]?.value_json) dbCfg = rows[0].value_json;
    } catch {
      // ignore if table not ready
    }
  }

  const mode = dbCfg.mode || (envUrl && envApiKey ? 'remote' : 'embedded');
  const url = String(dbCfg.url || envUrl || '').replace(/\/+$/, '');
  const projectId = String(dbCfg.project_id || envProjectId || '');
  const apiKey = String(dbCfg.api_key || envApiKey || '');

  return {
    mode: mode === 'remote' && url && projectId && apiKey ? 'remote' : 'embedded',
    configured_mode: mode,
    url,
    project_id: projectId,
    api_key: apiKey,
    has_api_key: Boolean(apiKey),
  };
}

export async function saveRemoteBridgeConfig(pool, { mode, url, project_id, api_key }) {
  const existing = await loadRemoteBridgeConfig(pool);
  const next = {
    mode: mode === 'remote' ? 'remote' : 'embedded',
    url: String(url ?? existing.url ?? '').trim().replace(/\/+$/, ''),
    project_id: String(project_id ?? existing.project_id ?? '').trim(),
    api_key: api_key === undefined || api_key === '' ? existing.api_key : String(api_key).trim(),
  };
  await pool.query(
    `INSERT INTO public.hr_runtime_settings(key, value_json, updated_at)
     VALUES ('neigong_data_bridge', $1::jsonb, now())
     ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_at = now()`,
    [JSON.stringify(next)],
  );
  return loadRemoteBridgeConfig(pool);
}

export async function callRemoteMcp(config, method, params = {}) {
  const endpoint = `${config.url}/api/mcp/v1/projects/${encodeURIComponent(config.project_id)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${config.api_key}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method,
        params,
      }),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error?.message || data?.message || `Remote MCP HTTP ${res.status}`);
    }
    if (data.error) {
      throw new Error(data.error.message || `Remote MCP error ${data.error.code}`);
    }
    return data.result;
  } finally {
    clearTimeout(timer);
  }
}

export async function testRemoteBridge(config) {
  if (!config.url || !config.project_id || !config.api_key) {
    return { reachable: false, error: '请填写完整的远端 NeiGong-Data 地址、项目 ID 与 MCP Bearer Token' };
  }
  const started = Date.now();
  try {
    const init = await callRemoteMcp(config, 'initialize', {
      protocolVersion: '2025-03-26',
      clientInfo: { name: 'neigong-hr', version: '1.0.0' },
    });
    const toolsRes = await callRemoteMcp(config, 'tools/list', {});
    return {
      reachable: true,
      latency_ms: Date.now() - started,
      server_info: init?.serverInfo || null,
      tools: (toolsRes?.tools || []).map((t) => t.name),
    };
  } catch (err) {
    return {
      reachable: false,
      latency_ms: Date.now() - started,
      error: err.message,
    };
  }
}
