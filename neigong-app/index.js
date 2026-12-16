/**
 * @dsh-neigong/hr-app 宿主入口（内功台原生自适应 HR 应用插件）：
 * - 零直连外部数据库、零外部 URL/凭据硬编码
 * - 自动从 DSH 宿主 ctx.tools 发现当前员工获批的 NeiGong-HR MCP 连接
 * - 自适应角色：普通员工/新人仅具备全员 MCP 能力（新人答疑、3 个全员知识库、在线办事与本人进度）；
 *   HR 管理员/HRBP 具备 HR 专属 MCP 能力时自动解锁经营驾驶舱、脱敏花名册与人工审批台
 * - 注册 /hr 斜杠命令 + tools/execute 结构化捕获 + auth: 'required' 同源 /ent-hr/* 桥接通道
 */
import { discoverHrConnections, invokeHrTool, NEIGONG_HR_TOOLS, unwrapMcpPayload } from './lib/discovery.js'

export const name = '@dsh-neigong/hr-app'

const MAX_HTTP_BODY = 64 * 1024
const MAX_ARTIFACTS = 60
const MAX_PINNED = 20
const TOOL_SUFFIX_RE = new RegExp(`^mcp__(.+?)__(${NEIGONG_HR_TOOLS.join('|')})$`)

function headerOf(req, key) {
  const v = req.headers?.[key]
  return Array.isArray(v) ? (v[0] ?? '') : (v ?? '')
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(payload))
}

function readJsonBody(req, limit = MAX_HTTP_BODY) {
  return new Promise((resolve) => {
    let raw = ''
    let overflow = false
    req.on('data', (chunk) => {
      if (overflow) return
      raw += chunk
      if (raw.length > limit) {
        overflow = true
        raw = ''
      }
    })
    req.on('end', () => {
      if (overflow) return resolve({ __invalid: '请求体过大' })
      try {
        resolve(JSON.parse(raw === '' ? '{}' : raw))
      } catch {
        resolve({ __invalid: 'JSON 格式错误' })
      }
    })
    req.on('error', () => resolve({ __invalid: '读取请求流失败' }))
  })
}

function parseQuery(urlStr) {
  try {
    return new URL(String(urlStr || '/'), 'http://localhost').searchParams
  } catch {
    return new URLSearchParams()
  }
}

function formatError(err) {
  const status = Number.isInteger(err?.status) ? err.status : 500
  const message = err instanceof Error ? err.message : String(err || '未知错误')
  return { status, payload: { ok: false, code: err?.code || 'INTERNAL_ERROR', error: message } }
}

