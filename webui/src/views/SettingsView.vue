<template>
  <div class="ng-page">
    <div class="ng-page-head">
      <div>
        <h1 class="ng-page-title">系统设置与模型治理</h1>
        <p class="ng-page-sub">管理 HR 角色权限、大模型接入、人事语义规则与 Token 成本观测。</p>
      </div>
      <div class="ng-segmented">
        <button :class="{ active: tab === 'members' }" @click="tab = 'members'">成员与角色</button>
        <button :class="{ active: tab === 'models' }" @click="tab = 'models'">模型配置</button>
        <button :class="{ active: tab === 'rules' }" @click="tab = 'rules'">助手规则</button>
        <button :class="{ active: tab === 'usage' }" @click="tab = 'usage'; loadUsage()">成本观测</button>
      </div>
    </div>

    <!-- Members -->
    <div v-if="tab === 'members'" class="ng-card">
      <div class="ng-card-head">
        <div>
          <h2 class="ng-card-title">三角色权限隔离清单</h2>
          <p class="ng-card-sub">HR 系统管理员与 HRBP 可访问管理台；普通员工（viewer）强制隔离至员工自助门户</p>
        </div>
      </div>
      <div v-for="m in members" :key="m.id || m.user_id" class="ng-list-row">
        <div style="display:flex;align-items:center;gap:12px">
          <div class="ng-avatar" :class="m.role === 'project_admin' ? 'emerald' : m.role === 'project_maintainer' ? 'indigo' : 'slate'">
            {{ (m.full_name || m.username || 'U').slice(0, 1) }}
          </div>
          <div>
            <div style="font-weight:600;font-size:14px">{{ m.full_name || m.username }}</div>
            <div style="font-size:12.5px;color:var(--hr-text-muted)">{{ m.username }} · {{ m.email || '—' }}</div>
          </div>
        </div>
        <span class="ng-chip" :class="m.role === 'project_admin' ? 'emerald' : m.role === 'project_maintainer' ? 'indigo' : ''">
          {{ roleName(m.role) }}
        </span>
      </div>
    </div>

    <!-- Models -->
    <div v-else-if="tab === 'models'" class="ng-card">
      <div class="ng-card-head">
        <div>
          <h2 class="ng-card-title">大语言模型与向量模型</h2>
          <p class="ng-card-sub">支持 DeepSeek、OpenAI 兼容接口或本地 Ollama；API Key 在数据库层启用 AES-256-GCM 静态加密</p>
        </div>
        <button class="ng-btn primary sm" @click="modelDialog = true">新增模型</button>
      </div>
      <div v-for="m in models" :key="m.id" class="ng-list-row">
        <div>
          <div style="display:flex;align-items:center;gap:8px">
            <strong style="font-size:14px">{{ m.name }}</strong>
            <span class="ng-chip">{{ m.category === 'embedding' ? 'Embedding' : 'LLM' }}</span>
            <span v-if="m.is_default" class="ng-chip emerald">默认模型</span>
          </div>
          <div style="font-size:12.5px;color:var(--hr-text-muted);margin-top:3px">
            {{ m.model_name }} · {{ m.api_base }}
          </div>
        </div>
        <button class="ng-btn sm" @click="testModel(m)">测试连通性</button>
      </div>
    </div>

    <!-- Agent Rules -->
    <div v-else-if="tab === 'rules'" class="ng-card ng-card-body">
      <div class="ng-split" style="padding-top:4px">
        <div class="ng-split-left">
          <h3>HR 智能体行为红线</h3>
          <p>约束人事助手的回答口径、隐私脱敏原则以及审批单起草规范。</p>
        </div>
        <div>
          <el-input v-model="agentRules.system_rules" type="textarea" :rows="5" />
          <div style="margin-top:12px">
            <button class="ng-btn primary" @click="saveRules">保存行为规范</button>
          </div>
        </div>
      </div>
    </div>

    <!-- Usage -->
    <div v-else-if="tab === 'usage'" class="ng-card">
      <div class="ng-card-head">
        <div>
          <h2 class="ng-card-title">LLM 推理调用与 Token 观测</h2>
          <p class="ng-card-sub">汇总智能人事助手与制度问答的调用频次与耗时</p>
        </div>
      </div>
      <div class="ng-card-body">
        <div class="usage-kpis">
          <div class="u-box"><span>总调用次数</span><strong>{{ usage.summary?.total_calls || 0 }}</strong></div>
          <div class="u-box"><span>累计 Tokens</span><strong>{{ usage.summary?.total_tokens || 0 }}</strong></div>
          <div class="u-box"><span>平均耗时</span><strong>{{ Math.round(usage.summary?.avg_latency_ms || 0) }} ms</strong></div>
        </div>
      </div>
    </div>

    <el-dialog v-model="modelDialog" title="新增大模型配置" width="480px" append-to-body>
      <el-form label-position="top">
        <el-form-item label="显示名称"><el-input v-model="newModel.name" placeholder="例如：DeepSeek-V3 生产环境" /></el-form-item>
        <el-form-item label="模型标识"><el-input v-model="newModel.model_name" placeholder="deepseek-chat" /></el-form-item>
        <el-form-item label="API Base URL"><el-input v-model="newModel.api_base" placeholder="https://api.deepseek.com/v1" /></el-form-item>
        <el-form-item label="API Key（自动 AES-256-GCM 加密存储）"><el-input v-model="newModel.api_key" type="password" /></el-form-item>
      </el-form>
      <template #footer>
        <button class="ng-btn" @click="modelDialog = false">取消</button>
        <button class="ng-btn primary" style="margin-left:8px" @click="createModel">保存模型</button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../api/client.js';
