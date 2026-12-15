<template>
  <div class="portal-page">
    <header class="portal-header">
      <div class="portal-brand">
        <div class="portal-logo">HR</div>
        <div>
          <div class="portal-title">NeiGong-HR · 员工自助门户</div>
          <div class="portal-sub">星河数智科技 · 制度咨询与人事自助办理</div>
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:10px">
        <span class="ng-chip emerald">全员安全隔离通道</span>
        <button v-if="store.isHrManager" class="ng-btn sm" @click="router.push('/cockpit')">返回 HR 管理台</button>
        <div class="portal-user">{{ store.user?.full_name || store.user?.username }}</div>
        <button class="ng-btn sm" @click="doLogout">退出</button>
      </div>
    </header>

    <main class="portal-main">
      <!-- Greeting & Quick Profile Banner -->
      <section class="portal-hero">
        <div>
          <h1>你好，{{ displayName }}</h1>
          <p>
            有任何考勤休假、年终奖、晋升、转正或合同制度疑问，都可以直接向制度助手提问；也可以在线一键申请在职证明或休假。
          </p>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          <button class="ng-btn emerald" @click="openApply('employment_cert')">申请在职 / 收入证明</button>
          <button class="ng-btn portal-btn-light" @click="openApply('leave_request')">提交休假 / 调休申请</button>
        </div>
      </section>

      <div class="portal-grid">
        <!-- Left: Policy Q&A Box (Strictly Policy KB Only!) -->
        <section class="ng-card portal-qa">
          <div class="ng-card-head">
            <div>
              <h2 class="ng-card-title">人事制度智能问答</h2>
              <p class="ng-card-sub">每条回答均附《制度文档》与页码依据 · 严禁访问任何花名册与薪酬数据</p>
            </div>
          </div>

          <div class="portal-chat-body">
            <div v-if="!qaMessages.length" class="portal-presets">
              <div style="font-size:13px;color:var(--hr-text-muted);margin-bottom:10px">常见员工咨询：</div>
              <div class="preset-chips">
                <button v-for="q in portalPresets" :key="q" class="p-chip" @click="askPolicy(q)">{{ q }}</button>
              </div>
            </div>

            <div v-for="(m, idx) in qaMessages" :key="idx" class="p-msg" :class="m.role">
              <div class="p-msg-who">{{ m.role === 'user' ? displayName : '制度问答助手' }}</div>
              <div class="ng-md" v-html="renderMd(m.content)"></div>
              <div v-if="m.citations?.length" class="p-cits">
                <span v-for="c in m.citations" :key="c.index" class="ng-chip emerald">
                  [{{ c.index }}] 《{{ c.filename }}》P{{ c.page_no }}
                </span>
              </div>
            </div>

            <div v-if="asking" class="p-msg assistant" style="color:var(--hr-text-muted)">正在翻阅人事制度文档并核对页码...</div>
          </div>

          <form class="portal-input" @submit.prevent="askPolicy()">
            <input v-model="questionInput" type="text" placeholder="输入制度问题，例如：我有几天年假？带薪病假怎么申请？" :disabled="asking" />
            <button type="submit" class="ng-btn primary" :disabled="asking || !questionInput.trim()">咨询制度</button>
          </form>
        </section>

        <!-- Right: Service Guide + My Requests -->
        <section class="portal-right">
          <div class="ng-card">
            <div class="ng-card-head">
              <h2 class="ng-card-title">常用人事服务指南</h2>
            </div>
            <div class="guide-grid">
              <button class="guide-item" @click="askPolicy('公司弹性打卡时间和迟到豁免规则是什么？')">
                <strong>考勤与弹性打卡</strong>
                <span>09:00–10:00 弹性 · 3 次免扣豁免</span>
              </button>
              <button class="guide-item" @click="askPolicy('法定年假和司龄福利年假怎么计算？')">
                <strong>年假与福利假期</strong>
                <span>法定 5–15 天 + 司龄最高 5 天</span>
              </button>
              <button class="guide-item" @click="askPolicy('带薪病假、婚假、产假和育儿假分别是多少天？')">
                <strong>病假 / 婚育假期</strong>
                <span>每月 1 天全薪病假 · 婚假 10 天</span>
              </button>
              <button class="guide-item" @click="askPolicy('员工职级晋升条件与评审窗口是什么时候？')">
                <strong>职级晋升与评审</strong>
                <span>4 月与 10 月双通道评议窗口</span>
              </button>
            </div>
          </div>

          <div class="ng-card" style="margin-top:16px">
            <div class="ng-card-head">
              <div>
                <h2 class="ng-card-title">我的自助申请进度</h2>
                <p class="ng-card-sub">提交后直达 HR 变更审批台审核办理</p>
              </div>
              <button class="ng-btn sm" @click="loadMyRequests">刷新</button>
            </div>
            <div v-if="!myRequests.length" class="ng-card-body" style="color:var(--hr-text-muted);font-size:13px">
              您尚未提交过自助申请，可点击上方按钮快速发起。
            </div>
            <div v-for="r in myRequests" :key="r.id" class="ng-list-row">
              <div>
                <div style="font-size:13.5px;font-weight:600">{{ r.title }}</div>
                <div style="font-size:12px;color:var(--hr-text-muted);margin-top:3px">{{ r.executed_summary || r.reason }}</div>
              </div>
              <span class="ng-chip" :class="r.status === 'approved' ? 'emerald' : r.status === 'rejected' ? 'red' : 'amber'">
                {{ r.status === 'approved' ? '已办结' : r.status === 'rejected' ? '已驳回' : 'HR 审核中' }}
              </span>
            </div>
          </div>
        </section>
      </div>
    </main>

    <!-- Self-Service Application Dialog -->
    <el-dialog
      v-model="applyDialog"
      :title="applyForm.request_type === 'employment_cert' ? '申请在职 / 收入证明' : '提交休假 / 调休申请'"
      width="460px"
      append-to-body
    >
      <el-form label-position="top">
        <template v-if="applyForm.request_type === 'employment_cert'">
          <el-form-item label="证明用途">
            <el-input v-model="applyForm.purpose" placeholder="例如：境外签证、落户办理、房贷审核、银行开户" />
          </el-form-item>
        </template>
        <template v-else>
          <el-form-item label="假期类型">
            <el-select v-model="applyForm.leave_type" style="width:100%">
              <el-option value="年假" label="年假" />
              <el-option value="带薪病假" label="带薪病假" />
              <el-option value="调休假" label="调休假" />
              <el-option value="婚假/育儿假" label="婚假 / 育儿假" />
            </el-select>
          </el-form-item>
          <el-form-item label="申请天数">
            <el-input-number v-model="applyForm.days" :min="0.5" :max="15" :step="0.5" style="width:100%" />
          </el-form-item>
        </template>
        <el-form-item label="补充说明">
          <el-input v-model="applyForm.reason" type="textarea" :rows="3" placeholder="填写日期范围或特殊说明..." />
        </el-form-item>
      </el-form>
      <template #footer>
        <button class="ng-btn" @click="applyDialog = false">取消</button>
        <button class="ng-btn emerald" style="margin-left:8px" @click="submitApply">提交 HR 审核</button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { marked } from 'marked';
