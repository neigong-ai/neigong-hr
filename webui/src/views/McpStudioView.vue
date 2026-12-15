<template>
  <div class="ng-page">
    <div class="ng-page-head">
      <div>
        <h1 class="ng-page-title">MCP 与生态集成</h1>
        <p class="ng-page-sub">对外提供双通道权限隔离的标准 Streamable HTTP MCP 服务，并支持解耦对接远端 NeiGong-Data 底座。</p>
      </div>
      <span class="ng-chip dark">POST /api/hr/mcp/v1 · JSON-RPC 2.0</span>
    </div>

    <!-- Dual Isolated HR MCP Services -->
    <div class="mcp-grid">
      <div v-for="g in groups" :key="g.id" class="ng-card">
        <div class="ng-card-head">
          <div>
            <h2 class="ng-card-title">{{ g.name }}</h2>
            <p class="ng-card-sub">{{ g.description }}</p>
          </div>
          <span class="ng-chip" :class="hasDataScope(g) ? 'indigo' : 'emerald'">
            {{ hasDataScope(g) ? 'HR 专属（数据 + 制度 + 审批）' : '全员隔离（仅制度 + 自助）' }}
          </span>
        </div>
        <div class="ng-card-body">
          <div class="token-row">
            <code>{{ g.api_key }}</code>
            <button class="ng-btn sm" @click="copyText(g.api_key, '已复制 MCP Token')">复制 Token</button>
            <button class="ng-btn sm primary" @click="selectForDebug(g)">载入调试台</button>
          </div>
          <div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--hr-text-muted)">
            <span>累计调用：{{ g.call_count || 0 }} 次</span>
            <span>·</span>
            <span>授权域：{{ (g.allowed_modes_json || []).join(', ') }}</span>
          </div>
        </div>
      </div>
    </div>

    <!-- Interactive HR MCP Live Debugger -->
    <div class="ng-card" style="margin-top:20px">
      <div class="ng-card-head">
        <div>
          <h2 class="ng-card-title">HR MCP 在线调试台</h2>
          <p class="ng-card-sub">实时验证不同令牌的工具可见范围、只读脱敏查询、写前审批起草以及越权拦截（-32003）</p>
        </div>
        <div style="display:flex;gap:8px;align-items:center">
          <select v-model="debugToken" class="sel-input">
            <option v-for="g in groups" :key="g.id" :value="g.api_key">{{ g.name }} ({{ g.api_key }})</option>
          </select>
          <button class="ng-btn sm" @click="callToolsList">调用 tools/list</button>
        </div>
      </div>
      <div class="ng-card-body">
        <div class="debug-controls">
          <select v-model="debugTool" class="sel-input">
            <option value="hr_cockpit_summary">hr_cockpit_summary（HR 驾驶舱汇总）</option>
            <option value="hr_ask_hybrid">hr_ask_hybrid（HR 混合问数 + 制度）</option>
            <option value="hr_onboarding_qa">hr_onboarding_qa（新人入职专属答疑）</option>
            <option value="hr_ask_policy">hr_ask_policy（人事制度问答）</option>
            <option value="hr_list_pending_approvals">hr_list_pending_approvals（待审批单列表）</option>
            <option value="hr_propose_change">hr_propose_change（起草待审批单）</option>
          </select>
          <input
            v-if="debugTool === 'hr_ask_hybrid' || debugTool === 'hr_ask_policy' || debugTool === 'hr_onboarding_qa'"
            v-model="debugQuestion"
            class="txt-input"
            placeholder="输入提问内容..."
          />
          <button class="ng-btn primary" :disabled="debugging" @click="callTool">
            {{ debugging ? '调用中...' : '执行 tools/call' }}
          </button>
        </div>

        <pre v-if="debugOutput" class="ng-code" style="margin-top:14px;max-height:320px;overflow:auto">{{ debugOutput }}</pre>
      </div>
    </div>

    <!-- Client Config Snippets (NeiGong Desktop / Octop / Cursor) -->
    <div class="ng-card" style="margin-top:20px">
      <div class="ng-card-head">
        <div>
          <h2 class="ng-card-title">内功台 / Octop / Cursor 一键接入配置</h2>
          <p class="ng-card-sub">将下方 MCP JSON 配置粘贴到桌面客户端或 AI 编排平台即可直接挂载为企业 HR 能力</p>
        </div>
        <button class="ng-btn sm" @click="copyText(mcpConfigSnippet, '已复制 MCP 配置 JSON')">复制配置</button>
      </div>
      <div class="ng-card-body">
        <pre class="ng-code">{{ mcpConfigSnippet }}</pre>
      </div>
    </div>

    <!-- Hybrid Decoupled Remote NeiGong-Data Engine Bridge -->
    <div class="ng-card" style="margin-top:20px">
      <div class="ng-card-head">
        <div>
          <h2 class="ng-card-title">混合解耦底座配置（内置引擎 / 远端 NeiGong-Data MCP）</h2>
          <p class="ng-card-sub">默认单服务内置独立运行；如需企业级多业务共用一套 NeiGong-Data 数据底座，可切换为远端 MCP 代理模式</p>
        </div>
        <span class="ng-chip" :class="bridge.mode === 'remote' ? 'indigo' : 'emerald'">
          当前运行：{{ bridge.mode === 'remote' ? '远端 NeiGong-Data MCP' : '内置独立引擎' }}
        </span>
      </div>
      <div class="ng-card-body">
        <div class="bridge-form">
          <div style="display:flex;gap:12px;align-items:center">
            <label style="font-size:13px;font-weight:600">运行模式：</label>
            <div class="ng-segmented">
              <button :class="{ active: bridge.configured_mode === 'embedded' }" @click="bridge.configured_mode = 'embedded'">内置独立引擎</button>
              <button :class="{ active: bridge.configured_mode === 'remote' }" @click="bridge.configured_mode = 'remote'">远端 NeiGong-Data MCP</button>
            </div>
          </div>

          <div v-if="bridge.configured_mode === 'remote'" class="bridge-inputs">
            <input v-model.trim="bridge.url" class="txt-input" placeholder="远端地址，例如 http://127.0.0.1:8094" />
            <input v-model.trim="bridge.project_id" class="txt-input" placeholder="远端项目 ID，例如 proj_demo" />
            <input v-model.trim="bridge.api_key" type="password" class="txt-input" placeholder="远端 MCP Bearer Token（留空保持不变）" />
          </div>

          <div style="display:flex;gap:10px;align-items:center">
            <button v-if="bridge.configured_mode === 'remote'" class="ng-btn" @click="testBridge">测试远端连通性</button>
            <button class="ng-btn primary" @click="saveBridge">保存引擎配置</button>
            <span v-if="bridgeTestMsg" style="font-size:12.5px;color:var(--hr-text-secondary)">{{ bridgeTestMsg }}</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../api/client.js';
