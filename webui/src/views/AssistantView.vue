<template>
  <div class="ng-page asst-page">
    <div class="ng-page-head">
      <div>
        <h1 class="ng-page-title">智能人事助手</h1>
        <p class="ng-page-sub">一站式完成组织编制问数、人事制度页码溯源，或起草写前人工审批单。</p>
      </div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
        <div class="ng-segmented">
          <button :class="{ active: mode === 'auto' }" @click="mode = 'auto'">智能混合</button>
          <button :class="{ active: mode === 'ask_data' }" @click="mode = 'ask_data'">组织问数</button>
          <button :class="{ active: mode === 'ask_doc' }" @click="mode = 'ask_doc'">制度溯源</button>
        </div>
        <select v-if="kbs.length && mode !== 'ask_data'" v-model="selectedKbId" class="kb-select">
          <option value="">全部知识库（含 HR 内部）</option>
          <option v-for="kb in kbs" :key="kb.id" :value="kb.id">{{ kb.name }}</option>
        </select>
        <button class="ng-btn" @click="openProposalDialog">起草人事变更单</button>
        <button class="ng-btn" @click="resetSession">新对话</button>
      </div>
    </div>

    <div class="ng-card asst-shell">
      <div ref="msgBox" class="asst-messages">
        <div v-if="!messages.length" class="asst-empty">
          <div class="asst-empty-badge">NeiGong-HR 智能体</div>
          <h2>请问今天需要分析哪项组织指标或核查哪条人事制度？</h2>
          <p>支持自动识别「人事数据 + 制度条款」复合问题，敏感字段默认脱敏，所有写操作均先提交至审批台。</p>
          <div class="preset-grid">
            <button v-for="q in presets" :key="q" class="preset-card" @click="sendQuestion(q)">
              {{ q }}
            </button>
          </div>
        </div>

        <div v-for="(m, idx) in messages" :key="idx" class="msg-row" :class="m.role">
          <div class="ng-avatar" :class="m.role === 'user' ? 'slate' : 'emerald'">
            {{ m.role === 'user' ? 'HR' : 'AI' }}
          </div>
          <div class="msg-bubble">
            <div v-if="m.routed_mode" style="margin-bottom:8px;display:flex;gap:6px;flex-wrap:wrap">
              <span class="ng-chip" :class="m.routed_mode === 'hybrid' ? 'indigo' : m.routed_mode === 'ask_doc' ? 'emerald' : 'dark'">
                {{ m.routed_mode === 'hybrid' ? '数据 + 制度双引擎协同' : m.routed_mode === 'ask_doc' ? '制度知识库溯源' : '只读 SQL 问数' }}
              </span>
              <span v-if="m.result_json?.masked_columns?.length" class="ng-chip amber">
                已脱敏列：{{ m.result_json.masked_columns.join(', ') }}
              </span>
            </div>

            <div class="ng-md" v-html="renderMd(m.content)"></div>

            <!-- Interactive Chart -->
            <MiniChart v-if="m.chart_json && m.chart_json.data?.length" :spec="m.chart_json" />

            <!-- Result Table Preview -->
            <div v-if="m.result_json?.rows?.length" class="res-table-wrap">
              <div class="res-table-head">
                <span>查询结果明细（共 {{ m.result_json.rows.length }} 行）</span>
                <button v-if="m.sql_query" class="ng-btn sm" @click="m._showSql = !m._showSql">
                  {{ m._showSql ? '收起 SQL' : '查看只读 SQL' }}
                </button>
              </div>
              <pre v-if="m._showSql && m.sql_query" class="ng-code" style="margin:8px 0">{{ m.sql_query }}</pre>
              <div class="res-scroll">
                <table class="res-table">
                  <thead>
                    <tr>
                      <th v-for="col in m.result_json.columns" :key="col">{{ col }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="(row, rIdx) in m.result_json.rows.slice(0, 20)" :key="rIdx">
                      <td v-for="col in m.result_json.columns" :key="col">{{ formatCell(row[col]) }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <!-- Citations -->
            <div v-if="m.citations_json?.length" class="cit-bar">
              <span class="cit-label">制度依据：</span>
              <button
                v-for="c in m.citations_json"
                :key="c.index"
                class="cit-chip"
                @click="openCitation(c)"
              >
                [{{ c.index }}] {{ c.filename }} · P{{ c.page_no }}
              </button>
            </div>

            <!-- Trace Toggle -->
            <div v-if="m.trace_json?.length" style="margin-top:10px">
              <button class="trace-toggle" @click="m._showTrace = !m._showTrace">
                {{ m._showTrace ? '收起推理步骤' : `查看执行轨迹（${m.trace_json.length} 步）` }}
              </button>
              <div v-if="m._showTrace" class="trace-list">
                <div v-for="(t, tIdx) in m.trace_json" :key="tIdx" class="trace-item">
                  <span class="trace-step">#{{ tIdx + 1 }}</span>
                  <span>{{ t.summary }}</span>
                </div>
              </div>
            </div>

            <!-- Followups -->
            <div v-if="m.followups?.length" class="followup-row">
              <button v-for="f in m.followups" :key="f" class="followup-btn" @click="sendQuestion(f)">
                {{ f }}
              </button>
            </div>
          </div>
        </div>

        <div v-if="sending" class="msg-row assistant">
          <div class="ng-avatar emerald">AI</div>
          <div class="msg-bubble" style="color:var(--hr-text-muted)">正在并行调度人事语义层与制度知识库...</div>
        </div>
      </div>

      <form class="asst-input-bar" @submit.prevent="sendQuestion()">
        <input
          v-model="inputText"
          type="text"
          placeholder="输入人事问题，例如：统计各部门在岗人数与编制执行率，或查询试用期转正审批流程..."
          :disabled="sending"
        />
        <button type="submit" class="ng-btn primary" :disabled="sending || !inputText.trim()">发送提问</button>
      </form>
    </div>

    <!-- Citation Page Drawer -->
    <el-drawer v-model="citDrawer" title="制度原件页码溯源" size="520px" append-to-body>
      <div v-if="activeCitation">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:14px">
          <div>
            <div style="font-weight:700;font-size:15px">{{ activeCitation.filename }}</div>
            <div style="font-size:12.5px;color:var(--hr-text-muted);margin-top:2px">第 {{ activeCitation.page_no }} 页 · {{ activeCitation.heading }}</div>
          </div>
          <span class="ng-chip emerald">P{{ activeCitation.page_no }}</span>
        </div>
        <div class="ng-card ng-card-body" style="white-space:pre-wrap;line-height:1.7;font-size:13.5px;background:#f8fafc">
          {{ activeCitation.snippet }}
        </div>
      </div>
    </el-drawer>

    <!-- Propose HR Change Request Dialog -->
    <el-dialog v-model="proposalDialog" title="起草人事变更审批单（人工复核后生效）" width="520px" append-to-body>
      <el-form label-position="top">
        <el-form-item label="变更类型">
          <el-select v-model="proposal.request_type" style="width:100%">
            <el-option value="confirm_probation" label="试用期转正" />
            <el-option value="transfer" label="部门调岗" />
            <el-option value="salary_adjust" label="薪酬调整" />
            <el-option value="offboard" label="离职办理" />
          </el-select>
        </el-form-item>
        <el-form-item label="目标员工工号（如 EMP007）">
          <el-input v-model.trim="proposal.target_emp_no" placeholder="EMP007" />
        </el-form-item>
        <el-form-item v-if="proposal.request_type === 'transfer'" label="目标部门编码（ENG / PROD / OPS / GROWTH / FIN / HR）">
          <el-input v-model.trim="proposal.new_dept_code" placeholder="OPS" />
        </el-form-item>
        <el-form-item v-if="proposal.request_type === 'transfer'" label="新岗位名称（可选）">
          <el-input v-model.trim="proposal.new_job_title" placeholder="例如：高级增长专员" />
        </el-form-item>
        <el-form-item v-if="proposal.request_type === 'salary_adjust'" label="调整后月薪（仅写入审批快照）">
          <el-input-number v-model="proposal.new_salary" :min="3000" :step="1000" style="width:100%" />
        </el-form-item>
        <el-form-item label="变更原因与评估依据">
          <el-input v-model="proposal.reason" type="textarea" :rows="3" placeholder="说明评估结果、面谈记录或审批依据..." />
        </el-form-item>
      </el-form>
      <template #footer>
        <button class="ng-btn" @click="proposalDialog = false">取消</button>
        <button class="ng-btn primary" style="margin-left:8px" @click="submitProposal">提交至变更审批台</button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, nextTick, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { marked } from 'marked';
import { ElMessage } from 'element-plus';
import { api } from '../api/client.js';
import { useHrStore } from '../stores/hr.js';
import MiniChart from '../components/MiniChart.vue';

const route = useRoute();
const store = useHrStore();

const mode = ref('auto');
const kbs = ref([]);
const selectedKbId = ref('');
const sessionId = ref('');
const messages = ref([]);
const inputText = ref('');
const sending = ref(false);
const msgBox = ref(null);

const citDrawer = ref(false);
const activeCitation = ref(null);

const proposalDialog = ref(false);
const proposal = ref({
  request_type: 'confirm_probation',
  target_emp_no: 'EMP015',
  new_dept_code: 'OPS',
  new_job_title: '',
  new_salary: 30000,
  reason: '',
});

const presets = [
  '统计各部门在岗人数、编制预算与编制执行率',
  '查询当前试用期员工名单及到期日，并说明转正考核流程',
  '按部门统计最近一个月人均加班时长与迟到次数',
  '员工法定年假和司龄福利年假怎么计算？',
];

function renderMd(text) {
  return marked.parse(String(text || ''));
}

function formatCell(val) {
  if (val === null || val === undefined) return '—';
  const s = String(val);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(s)) return s.slice(0, 10);
  return s;
}

function openCitation(c) {
  activeCitation.value = c;
  citDrawer.value = true;
}

function resetSession() {
  sessionId.value = '';
  messages.value = [];
}

function openProposalDialog() {
  proposalDialog.value = true;
}

async function submitProposal() {
  if (!proposal.value.target_emp_no || !proposal.value.reason.trim()) {
    ElMessage.warning('请填写员工工号和变更原因');
    return;
  }
  const payload = {};
  if (proposal.value.request_type === 'transfer') {
    payload.new_dept_code = proposal.value.new_dept_code;
    payload.new_job_title = proposal.value.new_job_title;
  } else if (proposal.value.request_type === 'salary_adjust') {
    payload.new_salary = proposal.value.new_salary;
  } else if (proposal.value.request_type === 'confirm_probation') {
    payload.new_status = '在职';
  }
  try {
    await api.post('/api/hr/approvals', {
      request_type: proposal.value.request_type,
      target_emp_no: proposal.value.target_emp_no,
      reason: proposal.value.reason,
      source: 'hr_assistant',
      payload,
    });
    ElMessage.success('已提交至变更审批台（待人工复核后生效）');
    proposalDialog.value = false;
    store.pendingApprovalsCount += 1;
  } catch (err) {
    ElMessage.error(err.message);
  }
}

async function sendQuestion(qOverride) {
  const q = String(qOverride ?? inputText.value).trim();
  if (!q || sending.value) return;
  inputText.value = '';
  messages.value.push({ role: 'user', content: q });
  sending.value = true;
  await nextTick();
  if (msgBox.value) msgBox.value.scrollTop = msgBox.value.scrollHeight;

  try {
    const data = await api.post('/api/hr/assistant/ask', {
      question: q,
      mode: mode.value,
      kb_id: selectedKbId.value || undefined,
      session_id: sessionId.value || undefined,
    });
    sessionId.value = data.session_id || sessionId.value;
    messages.value.push({
      ...data.message,
      _showSql: false,
      _showTrace: false,
    });
  } catch (err) {
    messages.value.push({
      role: 'assistant',
      content: `查询执行失败：${err.message}`,
    });
  } finally {
    sending.value = false;
    await nextTick();
    if (msgBox.value) msgBox.value.scrollTop = msgBox.value.scrollHeight;
  }
}

onMounted(async () => {
  try {
    const res = await api.get('/api/hr/knowledge-bases');
    kbs.value = res.items || [];
  } catch {}
  const q = String(route.query.q || '').trim();
  if (q) sendQuestion(q);
});
</script>

<style scoped>
.asst-page {
  display: flex;
  flex-direction: column;
  height: calc(100vh - 54px);
  padding-bottom: 20px;
}
.kb-select {
  padding: 7px 11px;
  border-radius: 9px;
  border: 1px solid var(--hr-border-strong);
  background: #ffffff;
  font-size: 12.5px;
  color: var(--hr-text);
  outline: none;
}
.asst-shell {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.asst-messages {
  flex: 1;
  overflow-y: auto;
  padding: 24px 28px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.asst-empty {
  margin: auto;
  max-width: 720px;
  text-align: center;
  padding: 24px 12px;
}
.asst-empty-badge {
  display: inline-block;
  padding: 4px 12px;
  border-radius: 999px;
  background: #ecfdf5;
  color: #047857;
  font-size: 12px;
  font-weight: 600;
  margin-bottom: 12px;
}
.asst-empty h2 {
  margin: 0 0 8px;
  font-size: 21px;
  font-weight: 700;
}
.asst-empty p {
  margin: 0 0 24px;
  font-size: 13.5px;
  color: var(--hr-text-muted);
}
.preset-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px;
  text-align: left;
}
.preset-card {
  padding: 13px 15px;
  border-radius: 10px;
  border: 1px solid var(--hr-border);
  background: #f8fafc;
  font-size: 13px;
  color: var(--hr-text);
  cursor: pointer;
  transition: all 0.14s ease;
  line-height: 1.5;
}
.preset-card:hover {
  background: #ffffff;
  border-color: #0f172a;
}

.msg-row {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}
.msg-bubble {
  flex: 1;
  min-width: 0;
  padding: 14px 18px;
  border-radius: 12px;
  border: 1px solid var(--hr-border);
  background: #ffffff;
  font-size: 14px;
}
.msg-row.user .msg-bubble {
  background: #f8fafc;
  border-color: #cbd5e1;
}

.res-table-wrap {
  margin-top: 12px;
  border: 1px solid var(--hr-border);
  border-radius: 10px;
  padding: 10px 12px;
  background: #f8fafc;
}
.res-table-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--hr-text-secondary);
  margin-bottom: 8px;
}
.res-scroll {
  overflow-x: auto;
  background: #ffffff;
  border-radius: 8px;
  border: 1px solid var(--hr-border);
}
.res-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
}
.res-table th, .res-table td {
  padding: 8px 12px;
  text-align: left;
  border-bottom: 1px solid var(--hr-border);
  white-space: nowrap;
}
.res-table th {
  background: #f8fafc;
  font-weight: 600;
  color: var(--hr-text-secondary);
}

