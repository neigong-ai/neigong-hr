<template>
  <div class="ng-page">
    <div class="ng-page-head">
      <div>
        <h1 class="ng-page-title">变更审批台</h1>
        <p class="ng-page-sub">Human-in-the-Loop 安全治理：AI 助手、MCP 外部调用与员工自助提交的所有人事变更，均须经 HR 人工核对前后快照后批准落库。</p>
      </div>
      <div class="ng-segmented">
        <button :class="{ active: activeTab === 'approvals' }" @click="activeTab = 'approvals'">审批队列</button>
        <button :class="{ active: activeTab === 'audit' }" @click="activeTab = 'audit'; loadAudit()">操作审计日志</button>
      </div>
    </div>

    <template v-if="activeTab === 'approvals'">
      <div style="display:flex;gap:8px;margin-bottom:16px">
        <button class="filter-chip" :class="{ active: statusFilter === 'pending' }" @click="statusFilter = 'pending'; loadApprovals()">待人工审批</button>
        <button class="filter-chip" :class="{ active: statusFilter === 'approved' }" @click="statusFilter = 'approved'; loadApprovals()">已批准执行</button>
        <button class="filter-chip" :class="{ active: statusFilter === 'rejected' }" @click="statusFilter = 'rejected'; loadApprovals()">已驳回</button>
        <button class="filter-chip" :class="{ active: statusFilter === 'all' }" @click="statusFilter = 'all'; loadApprovals()">全部记录</button>
      </div>

      <div v-if="!items.length" class="ng-card ng-card-body" style="color:var(--hr-text-muted)">
        当前筛选条件下暂无审批记录。
      </div>

      <div class="approval-list">
        <div v-for="item in items" :key="item.id" class="ng-card approval-card">
          <div class="ng-card-head">
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
              <span class="ng-chip" :class="item.status === 'pending' ? 'amber' : item.status === 'approved' ? 'emerald' : 'red'">
                {{ item.status === 'pending' ? '待人工复核' : item.status === 'approved' ? '已批准并落库' : '已驳回' }}
              </span>
              <span style="font-size:15px;font-weight:700">{{ item.title }}</span>
              <span class="ng-chip">{{ item.request_type_label }}</span>
              <span class="ng-chip indigo">来源：{{ sourceLabel(item.source) }}</span>
            </div>
            <span style="font-size:12px;color:var(--hr-text-muted)">{{ formatDate(item.created_at) }}</span>
          </div>

          <div class="ng-card-body">
            <div class="meta-line">
              <span>发起人：<strong>{{ item.requester_name }}</strong></span>
              <span v-if="item.target_emp_no">目标员工：<strong>{{ item.target_emp_name }}（{{ item.target_emp_no }}）</strong></span>
            </div>
            <p class="reason-box">{{ item.reason || '无补充说明' }}</p>

            <!-- Before / After Diff Snapshot -->
            <div class="diff-grid">
              <div class="diff-box">
                <div class="diff-title">变更前档案快照</div>
                <div class="diff-kv" v-if="Object.keys(item.before_snapshot || {}).length">
                  <div>部门：{{ item.before_snapshot.dept_name || '—' }}</div>
                  <div>岗位 / 职级：{{ item.before_snapshot.job_title || '—' }} · {{ item.before_snapshot.job_level || '—' }}</div>
                  <div>状态：{{ item.before_snapshot.status || '—' }}</div>
                </div>
                <div v-else class="diff-kv">常规自助申请（无档案前置修改）</div>
              </div>
              <div class="diff-box after">
                <div class="diff-title">拟执行变更内容</div>
                <div class="diff-kv">
                  <div v-for="(val, key) in item.payload_json" :key="key">
                    {{ payloadKeyLabel(key) }}：<strong>{{ val }}</strong>
                  </div>
                </div>
              </div>
            </div>

            <div v-if="item.executed_summary" class="exec-banner" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
              <span>✓ 执行结果：{{ item.executed_summary }}（审批人：{{ item.reviewer_name }}）</span>
              <button
                v-if="item.payload_json?.cert_no"
                class="ng-btn sm emerald"
                @click="openCertPdf(item.payload_json.cert_no)"
              >
                下载待盖章 PDF
              </button>
            </div>
            <div v-else-if="item.status === 'rejected'" class="reject-banner">
              已驳回：{{ item.review_note }}（审批人：{{ item.reviewer_name }}）
            </div>

            <div v-if="item.status === 'pending'" class="action-row">
              <button class="ng-btn emerald" @click="openReview(item, 'approve')">核对并批准执行</button>
              <button class="ng-btn danger-ghost" @click="openReview(item, 'reject')">驳回申请</button>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- Audit Logs Tab -->
    <div v-else class="ng-card">
      <div class="ng-card-head">
        <div>
          <h2 class="ng-card-title">不可篡改操作审计日志</h2>
          <p class="ng-card-sub">完整记录每一次审批签批、花名册导入、底座切换与外部 MCP 工具调用</p>
        </div>
        <button class="ng-btn sm" @click="loadAudit">刷新日志</button>
      </div>
      <div v-for="log in auditLogs" :key="log.id" class="ng-list-row">
        <div>
          <div style="display:flex;align-items:center;gap:8px">
            <span class="ng-chip dark">{{ log.action }}</span>
            <strong style="font-size:13.5px">{{ log.actor_name }}</strong>
            <span style="font-size:12px;color:var(--hr-text-muted)">{{ log.actor_role }}</span>
          </div>
          <div style="font-size:13px;color:var(--hr-text-secondary);margin-top:5px">{{ log.summary }}</div>
        </div>
        <span style="font-size:12px;color:var(--hr-text-muted);white-space:nowrap">{{ formatDate(log.created_at) }}</span>
      </div>
    </div>

    <!-- Review Confirmation Dialog -->
    <el-dialog
      v-model="reviewDialog"
      :title="reviewAction === 'approve' ? '二次确认：批准并执行变更' : '驳回该变更申请'"
      width="460px"
      append-to-body
    >
      <p style="margin-top:0;font-size:13.5px;color:var(--hr-text-secondary);line-height:1.6">
        <template v-if="reviewAction === 'approve'">
          批准后将立即在事务内执行 <strong>{{ reviewTarget?.title }}</strong>，更新人事主库状态并写入不可篡改审计日志。
        </template>
        <template v-else>
          驳回后该申请将终止，不会对人事主库产生任何修改。
        </template>
      </p>
      <el-input v-model="reviewNote" type="textarea" :rows="3" placeholder="填写审批意见（选填）" />
      <template #footer>
        <button class="ng-btn" @click="reviewDialog = false">取消</button>
        <button
          class="ng-btn"
          :class="reviewAction === 'approve' ? 'emerald' : 'danger-ghost'"
          style="margin-left:8px"
          @click="confirmReview"
        >
          {{ reviewAction === 'approve' ? '确认批准并执行' : '确认驳回' }}
        </button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue';