import { useHrStore } from '../stores/hr.js';

const store = useHrStore();
const groups = ref([]);
const debugToken = ref('');
const debugTool = ref('hr_cockpit_summary');
const debugQuestion = ref('员工年假天数和司龄福利年假怎么计算？');
const debugOutput = ref('');
const debugging = ref(false);

const bridge = ref({
  mode: 'embedded',
  configured_mode: 'embedded',
  url: 'http://127.0.0.1:8094',
  project_id: '',
  api_key: '',
});
const bridgeTestMsg = ref('');

function hasDataScope(g) {
  return (g.allowed_modes_json || []).includes('ask_data');
}

const mcpConfigSnippet = computed(() => {
  const origin = window.location.origin;
  const tok = debugToken.value || groups.value[0]?.api_key || 'ngk_hr_admin_2026';
  return JSON.stringify(
    {
      mcpServers: {
        'neigong-hr': {
          transport: 'streamable-http',
          url: `${origin}/api/hr/mcp/v1`,
          headers: {
            Authorization: `Bearer ${tok}`,
          },
        },
      },
    },
    null,
    2,
  );
});

async function copyText(text, msg) {
  try {
    await navigator.clipboard.writeText(text);
    ElMessage.success(msg);
  } catch {
    ElMessage.info(text);
  }
}