import { ElMessage } from 'element-plus';
import { api } from '../api/client.js';
import { useHrStore } from '../stores/hr.js';

const router = useRouter();
const store = useHrStore();

const displayName = computed(() => store.employeeProfile?.full_name || store.user?.full_name || store.user?.username || '同事');

const qaMessages = ref([]);
const questionInput = ref('');
const asking = ref(false);
const myRequests = ref([]);

const applyDialog = ref(false);
const applyForm = ref({
  request_type: 'employment_cert',
  purpose: '签证办理',
  leave_type: '年假',
  days: 1,
  reason: '',
});

const portalPresets = [
  '法定年假和司龄福利年假怎么计算？',
  '每月带薪病假有几天？需要什么证明？',
  '在职证明一般几个工作日签发？',
  '试用期转正评估需要提前多久启动？',
];

function renderMd(t) {
  return marked.parse(String(t || ''));
}

async function askPolicy(qOverride) {
  const q = String(qOverride ?? questionInput.value).trim();
  if (!q || asking.value) return;
  questionInput.value = '';
  qaMessages.value.push({ role: 'user', content: q });
  asking.value = true;
  try {
    const res = await api.post('/api/hr/portal/ask', { question: q });
    qaMessages.value.push({
      role: 'assistant',
      content: res.content,
      citations: res.citations || [],
    });
  } catch (err) {
    qaMessages.value.push({ role: 'assistant', content: `查询失败：${err.message}` });
  } finally {
    asking.value = false;
  }
}

function openApply(type) {
  applyForm.value = {
    request_type: type,
    purpose: '境外商务签证办理',
    leave_type: '年假',
    days: 1,
    reason: '',
  };
  applyDialog.value = true;
}

