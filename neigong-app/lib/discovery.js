/**
 * @dsh-neigong/hr-app 纯标准 MCP 连接自动发现与自适应角色识别层：
 * - 从 DSH 宿主的 ctx.tools 中扫描所有已获批的 NeiGong-HR MCP 工具
 *   （支持内功台企业连接网关 mcp__ent__<slug>__<tool> 及直连 mcp__<server>__<tool>）
 * - 零硬编码 URL、零凭据落地，100% 复用内功台企业连接鉴权与审计链路
 * - 自动按获批工具集判定当前员工处于「全员/新人视角」还是「HR 专属管理视角」
 */

export const NEIGONG_HR_TOOLS = Object.freeze([
  'hr_ask_hybrid',
  'hr_ask_data',
  'hr_cockpit_summary',
  'hr_list_roster',
  'hr_list_pending_approvals',
  'hr_review_approval',
  'hr_list_candidates',
  'hr_perf_calibration_summary',
  'hr_list_knowledge_bases',
  'hr_onboarding_checklist',
  'hr_onboarding_qa',
  'hr_ask_policy',
  'hr_search_policies',
  'hr_propose_change',
  'hr_list_my_requests',
  'hr_list_my_certificates',
  'hr_my_attendance',
  'hr_my_payslip',
  'hr_my_performance',
])

const TOOL_REGEX = new RegExp(`^mcp__(.+?)__(${NEIGONG_HR_TOOLS.join('|')})$`)

function prettifySlug(slug) {
  return (
    String(slug || '')
      .replace(/[-_]+/g, ' ')
      .replace(/\b\w/g, (ch) => ch.toUpperCase())
      .trim() || 'NeiGong-HR'
  )
}

export function discoverHrConnections(toolsService) {
  if (!toolsService || typeof toolsService.schemas !== 'function') return []
  let schemas = []
  try {
    schemas = toolsService.schemas() || []
  } catch {
    return []
  }

  const groups = new Map()
  for (const schema of schemas) {
    const fullName = String(schema?.name || '')
    const match = TOOL_REGEX.exec(fullName)
    if (!match) continue
    const prefix = match[1]
    const action = match[2]
    let entry = groups.get(prefix)
    if (!entry) {
      const parts = prefix.split('__').filter(Boolean)
      const slug = parts[parts.length - 1] || prefix
      entry = {
        id: prefix,
        connectionSlug: slug,
        serverNamespace: parts.length > 1 ? parts[0] : 'mcp',
        tools: {},
        descriptions: {},
      }
      groups.set(prefix, entry)
    }
    entry.tools[action] = fullName
    if (typeof schema?.description === 'string' && schema.description) {
      entry.descriptions[action] = schema.description
    }
  }

  const connections = []
  for (const entry of groups.values()) {
    const t = entry.tools
    const hasSignature = Boolean(
      t.hr_ask_policy ||
        t.hr_onboarding_qa ||
        t.hr_ask_hybrid ||
        t.hr_cockpit_summary ||
        t.hr_propose_change,
    )
    if (!hasSignature) continue

    const isHrAdmin = Boolean(
      t.hr_cockpit_summary ||
        t.hr_list_roster ||
        t.hr_list_pending_approvals ||
        t.hr_review_approval ||
        t.hr_ask_hybrid ||
        t.hr_ask_data,
    )

    const capabilities = {
      isHrAdmin,
      roleMode: isHrAdmin ? 'hr_admin' : 'employee',
      cockpit: Boolean(t.hr_cockpit_summary),
      hybrid: Boolean(t.hr_ask_hybrid),
      data: Boolean(t.hr_ask_data),
      roster: Boolean(t.hr_list_roster),
      candidates: Boolean(t.hr_list_candidates),
      approvals: Boolean(t.hr_list_pending_approvals),
      reviewApproval: Boolean(t.hr_review_approval),
      kbs: Boolean(t.hr_list_knowledge_bases),
      onboardingChecklist: Boolean(t.hr_onboarding_checklist),
      onboardingQa: Boolean(t.hr_onboarding_qa),
      policy: Boolean(t.hr_ask_policy),
      search: Boolean(t.hr_search_policies),
      propose: Boolean(t.hr_propose_change),
      myRequests: Boolean(t.hr_list_my_requests),
      myCertificates: Boolean(t.hr_list_my_certificates),
      myAttendance: Boolean(t.hr_my_attendance),
      myPayslip: Boolean(t.hr_my_payslip),
      myPerformance: Boolean(t.hr_my_performance),
      perfCalibration: Boolean(t.hr_perf_calibration_summary),
    }

    connections.push({
      id: entry.id,
      connectionSlug: entry.connectionSlug,
      serverNamespace: entry.serverNamespace,
      label: isHrAdmin ? `HR 专属服务台 (${prettifySlug(entry.connectionSlug)})` : `员工 HR 自助 (${prettifySlug(entry.connectionSlug)})`,
      roleMode: capabilities.roleMode,
      isHrAdmin,
      toolCount: Object.keys(t).length,
      capabilities,
      tools: t,
    })
  }

  // Prefer HR Admin connection first when both are present, otherwise higher tool count
  connections.sort((a, b) => {
    if (a.isHrAdmin !== b.isHrAdmin) return a.isHrAdmin ? -1 : 1
    if (b.toolCount !== a.toolCount) return b.toolCount - a.toolCount
    return a.label.localeCompare(b.label, 'zh-CN')
  })
  return connections
}