.cit-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px dashed var(--hr-border);
}
.cit-label {
  font-size: 12px;
  color: var(--hr-text-muted);
}
.cit-chip {
  border: 1px solid #a7f3d0;
  background: #ecfdf5;
  color: #047857;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 12px;
  cursor: pointer;
}
.cit-chip:hover {
  background: #d1fae5;
}

.trace-toggle {
  border: none;
  background: transparent;
  color: var(--hr-text-muted);
  font-size: 12px;
  cursor: pointer;
  padding: 0;
}
.trace-list {
  margin-top: 8px;
  padding: 10px 12px;
  border-radius: 8px;
  background: #f8fafc;
  border: 1px solid var(--hr-border);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.trace-item {
  display: flex;
  gap: 8px;
  font-size: 12px;
  color: var(--hr-text-secondary);
}
.trace-step {
  font-weight: 700;
  color: #059669;
}

.followup-row {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 12px;
}
.followup-btn {
  border: 1px solid var(--hr-border);
  background: #f8fafc;
  color: var(--hr-text-secondary);
  padding: 5px 11px;
  border-radius: 999px;
  font-size: 12px;
  cursor: pointer;
}
.followup-btn:hover {
  border-color: #0f172a;
  color: var(--hr-text);
  background: #ffffff;
}

.asst-input-bar {
  display: flex;
  gap: 10px;
  padding: 14px 18px;
  border-top: 1px solid var(--hr-border);
  background: #ffffff;
}
.asst-input-bar input {
  flex: 1;
  padding: 10px 14px;
  border-radius: 10px;
  border: 1px solid var(--hr-border-strong);
  font-size: 14px;
  outline: none;
}
.asst-input-bar input:focus {
  border-color: #0f172a;
}
</style>