import { ElMessage } from 'element-plus';
import { api, getToken } from '../api/client.js';
import { useHrStore } from '../stores/hr.js';

const store = useHrStore();
const activeTab = ref('approvals');
const statusFilter = ref('pending');
const items = ref([]);
const auditLogs = ref([]);

const reviewDialog = ref(false);
const reviewTarget = ref(null);
const reviewAction = ref('approve');
const reviewNote = ref('');

function sourceLabel(src) {
  if (!src) return '工作台';
  if (src === 'employee_portal') return '员工自助门户';
  if (src === 'hr_assistant') return '智能人事助手';
  if (src === 'hr_recruiting') return '招聘与录用';
  if (src === 'neigong_ee_jwt') return '内功台实名保权';
  if (src === 'hr_web' || src === 'hr_roster') return 'HR 工作台';
  return src;
}

async function openCertPdf(certNo) {
  try {
    const res = await fetch(`/api/hr/certificates/${encodeURIComponent(certNo)}/pdf`, {
      headers: { Authorization: `Bearer ${getToken()}` },
    });
    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      throw new Error(errJson.message || `下载失败 (${res.status})`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${certNo}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  } catch (err) {
    ElMessage.error(err.message);
  }
}

function payloadKeyLabel(k) {
  const m = {
    new_status: '目标状态',
    new_level: '目标职级',
    new_dept_code: '目标部门编码',
    new_dept_name: '目标部门名称',
    new_job_title: '新岗位名称',
    new_manager_name: '新直属主管',
    new_salary: '拟定基本月薪',
    candidate_id: '候选人编号',
    full_name: '录用姓名',
    dept_code: '入职部门',
    job_title: '录用岗位',
    job_level: '定级',
    base_salary: '录用月薪',
    city: '工作城市',
    manager_name: '直属主管',
    hire_date: '预计入职日',
    hired_emp_no: '已分配工号',
    cert_no: '证明编号',
    verify_code: '防伪核验码',
    pdf_url: 'PDF 下载路径',
    purpose: '证明用途',
    include_salary: '是否含薪资证明',
    leave_type: '假期类型',
    days: '请假天数',
    start_date: '开始日期',
  };
  return m[k] || k;
}

function formatDate(d) {
  if (!d) return '';
  return new Date(d).toLocaleString('zh-CN', { hour12: false });
}

async function loadApprovals() {
  const d = await api.get(`/api/hr/approvals?status=${statusFilter.value}`);
  items.value = d.items || [];
  if (statusFilter.value === 'pending') {
    store.pendingApprovalsCount = items.value.length;
  }
}

async function loadAudit() {
  const d = await api.get('/api/hr/audit-logs');
  auditLogs.value = d.items || [];
}

function openReview(item, action) {
  reviewTarget.value = item;
  reviewAction.value = action;
  reviewNote.value = action === 'approve' ? '已核对前后快照，同意执行' : '';
  reviewDialog.value = true;
}

async function confirmReview() {
  if (!reviewTarget.value) return;
  try {
    const endpoint = `/api/hr/approvals/${reviewTarget.value.id}/${reviewAction.value}`;
    await api.post(endpoint, { review_note: reviewNote.value });
    ElMessage.success(reviewAction.value === 'approve' ? '已批准执行并写入审计日志' : '已驳回该申请');
    reviewDialog.value = false;
    await loadApprovals();
  } catch (err) {
    ElMessage.error(err.message);
  }
}

onMounted(loadApprovals);
</script>

<style scoped>
.filter-chip {
  padding: 6px 14px;
  border-radius: 999px;
  border: 1px solid var(--hr-border);
  background: #ffffff;
  color: var(--hr-text-secondary);
  font-size: 12.5px;
  cursor: pointer;
}
.filter-chip.active {
  background: #0f172a;
  color: #ffffff;
  border-color: #0f172a;
}
.approval-list {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.meta-line {
  display: flex;
  gap: 20px;
  font-size: 13px;
  color: var(--hr-text-secondary);
  margin-bottom: 10px;
}
.reason-box {
  margin: 0 0 14px;
  padding: 10px 14px;
  border-radius: 9px;
  background: #f8fafc;
  border: 1px solid var(--hr-border);
  font-size: 13.5px;
  line-height: 1.6;
}
.diff-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 12px;
}
.diff-box {
  padding: 12px 14px;
  border-radius: 10px;
  border: 1px solid var(--hr-border);
  background: #ffffff;
}
.diff-box.after {
  background: #ecfdf5;
  border-color: #a7f3d0;
}
.diff-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--hr-text-muted);
  margin-bottom: 6px;
}
.diff-box.after .diff-title {
  color: #047857;
}
.diff-kv {
  font-size: 13px;
  line-height: 1.7;
  color: var(--hr-text);
}
.exec-banner {
  margin-top: 12px;
  padding: 10px 14px;
  border-radius: 9px;
  background: #ecfdf5;
  color: #047857;
  border: 1px solid #a7f3d0;
  font-size: 13px;
  font-weight: 500;
}
.reject-banner {
  margin-top: 12px;
  padding: 10px 14px;
  border-radius: 9px;
  background: #fef2f2;
  color: #b91c1c;
  border: 1px solid #fecaca;
  font-size: 13px;
}
.action-row {
  display: flex;
  gap: 10px;
  margin-top: 16px;
}
</style>