async function submitApply() {
  const isCert = applyForm.value.request_type === 'employment_cert';
  const payload = isCert
    ? { purpose: applyForm.value.purpose || '常规在职证明', include_salary: false }
    : { leave_type: applyForm.value.leave_type, days: applyForm.value.days };
  try {
    await api.post('/api/hr/approvals', {
      request_type: applyForm.value.request_type,
      reason: applyForm.value.reason || (isCert ? `申请开具在职证明（${applyForm.value.purpose}）` : `申请${applyForm.value.leave_type} ${applyForm.value.days} 天`),
      source: 'employee_portal',
      payload,
    });
    ElMessage.success('申请已提交至 HR 变更审批台，请等待审核');
    applyDialog.value = false;
    await loadMyRequests();
  } catch (err) {
    ElMessage.error(err.message);
  }
}

async function loadMyRequests() {
  const res = await api.get('/api/hr/approvals?status=all');
  myRequests.value = res.items || [];
}

function doLogout() {
  store.logout();
  router.push('/login');
}

onMounted(loadMyRequests);
</script>

<style scoped>
.portal-page {
  min-height: 100vh;
  background: var(--hr-bg);
}
.portal-header {
  height: 60px;
  background: #ffffff;
  border-bottom: 1px solid var(--hr-border);
  padding: 0 32px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.portal-brand {
  display: flex;
  align-items: center;
  gap: 11px;
}
.portal-logo {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: linear-gradient(135deg, #059669 0%, #0f172a 100%);
  color: #ffffff;
  font-weight: 800;
  font-size: 13px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.portal-title {
  font-size: 15px;
  font-weight: 700;
}
.portal-sub {
  font-size: 11.5px;
  color: var(--hr-text-muted);
}
.portal-user {
  font-size: 13px;
  font-weight: 600;
  color: var(--hr-text-secondary);
}

.portal-main {
  max-width: 1200px;
  margin: 0 auto;
  padding: 28px 28px 48px;
}
.portal-hero {
  background: #0f172a;
  color: #ffffff;
  border-radius: 16px;
  padding: 26px 28px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  flex-wrap: wrap;
  margin-bottom: 22px;
}
.portal-hero h1 {
  margin: 0;
  font-size: 24px;
  font-weight: 700;
}
.portal-hero p {
  margin: 8px 0 0;
  font-size: 13.5px;
  color: #cbd5e1;
  max-width: 620px;
  line-height: 1.6;
}
.portal-btn-light {
  background: #ffffff;
  color: #0f172a;
  border-color: #ffffff;
  font-weight: 600;
}
.portal-btn-light:hover {
  background: #f1f5f9;
}

.portal-grid {
  display: grid;
  grid-template-columns: 1.35fr 0.85fr;
  gap: 18px;
  align-items: start;
}
.portal-qa {
  display: flex;
  flex-direction: column;
  min-height: 500px;
}
.portal-chat-body {
  flex: 1;
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  max-height: 460px;
  overflow-y: auto;
}
.preset-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.p-chip {
  padding: 8px 13px;
  border-radius: 10px;
  border: 1px solid var(--hr-border);
  background: #f8fafc;
  font-size: 13px;
  color: var(--hr-text);
  cursor: pointer;
}
.p-chip:hover {
  border-color: #059669;
  background: #ecfdf5;
}
.p-msg {
  padding: 12px 15px;
  border-radius: 11px;
  border: 1px solid var(--hr-border);
  background: #ffffff;
  font-size: 13.5px;
}
.p-msg.user {
  background: #f8fafc;
}
.p-msg-who {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--hr-text-muted);
  margin-bottom: 4px;
}
.p-cits {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  margin-top: 10px;
}
.portal-input {
  display: flex;
  gap: 10px;
  padding: 14px 18px;
  border-top: 1px solid var(--hr-border);
}
.portal-input input {
  flex: 1;
  padding: 9px 13px;
  border-radius: 9px;
  border: 1px solid var(--hr-border-strong);
  font-size: 13.5px;
  outline: none;
}
.portal-input input:focus {
  border-color: #059669;
}

.guide-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px;
  padding: 14px;
}
.guide-item {
  text-align: left;
  padding: 12px 13px;
  border-radius: 10px;
  border: 1px solid var(--hr-border);
  background: #f8fafc;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.guide-item:hover {
  border-color: #059669;
  background: #ecfdf5;
}
.guide-item strong {
  font-size: 13px;
  color: var(--hr-text);
}
.guide-item span {
  font-size: 11.5px;
  color: var(--hr-text-muted);
}

@media (max-width: 960px) {
  .portal-grid { grid-template-columns: 1fr; }
}
</style>
