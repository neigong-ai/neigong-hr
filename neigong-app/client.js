/**
 * @dsh-neigong/hr-app 浏览器端原生 UI（内功台深度融合自适应版）：
 * - 纯标准 MCP 协议驱动、零硬编码 URL/凭据
 * - 自动按获批 MCP 能力分身：
 *     · 全员 / 新人视角：新人入职答疑（6 步通关清单 + 8 大高频 FAQ + 专属手册溯源）、多知识库制度问答（3 全员库）、在线办事与本人进度
 *     · HR 专属视角：在以上基础上自动解锁经营驾驶舱（KPI + SVG 编制图 + 预警）、脱敏花名册、写前人工审批台（含 4 知识库含 HR 内部指引）
 * - 100% 跟随内功台 body[data-ds-dark-theme] 亮/暗双主题与 Hairline 设计规范
 */
window.__ModuleLoader__.load({
  id: '@dsh-neigong/hr-app',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    const STUDIO_TAB_ID = '@dsh-neigong/hr-app/studio'
    const STUDIO_KIND = 'ent-hr-studio'

    const API = {
      status: '/ent-hr/status',
      artifact: '/ent-hr/artifact',
      turnArtifacts: '/ent-hr/turn-artifacts',
      ask: '/ent-hr/ask',
      kbs: '/ent-hr/kbs',
      onboarding: '/ent-hr/onboarding',
      search: '/ent-hr/search',
      requests: '/ent-hr/requests',
      propose: '/ent-hr/propose',
      cockpit: '/ent-hr/cockpit',
      roster: '/ent-hr/roster',
      approvals: '/ent-hr/approvals',
      reviewApproval: '/ent-hr/approvals/review',
      myAttendance: '/ent-hr/my-attendance',
      myPayslip: '/ent-hr/my-payslip',
      myPerformance: '/ent-hr/my-performance',
      perfCalibration: '/ent-hr/perf-calibration',
      pinned: '/ent-hr/pinned',
    }

    const shared = (globalThis[Symbol.for('dsh-neigong.hr-app.v1')] ??= {
      status: null,
      statusPromise: null,
      activeTab: '',
      pinned: [],
      listeners: new Set(),
    })

    const notify = () => {
      for (const fn of [...shared.listeners]) {
        try { fn() } catch { /* ignore */ }
      }
    }

    const CSS = [
      ':root{',
      '--nh-canvas:#f7f7f8;--nh-surface:#ffffff;--nh-surface-soft:#f3f4f6;--nh-surface-hover:#f9fafb;',
      '--nh-ink:#0f172a;--nh-ink-2:#334155;--nh-muted:#64748b;--nh-faint:#94a3b8;',
      '--nh-edge:rgba(15,23,42,0.09);--nh-edge-strong:rgba(15,23,42,0.16);',
      '--nh-accent:#059669;--nh-accent-soft:rgba(5,150,105,0.10);--nh-accent-border:rgba(5,150,105,0.28);',
      '--nh-indigo:#4f46e5;--nh-indigo-soft:rgba(79,70,229,0.10);',
      '--nh-amber:#d97706;--nh-amber-soft:rgba(217,119,6,0.12);',
      '--nh-rose:#dc2626;--nh-rose-soft:rgba(220,38,38,0.10);',
      '--nh-ease:cubic-bezier(0.2,0.8,0.2,1)}',

      'body[data-ds-dark-theme]{',
      '--nh-canvas:#1b1c1e;--nh-surface:#242528;--nh-surface-soft:#1f2023;--nh-surface-hover:#2b2d31;',
      '--nh-ink:#f1f5f9;--nh-ink-2:#cbd5e1;--nh-muted:#94a3b8;--nh-faint:#64748b;',
      '--nh-edge:rgba(255,255,255,0.09);--nh-edge-strong:rgba(255,255,255,0.17);',
      '--nh-accent:#34d399;--nh-accent-soft:rgba(52,211,153,0.14);--nh-accent-border:rgba(52,211,153,0.34);',
      '--nh-indigo:#818cf8;--nh-indigo-soft:rgba(129,140,248,0.15);',
      '--nh-amber:#fbbf24;--nh-amber-soft:rgba(251,191,36,0.15);',
      '--nh-rose:#fb7185;--nh-rose-soft:rgba(251,113,133,0.15)}',

      '.nh-root{font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",sans-serif;color:var(--nh-ink);font-size:13px;line-height:1.55}',
      '.nh-num{font-variant-numeric:tabular-nums}',

      // Composer / Header / Hero Pills
      '.nh-chip-btn{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border-radius:999px;border:1px solid var(--nh-edge);background:transparent;color:var(--nh-muted);font-size:12px;font-weight:550;cursor:pointer;transition:all .15s var(--nh-ease);white-space:nowrap}',
      '.nh-chip-btn:hover,.nh-chip-btn[data-connected="true"]{border-color:var(--nh-accent-border);color:var(--nh-ink);background:var(--nh-accent-soft)}',
      '.nh-dot{width:6.5px;height:6.5px;border-radius:999px;flex-shrink:0}',
      '.nh-dot-ok{background:var(--nh-accent);box-shadow:0 0 0 2.5px var(--nh-accent-soft)}',
      '.nh-dot-off{background:var(--nh-amber)}',

      '.nh-hero-strip{display:flex;align-items:center;gap:7px;flex-wrap:wrap;justify-content:center;max-width:760px;margin:6px auto 0}',
      '.nh-hero-pill{display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:999px;border:1px solid var(--nh-edge);background:var(--nh-surface);color:var(--nh-ink-2);font-size:12px;font-weight:500;cursor:pointer;transition:all .15s var(--nh-ease)}',
      '.nh-hero-pill:hover{border-color:var(--nh-accent-border);color:var(--nh-ink);background:var(--nh-accent-soft)}',

      // Right Sidebar Studio Shell
      '.nh-pane{display:flex;flex-direction:column;height:100%;background:var(--nh-canvas);overflow:hidden}',
      '.nh-pane-head{padding:12px 14px 10px;border-bottom:1px solid var(--nh-edge);background:var(--nh-surface)}',
      '.nh-head-row{display:flex;align-items:center;justify-content:space-between;gap:8px}',
      '.nh-title{font-size:14px;font-weight:700;color:var(--nh-ink);display:flex;align-items:center;gap:7px}',
      '.nh-badge{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;border:1px solid var(--nh-edge);background:var(--nh-surface-soft);color:var(--nh-ink-2);white-space:nowrap}',
      '.nh-badge.emerald{background:var(--nh-accent-soft);color:var(--nh-accent);border-color:var(--nh-accent-border)}',
      '.nh-badge.indigo{background:var(--nh-indigo-soft);color:var(--nh-indigo);border-color:transparent}',
      '.nh-badge.amber{background:var(--nh-amber-soft);color:var(--nh-amber);border-color:transparent}',
      '.nh-badge.rose{background:var(--nh-rose-soft);color:var(--nh-rose);border-color:transparent}',

      '.nh-tabs{display:flex;gap:4px;margin-top:10px;overflow-x:auto;padding-bottom:2px}',
      '.nh-tab{border:1px solid transparent;background:transparent;color:var(--nh-muted);padding:5px 10px;border-radius:8px;font-size:12px;font-weight:550;cursor:pointer;white-space:nowrap;transition:all .14s var(--nh-ease)}',
      '.nh-tab:hover{background:var(--nh-surface-soft);color:var(--nh-ink)}',
      '.nh-tab.active{background:var(--nh-ink);color:var(--nh-surface);font-weight:600}',
      'body[data-ds-dark-theme] .nh-tab.active{background:var(--nh-accent);color:#042f2e}',

      '.nh-scroll{flex:1;overflow-y:auto;padding:12px 14px 24px;display:flex;flex-direction:column;gap:12px}',
      '.nh-card{background:var(--nh-surface);border:1px solid var(--nh-edge);border-radius:11px;padding:12px 13px}',
      '.nh-card-title{font-size:13px;font-weight:650;color:var(--nh-ink);margin:0 0 4px;display:flex;align-items:center;justify-content:space-between;gap:8px}',
      '.nh-card-sub{font-size:11.5px;color:var(--nh-muted);margin:0 0 10px}',

      '.nh-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;padding:6px 11px;border-radius:8px;border:1px solid var(--nh-edge-strong);background:var(--nh-surface);color:var(--nh-ink);font-size:12px;font-weight:550;cursor:pointer;transition:all .14s var(--nh-ease);white-space:nowrap;flex-shrink:0}',
      '.nh-btn:hover{background:var(--nh-surface-hover);border-color:var(--nh-accent-border)}',
      '.nh-btn.primary{background:var(--nh-ink);color:var(--nh-surface);border-color:var(--nh-ink)}',
      'body[data-ds-dark-theme] .nh-btn.primary{background:var(--nh-accent);color:#042f2e;border-color:var(--nh-accent)}',
      '.nh-btn.emerald{background:var(--nh-accent);color:#ffffff;border-color:var(--nh-accent)}',
      '.nh-btn.danger{color:var(--nh-rose);border-color:var(--nh-rose-soft)}',
      '.nh-btn.sm{padding:4px 8px;font-size:11.5px;border-radius:7px}',
      '.nh-btn:disabled{opacity:0.5;cursor:not-allowed}',

      '.nh-input,.nh-select,.nh-textarea{width:100%;box-sizing:border-box;padding:7px 10px;border-radius:8px;border:1px solid var(--nh-edge-strong);background:var(--nh-surface);color:var(--nh-ink);font-size:12.5px;outline:none;font-family:inherit}',
      '.nh-input:focus,.nh-select:focus,.nh-textarea:focus{border-color:var(--nh-accent)}',

      // Onboarding Checklist & FAQ
      '.nh-progress{height:5px;border-radius:999px;background:var(--nh-surface-soft);overflow:hidden;margin:6px 0 10px}',
      '.nh-progress-fill{height:100%;background:var(--nh-accent);transition:width .25s ease}',
      '.nh-check-row{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;padding:9px 0;border-top:1px solid var(--nh-edge)}',
      '.nh-check-row:first-of-type{border-top:none;padding-top:2px}',
      '.nh-check-left{display:flex;align-items:flex-start;gap:8px;cursor:pointer;flex:1;min-width:0}',
      '.nh-check-left input{margin-top:3px;accent-color:var(--nh-accent);cursor:pointer}',
      '.nh-done{text-decoration:line-through;color:var(--nh-muted)}',

      '.nh-faq-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:8px}',
      '.nh-faq-btn{text-align:left;padding:9px 10px;border-radius:9px;border:1px solid var(--nh-edge);background:var(--nh-surface-soft);color:var(--nh-ink);cursor:pointer;display:flex;flex-direction:column;gap:4px;transition:all .14s var(--nh-ease)}',
      '.nh-faq-btn:hover{border-color:var(--nh-accent-border);background:var(--nh-surface)}',
      '.nh-faq-btn strong{font-size:12px;line-height:1.35}',
      '.nh-faq-btn span.q{font-size:11px;color:var(--nh-muted);line-height:1.4;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}',

      // KPIs & SVG Chart & List
      '.nh-kpi-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:8px}',
      '.nh-kpi{padding:10px 12px;border-radius:10px;border:1px solid var(--nh-edge);background:var(--nh-surface-soft)}',
      '.nh-kpi-label{font-size:11px;color:var(--nh-muted)}',
      '.nh-kpi-val{font-size:20px;font-weight:750;color:var(--nh-ink);margin-top:3px}',
      '.nh-kpi-sub{font-size:11px;color:var(--nh-muted);margin-top:2px}',

      '.nh-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 0;border-top:1px solid var(--nh-edge)}',
      '.nh-row:first-of-type{border-top:none;padding-top:2px}',

      '.nh-kb-pills{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px}',
      '.nh-kb-pill{padding:4px 9px;border-radius:999px;border:1px solid var(--nh-edge);background:var(--nh-surface-soft);color:var(--nh-ink-2);font-size:11.5px;cursor:pointer}',
      '.nh-kb-pill.active{background:var(--nh-ink);color:var(--nh-surface);border-color:var(--nh-ink)}',
      'body[data-ds-dark-theme] .nh-kb-pill.active{background:var(--nh-accent);color:#042f2e;border-color:var(--nh-accent)}',

      // Chat Embedded Cards (/hr & turnTail)
      '.nh-chat-card{margin-top:8px;border:1px solid var(--nh-edge);border-radius:12px;background:var(--nh-surface);padding:12px 14px}',
      '.nh-chat-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;flex-wrap:wrap}',
      '.nh-cits{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;padding-top:8px;border-top:1px dashed var(--nh-edge)}',
      '.nh-table-wrap{overflow-x:auto;margin-top:8px;border:1px solid var(--nh-edge);border-radius:8px}',
      '.nh-table{width:100%;border-collapse:collapse;font-size:11.5px}',
      '.nh-table th,.nh-table td{padding:6px 9px;text-align:left;border-bottom:1px solid var(--nh-edge);white-space:nowrap}',
      '.nh-table th{background:var(--nh-surface-soft);font-weight:600;color:var(--nh-muted)}',

      '.nh-diff{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:8px 0}',
      '.nh-diff-box{padding:8px 9px;border-radius:8px;border:1px solid var(--nh-edge);background:var(--nh-surface-soft);font-size:11.5px;line-height:1.5}',
      '.nh-diff-box.after{background:var(--nh-accent-soft);border-color:var(--nh-accent-border)}',
    ].join('\n')

    function injectStyles() {
      if (typeof document === 'undefined') return
      if (document.getElementById('dsh-neigong-hr-app-styles')) return
      const el = document.createElement('style')
      el.id = 'dsh-neigong-hr-app-styles'
      el.textContent = CSS
      document.head.appendChild(el)
    }

    async function apiFetch(url, options = {}) {
      const res = await fetch(url, {
        credentials: 'same-origin',
        headers: options.body ? { 'content-type': 'application/json', ...(options.headers || {}) } : options.headers,
        ...options,
      })
      const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || `请求失败 (${res.status})`)
      }
      return data
    }

    async function loadStatus(force = false) {
      if (!force && shared.status) return shared.status
      if (!force && shared.statusPromise) return shared.statusPromise
      shared.statusPromise = apiFetch(API.status)
        .then((s) => {
          shared.status = s
          shared.pinned = s.pinned || []
          if (!shared.activeTab) {
            shared.activeTab = s.isHrAdmin ? 'cockpit' : 'onboarding'
          }
          notify()
          return s
        })
        .catch(() => ({ ok: false, connections: [], isHrAdmin: false, roleMode: 'none' }))
        .finally(() => {
          shared.statusPromise = null
        })
      return shared.statusPromise
    }

    function useShared() {
      const [, setTick] = useState(0)
      useEffect(() => {
        const fn = () => setTick((t) => t + 1)
        shared.listeners.add(fn)
        return () => shared.listeners.delete(fn)
      }, [])
      return shared
    }

    function HrShieldIcon({ size = 14 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('path', { d: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2' }),
        h('circle', { cx: 9, cy: 7, r: 4 }),
        h('path', { d: 'M22 21v-2a4 4 0 0 0-3-3.87' }),
        h('path', { d: 'M16 3.13a4 4 0 0 1 0 7.75' }),
      )
    }

    // ── Lightweight Native SVG Bar Chart for Department Headcount vs Budget ──
    function DeptBudgetSvg({ departments = [] }) {
      if (!departments.length) return null
      const maxVal = Math.max(1, ...departments.map((d) => Math.max(Number(d.headcount_budget || 0), Number(d.active_count || 0))))
      return h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '6px' } },
        departments.map((d) => {
          const activePct = Math.round((Number(d.active_count || 0) / maxVal) * 100)
          const budgetPct = Math.round((Number(d.headcount_budget || 0) / maxVal) * 100)
          return h(
            'div',
            { key: d.dept_code },
            h(
              'div',
              { style: { display: 'flex', justifyContent: 'space-between', fontSize: '11.5px', marginBottom: '3px' } },
              h('span', { style: { fontWeight: 600 } }, d.dept_name),
              h('span', { className: 'nh-num', style: { color: 'var(--nh-muted)' } }, `${d.active_count} / ${d.headcount_budget} 人 (${d.utilization_pct}%)`),
            ),
            h(
              'svg',
              { width: '100%', height: 10, viewBox: '0 0 200 10', preserveAspectRatio: 'none', style: { display: 'block', borderRadius: '5px', overflow: 'hidden' } },
              h('rect', { x: 0, y: 0, width: 200, height: 10, fill: 'var(--nh-surface-soft)' }),
              h('rect', { x: 0, y: 0, width: Math.round(budgetPct * 2), height: 10, fill: 'var(--nh-edge-strong)' }),
              h('rect', { x: 0, y: 0, width: Math.round(activePct * 2), height: 10, fill: 'var(--nh-accent)', rx: 3 }),
            ),
          )
        }),
      )
    }

    // Lightweight safe React Markdown renderer (### headings, **bold**, bullet lines — zero HTML injection)
    function renderInlineBold(line) {
      const parts = String(line || '').split(/(\*\*[^*]+\*\*)/g)
      return parts.map((seg, i) =>
        seg.startsWith('**') && seg.endsWith('**')
          ? h('strong', { key: i, style: { color: 'var(--nh-ink)', fontWeight: 650 } }, seg.slice(2, -2))
          : seg,
      )
    }

    function renderSimpleMd(text) {
      const lines = String(text || '').split('\n')
      return lines.map((raw, idx) => {
        const line = raw.trimEnd()
        if (!line.trim()) return h('div', { key: idx, style: { height: '6px' } })
        if (/^#{1,3}\s+/.test(line)) {
          return h('div', { key: idx, style: { fontWeight: 700, fontSize: '13px', color: 'var(--nh-ink)', margin: '6px 0 3px' } }, renderInlineBold(line.replace(/^#{1,3}\s+/, '')))
        }
        return h('div', { key: idx, style: { marginBottom: '2px' } }, renderInlineBold(line))
      })
    }

    // ── Reusable Answer + Table + Citations Card ──
    function HrResultCard({ item, onOpenSide }) {
      if (!item) return null
      return h(
        'div',
        { className: 'nh-root nh-chat-card' },
        h(
          'div',
          { className: 'nh-chat-head' },
          h(
            'div',
            { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' } },
            h('span', { className: 'nh-badge emerald' }, item.toolUsed === 'hr_onboarding_qa' ? '新人入职指南' : item.toolUsed === 'hr_ask_hybrid' ? 'HR 数据 + 制度协同' : item.toolUsed === 'hr_cockpit_summary' ? 'HR 经营驾驶舱' : 'HR 服务台 MCP'),
            item.matchedKbName ? h('span', { className: 'nh-badge indigo' }, `命中：${item.matchedKbName}`) : null,
            item.maskedColumns?.length ? h('span', { className: 'nh-badge amber' }, `已脱敏：${item.maskedColumns.join(', ')}`) : null,
          ),
          onOpenSide
            ? h('button', { type: 'button', className: 'nh-btn sm', onClick: () => onOpenSide() }, '打开 HR 服务台')
            : null,
        ),
        item.content
          ? h('div', { style: { fontSize: '12.5px', lineHeight: 1.65, color: 'var(--nh-ink-2)' } }, renderSimpleMd(item.content))
          : null,
        item.rows?.length
          ? h(
              'div',
              { className: 'nh-table-wrap' },
              h(
                'table',
                { className: 'nh-table' },
                h('thead', null, h('tr', null, item.columns.map((c) => h('th', { key: c }, c)))),
                h(
                  'tbody',
                  null,
                  item.rows.slice(0, 12).map((r, ri) =>
                    h(
                      'tr',
                      { key: ri },
                      item.columns.map((c) => {
                        const raw = r[c]
                        const s = raw == null ? '—' : String(raw)
                        const val = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(s) ? s.slice(0, 10) : s
                        return h('td', { key: c }, val)
                      }),
                    ),
                  ),
                ),
              ),
            )
          : null,
        item.citations?.length
          ? h(
              'div',
              { className: 'nh-cits' },
              item.citations.map((c) =>
                h('span', { key: c.index, className: 'nh-badge emerald' }, `[${c.index}] 《${c.filename}》P${c.page_no}`),
              ),
            )
          : null,
      )
    }

    // ── /hr Command Card in Native Chat Stream ──
    function HrCommandCard(props) {
      const [item, setItem] = useState(null)
      const text = String(props?.text || props?.result?.text || '')
      const idMatch = /\[nghr:([^\]]+)\]/.exec(text)
      const artId = idMatch ? idMatch[1] : ''

      useEffect(() => {
        if (!artId) return
        apiFetch(`${API.artifact}?id=${encodeURIComponent(artId)}`)
          .then((res) => setItem(res.item))
          .catch(() => {})
      }, [artId])

      if (item) return h(HrResultCard, { item, onOpenSide: props.onOpenSide })
      const cleaned = text.replace(/\[nghr:[^\]]+\]\n?/, '')
      return h('div', { className: 'nh-root nh-chat-card', style: { whiteSpace: 'pre-wrap' } }, cleaned)
    }

    // ── Turn Tail Card when LLM triggers hr_* MCP tools in natural chat ──
    function HrTurnTail(props) {
      const [items, setItems] = useState([])
      const sessionId = String(props?.sessionId || props?.turn?.sessionId || '')
      const from = Number(props?.turn?.startedAt || 0)
      const to = Number(props?.turn?.completedAt || Date.now())

      useEffect(() => {
        if (!sessionId) return
        apiFetch(`${API.turnArtifacts}?sessionId=${encodeURIComponent(sessionId)}&from=${from}&to=${to}`)
          .then((res) => setItems(res.items || []))
          .catch(() => {})
      }, [sessionId, from, to])

      if (!items.length) return null
      return h('div', null, items.map((it) => h(HrResultCard, { key: it.id, item: it, onOpenSide: props.onOpenSide })))
    }

    // ── Composer Pill & Empty-Chat Role-Adaptive Starters ──
    function ComposerHrPill({ onOpenSide }) {
      const st = useShared()
      useEffect(() => { loadStatus() }, [])
      const connected = Boolean(st.status?.connections?.length)
      const isHr = Boolean(st.status?.isHrAdmin)
      return h(
        'button',
        {
          type: 'button',
          className: 'nh-chip-btn',
          'data-connected': connected ? 'true' : 'false',
          title: '打开「HR 服务台」右侧面板',
          onClick: () => onOpenSide(isHr ? 'cockpit' : 'onboarding'),
        },
        h('span', { className: `nh-dot ${connected ? 'nh-dot-ok' : 'nh-dot-off'}` }),
        h(HrShieldIcon, { size: 13 }),
        isHr ? 'HR 服务台 · 管理' : 'HR 服务台',
      )
    }

    function HeroHrStarters({ onSendChat, onOpenSide }) {
      const st = useShared()
      useEffect(() => { loadStatus() }, [])
      if (!st.status?.connections?.length) return null
      const isHr = Boolean(st.status?.isHrAdmin)
      const prompts = isHr
        ? [
            { label: '各部门编制执行率', text: '/hr 统计各部门在岗人数、编制预算与编制执行率' },
            { label: '试用期名单与转正流程', text: '/hr 查询当前试用期员工名单及到期日，并说明转正考核流程' },
            { label: '打开 HR 驾驶舱', openTab: 'cockpit' },
            { label: '查看待人工审批单', openTab: 'approvals' },
          ]
        : [
            { label: '新人报到材料与 VPN', text: '/hr 新人:新员工报到第一天需要带什么材料？工牌、电脑和 VPN 怎么开通？' },
            { label: '年假与福利年假计算', text: '/hr 制度:法定年假和司龄福利年假怎么计算？' },
            { label: '新人入职通关清单', openTab: 'onboarding' },
            { label: '申请在职证明 / 休假', openTab: 'services' },
          ]
      return h(
        'div',
        { className: 'nh-hero-strip' },
        prompts.map((p) =>
          h(
            'button',
            {
              key: p.label,
              type: 'button',
              className: 'nh-hero-pill',
              onClick: () => (p.openTab ? onOpenSide(p.openTab) : onSendChat?.(p.text)),
            },
            p.label,
          ),
        ),
      )
    }

    // ── Complete Adaptive Right-Pane HR Studio ──
    function RightHrStudioPane({ onSendChat }) {
      const st = useShared()
      const [loading, setLoading] = useState(true)
      const [errMsg, setErrMsg] = useState('')

      // Shared data
      const [kbs, setKbs] = useState([])
      const [onboarding, setOnboarding] = useState({ checklist: [], faqs: [], onboarding_kb_name: '新人入职与答疑手册' })
      const [obAnswer, setObAnswer] = useState(null)
      const [obQuestion, setObQuestion] = useState('')
      const [askingOb, setAskingOb] = useState(false)

      // Policies state
      const [selectedKbId, setSelectedKbId] = useState('')
      const [policyQuery, setPolicyQuery] = useState('')
      const [policyAnswer, setPolicyAnswer] = useState(null)
      const [askingPolicy, setAskingPolicy] = useState(false)

      // Services state
      const [serviceType, setServiceType] = useState('employment_cert')
      const [servicePurpose, setServicePurpose] = useState('境外商务签证办理')
      const [leaveType, setLeaveType] = useState('年假')
      const [leaveDays, setLeaveDays] = useState(1)
      const [serviceReason, setServiceReason] = useState('')
      const [submittingSvc, setSubmittingSvc] = useState(false)
      const [svcNotice, setSvcNotice] = useState('')
      const [myRequests, setMyRequests] = useState([])

      // HR Admin exclusive state
      const [cockpit, setCockpit] = useState(null)
      const [roster, setRoster] = useState([])
      const [rosterQuery, setRosterQuery] = useState('')
      const [approvals, setApprovals] = useState([])
      const [confirmingId, setConfirmingId] = useState('')
      const [approvalNotice, setApprovalNotice] = useState('')
      const [verifiedCaller, setVerifiedCaller] = useState(null)
      const [myAttendance, setMyAttendance] = useState([])
      const [myPayslips, setMyPayslips] = useState([])
      const [myPerf, setMyPerf] = useState([])
      const [perfCal, setPerfCal] = useState(null)

      const isHrAdmin = Boolean(st.status?.isHrAdmin)
      const activeTab = st.activeTab || (isHrAdmin ? 'cockpit' : 'onboarding')

      const setTab = (tab) => {
        shared.activeTab = tab
        notify()
      }

      const refreshBase = useCallback(async () => {
        setLoading(true)
        setErrMsg('')
        try {
          const s = await loadStatus(true)
          if (!s.connections?.length) {
            setLoading(false)
            return
          }
          const jobs = [
            apiFetch(API.kbs).then((r) => {
              setKbs(r.items || [])
              if (r.caller) setVerifiedCaller(r.caller)
            }).catch(() => {}),
            apiFetch(API.onboarding).then((r) => {
              setOnboarding(r)
              if (r.caller) setVerifiedCaller(r.caller)
            }).catch(() => {}),
            apiFetch(API.requests).then((r) => setMyRequests(r.items || [])).catch(() => {}),
            apiFetch(API.myAttendance).then((r) => setMyAttendance(r.items || [])).catch(() => {}),
            apiFetch(API.myPayslip).then((r) => setMyPayslips(r.items || [])).catch(() => {}),
            apiFetch(API.myPerformance).then((r) => setMyPerf(r.items || [])).catch(() => {}),
          ]
          if (s.isHrAdmin) {
            jobs.push(
              apiFetch(API.cockpit).then((r) => setCockpit(r)).catch(() => {}),
              apiFetch(API.roster).then((r) => setRoster(r.items || [])).catch(() => {}),
              apiFetch(`${API.approvals}?status=pending`).then((r) => setApprovals(r.items || [])).catch(() => {}),
              apiFetch(API.perfCalibration).then((r) => setPerfCal(r)).catch(() => {}),
            )
          }
          await Promise.all(jobs)
        } catch (err) {
          setErrMsg(err.message)
        } finally {
          setLoading(false)
        }
      }, [])

      useEffect(() => { refreshBase() }, [refreshBase])

      const toggleOnboardingKey = async (key) => {
        const nextList = (onboarding.checklist || []).map((item) =>
          item.key === key ? { ...item, completed: !item.completed } : item,
        )
        setOnboarding({ ...onboarding, checklist: nextList })
        const completedKeys = nextList.filter((x) => x.completed).map((x) => x.key)
        try {
          await apiFetch(API.onboarding, {
            method: 'POST',
            body: JSON.stringify({ completedKeys }),
          })
        } catch { /* ignore */ }
      }

      const runOnboardingQa = async (qOverride) => {
        const q = String(qOverride ?? obQuestion).trim()
        if (!q || askingOb) return
        setObQuestion('')
        setAskingOb(true)
        try {
          const res = await apiFetch(API.ask, {
            method: 'POST',
            body: JSON.stringify({ mode: 'onboarding', question: q }),
          })
          setObAnswer(res.item)
        } catch (err) {
          setObAnswer({ toolUsed: 'hr_onboarding_qa', content: `查询失败：${err.message}` })
        } finally {
          setAskingOb(false)
        }
      }

      const runPolicyQa = async (qOverride) => {
        const q = String(qOverride ?? policyQuery).trim()
        if (!q || askingPolicy) return
        setAskingPolicy(true)
        try {
          const res = await apiFetch(API.ask, {
            method: 'POST',
            body: JSON.stringify({ mode: 'policy', question: q, kbId: selectedKbId || undefined }),
          })
          setPolicyAnswer(res.item)
        } catch (err) {
          setPolicyAnswer({ toolUsed: 'hr_ask_policy', content: `查询失败：${err.message}` })
        } finally {
          setAskingPolicy(false)
        }
      }

      const submitSelfService = async (e) => {
        e.preventDefault()
        if (submittingSvc) return
        setSubmittingSvc(true)
        setSvcNotice('')
        try {
          const isCert = serviceType === 'employment_cert'
          const payload = isCert
            ? { purpose: servicePurpose || '常规在职证明', include_salary: false }
            : { leave_type: leaveType, days: Number(leaveDays || 1) }
          const reason = serviceReason.trim() || (isCert ? `申请开具在职证明（${servicePurpose}）` : `申请${leaveType} ${leaveDays} 天`)
          const res = await apiFetch(API.propose, {
            method: 'POST',
            body: JSON.stringify({ requestType: serviceType, reason, payload }),
          })
          setSvcNotice(res.message || '已提交至 HR 变更审批台，等待人工复核')
          setServiceReason('')
          const reqRes = await apiFetch(API.requests)
          setMyRequests(reqRes.items || [])
        } catch (err) {
          setSvcNotice(`提交失败：${err.message}`)
        } finally {
          setSubmittingSvc(false)
        }
      }

      const searchRoster = async () => {
        try {
          const res = await apiFetch(`${API.roster}?q=${encodeURIComponent(rosterQuery)}`)
          setRoster(res.items || [])
        } catch { /* ignore */ }
      }

      const reviewApproval = async (requestId, decision) => {
        setApprovalNotice('')
        try {
          const res = await apiFetch(API.reviewApproval, {
            method: 'POST',
            body: JSON.stringify({ requestId, decision, reviewNote: decision === 'approve' ? '内功台 HR 人工复核通过' : '内功台 HR 驳回' }),
          })
          setApprovalNotice(res.message || '审批已完成')
          setConfirmingId('')
          const [appRes, cockRes] = await Promise.all([
            apiFetch(`${API.approvals}?status=pending`),
            apiFetch(API.cockpit),
          ])
          setApprovals(appRes.items || [])
          setCockpit(cockRes)
        } catch (err) {
          setApprovalNotice(`操作失败：${err.message}`)
        }
      }

      const tabs = isHrAdmin
        ? [
            { id: 'cockpit', label: '驾驶舱' },
            { id: 'approvals', label: `审批台${approvals.length ? ` (${approvals.length})` : ''}` },
            { id: 'perfCal', label: '绩效校准' },
            { id: 'roster', label: '花名册' },
            { id: 'onboarding', label: '新人答疑' },
            { id: 'policies', label: '制度库' },
            { id: 'services', label: '在线办事' },
          ]
        : [
            { id: 'onboarding', label: '新人答疑' },
            { id: 'policies', label: '制度问答' },
            { id: 'services', label: '在线办事' },
            { id: 'myPayroll', label: '考勤工资条' },
            { id: 'myPerf', label: '我的绩效' },
          ]

      const checklist = onboarding.checklist || []
      const doneCnt = checklist.filter((x) => x.completed).length
      const donePct = checklist.length ? Math.round((doneCnt / checklist.length) * 100) : 0

      if (!loading && !st.status?.connections?.length) {
        return h(
          'div',
          { className: 'nh-root nh-pane' },
          h(
            'div',
            { className: 'nh-pane-head' },
            h('div', { className: 'nh-title' }, h(HrShieldIcon, { size: 15 }), 'HR 服务台'),
          ),
          h(
            'div',
            { className: 'nh-scroll' },
            h(
              'div',
              { className: 'nh-card' },
              h('div', { className: 'nh-card-title' }, '尚未接入 NeiGong-HR MCP 服务'),
              h('p', { className: 'nh-card-sub' }, '请管理员在内功台后台「企业连接」中添加独立部署的 NeiGong-HR Streamable HTTP MCP 地址（/api/hr/mcp/v1），并按部门下发全员或 HR 专属令牌。'),
              h('button', { type: 'button', className: 'nh-btn primary', onClick: refreshBase }, '重新检测连接'),
            ),
          ),
        )
      }

      return h(
        'div',
        { className: 'nh-root nh-pane' },
        // Header + Role-Adaptive Tabs
        h(
          'div',
          { className: 'nh-pane-head' },
          h(
            'div',
            { className: 'nh-head-row' },
            h('div', { className: 'nh-title' }, h(HrShieldIcon, { size: 15 }), 'HR 服务台'),
            h(
              'span',
              { className: `nh-badge ${isHrAdmin ? 'indigo' : 'emerald'}` },
              verifiedCaller
                ? `实名保权 · ${verifiedCaller.full_name} (${verifiedCaller.dept_name || verifiedCaller.emp_no})`
                : isHrAdmin
                  ? 'HR 专属管理视角'
                  : '全员安全隔离视角',
            ),
          ),
          h(
            'div',
            { className: 'nh-tabs' },
            tabs.map((t) =>
              h(
                'button',
                {
                  key: t.id,
                  type: 'button',
                  className: `nh-tab ${activeTab === t.id ? 'active' : ''}`,
                  onClick: () => setTab(t.id),
                },
                t.label,
              ),
            ),
          ),
        ),

        // Scrollable Body
        h(
          'div',
          { className: 'nh-scroll' },
          errMsg ? h('div', { className: 'nh-card', style: { color: 'var(--nh-rose)' } }, errMsg) : null,

          // ── TAB: 新人入职答疑 ──
          activeTab === 'onboarding'
            ? [
                h(
                  'div',
                  { key: 'ob-check', className: 'nh-card' },
                  h(
                    'div',
                    { className: 'nh-card-title' },
                    h('span', null, '新员工入职通关清单'),
                    h('span', { className: 'nh-badge emerald nh-num' }, `${doneCnt} / ${checklist.length}`),
                  ),
                  h('div', { className: 'nh-progress' }, h('div', { className: 'nh-progress-fill', style: { width: `${donePct}%` } })),
                  checklist.map((item) =>
                    h(
                      'div',
                      { key: item.key, className: 'nh-check-row' },
                      h(
                        'label',
                        { className: 'nh-check-left' },
                        h('input', { type: 'checkbox', checked: Boolean(item.completed), onChange: () => toggleOnboardingKey(item.key) }),
                        h(
                          'div',
                          null,
                          h('div', { style: { display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' } }, h('span', { className: 'nh-badge' }, item.stage), h('strong', { className: item.completed ? 'nh-done' : '' }, item.title)),
                          h('div', { style: { fontSize: '11.5px', color: 'var(--nh-muted)', marginTop: '2px' } }, item.desc),
                        ),
                      ),
                      h('button', { type: 'button', className: 'nh-btn sm', onClick: () => runOnboardingQa(item.qa_prompt) }, '问指南'),
                    ),
                  ),
                ),
                h(
                  'div',
                  { key: 'ob-qa', className: 'nh-card' },
                  h(
                    'div',
                    { className: 'nh-card-title' },
                    h('span', null, '新人专属答疑'),
                    h('span', { className: 'nh-badge emerald' }, `锁定：${onboarding.onboarding_kb_name || '新人入职与答疑手册'}`),
                  ),
                  h(
                    'form',
                    {
                      style: { display: 'flex', gap: '6px', marginBottom: '10px' },
                      onSubmit: (e) => { e.preventDefault(); runOnboardingQa() },
                    },
                    h('input', {
                      className: 'nh-input',
                      value: obQuestion,
                      placeholder: '问报到材料、VPN、导师制、发薪日、试用期...',
                      onChange: (e) => setObQuestion(e.target.value),
                    }),
                    h('button', { type: 'submit', className: 'nh-btn emerald', disabled: askingOb }, askingOb ? '检索中' : '答疑'),
                  ),
                  obAnswer ? h(HrResultCard, { item: obAnswer }) : null,
                  h('div', { style: { fontSize: '11.5px', fontWeight: 600, color: 'var(--nh-muted)', margin: '10px 0 6px' } }, '新人高频 FAQ 一键速查'),
                  h(
                    'div',
                    { className: 'nh-faq-grid' },
                    (onboarding.faqs || []).slice(0, 6).map((f) =>
                      h(
                        'button',
                        { key: f.title, type: 'button', className: 'nh-faq-btn', onClick: () => runOnboardingQa(f.question) },
                        h('span', { className: 'nh-badge indigo', style: { alignSelf: 'flex-start' } }, f.tag),
                        h('strong', null, f.title),
                        h('span', { className: 'q' }, f.question),
                      ),
                    ),
                  ),
                ),
              ]
            : null,

          // ── TAB: 制度问答（多知识库透明路由） ──
          activeTab === 'policies'
            ? h(
                'div',
                { className: 'nh-card' },
                h(
                  'div',
                  { className: 'nh-card-title' },
                  h('span', null, '多知识库制度问答（MCP 驱动）'),
                  h('span', { className: 'nh-badge' }, `${kbs.length} 个已授权库`),
                ),
                h(
                  'p',
                  { className: 'nh-card-sub' },
                  isHrAdmin ? 'HR 专属令牌已解锁全部知识库（含仅 HR 内部指引）。' : '普通员工仅显示「全员可见」知识库，HR 内部指引已自动隔离。',
                ),
                h(
                  'div',
                  { className: 'nh-kb-pills' },
                  h(
                    'button',
                    { type: 'button', className: `nh-kb-pill ${!selectedKbId ? 'active' : ''}`, onClick: () => setSelectedKbId('') },
                    `全部已授权库 (${kbs.length})`,
                  ),
                  kbs.map((kb) =>
                    h(
                      'button',
                      {
                        key: kb.id,
                        type: 'button',
                        className: `nh-kb-pill ${selectedKbId === kb.id ? 'active' : ''}`,
                        onClick: () => setSelectedKbId(kb.id),
                      },
                      `${kb.name}${kb.audience === 'hr_only' ? ' · HR内部' : ''}`,
                    ),
                  ),
                ),
                h(
                  'form',
                  {
                    style: { display: 'flex', gap: '6px', marginBottom: '10px' },
                    onSubmit: (e) => { e.preventDefault(); runPolicyQa() },
                  },
                  h('input', {
                    className: 'nh-input',
                    value: policyQuery,
                    placeholder: '例如：法定年假和司龄福利年假怎么计算？',
                    onChange: (e) => setPolicyQuery(e.target.value),
                  }),
                  h('button', { type: 'submit', className: 'nh-btn primary', disabled: askingPolicy }, askingPolicy ? '查询中' : '查制度'),
                ),
                policyAnswer ? h(HrResultCard, { item: policyAnswer }) : null,
                h(
                  'div',
                  { style: { marginTop: '10px' } },
                  kbs.map((kb) =>
                    h(
                      'div',
                      { key: kb.id, className: 'nh-row' },
                      h(
                        'div',
                        null,
                        h('div', { style: { fontWeight: 600, fontSize: '12.5px' } }, kb.name),
                        h('div', { style: { fontSize: '11px', color: 'var(--nh-muted)' } }, `${kb.doc_count || 0} 篇文档 · ${kb.chunk_count || 0} 个分段`),
                      ),
                      h('span', { className: `nh-badge ${kb.audience === 'hr_only' ? 'amber' : 'emerald'}` }, kb.audience === 'hr_only' ? '仅 HR 内部' : '全员可见'),
                    ),
                  ),
                ),
              )
            : null,

          // ── TAB: 在线办事与我的进度 ──
          activeTab === 'services'
            ? [
                h(
                  'div',
                  { key: 'svc-form', className: 'nh-card' },
                  h('div', { className: 'nh-card-title' }, '在线自助办事（经 HR 审批台复核）'),
                  h('p', { className: 'nh-card-sub' }, '通过 hr_propose_change MCP 提交待审批单，绝不直接改写主库。'),
                  h(
                    'form',
                    { onSubmit: submitSelfService, style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
                    h(
                      'select',
                      { className: 'nh-select', value: serviceType, onChange: (e) => setServiceType(e.target.value) },
                      h('option', { value: 'employment_cert' }, '在职 / 收入证明开具'),
                      h('option', { value: 'leave_request' }, '年假 / 病假 / 调休申请'),
                    ),
                    serviceType === 'employment_cert'
                      ? h('input', { className: 'nh-input', value: servicePurpose, placeholder: '证明用途（如签证、落户、房贷）', onChange: (e) => setServicePurpose(e.target.value) })
                      : h(
                          'div',
                          { style: { display: 'grid', gridTemplateColumns: '1fr 90px', gap: '8px' } },
                          h(
                            'select',
                            { className: 'nh-select', value: leaveType, onChange: (e) => setLeaveType(e.target.value) },
                            h('option', { value: '年假' }, '年假'),
                            h('option', { value: '带薪病假' }, '带薪病假'),
                            h('option', { value: '调休假' }, '调休假'),
                          ),
                          h('input', { className: 'nh-input', type: 'number', min: 0.5, max: 15, step: 0.5, value: leaveDays, onChange: (e) => setLeaveDays(e.target.value) }),
                        ),
                    h('textarea', { className: 'nh-textarea', rows: 2, value: serviceReason, placeholder: '补充日期或用途说明...', onChange: (e) => setServiceReason(e.target.value) }),
                    h('button', { type: 'submit', className: 'nh-btn emerald', disabled: submittingSvc }, submittingSvc ? '提交中...' : '提交 HR 审核'),
                    svcNotice ? h('div', { style: { fontSize: '12px', color: 'var(--nh-accent)', fontWeight: 500 } }, svcNotice) : null,
                  ),
                ),
                h(
                  'div',
                  { key: 'svc-list', className: 'nh-card' },
                  h('div', { className: 'nh-card-title' }, '我的申请进度'),
                  !myRequests.length
                    ? h('div', { style: { fontSize: '12px', color: 'var(--nh-muted)' } }, '暂无自助申请记录')
                    : myRequests.map((r) =>
                        h(
                          'div',
                          { key: r.id, className: 'nh-row' },
                          h(
                            'div',
                            { style: { minWidth: 0 } },
                            h('div', { style: { fontWeight: 600, fontSize: '12.5px' } }, r.title),
                            h('div', { style: { fontSize: '11.5px', color: 'var(--nh-muted)' } }, r.executed_summary || r.reason),
                          ),
                          h(
                            'span',
                            { className: `nh-badge ${r.status === 'approved' ? 'emerald' : r.status === 'rejected' ? 'rose' : 'amber'}` },
                            r.status === 'approved' ? '已办结' : r.status === 'rejected' ? '已驳回' : '审核中',
                          ),
                        ),
                      ),
                ),
              ]
            : null,

          // ── TAB: HR 经营驾驶舱 (HR Admin Only) ──
          activeTab === 'cockpit' && isHrAdmin
            ? [
                h(
                  'div',
                  { key: 'ck-kpi', className: 'nh-card' },
                  h(
                    'div',
                    { className: 'nh-card-title' },
                    h('span', null, '组织经营核心指标'),
                    h('button', { type: 'button', className: 'nh-btn sm', onClick: refreshBase }, '刷新'),
                  ),
                  cockpit?.kpis
                    ? h(
                        'div',
                        { className: 'nh-kpi-grid' },
                        h('div', { className: 'nh-kpi' }, h('div', { className: 'nh-kpi-label' }, '在岗总人数'), h('div', { className: 'nh-kpi-val nh-num' }, `${cockpit.kpis.active_headcount}人`), h('div', { className: 'nh-kpi-sub' }, `正式 ${cockpit.kpis.regular_count} · 试用 ${cockpit.kpis.probation_count}`)),
                        h('div', { className: 'nh-kpi' }, h('div', { className: 'nh-kpi-label' }, '总编制执行率'), h('div', { className: 'nh-kpi-val nh-num' }, `${cockpit.kpis.budget_utilization_pct}%`), h('div', { className: 'nh-kpi-sub' }, `年度编制 ${cockpit.kpis.total_budget} 人`)),
                        h('div', { className: 'nh-kpi' }, h('div', { className: 'nh-kpi-label' }, '月度出勤率'), h('div', { className: 'nh-kpi-val nh-num' }, `${cockpit.kpis.avg_attendance_rate}%`), h('div', { className: 'nh-kpi-sub' }, `人均加班 ${cockpit.kpis.avg_overtime_hours}h`)),
                        h('div', { className: 'nh-kpi', style: { cursor: 'pointer' }, onClick: () => setTab('approvals') }, h('div', { className: 'nh-kpi-label' }, '待人工审批'), h('div', { className: 'nh-kpi-val nh-num', style: { color: 'var(--nh-amber)' } }, `${cockpit.kpis.pending_approvals_count}项`), h('div', { className: 'nh-kpi-sub' }, '点击前往审批台 →')),
                      )
                    : h('div', { style: { color: 'var(--nh-muted)' } }, '正在加载驾驶舱数据...'),
                ),
                cockpit?.departments?.length
                  ? h(
                      'div',
                      { key: 'ck-dept', className: 'nh-card' },
                      h('div', { className: 'nh-card-title' }, '各部门编制与在岗对比'),
                      h(DeptBudgetSvg, { departments: cockpit.departments }),
                    )
                  : null,
                cockpit?.alerts?.length
                  ? h(
                      'div',
                      { key: 'ck-alerts', className: 'nh-card' },
                      h('div', { className: 'nh-card-title' }, '实时风险预警'),
                      cockpit.alerts.map((al) =>
                        h(
                          'div',
                          { key: al.id, className: 'nh-row', style: { alignItems: 'flex-start' } },
                          h(
                            'div',
                            null,
                            h('div', { style: { fontWeight: 600, fontSize: '12.5px' } }, al.title),
                            h('div', { style: { fontSize: '11.5px', color: 'var(--nh-muted)', marginTop: '2px' } }, al.description),
                          ),
                          onSendChat
                            ? h('button', { type: 'button', className: 'nh-btn sm', onClick: () => onSendChat(`/hr ${al.title}`) }, '追问')
                            : null,
                        ),
                      ),
                    )
                  : null,
              ]
            : null,

          // ── TAB: 脱敏花名册 (HR Admin Only) ──
          activeTab === 'roster' && isHrAdmin
            ? h(
                'div',
                { className: 'nh-card' },
                h(
                  'div',
                  { className: 'nh-card-title' },
                  h('span', null, '脱敏花名册（MCP 只读）'),
                  h('span', { className: 'nh-badge amber' }, '手机 / 证件 / 月薪已脱敏'),
                ),
                h(
                  'form',
                  { style: { display: 'flex', gap: '6px', marginBottom: '10px' }, onSubmit: (e) => { e.preventDefault(); searchRoster() } },
                  h('input', { className: 'nh-input', value: rosterQuery, placeholder: '搜索姓名、工号、部门或城市...', onChange: (e) => setRosterQuery(e.target.value) }),
                  h('button', { type: 'submit', className: 'nh-btn primary' }, '筛选'),
                ),
                roster.slice(0, 20).map((e) =>
                  h(
                    'div',
                    { key: e.emp_no, className: 'nh-row' },
                    h(
                      'div',
                      null,
                      h('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, h('strong', null, e.full_name), h('span', { style: { fontSize: '11px', color: 'var(--nh-muted)' } }, e.emp_no), h('span', { className: `nh-badge ${e.status === '试用期' ? 'amber' : 'emerald'}` }, e.status)),
                      h('div', { style: { fontSize: '11.5px', color: 'var(--nh-muted)', marginTop: '2px' } }, `${e.dept_name} · ${e.job_title} (${e.job_level}) · ${e.phone_masked}`),
                    ),
                    h('span', { style: { fontSize: '11px', color: 'var(--nh-muted)', whiteSpace: 'nowrap' } }, e.salary_band),
                  ),
                ),
              )
            : null,

          // ── TAB: 写前人工审批台 (HR Admin Only) ──
          activeTab === 'approvals' && isHrAdmin
            ? h(
                'div',
                { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
                approvalNotice ? h('div', { className: 'nh-card', style: { color: 'var(--nh-accent)', fontWeight: 600 } }, approvalNotice) : null,
                !approvals.length
                  ? h('div', { className: 'nh-card', style: { color: 'var(--nh-muted)' } }, '当前暂无待人工复核的人事变更单。')
                  : approvals.map((item) =>
                      h(
                        'div',
                        { key: item.id, className: 'nh-card' },
                        h(
                          'div',
                          { className: 'nh-card-title' },
                          h('span', null, item.title),
                          h('span', { className: 'nh-badge amber' }, '待人工复核'),
                        ),
                        h('div', { style: { fontSize: '11.5px', color: 'var(--nh-muted)', marginBottom: '6px' } }, `发起人：${item.requester_name} · 来源：${item.source}`),
                        h('div', { style: { fontSize: '12px', marginBottom: '6px' } }, item.reason),
                        h(
                          'div',
                          { className: 'nh-diff' },
                          h(
                            'div',
                            { className: 'nh-diff-box' },
                            h('strong', null, '变更前快照'),
                            h('div', null, `${item.before_snapshot?.dept_name || '—'} · ${item.before_snapshot?.status || '—'}`),
                          ),
                          h(
                            'div',
                            { className: 'nh-diff-box after' },
                            h('strong', null, '拟执行内容'),
                            h('div', null, Object.entries(item.payload_json || {}).map(([k, v]) => `${k}: ${v}`).join(' / ') || '常规签发'),
                          ),
                        ),
                        confirmingId === item.id
                          ? h(
                              'div',
                              { style: { display: 'flex', gap: '6px', marginTop: '8px', alignItems: 'center' } },
                              h('span', { style: { fontSize: '11.5px', color: 'var(--nh-amber)', fontWeight: 600 } }, '确认落库并写审计？'),
                              h('button', { type: 'button', className: 'nh-btn sm emerald', onClick: () => reviewApproval(item.id, 'approve') }, '确认批准执行'),
                              h('button', { type: 'button', className: 'nh-btn sm', onClick: () => setConfirmingId('') }, '取消'),
                            )
                          : h(
                              'div',
                              { style: { display: 'flex', gap: '6px', marginTop: '8px' } },
                              h('button', { type: 'button', className: 'nh-btn sm emerald', onClick: () => setConfirmingId(item.id) }, '核对并批准'),
                              h('button', { type: 'button', className: 'nh-btn sm danger', onClick: () => reviewApproval(item.id, 'reject') }, '驳回'),
                            ),
                      ),
                    ),
              )
            : null,

          // TAB: Employee Self-Service Attendance & Confidential Payslips (Zero-IDOR)
          activeTab === 'myPayroll'
            ? h(
                'div',
                null,
                h(
                  'div',
                  { className: 'nh-card' },
                  h('div', { className: 'nh-card-title' }, '我的保密工资条（Zero-IDOR 实名隔离）'),
                  h('p', { className: 'nh-card-sub' }, '仅展示经内功台 ee_jwt 核验本人的已正式发放工资单，未发布草稿自动隔离'),
                  !myPayslips.length
                    ? h('p', { className: 'nh-card-sub' }, '暂无已正式发放的个人工资条（需通过内功台 ee_jwt 实名通道访问）。')
                    : myPayslips.map((s) =>
                        h(
                          'div',
                          { key: s.id || s.stat_month, className: 'nh-list-item', style: { flexDirection: 'column', alignItems: 'stretch', gap: '4px' } },
                          h(
                            'div',
                            { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
                            h('strong', null, `${s.stat_month} 月度工资单`),
                            h('span', { className: 'nh-badge emerald nh-num' }, `实发 ¥${Number(s.net_pay || 0).toFixed(2)}`),
                          ),
                          h(
                            'div',
                            { className: 'nh-card-sub nh-num' },
                            `应发 ¥${Number(s.gross_pay || 0).toFixed(2)}（基本 ¥${s.base_salary} + 加班 ¥${s.overtime_pay} + 补贴 ¥${s.allowance}）· 社保 ¥${s.social_security} · 公积金 ¥${s.housing_fund} · 个税 ¥${s.income_tax}`,
                          ),
                        ),
                      ),
                ),
                h(
                  'div',
                  { className: 'nh-card', style: { marginTop: '10px' } },
                  h('div', { className: 'nh-card-title' }, '我的月度考勤与加班汇总'),
                  h('p', { className: 'nh-card-sub' }, '同步自企业外部打卡系统（飞书/钉钉/考勤机）'),
                  !myAttendance.length
                    ? h('p', { className: 'nh-card-sub' }, '暂无本人月度考勤记录。')
                    : myAttendance.map((a) =>
                        h(
                          'div',
                          { key: a.stat_month, className: 'nh-list-item' },
                          h(
                            'div',
                            null,
                            h('strong', null, `${a.stat_month} · ${a.source_label || a.source_system || '外部打卡'}`),
                            h('div', { className: 'nh-card-sub nh-num' }, `实出勤 ${a.actual_days}/${a.work_days} 天 · 迟到 ${a.late_count} 次 · 请假 ${a.leave_days} 天`),
                          ),
                          h('span', { className: 'nh-badge emerald nh-num' }, `加班 ${a.overtime_hours}h`),
                        ),
                      ),
                ),
              )
            : null,

          // TAB: Employee Self-Service Performance Reviews
          activeTab === 'myPerf'
            ? h(
                'div',
                { className: 'nh-card' },
                h('div', { className: 'nh-card-title' }, '我的绩效考核与结果'),
                h('p', { className: 'nh-card-sub' }, '未发布周期的校准等级与主管评语自动屏蔽，防止提前泄露'),
                !myPerf.length
                  ? h('p', { className: 'nh-card-sub' }, '暂无个人绩效考核记录。')
                  : myPerf.map((p) =>
                      h(
                        'div',
                        { key: p.cycle_id || p.period_code, className: 'nh-list-item', style: { flexDirection: 'column', alignItems: 'stretch', gap: '4px' } },
                        h(
                          'div',
                          { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
                          h('strong', null, p.cycle_title || p.period_code),
                          h(
                            'span',
                            { className: `nh-badge ${p.cycle_status === 'published' ? 'emerald' : 'amber'}` },
                            p.cycle_status === 'published' ? `最终等级 ${p.calibrated_rating}` : p.self_submitted ? '已交自评 · 校准中' : '待提交自评',
                          ),
                        ),
                        p.manager_comment ? h('div', { className: 'nh-card-sub' }, `主管评语：${p.manager_comment}`) : null,
                      ),
                    ),
              )
            : null,

          // TAB: HR Admin Performance Forced-Distribution Calibration Summary
          isHrAdmin && activeTab === 'perfCal'
            ? h(
                'div',
                { className: 'nh-card' },
                h('div', { className: 'nh-card-title' }, `绩效强制分布校准 · ${perfCal?.cycle?.title || '最新周期'}`),
                perfCal?.distribution
                  ? h(
                      'div',
                      null,
                      h(
                        'p',
                        { className: 'nh-card-sub nh-num' },
                        `参与 ${perfCal.distribution.total} 人 · 已自评 ${perfCal.distribution.self_submitted_count} 人 · 已校准 ${perfCal.distribution.calibrated_count} 人`,
                      ),
                      h(
                        'div',
                        { className: 'nh-table-wrap' },
                        h(
                          'table',
                          { className: 'nh-table' },
                          h('thead', null, h('tr', null, h('th', null, '档位'), h('th', null, '人数'), h('th', null, '实际占比'), h('th', null, '建议配额'))),
                          h(
                            'tbody',
                            null,
                            (perfCal.distribution.buckets || []).map((b) =>
                              h(
                                'tr',
                                { key: b.grade },
                                h('td', null, h('strong', null, b.grade)),
                                h('td', { className: 'nh-num' }, `${b.count} 人`),
                                h('td', { className: 'nh-num', style: b.over_quota ? { color: 'var(--nh-rose)', fontWeight: 700 } : {} }, `${b.actual_pct}%`),
                                h('td', { className: 'nh-num' }, `${b.target_pct}%`),
                              ),
                            ),
                          ),
                        ),
                      ),
                      perfCal.distribution.warnings?.length
                        ? h('div', { className: 'nh-card-sub', style: { color: 'var(--nh-amber)', marginTop: '8px' } }, `配额预警：${perfCal.distribution.warnings.join('；')}`)
                        : null,
                    )
                  : h('p', { className: 'nh-card-sub' }, '暂无绩效校准数据。'),
              )
            : null,
        ),
      )
    }

    function createChatSender(getSvcs) {
      return async (text) => {
        const msg = String(text || '').trim()
        if (!msg) return
        const svcs = getSvcs() || {}
        const conv = svcs.conversation
        if (conv && typeof conv.sendMessage === 'function') return conv.sendMessage(msg)
        if (conv && typeof conv.submit === 'function') return conv.submit(msg)
        if (conv && typeof conv.send === 'function') return conv.send(msg)
      }
    }

    return {
      name: '@dsh-neigong/hr-app',
      inject: ['slots'],
      apply(ctx) {
        injectStyles()
        let sessionSvcCtx = null
        let sidebarRightSvc = null

        const sendChat = createChatSender(() => sessionSvcCtx || {
          sessions: typeof ctx.get === 'function' ? ctx.get('sessions') : null,
          conversation: typeof ctx.get === 'function' ? ctx.get('conversation') : null,
        })

        const openSide = (targetTab) => {
          if (targetTab) {
            shared.activeTab = targetTab
            notify()
          }
          try {
            const sr = sidebarRightSvc || (typeof ctx.get === 'function' ? ctx.get('sidebarRight') : null)
            sr?.openTab?.(STUDIO_KIND)
          } catch { /* ignore */ }
        }

        if (typeof ctx.inject === 'function') {
          ctx.inject(['sessions', 'conversation'], (sc) => {
            sessionSvcCtx = sc
            return () => { if (sessionSvcCtx === sc) sessionSvcCtx = null }
          })
          ctx.inject(['sidebarRight', 'sidebarRightTabs'], (srCtx) => {
            sidebarRightSvc = srCtx.sidebarRight
            const disposeTab = typeof srCtx.sidebarRightTabs?.register === 'function'
              ? srCtx.sidebarRightTabs.register({
                  id: STUDIO_TAB_ID,
                  kind: STUDIO_KIND,
                  title: () => 'HR 服务台',
                  guide: [{
                    id: 'open',
                    order: 25,
                    title: () => 'HR 服务台',
                    description: () => '自适应 HR 应用：全员自动显示新人入职答疑、制度问答与在线办事，HR 部门自动解锁驾驶舱、花名册与审批台',
                  }],
                })
              : () => {}
            return () => {
              try { disposeTab() } catch { /* ignore */ }
              if (sidebarRightSvc === srCtx.sidebarRight) sidebarRightSvc = null
            }
          })
        }

        const slots = ctx.get('slots')
        slots.inject('conversation.chat.commandview', () => slots.register(
          { name: 'conversation.chat.commandview', key: 'hr', priority: 50 },
          (props) => h(HrCommandCard, { ...props, onSendChat: sendChat, onOpenSide: openSide }),
        ))
        slots.inject('conversation.chat.turnTail', () => slots.register(
          { name: 'conversation.chat.turnTail', id: 'ent-hr-turn-card', order: 225, label: 'HR 服务台' },
          (props) => h(HrTurnTail, { ...props, onSendChat: sendChat, onOpenSide: openSide }),
        ))
        slots.inject('conversation.input.left', () => slots.register(
          { name: 'conversation.input.left', id: 'ent-hr-composer-pill', order: 24 },
          (props) => h(ComposerHrPill, { ...props, onOpenSide: openSide }),
        ))
        slots.inject('conversation.hero.options', () => slots.register(
          { name: 'conversation.hero.options', id: 'ent-hr-hero-starters', order: 27 },
          () => h(HeroHrStarters, { onSendChat: sendChat, onOpenSide: openSide }),
        ))
        slots.inject('conversation.session.header.utilities', () => slots.register(
          { name: 'conversation.session.header.utilities', id: 'ent-hr-header-btn', order: 82, label: 'HR 服务台' },
          () => h('button', {
            type: 'button',
            className: 'nh-chip-btn',
            'data-connected': 'true',
            title: '打开右侧「HR 服务台」',
            onClick: () => openSide(),
          }, h(HrShieldIcon, { size: 13 }), 'HR 服务台'),
        ))
        slots.inject('sidebar.right.pane.tab', () => slots.register(
          { name: 'sidebar.right.pane.tab', key: STUDIO_TAB_ID },
          () => h(RightHrStudioPane, { onSendChat: sendChat }),
        ))
      },
    }
  },
})