function selectForDebug(g) {
  debugToken.value = g.api_key;
  callToolsList();
}

async function rawMcp(payload) {
  const res = await fetch('/api/hr/mcp/v1', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${debugToken.value}`,
    },
    body: JSON.stringify(payload),
  });
  return res.json();
}

async function callToolsList() {
  debugging.value = true;
  try {
    const out = await rawMcp({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    debugOutput.value = JSON.stringify(out, null, 2);
  } finally {
    debugging.value = false;
  }
}

async function callTool() {
  debugging.value = true;
  try {
    const args = {};
    if (debugTool.value === 'hr_ask_hybrid' || debugTool.value === 'hr_ask_policy' || debugTool.value === 'hr_onboarding_qa') {
      args.question = debugQuestion.value;
    } else if (debugTool.value === 'hr_propose_change') {
      args.request_type = 'employment_cert';
      args.target_emp_no = 'EMP002';
      args.reason = '通过 HR MCP 调试台提交在职证明申请';
      args.payload = { purpose: '银行开户证明' };
    }
    const out = await rawMcp({
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: { name: debugTool.value, arguments: args },
    });
    debugOutput.value = JSON.stringify(out, null, 2);
    await loadAll();
  } finally {
    debugging.value = false;
  }
}

async function loadAll() {
  const [pgRes, brRes] = await Promise.all([
    api.get(`/api/projects/${store.projectId}/publish-groups`),
    api.get('/api/hr/runtime-config'),
  ]);
  groups.value = pgRes.items || pgRes || [];
  if (!debugToken.value && groups.value.length) debugToken.value = groups.value[0].api_key;
  bridge.value = {
    mode: brRes.mode || 'embedded',
    configured_mode: brRes.configured_mode || 'embedded',
    url: brRes.url || 'http://127.0.0.1:8094',
    project_id: brRes.project_id || '',
    api_key: '',
  };
  store.engineMode = brRes.mode || 'embedded';
}

async function testBridge() {
  bridgeTestMsg.value = '正在测试连接...';
  const res = await api.post('/api/hr/runtime-config/test', {
    url: bridge.value.url,
    project_id: bridge.value.project_id,
    api_key: bridge.value.api_key,
  });
  bridgeTestMsg.value = res.reachable
    ? `✓ 连接成功（${res.latency_ms}ms），发现工具：${(res.tools || []).join(', ')}`
    : `✗ 连接失败：${res.error}`;
}

async function saveBridge() {
  try {
    const res = await api.put('/api/hr/runtime-config', {
      mode: bridge.value.configured_mode,
      url: bridge.value.url,
      project_id: bridge.value.project_id,
      api_key: bridge.value.api_key || undefined,
    });
    bridge.value.mode = res.mode;
    store.engineMode = res.mode;
    ElMessage.success('底座引擎配置已保存');
  } catch (err) {
    ElMessage.error(err.message);
  }
}

onMounted(loadAll);
</script>

<style scoped>
.mcp-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 16px;
}
.token-row {
  display: flex;
  align-items: center;
  gap: 8px;
  background: #f8fafc;
  border: 1px solid var(--hr-border);
  padding: 8px 12px;
  border-radius: 9px;
}
.token-row code {
  flex: 1;
  font-size: 13px;
  font-weight: 600;
  color: var(--hr-text);
}
.debug-controls {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}
.sel-input, .txt-input {
  padding: 8px 12px;
  border-radius: 9px;
  border: 1px solid var(--hr-border-strong);
  font-size: 13px;
  background: #ffffff;
  outline: none;
}
.txt-input {
  flex: 1;
  min-width: 220px;
}
.bridge-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.bridge-inputs {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
}
@media (max-width: 960px) {
  .mcp-grid, .bridge-inputs { grid-template-columns: 1fr; }
}
</style>
