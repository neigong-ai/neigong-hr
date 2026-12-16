import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { discoverHrConnections, invokeHrTool } from '../lib/discovery.js'
import { apply } from '../index.js'

function createMockTools(toolDefs) {
  return {
    schemas: () => toolDefs.map((d) => ({ name: d.name, description: d.description || '' })),
    execute: async (name, args) => {
      const hit = toolDefs.find((d) => d.name === name)
      if (!hit) throw new Error(`unknown tool ${name}`)
      return hit.fn(args)
    },
  }
}

function createMockCtx(toolsService) {
  const routes = new Map()
  let registeredCmd = null
  return {
    routes,
    getCommand: () => registeredCmd,
    inject(deps, cb) {
      if (deps.includes('tools')) cb({ tools: toolsService })
      if (deps.includes('commands')) {
        cb({
          commands: {
            register(cmd) {
              registeredCmd = cmd
              return () => {}
            },
          },
        })
      }
      if (deps.includes('webServer')) {
        cb({
          webServer: {
            register(def) {
              routes.set(def.path, def)
              return () => routes.delete(def.path)
            },
          },
        })
      }
    },
  }
}

async function callRoute(routes, path, { method = 'GET', body } = {}) {
  const def = routes.get(path.split('?')[0])
  assert.ok(def, `Route ${path} must be registered`)
  assert.equal(def.auth, 'required', `Route ${path} must require auth`)
  const req = new EventEmitter()
  req.method = method
  req.url = path
  req.headers = body !== undefined ? { 'content-type': 'application/json' } : {}
  let statusCode = 200
  let raw = ''
  const res = {
    writeHead(st) { statusCode = st },
    end(txt) { raw = String(txt || '') },
  }
  const p = def.handler(req, res)
  if (body !== undefined) req.emit('data', JSON.stringify(body))
  req.emit('end')
  await p
  return { status: statusCode, json: JSON.parse(raw) }
}

test('discoverHrConnections distinguishes employee vs hr_admin adaptive capabilities', () => {
  const empTools = createMockTools([
    { name: 'mcp__ent__hr-employee__hr_onboarding_qa', fn: async () => ({}) },
    { name: 'mcp__ent__hr-employee__hr_ask_policy', fn: async () => ({}) },
    { name: 'mcp__ent__hr-employee__hr_list_knowledge_bases', fn: async () => ({}) },
    { name: 'mcp__ent__hr-employee__hr_propose_change', fn: async () => ({}) },
  ])
  const empConns = discoverHrConnections(empTools)
  assert.equal(empConns.length, 1)
  assert.equal(empConns[0].roleMode, 'employee')
  assert.equal(empConns[0].isHrAdmin, false)
  assert.equal(empConns[0].capabilities.cockpit, false)
  assert.equal(empConns[0].capabilities.onboardingQa, true)

  const hrTools = createMockTools([
    { name: 'mcp__ent__hr-admin__hr_cockpit_summary', fn: async () => ({}) },
    { name: 'mcp__ent__hr-admin__hr_list_roster', fn: async () => ({}) },
    { name: 'mcp__ent__hr-admin__hr_list_pending_approvals', fn: async () => ({}) },
    { name: 'mcp__ent__hr-admin__hr_ask_hybrid', fn: async () => ({}) },
    { name: 'mcp__ent__hr-admin__hr_ask_policy', fn: async () => ({}) },
  ])
  const hrConns = discoverHrConnections(hrTools)
  assert.equal(hrConns.length, 1)
  assert.equal(hrConns[0].roleMode, 'hr_admin')
  assert.equal(hrConns[0].isHrAdmin, true)
  assert.equal(hrConns[0].capabilities.cockpit, true)
  assert.equal(hrConns[0].capabilities.roster, true)
})

test('@dsh-neigong/hr-app host routes & /hr slash command enforce MCP isolation cleanly', async () => {
  const empTools = createMockTools([
    {
      name: 'mcp__ent__hr-emp__hr_list_knowledge_bases',
      fn: async () => ({
        content: [{ type: 'text', text: '3 KBs' }],
        structuredContent: {
          items: [
            { id: 'kb_hr_onboarding', name: '新人入职与答疑手册', audience: 'all_employees', doc_count: 2 },
            { id: 'kb_hr_attendance', name: '考勤休假与日常行政', audience: 'all_employees', doc_count: 1 },
          ],
        },
      }),
    },
    {
      name: 'mcp__ent__hr-emp__hr_onboarding_qa',
      fn: async (args) => ({
        content: [{ type: 'text', text: `报到需带身份证（问题：${args.question}）` }],
        structuredContent: {
          content: '报到需带身份证原件与体检报告。',
          onboarding_kb_name: '新人入职与答疑手册',
          citations: [{ index: 1, filename: '2026新员工入职指南与30天成长手册.md', page_no: 1 }],
        },
      }),
    },
    {
      name: 'mcp__ent__hr-emp__hr_my_payslip',
      fn: async () => ({
        content: [{ type: 'text', text: '2026-03 实发 ¥27787.24' }],
        structuredContent: { emp_no: 'EMP002', items: [{ stat_month: '2026-03', net_pay: 27787.24 }] },
      }),
    },
    {
      name: 'mcp__ent__hr-emp__hr_my_performance',
      fn: async () => ({
        content: [{ type: 'text', text: '2025-H2 最终等级 A' }],
        structuredContent: { emp_no: 'EMP002', items: [{ period_code: '2025-H2', calibrated_rating: 'A' }] },
      }),
    },
  ])

  const ctx = createMockCtx(empTools)
  apply(ctx)

  const st = await callRoute(ctx.routes, '/ent-hr/status')
  assert.equal(st.status, 200)
  assert.equal(st.json.roleMode, 'employee')
  assert.equal(st.json.isHrAdmin, false)

  const kbs = await callRoute(ctx.routes, '/ent-hr/kbs')
  assert.equal(kbs.status, 200)
  assert.equal(kbs.json.items.length, 2)

  const payslip = await callRoute(ctx.routes, '/ent-hr/my-payslip')
  assert.equal(payslip.status, 200)
  assert.equal(payslip.json.emp_no, 'EMP002')
  assert.equal(payslip.json.items[0].net_pay, 27787.24)

  const perf = await callRoute(ctx.routes, '/ent-hr/my-performance')
  assert.equal(perf.status, 200)
  assert.equal(perf.json.items[0].calibrated_rating, 'A')

  // Employee cannot access HR cockpit or calibration routes (403 TOOL_FORBIDDEN)
  const forbidden = await callRoute(ctx.routes, '/ent-hr/cockpit')
  assert.equal(forbidden.status, 403)
  assert.equal(forbidden.json.code, 'TOOL_FORBIDDEN')
  const calForbidden = await callRoute(ctx.routes, '/ent-hr/perf-calibration')
  assert.equal(calForbidden.status, 403)
  assert.equal(calForbidden.json.code, 'TOOL_FORBIDDEN')

  // /hr slash command routes onboarding questions to hr_onboarding_qa
  const cmd = ctx.getCommand()
  assert.equal(cmd.name, 'hr')
  const res = await cmd.handler({ rawInput: '新人:报到带什么材料？' })
  assert.equal(res.kind, 'success')
  assert.ok(res.text.includes('[nghr:'))
  assert.ok(res.text.includes('身份证'))
})