function normalizeHrArtifact({ toolUsed, text, structured, question, connection, sessionId = '', latencyMs = 0 }) {
  const s = structured && typeof structured === 'object' ? structured : {}
  return {
    id: `hra_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    at: Date.now(),
    sessionId,
    toolUsed,
    question: String(question || ''),
    connectionId: connection?.id || '',
    connectionLabel: connection?.label || 'NeiGong-HR',
    roleMode: connection?.roleMode || 'employee',
    content: String(s.content || text || ''),
    sql: String(s.sql_query || ''),
    columns: Array.isArray(s.result?.columns) ? s.result.columns : [],
    rows: Array.isArray(s.result?.rows) ? s.result.rows.slice(0, 50) : [],
    maskedColumns: Array.isArray(s.result?.masked_columns) ? s.result.masked_columns : [],
    chart: s.chart && typeof s.chart === 'object' ? s.chart : null,
    citations: Array.isArray(s.citations) ? s.citations.slice(0, 10) : [],
    matchedKbName: String(s.matched_kb_name || s.onboarding_kb_name || ''),
    routedMode: String(s.routed_mode || toolUsed || ''),
    cockpit: toolUsed === 'hr_cockpit_summary' ? s : null,
    proposal: toolUsed === 'hr_propose_change' ? s : null,
    latencyMs,
  }
}

export function apply(ctx, config = {}) {
  let toolsService = null
  const artifactsById = new Map()
  const artifactOrder = []
  const pinnedCards = []

  const recordArtifact = (item) => {
    if (!item?.id) return null
    artifactsById.set(item.id, item)
    artifactOrder.unshift(item.id)
    while (artifactOrder.length > MAX_ARTIFACTS) {
      const oldest = artifactOrder.pop()
      artifactsById.delete(oldest)
    }
    return item
  }

  const pushPinned = (card) => {
    if (!card || typeof card !== 'object') return null
    const id = String(card.id || `pin_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`)
    const item = { ...card, id, pinnedAt: new Date().toISOString() }
    const idx = pinnedCards.findIndex((p) => p.id === id)
    if (idx >= 0) pinnedCards.splice(idx, 1)
    pinnedCards.unshift(item)
    if (pinnedCards.length > MAX_PINNED) pinnedCards.length = MAX_PINNED
    return item
  }

  // 1. 订阅 DSH 宿主工具表
  ctx.inject(['tools'], (scope) => {
    toolsService = scope.tools
    return () => {
      if (toolsService === scope.tools) toolsService = null
    }
  })

  // 2. 捕获自然对话中模型触发的 NeiGong-HR MCP 工具调用，供原生消息流 turnTail 渲染富卡片
  if (typeof ctx.on === 'function') {
    ctx.on('tools/execute', async (exec, next) => {
      const started = Date.now()
      const result = await next()
      try {
        const fullName = String(exec?.name || '')
        const match = TOOL_SUFFIX_RE.exec(fullName)
        if (match) {
          const prefix = match[1]
          const action = match[2]
          if (['hr_onboarding_qa', 'hr_ask_policy', 'hr_ask_hybrid', 'hr_ask_data', 'hr_cockpit_summary', 'hr_propose_change'].includes(action)) {
            const conns = discoverHrConnections(toolsService)
            const matchedConn = conns.find((c) => c.id === prefix) || { id: prefix, label: prefix, roleMode: 'employee' }
            const parsed = unwrapMcpPayload(result)
            if (!parsed.isError) {
              const args = exec?.args || exec?.input || {}
              const art = normalizeHrArtifact({
                toolUsed: action,
                text: parsed.text,
                structured: parsed.structured,
                question: args.question || args.reason || action,
                connection: matchedConn,
                sessionId: String(exec?.agent?.session?.id || exec?.sessionId || ''),
                latencyMs: Date.now() - started,
              })
              recordArtifact(art)
            }
          }
        }
      } catch {
        // 绝不影响主对话工具返回
      }
      return result
    })
  }

  // 3. 注册 /hr 斜杠命令（原生对话内秒级调 HR MCP）
  ctx.inject(['commands'], (scope) => {
    if (!scope.commands || typeof scope.commands.register !== 'function') return () => {}
    return scope.commands.register({
      name: 'hr',
      description: '通过企业 NeiGong-HR MCP 进行新人答疑、人事制度溯源、在线办事或 HR 组织经营分析',
      input: { hint: '[status | onboarding:问题 | doc:问题 | data:问题 | cockpit | 任意人事问题]' },
      recordInput: true,
      async handler(invocation) {
        const rawInput = String(invocation?.rawInput ?? invocation?.args ?? '').trim()
        const sessionId = String(invocation?.agent?.session?.id || invocation?.session?.id || '')
        const connections = discoverHrConnections(toolsService)

        if (!rawInput || rawInput === 'status') {
          if (!connections.length) {
            return {
              kind: 'error',
              text: '当前未检测到已授权的 NeiGong-HR MCP 连接。请联系管理员在内功台后台「企业连接」中添加独立部署的 NeiGong-HR MCP 端点并按部门授权。',
            }
          }
          const lines = connections.map((c) => {
            const modeLabel = c.isHrAdmin ? 'HR 专属管理视角（驾驶舱 / 问数 / 花名册 / 审批台 / 4 知识库）' : '全员与新人自助视角（新人答疑 / 3 全员知识库 / 在线办事）'
            return `- **${c.label}**：${modeLabel}（${c.toolCount} 个授权 MCP 工具）`
          })
          return {
            kind: 'success',
            text: `已连接 NeiGong-HR MCP 服务（点击右侧「HR 服务台」打开完整工作区，或直接输入 \`/hr 问题\`）：\n${lines.join('\n')}`,
          }
        }

        const primary = connections[0]
        if (!primary) {
          return { kind: 'error', text: '未检测到已授权的 NeiGong-HR MCP 连接。' }
        }

        const started = Date.now()
        try {
          let action = primary.isHrAdmin ? 'hr_ask_hybrid' : 'hr_ask_policy'
          let args = { question: rawInput }

          if (/^cockpit$/i.test(rawInput) || rawInput === '驾驶舱') {
            action = 'hr_cockpit_summary'
            args = {}
          } else if (/^(onboarding|新人)\s*[:：]/i.test(rawInput)) {
            action = 'hr_onboarding_qa'
            args = { question: rawInput.replace(/^(onboarding|新人)\s*[:：]\s*/i, '').trim() }
          } else if (/^(doc|制度)\s*[:：]/i.test(rawInput)) {
            action = 'hr_ask_policy'
            args = { question: rawInput.replace(/^(doc|制度)\s*[:：]\s*/i, '').trim() }
          } else if (/^(data|问数)\s*[:：]/i.test(rawInput)) {
            action = 'hr_ask_data'
            args = { question: rawInput.replace(/^(data|问数)\s*[:：]\s*/i, '').trim() }
          } else if (!primary.isHrAdmin && /新人|入职|报到|工牌|vpn|导师|mentor|发薪日/i.test(rawInput) && primary.tools.hr_onboarding_qa) {
            action = 'hr_onboarding_qa'
            args = { question: rawInput }
          }

          const res = await invokeHrTool(toolsService, primary.id, action, args)
          const art = recordArtifact(
            normalizeHrArtifact({
              toolUsed: action,
              text: res.text,
              structured: res.structured,
              question: rawInput,
              connection: res.connection,
              sessionId,
              latencyMs: Date.now() - started,
            }),
          )
          return {
            kind: 'success',
            text: `[nghr:${art.id}]\n${art.content || res.text || '查询已完成'}`,
          }
        } catch (err) {
          return { kind: 'error', text: err instanceof Error ? err.message : String(err || 'HR MCP 查询失败') }
        }
      },
    })
  })

  // 4. 注册带 auth: 'required' 鉴权围栏的同源 JSON 通道
  ctx.inject(['webServer'], (scope) => {
    const requirePostJson = async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
        return null
      }
      const ct = headerOf(req, 'content-type').split(';')[0].trim().toLowerCase()
      if (ct !== 'application/json') {
        sendJson(res, 415, { ok: false, error: '仅接受 application/json 请求' })
        return null
      }
      const body = await readJsonBody(req)
      if (body.__invalid) {
        sendJson(res, 400, { ok: false, error: body.__invalid })
        return null
      }
      return body
    }

    const handleStatus = async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
      const connections = discoverHrConnections(toolsService)
      const primary = connections[0] || null
      sendJson(res, 200, {
        ok: true,
        plugin: name,
        version: '1.0.0',
        defaultConnectionId: config.defaultConnection || primary?.id || '',
        roleMode: primary?.roleMode || 'none',
        isHrAdmin: Boolean(primary?.isHrAdmin),
        connections,
        pinnedCount: pinnedCards.length,
        pinned: pinnedCards,
      })
    }

    const handleArtifact = async (req, res) => {
      const id = String(parseQuery(req.url).get('id') || '').trim()
      if (!id) return sendJson(res, 400, { ok: false, error: '缺少 artifact id' })
      const item = artifactsById.get(id)
      if (!item) return sendJson(res, 404, { ok: false, error: '记录不存在或已过期' })
      return sendJson(res, 200, { ok: true, item })
    }

    const handleTurnArtifacts = async (req, res) => {
      const params = parseQuery(req.url)
      const sessionId = String(params.get('sessionId') || '').trim()
      const from = Number(params.get('from') || 0)
      const to = Number(params.get('to') || Date.now() + 60_000)
      const items = []
      for (const id of artifactOrder) {
        const it = artifactsById.get(id)
        if (!it) continue
        if (sessionId && it.sessionId && it.sessionId !== sessionId) continue
        if (Number.isFinite(from) && from > 0 && it.at < from - 1500) continue
        if (Number.isFinite(to) && to > 0 && it.at > to + 5000) continue
        items.push(it)
      }
      return sendJson(res, 200, { ok: true, items })
    }

    const handleAsk = async (req, res) => {
      const body = await requirePostJson(req, res)
      if (!body) return
      const question = String(body.question || '').trim()
      if (!question) return sendJson(res, 400, { ok: false, error: '请输入提问内容' })
      const mode = String(body.mode || 'policy')
      const action =
        mode === 'onboarding'
          ? 'hr_onboarding_qa'
          : mode === 'hybrid'
            ? 'hr_ask_hybrid'
            : mode === 'data'
              ? 'hr_ask_data'
              : 'hr_ask_policy'
      const args = { question }
      if (body.kbId && action === 'hr_ask_policy') args.kb_id = String(body.kbId)

      const started = Date.now()
      try {
        const out = await invokeHrTool(toolsService, body.connectionId, action, args)
        const art = recordArtifact(
          normalizeHrArtifact({
            toolUsed: action,
            text: out.text,
            structured: out.structured,
            question,
            connection: out.connection,
            latencyMs: Date.now() - started,
          }),
        )
        return sendJson(res, 200, { ok: true, item: art })
      } catch (err) {
        const { status, payload } = formatError(err)
        return sendJson(res, status, payload)
      }
    }

    const handleKbs = async (req, res) => {
      const connId = String(parseQuery(req.url).get('connectionId') || '')
      try {
        const out = await invokeHrTool(toolsService, connId, 'hr_list_knowledge_bases', {})
        return sendJson(res, 200, { ok: true, ...(out.structured || { items: [] }) })
      } catch (err) {
        const { status, payload } = formatError(err)
        return sendJson(res, status, payload)
      }
    }

    const handleOnboarding = async (req, res) => {
      if (req.method === 'GET') {
        const q = parseQuery(req.url)
        try {
          const args = { action: 'get' }
          if (q.get('actorId')) args.actor_id = q.get('actorId')
          const out = await invokeHrTool(toolsService, q.get('connectionId') || '', 'hr_onboarding_checklist', args)
          return sendJson(res, 200, { ok: true, ...(out.structured || {}) })
        } catch (err) {
          const { status, payload } = formatError(err)
          return sendJson(res, status, payload)
        }
      }
      const body = await requirePostJson(req, res)
      if (!body) return
      try {
        const args = {
          action: 'update',
          completed_keys: Array.isArray(body.completedKeys) ? body.completedKeys : [],
        }
        if (body.actorId) args.actor_id = String(body.actorId)
        const out = await invokeHrTool(toolsService, body.connectionId, 'hr_onboarding_checklist', args)
        return sendJson(res, 200, { ok: true, ...(out.structured || {}) })
      } catch (err) {
        const { status, payload } = formatError(err)
        return sendJson(res, status, payload)
      }
    }

    const handleSearch = async (req, res) => {
      const body = await requirePostJson(req, res)
      if (!body) return
      const query = String(body.query || '').trim()
      if (!query) return sendJson(res, 400, { ok: false, error: '请输入检索关键词' })
      try {
        const args = { query, top_k: Math.min(10, Math.max(1, Number(body.topK || 6))) }
        if (body.kbId) args.kb_id = String(body.kbId)
        const out = await invokeHrTool(toolsService, body.connectionId, 'hr_search_policies', args)
        return sendJson(res, 200, { ok: true, hits: out.structured?.hits || [], summary: out.text })
      } catch (err) {
        const { status, payload } = formatError(err)
        return sendJson(res, status, payload)
      }
    }

    const handleRequests = async (req, res) => {
      const q = parseQuery(req.url)
      try {
        const out = await invokeHrTool(toolsService, q.get('connectionId') || '', 'hr_list_my_requests', {
          requester_name: q.get('requesterName') || '',
          emp_no: q.get('empNo') || '',
        })
        return sendJson(res, 200, { ok: true, ...(out.structured || { items: [] }) })
      } catch (err) {
        const { status, payload } = formatError(err)
        return sendJson(res, status, payload)
      }
    }

    const handlePropose = async (req, res) => {
      const body = await requirePostJson(req, res)
      if (!body) return
      try {
        const args = {
          request_type: String(body.requestType || 'employment_cert'),
          reason: String(body.reason || '').trim(),
          payload: body.payload && typeof body.payload === 'object' ? body.payload : {},
        }
        if (body.targetEmpNo) args.target_emp_no = String(body.targetEmpNo)
        if (body.requesterName) args.requester_name = String(body.requesterName)
        const out = await invokeHrTool(toolsService, body.connectionId, 'hr_propose_change', args)
        return sendJson(res, 200, { ok: true, message: out.text, ...(out.structured || {}) })
      } catch (err) {
        const { status, payload } = formatError(err)
        return sendJson(res, status, payload)
      }
    }

    const handleCockpit = async (req, res) => {
      const connId = String(parseQuery(req.url).get('connectionId') || '')
      try {
        const out = await invokeHrTool(toolsService, connId, 'hr_cockpit_summary', {})
        return sendJson(res, 200, { ok: true, summary: out.text, ...(out.structured || {}) })
      } catch (err) {
        const { status, payload } = formatError(err)
        return sendJson(res, status, payload)
      }
    }

    const handleRoster = async (req, res) => {
      const q = parseQuery(req.url)
      try {
        const out = await invokeHrTool(toolsService, q.get('connectionId') || '', 'hr_list_roster', {
          q: q.get('q') || '',
          dept_code: q.get('deptCode') || '',
          status: q.get('status') || '',
        })
        return sendJson(res, 200, { ok: true, ...(out.structured || { items: [] }) })
      } catch (err) {
        const { status, payload } = formatError(err)
        return sendJson(res, status, payload)
      }
    }

    const handleApprovals = async (req, res) => {
      const q = parseQuery(req.url)
      try {
        const out = await invokeHrTool(toolsService, q.get('connectionId') || '', 'hr_list_pending_approvals', {
          status: q.get('status') || 'pending',
        })
        return sendJson(res, 200, { ok: true, ...(out.structured || { items: [] }) })
      } catch (err) {
        const { status, payload } = formatError(err)
        return sendJson(res, status, payload)
      }
    }

    const handleReviewApproval = async (req, res) => {
      const body = await requirePostJson(req, res)
      if (!body) return
      try {
        const args = {
          request_id: String(body.requestId || ''),
          decision: body.decision === 'reject' ? 'reject' : 'approve',
          review_note: String(body.reviewNote || ''),
        }
        if (body.reviewerName) args.reviewer_name = String(body.reviewerName)
        const out = await invokeHrTool(toolsService, body.connectionId, 'hr_review_approval', args)
        return sendJson(res, 200, { ok: true, message: out.text, record: out.structured || null })
      } catch (err) {
        const { status, payload } = formatError(err)
        return sendJson(res, status, payload)
      }
    }

    const handlePinned = async (req, res) => {
      if (req.method === 'GET') return sendJson(res, 200, { ok: true, items: pinnedCards })
      const body = await requirePostJson(req, res)
      if (!body) return
      if (body.action === 'delete' && body.id) {
        const idx = pinnedCards.findIndex((p) => p.id === body.id)
        if (idx >= 0) pinnedCards.splice(idx, 1)
        return sendJson(res, 200, { ok: true, items: pinnedCards })
      }
      const saved = pushPinned(body.card || body)
      return sendJson(res, 200, { ok: true, item: saved, items: pinnedCards })
    }

    const handleMyAttendance = async (req, res) => {
      const q = parseQuery(req.url)
      try {
        const args = {}
        if (q.get('month')) args.stat_month = q.get('month')
        const out = await invokeHrTool(toolsService, q.get('connectionId') || '', 'hr_my_attendance', args)
        return sendJson(res, 200, { ok: true, summary: out.text, ...(out.structured || { items: [] }) })
      } catch (err) {
        const { status, payload } = formatError(err)
        return sendJson(res, status, payload)
      }
    }

    const handleMyPayslip = async (req, res) => {
      const q = parseQuery(req.url)
      try {
        const args = {}
        if (q.get('month')) args.stat_month = q.get('month')
        const out = await invokeHrTool(toolsService, q.get('connectionId') || '', 'hr_my_payslip', args)
        return sendJson(res, 200, { ok: true, summary: out.text, ...(out.structured || { items: [] }) })
      } catch (err) {
        const { status, payload } = formatError(err)
        return sendJson(res, status, payload)
      }
    }

    const handleMyPerformance = async (req, res) => {
      const q = parseQuery(req.url)
      try {
        const args = {}
        if (q.get('period')) args.period_code = q.get('period')
        const out = await invokeHrTool(toolsService, q.get('connectionId') || '', 'hr_my_performance', args)
        return sendJson(res, 200, { ok: true, summary: out.text, ...(out.structured || { items: [] }) })
      } catch (err) {
        const { status, payload } = formatError(err)
        return sendJson(res, status, payload)
      }
    }

    const handlePerfCalibration = async (req, res) => {
      const q = parseQuery(req.url)
      try {
        const args = {}
        if (q.get('cycleId')) args.cycle_id = q.get('cycleId')
        const out = await invokeHrTool(toolsService, q.get('connectionId') || '', 'hr_perf_calibration_summary', args)
        return sendJson(res, 200, { ok: true, summary: out.text, ...(out.structured || {}) })
      } catch (err) {
        const { status, payload } = formatError(err)
        return sendJson(res, status, payload)
      }
    }

    const disposers = [
      scope.webServer.register({ kind: 'exact', path: '/ent-hr/status', auth: 'required', handler: handleStatus }),
      scope.webServer.register({ kind: 'exact', path: '/ent-hr/artifact', auth: 'required', handler: handleArtifact }),
      scope.webServer.register({ kind: 'exact', path: '/ent-hr/turn-artifacts', auth: 'required', handler: handleTurnArtifacts }),
      scope.webServer.register({ kind: 'exact', path: '/ent-hr/ask', auth: 'required', handler: handleAsk }),
      scope.webServer.register({ kind: 'exact', path: '/ent-hr/kbs', auth: 'required', handler: handleKbs }),
      scope.webServer.register({ kind: 'exact', path: '/ent-hr/onboarding', auth: 'required', handler: handleOnboarding }),
      scope.webServer.register({ kind: 'exact', path: '/ent-hr/search', auth: 'required', handler: handleSearch }),
      scope.webServer.register({ kind: 'exact', path: '/ent-hr/requests', auth: 'required', handler: handleRequests }),
      scope.webServer.register({ kind: 'exact', path: '/ent-hr/propose', auth: 'required', handler: handlePropose }),
      scope.webServer.register({ kind: 'exact', path: '/ent-hr/cockpit', auth: 'required', handler: handleCockpit }),
      scope.webServer.register({ kind: 'exact', path: '/ent-hr/roster', auth: 'required', handler: handleRoster }),
      scope.webServer.register({ kind: 'exact', path: '/ent-hr/approvals', auth: 'required', handler: handleApprovals }),
      scope.webServer.register({ kind: 'exact', path: '/ent-hr/approvals/review', auth: 'required', handler: handleReviewApproval }),
      scope.webServer.register({ kind: 'exact', path: '/ent-hr/my-attendance', auth: 'required', handler: handleMyAttendance }),
      scope.webServer.register({ kind: 'exact', path: '/ent-hr/my-payslip', auth: 'required', handler: handleMyPayslip }),
      scope.webServer.register({ kind: 'exact', path: '/ent-hr/my-performance', auth: 'required', handler: handleMyPerformance }),
      scope.webServer.register({ kind: 'exact', path: '/ent-hr/perf-calibration', auth: 'required', handler: handlePerfCalibration }),
      scope.webServer.register({ kind: 'exact', path: '/ent-hr/pinned', auth: 'required', handler: handlePinned }),
    ]
    return () => {
      for (const rm of disposers) {
        try { rm() } catch { /* ignore */ }
      }
    }
  })
}