export function unwrapMcpPayload(raw) {
  if (!raw || typeof raw !== 'object') {
    return { text: String(raw ?? ''), structured: null, isError: false }
  }
  const isError = Boolean(raw.isError || raw.error)
  const structured =
    raw.structuredContent && typeof raw.structuredContent === 'object'
      ? raw.structuredContent
      : raw.result?.structuredContent && typeof raw.result.structuredContent === 'object'
        ? raw.result.structuredContent
        : null
  let text = ''
  if (Array.isArray(raw.content)) {
    text = raw.content.map((c) => (typeof c === 'string' ? c : c?.text || '')).filter(Boolean).join('\n')
  } else if (Array.isArray(raw.result?.content)) {
    text = raw.result.content.map((c) => (typeof c === 'string' ? c : c?.text || '')).filter(Boolean).join('\n')
  } else if (typeof raw.text === 'string') {
    text = raw.text
  } else if (typeof raw.error?.message === 'string') {
    text = raw.error.message
  }
  return { text, structured, isError }
}

export async function invokeHrTool(toolsService, connectionId, action, args = {}) {
  const connections = discoverHrConnections(toolsService)
  if (!connections.length) {
    throw Object.assign(
      new Error('当前未检测到已授权的 NeiGong-HR MCP 连接，请管理员在内功台「企业连接」中添加并授权。'),
      { code: 'NO_HR_CONNECTION', status: 503 },
    )
  }
  const conn =
    (connectionId && connections.find((c) => c.id === connectionId || c.connectionSlug === connectionId)) ||
    connections.find((c) => Boolean(c.tools[action])) ||
    connections[0]

  const fullToolName = conn.tools[action]
  if (!fullToolName) {
    throw Object.assign(
      new Error(`当前授权角色无权调用 ${action}（已按权限边界自动隔离）`),
      { code: 'TOOL_FORBIDDEN', status: 403 },
    )
  }

  let raw
  if (typeof toolsService.execute === 'function') {
    raw = await toolsService.execute(fullToolName, args)
  } else if (typeof toolsService.call === 'function') {
    raw = await toolsService.call(fullToolName, args)
  } else if (typeof toolsService.invoke === 'function') {
    raw = await toolsService.invoke(fullToolName, args)
  } else {
    throw Object.assign(new Error('当前 DSH 宿主 tools 服务不支持调用接口'), { code: 'HOST_UNSUPPORTED', status: 500 })
  }

  const parsed = unwrapMcpPayload(raw)
  if (parsed.isError) {
    throw Object.assign(new Error(parsed.text || `调用 ${action} 失败`), { code: 'MCP_TOOL_ERROR', status: 400 })
  }
  return { connection: conn, raw, ...parsed }
}