import { useHrStore } from '../stores/hr.js';

const store = useHrStore();
const tab = ref('members');
const members = ref([]);
const models = ref([]);
const agentRules = ref({ system_rules: '', output_format: '' });
const usage = ref({ summary: {} });

const modelDialog = ref(false);
const newModel = ref({
  name: '',
  provider: 'openai-compatible',
  category: 'llm',
  model_name: 'deepseek-chat',
  api_base: 'https://api.deepseek.com/v1',
  api_key: '',
  is_default: true,
});

function roleName(r) {
  if (r === 'project_admin') return 'HR 系统管理员';
  if (r === 'project_maintainer') return 'HRBP 维护者';
  return '普通员工（仅自助门户）';
}

async function loadAll() {
  const [memRes, modRes, agRes] = await Promise.all([
    api.get(`/api/projects/${store.projectId}/members`),
    api.get(`/api/models?project_id=${store.projectId}`),
    api.get(`/api/projects/${store.projectId}/agent-settings`),
  ]);
  members.value = memRes.items || memRes || [];
  models.value = modRes.items || modRes || [];
  agentRules.value = agRes || { system_rules: '', output_format: '' };
}

async function loadUsage() {
  const res = await api.get('/api/admin/llm-usage');
  usage.value = res || { summary: {} };
}

async function testModel(m) {
  try {
    const res = await api.post('/api/admin/models/test', {
      model_id: m.id,
      api_base: m.api_base,
      model_name: m.model_name,
      category: m.category || 'llm',
    });
    ElMessage.success(res.reachable ? `模型连通正常（${res.latency_ms}ms）` : (res.message || res.error || '当前未配置有效 API Key，已启用本地兜底推理'));
  } catch (err) {
    ElMessage.warning(err.message);
  }
}

async function createModel() {
  try {
    await api.post('/api/admin/models', { ...newModel.value, project_id: store.projectId });
    ElMessage.success('模型配置已加密保存');
    modelDialog.value = false;
    await loadAll();
  } catch (err) {
    ElMessage.error(err.message);
  }
}

async function saveRules() {
  await api.put(`/api/projects/${store.projectId}/agent-settings`, agentRules.value);
  ElMessage.success('HR 智能体行为规范已保存');
}

onMounted(loadAll);
</script>

<style scoped>
.usage-kpis {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 14px;
}
.u-box {
  padding: 16px;
  border-radius: 10px;
  border: 1px solid var(--hr-border);
  background: #f8fafc;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.u-box span { font-size: 12px; color: var(--hr-text-muted); }
.u-box strong { font-size: 22px; color: var(--hr-text); }
</style>
