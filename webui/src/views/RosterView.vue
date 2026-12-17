<template>
  <div class="ng-page">
    <div class="ng-page-head">
      <div>
        <h1 class="ng-page-title">组织与花名册</h1>
        <p class="ng-page-sub">支持部门编制视图、敏感信息自动脱敏展示、CSV/Excel 批量导入，以及一键发起转正/调岗/调薪审批。</p>
      </div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
        <div class="ng-segmented">
          <button :class="{ active: viewMode === 'list' }" @click="viewMode = 'list'">花名册列表</button>
          <button :class="{ active: viewMode === 'org' }" @click="viewMode = 'org'">组织架构树</button>
        </div>
        <span class="ng-chip emerald">手机号 / 证件号 / 薪资已脱敏</span>
        <button class="ng-btn primary" @click="importDrawer = true">批量导入花名册</button>
      </div>
    </div>

    <!-- Department Filter Pills -->
    <div class="dept-strip">
      <button class="dept-pill" :class="{ active: !filterDept }" @click="filterDept = ''; loadEmployees()">
        全部部门（{{ totalAll }}）
      </button>
      <button
        v-for="d in departments"
        :key="d.dept_code"
        class="dept-pill"
        :class="{ active: filterDept === d.dept_code }"
        @click="filterDept = d.dept_code; loadEmployees()"
      >
        {{ d.dept_name }} · {{ d.active_count }}/{{ d.headcount_budget }}
      </button>
    </div>

    <!-- Visual Org Chart View (HiBob / Rippling Style) -->
    <div v-if="viewMode === 'org'" class="org-stage" style="margin-top:16px">
      <div class="org-root-node">
        <div class="org-root-badge">HQ</div>
        <div>
          <div style="font-size:15px;font-weight:700">星河数智科技有限公司</div>
          <div style="font-size:12px;color:var(--hr-text-muted)">{{ departments.length }} 个一级部门 · 在岗 {{ totalAll }} 人</div>
        </div>
      </div>
      <div class="org-stem"></div>
      <div class="org-grid">
        <div v-for="d in departments" :key="d.dept_code" class="ng-card org-dept-card">
          <div class="org-dept-head" @click="filterDept = d.dept_code; viewMode = 'list'; loadEmployees()">
            <div>
              <div style="display:flex;align-items:center;gap:6px">
                <strong style="font-size:14.5px">{{ d.dept_name }}</strong>
                <span class="ng-chip">{{ d.dept_code }}</span>
              </div>
              <div style="font-size:12px;color:var(--hr-text-muted);margin-top:3px">
                负责人：{{ d.leader_name || '—' }} · {{ d.cost_center }}
              </div>
            </div>
            <span class="ng-chip" :class="Number(d.active_count) >= Number(d.headcount_budget) ? 'emerald' : 'indigo'">
              {{ d.active_count }} / {{ d.headcount_budget }}
            </span>
          </div>
          <div class="org-bar-bg">
            <div class="org-bar-fill" :style="{ width: Math.min(100, Math.round((Number(d.active_count) / Math.max(1, Number(d.headcount_budget))) * 100)) + '%' }"></div>
          </div>
          <div class="org-members">
            <button
              v-for="m in employeesByDept(d.dept_code)"
              :key="m.emp_no"
              class="org-member-chip"
              @click="openDetail(m.emp_no)"
            >
              <span class="org-m-name">{{ m.full_name }}</span>
              <span class="org-m-role">{{ m.job_level }} · {{ m.job_title }}</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Search & Status Bar (List View) -->
    <div v-else class="ng-card" style="margin-top:16px">
      <div class="ng-card-head" style="flex-wrap:wrap">
        <div style="display:flex;gap:10px;align-items:center;flex:1;min-width:260px">
          <input
            v-model.trim="searchText"
            class="search-input"
            placeholder="搜索姓名、工号、岗位或城市..."
            @keyup.enter="loadEmployees"
          />
          <button class="ng-btn sm" @click="loadEmployees">搜索</button>
        </div>
        <div class="ng-segmented">
          <button :class="{ active: !filterStatus }" @click="filterStatus = ''; loadEmployees()">全部状态</button>
          <button :class="{ active: filterStatus === '试用期' }" @click="filterStatus = '试用期'; loadEmployees()">试用期</button>
          <button :class="{ active: filterStatus === '在职' }" @click="filterStatus = '在职'; loadEmployees()">在职</button>
          <button :class="{ active: filterStatus === '离职' }" @click="filterStatus = '离职'; loadEmployees()">已离职</button>
        </div>
      </div>

      <div v-if="loading" class="ng-card-body" style="color:var(--hr-text-muted)">正在加载脱敏花名册...</div>
      <div v-else-if="!employees.length" class="ng-card-body" style="color:var(--hr-text-muted)">当前筛选条件下暂无员工记录。</div>

      <div v-for="e in employees" :key="e.emp_no" class="ng-list-row emp-row" @click="openDetail(e.emp_no)">
        <div style="display:flex;align-items:center;gap:13px;min-width:220px">
          <div class="ng-avatar" :class="e.status === '试用期' ? 'amber' : e.status === '离职' ? 'slate' : 'emerald'">
            {{ e.full_name.slice(0, 1) }}
          </div>
          <div>
            <div style="display:flex;align-items:center;gap:8px">
              <span style="font-size:14.5px;font-weight:600">{{ e.full_name }}</span>
              <span style="font-size:12px;color:var(--hr-text-muted)">{{ e.emp_no }}</span>
              <span class="ng-chip" :class="e.status === '试用期' ? 'amber' : e.status === '离职' ? 'red' : 'emerald'">{{ e.status }}</span>
            </div>
            <div style="font-size:12.5px;color:var(--hr-text-muted);margin-top:3px">
              {{ e.dept_name }} · {{ e.job_title }} · {{ e.job_level }} · {{ e.city }}
            </div>
          </div>
        </div>

        <div class="emp-meta-cols">
          <div class="meta-cell">
            <span class="meta-k">手机号（脱敏）</span>
            <span class="meta-v">{{ e.phone_masked }}</span>
          </div>
          <div class="meta-cell">
            <span class="meta-k">薪酬区间</span>
            <span class="meta-v">{{ e.salary_band }}</span>
          </div>
          <div class="meta-cell">
            <span class="meta-k">绩效 / 用工</span>
            <span class="meta-v">{{ e.perf_rating }} · {{ e.employment_type }}</span>
          </div>
        </div>

        <button class="ng-btn sm" @click.stop="openDetail(e.emp_no)">查看档案</button>
      </div>
    </div>

    <!-- Unified Employee 360° Drawer (Rippling + Lattice Style) -->
    <el-drawer v-model="detailDrawer" title="员工 360° 全景档案（受控脱敏视图）" size="640px" append-to-body>
      <div v-if="detailData">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:14px;margin-bottom:16px;flex-wrap:wrap">
          <div style="display:flex;align-items:center;gap:14px">
            <div class="ng-avatar emerald" style="width:48px;height:48px;font-size:17px">
              {{ detailData.employee.full_name.slice(0, 1) }}
            </div>
            <div>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                <span style="font-size:18px;font-weight:700">{{ detailData.employee.full_name }}</span>
                <span class="ng-chip">{{ detailData.employee.emp_no }}</span>
                <span class="ng-chip" :class="detailData.employee.status === '试用期' ? 'amber' : detailData.employee.status === '离职' ? 'red' : 'emerald'">
                  {{ detailData.employee.status }}
                </span>
              </div>
              <div style="font-size:13px;color:var(--hr-text-muted);margin-top:3px">
                {{ detailData.employee.dept_name }} · {{ detailData.employee.job_title }}（{{ detailData.employee.job_level }}）· 司龄 {{ detailData.employee.tenure_months ?? 0 }} 个月
              </div>
            </div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <span v-if="detailData.employee.probation_days_left != null && detailData.employee.status === '试用期'" class="ng-chip amber">
              试用期剩 {{ detailData.employee.probation_days_left }} 天
            </span>
            <span v-if="detailData.employee.contract_days_left != null && detailData.employee.contract_days_left <= 90" class="ng-chip red">
              合同剩 {{ detailData.employee.contract_days_left }} 天
            </span>
          </div>
        </div>

        <div class="detail-grid">
          <div class="d-item"><span>直属主管 / 部门负责人</span><strong>{{ detailData.employee.manager_name || detailData.employee.dept_leader || '—' }}</strong></div>
          <div class="d-item"><span>入职日期 / 用工类型</span><strong>{{ detailData.employee.hire_date }} · {{ detailData.employee.employment_type }}</strong></div>
          <div class="d-item"><span>工作城市 / 成本中心</span><strong>{{ detailData.employee.city }} · {{ detailData.employee.cost_center || '—' }}</strong></div>
          <div class="d-item"><span>最近绩效评级</span><strong>{{ detailData.employee.perf_rating }}</strong></div>
          <div class="d-item"><span>手机号（脱敏）</span><strong>{{ detailData.employee.phone_masked }}</strong></div>
          <div class="d-item"><span>证件号（脱敏）</span><strong>{{ detailData.employee.id_card_masked }}</strong></div>
          <div class="d-item"><span>薪酬区间（脱敏）</span><strong>{{ detailData.employee.salary_band }}</strong></div>
          <div class="d-item"><span>合同到期日</span><strong>{{ detailData.employee.contract_end_date || '—' }}</strong></div>
        </div>

        <div style="margin-top:18px">
          <div style="font-size:13px;font-weight:600;margin-bottom:8px">发起写前人工审批（Human-in-the-Loop）</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button
              v-if="detailData.employee.status === '试用期'"
              class="ng-btn emerald sm"
              @click="openActionModal('confirm_probation')"
            >
              发起试用期转正审批
            </button>
            <button class="ng-btn sm" @click="openActionModal('transfer')">发起部门调岗审批</button>
            <button class="ng-btn sm" @click="openActionModal('salary_adjust')">发起调薪审批</button>
          </div>
        </div>

        <!-- Lattice-Style Evidence-Based Evaluation Draft -->
        <div class="evidence-box" style="margin-top:18px">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
            <div>
              <div style="font-size:13px;font-weight:700">基于客观事实生成评估草稿（可溯源）</div>
              <div style="font-size:11.5px;color:var(--hr-text-muted);margin-top:2px">严格引用花名册司龄、外部打卡出勤与历史绩效事实，杜绝主观编造</div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <button class="ng-btn sm" :disabled="draftLoading" @click="generateEvidenceDraft('probation')">转正草稿</button>
              <button class="ng-btn sm" :disabled="draftLoading" @click="generateEvidenceDraft('performance')">绩效评语</button>
              <button class="ng-btn sm" :disabled="draftLoading" @click="generateEvidenceDraft('promotion')">晋升提名</button>
            </div>
          </div>
          <div v-if="reviewDraft" style="margin-top:10px">
            <pre class="draft-pre">{{ reviewDraft.draft_text }}</pre>
            <div style="margin-top:6px;display:flex;justify-content:flex-end">
              <button class="ng-btn sm" @click="copyReviewDraft">复制草稿</button>
            </div>
          </div>
        </div>

        <div v-if="detailData.direct_reports?.length" style="margin-top:18px">
          <div style="font-size:13px;font-weight:600;margin-bottom:8px">直属汇报团队（{{ detailData.direct_reports.length }} 人）</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button v-for="rep in detailData.direct_reports" :key="rep.emp_no" class="org-member-chip" @click="openDetail(rep.emp_no)">
              <span class="org-m-name">{{ rep.full_name }}</span>
              <span class="org-m-role">{{ rep.job_level }} · {{ rep.job_title }}</span>
            </button>
          </div>
        </div>

        <div v-if="detailData.attendance?.length" style="margin-top:18px">
          <div style="font-size:13px;font-weight:600;margin-bottom:8px">外部打卡考勤与加班（近 6 个月）</div>
          <div class="ng-card">
            <div v-for="a in detailData.attendance" :key="a.stat_month" class="ng-list-row" style="padding:9px 14px">
              <div style="display:flex;align-items:center;gap:6px">
                <strong>{{ a.stat_month }}</strong>
                <span class="ng-chip indigo">{{ a.source_label || a.source_system }}</span>
              </div>
              <span style="font-size:12px;color:var(--hr-text-secondary)">
                出勤 {{ a.actual_days }}/{{ a.work_days }} 天 · 迟到 {{ a.late_count }} · 请假 {{ a.leave_days }} 天 · 加班 {{ a.overtime_hours }}h
              </span>
            </div>
          </div>
        </div>

        <div v-if="detailData.performance?.length" style="margin-top:18px">
          <div style="font-size:13px;font-weight:600;margin-bottom:8px">历次绩效考核记录</div>
          <div class="ng-card">
            <div v-for="p in detailData.performance" :key="p.id" class="ng-list-row" style="padding:9px 14px">
              <div>
                <strong style="font-size:13px">{{ p.cycle_title }}</strong>
                <div style="font-size:12px;color:var(--hr-text-muted);margin-top:2px">{{ p.manager_comment || p.self_summary || '—' }}</div>
              </div>
              <span class="ng-chip emerald">{{ p.calibrated_rating || '待定级' }}</span>
            </div>
          </div>
        </div>

        <div v-if="detailData.change_requests?.length" style="margin-top:18px">
          <div style="font-size:13px;font-weight:600;margin-bottom:8px">人事变更与审批轨迹</div>
          <div class="ng-card">
            <div v-for="r in detailData.change_requests" :key="r.id" class="ng-list-row" style="padding:9px 14px">
              <div>
                <strong style="font-size:13px">{{ r.title }}</strong>
                <div style="font-size:12px;color:var(--hr-text-muted);margin-top:2px">{{ r.executed_summary || r.reason }}</div>
              </div>
              <span class="ng-chip" :class="r.status === 'approved' ? 'emerald' : r.status === 'rejected' ? 'red' : 'amber'">{{ r.status }}</span>
            </div>
          </div>
        </div>
      </div>
    </el-drawer>

    <!-- Action Proposal Modal -->
    <el-dialog v-model="actionDialog" :title="actionTitle" width="480px" append-to-body>
      <el-form label-position="top">
        <el-form-item v-if="actionForm.request_type === 'transfer'" label="调入部门">
          <el-select v-model="actionForm.new_dept_code" style="width:100%">
            <el-option v-for="d in departments" :key="d.dept_code" :value="d.dept_code" :label="`${d.dept_name} (${d.dept_code})`" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="actionForm.request_type === 'transfer'" label="新岗位名称">
          <el-input v-model="actionForm.new_job_title" placeholder="例如：高级产品运营" />
        </el-form-item>
        <el-form-item v-if="actionForm.request_type === 'salary_adjust'" label="调整后基本月薪（元）">
          <el-input-number v-model="actionForm.new_salary" :min="4000" :step="1000" style="width:100%" />
        </el-form-item>
        <el-form-item label="审批申请说明">
          <el-input v-model="actionForm.reason" type="textarea" :rows="3" placeholder="请输入转正考核结果、调岗交接说明或调薪依据..." />
        </el-form-item>
      </el-form>
      <template #footer>
        <button class="ng-btn" @click="actionDialog = false">取消</button>
        <button class="ng-btn primary" style="margin-left:8px" @click="submitAction">提交审批单</button>
      </template>
    </el-dialog>

    <!-- Batch Import Drawer -->
    <el-drawer v-model="importDrawer" title="批量导入 CSV / Excel 花名册" size="460px" append-to-body>
      <p style="font-size:13px;color:var(--hr-text-muted);line-height:1.6;margin-top:0">
        支持上传 <code>.csv</code> / <code>.xlsx</code> 文件（按 <code>emp_no</code> / <code>工号</code> 自动幂等更新）。导入后系统自动对手机号、证件号与基本月薪应用脱敏守卫。
      </p>
      <input type="file" accept=".csv,.xlsx,.xls" @change="onFileSelect" style="margin:12px 0" />
      <div style="margin-top:16px">
        <button class="ng-btn primary" :disabled="!uploadFile || uploading" @click="doImport">
          {{ uploading ? '正在解析并写入...' : '开始导入花名册' }}
        </button>
      </div>
    </el-drawer>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api } from '../api/client.js';
import { useHrStore } from '../stores/hr.js';

const route = useRoute();
const store = useHrStore();

const viewMode = ref('list');
const departments = ref([]);
const employees = ref([]);
const totalAll = ref(0);
const loading = ref(false);
const searchText = ref('');
const filterDept = ref('');
const filterStatus = ref('');

const detailDrawer = ref(false);
const detailData = ref(null);
const draftLoading = ref(false);
const reviewDraft = ref(null);

const actionDialog = ref(false);
const actionForm = ref({
  request_type: 'confirm_probation',
  new_dept_code: 'OPS',
  new_job_title: '',
  new_salary: 30000,
  reason: '',
});

const importDrawer = ref(false);
const uploadFile = ref(null);
const uploading = ref(false);

const actionTitle = computed(() => {
  const map = { confirm_probation: '发起试用期转正审批', transfer: '发起部门调岗审批', salary_adjust: '发起薪酬调整审批' };
  return `${map[actionForm.value.request_type] || '发起人事审批'} · ${detailData.value?.employee?.full_name || ''}`;
});

async function loadDepartments() {
  const d = await api.get('/api/hr/departments');
  departments.value = d.items || [];
  totalAll.value = departments.value.reduce((s, x) => s + Number(x.active_count || 0), 0);
}

async function loadEmployees() {
  loading.value = true;
  try {
    const qs = new URLSearchParams();
    if (searchText.value) qs.set('q', searchText.value);
    if (filterDept.value) qs.set('dept', filterDept.value);
    if (filterStatus.value) qs.set('status', filterStatus.value);
    const d = await api.get(`/api/hr/employees?${qs.toString()}`);
    employees.value = d.items || [];
  } finally {
    loading.value = false;
  }
}

function employeesByDept(deptCode) {
  return employees.value.filter((e) => e.dept_code === deptCode && e.status !== '离职').slice(0, 8);
}

async function openDetail(empNo) {
  reviewDraft.value = null;
  detailData.value = await api.get(`/api/hr/employees/${encodeURIComponent(empNo)}/360`);
  detailDrawer.value = true;
}

async function generateEvidenceDraft(purpose) {
  const empNo = detailData.value?.employee?.emp_no;
  if (!empNo) return;
  draftLoading.value = true;
  try {
    reviewDraft.value = await api.post(`/api/hr/employees/${encodeURIComponent(empNo)}/review-draft`, { purpose });
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    draftLoading.value = false;
  }
}

async function copyReviewDraft() {
  if (!reviewDraft.value?.draft_text) return;
  try {
    await navigator.clipboard.writeText(reviewDraft.value.draft_text);
    ElMessage.success('评估草稿已复制');
  } catch {
    ElMessage.info('请手动选中并复制上方草稿内容');
  }
}

function openActionModal(type) {
  actionForm.value = {
    request_type: type,
    new_dept_code: departments.value[0]?.dept_code || 'OPS',
    new_job_title: detailData.value?.employee?.job_title || '',
    new_salary: 30000,
    reason: '',
  };
  actionDialog.value = true;
}

async function submitAction() {
  if (!actionForm.value.reason.trim()) {
    ElMessage.warning('请填写审批申请说明');
    return;
  }
  const emp = detailData.value?.employee;
  if (!emp) return;
  const payload = {};
  if (actionForm.value.request_type === 'transfer') {
    payload.new_dept_code = actionForm.value.new_dept_code;
    payload.new_job_title = actionForm.value.new_job_title;
  } else if (actionForm.value.request_type === 'salary_adjust') {
    payload.new_salary = actionForm.value.new_salary;
  } else if (actionForm.value.request_type === 'confirm_probation') {
    payload.new_status = '在职';
  }
  try {
    await api.post('/api/hr/approvals', {
      request_type: actionForm.value.request_type,
      target_emp_no: emp.emp_no,
      reason: actionForm.value.reason,
      source: 'hr_roster',
      payload,
    });
    ElMessage.success('已提交至变更审批台，等待人工复核批准');
    actionDialog.value = false;
    store.pendingApprovalsCount += 1;
  } catch (err) {
    ElMessage.error(err.message);
  }
}

function onFileSelect(e) {
  uploadFile.value = e.target.files?.[0] || null;
}

async function doImport() {
  if (!uploadFile.value) return;
  uploading.value = true;
  try {
    const fd = new FormData();
    fd.append('file', uploadFile.value);
    const res = await api.post('/api/hr/employees/import', fd);
    ElMessage.success(`导入成功：新增 ${res.imported} 人，更新 ${res.updated} 人`);
    importDrawer.value = false;
    await Promise.all([loadDepartments(), loadEmployees()]);
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    uploading.value = false;
  }
}

onMounted(async () => {
  if (route.query.dept) filterDept.value = String(route.query.dept);
  if (route.query.status) filterStatus.value = String(route.query.status);
  if (route.query.view === 'org') viewMode.value = 'org';
  await Promise.all([loadDepartments(), loadEmployees()]);
  if (route.query.emp) {
    await openDetail(String(route.query.emp));
  }
});

watch(() => route.query.emp, async (empNo) => {
  if (empNo) await openDetail(String(empNo));
});
</script>

<style scoped>
.dept-strip {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.dept-pill {
  padding: 7px 14px;
  border-radius: 999px;
  border: 1px solid var(--hr-border);
  background: #ffffff;
  color: var(--hr-text-secondary);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
}
.dept-pill:hover {
  border-color: #0f172a;
}
.dept-pill.active {
  background: #0f172a;
  color: #ffffff;
  border-color: #0f172a;
}
.search-input {
  flex: 1;
  max-width: 340px;
  padding: 8px 12px;
  border-radius: 9px;
  border: 1px solid var(--hr-border-strong);
  font-size: 13px;
  outline: none;
}
.search-input:focus {
  border-color: #0f172a;
}
.emp-row {
  cursor: pointer;
}
.emp-meta-cols {
  display: grid;
  grid-template-columns: repeat(3, minmax(120px, 1fr));
  gap: 14px;
  flex: 1;
  max-width: 520px;
}
.meta-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.meta-k {
  font-size: 11px;
  color: var(--hr-text-muted);
}
.meta-v {
  font-size: 12.5px;
  color: var(--hr-text-secondary);
  font-weight: 500;
}
.detail-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px;
}
.d-item {
  padding: 10px 12px;
  border-radius: 9px;
  background: #f8fafc;
  border: 1px solid var(--hr-border);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.d-item span {
  font-size: 11.5px;
  color: var(--hr-text-muted);
}
.d-item strong {
  font-size: 13.5px;
  color: var(--hr-text);
}
.org-stage {
  display: flex;
  flex-direction: column;
  align-items: center;
}
.org-root-node {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 22px;
  background: #0f172a;
  color: #ffffff;
  border-radius: 12px;
  box-shadow: 0 8px 20px -6px rgba(15, 23, 42, 0.25);
}
.org-root-badge {
  width: 34px;
  height: 34px;
  border-radius: 9px;
  background: #059669;
  color: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 700;
}
.org-stem {
  width: 2px;
  height: 20px;
  background: var(--hr-border-strong);
}
.org-grid {
  width: 100%;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
}
.org-dept-card {
  padding: 15px 16px;
}
.org-dept-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  cursor: pointer;
}
.org-bar-bg {
  margin: 10px 0 12px;
  height: 5px;
  border-radius: 99px;
  background: #e2e8f0;
  overflow: hidden;
}
.org-bar-fill {
  height: 100%;
  background: #059669;
  border-radius: 99px;
}
.org-members {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.org-member-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 9px;
  border-radius: 8px;
  border: 1px solid var(--hr-border);
  background: #f8fafc;
  cursor: pointer;
  font-size: 12px;
  color: var(--hr-text);
}
.org-member-chip:hover {
  border-color: #059669;
  background: #ecfdf5;
}
.org-m-name { font-weight: 600; }
.org-m-role { font-size: 11px; color: var(--hr-text-muted); }
.evidence-box {
  padding: 14px 16px;
  border-radius: 10px;
  border: 1px solid #a7f3d0;
  background: #f0fdf4;
}
.draft-pre {
  margin: 0;
  padding: 12px 14px;
  border-radius: 8px;
  background: #ffffff;
  border: 1px solid var(--hr-border);
  font-family: inherit;
  font-size: 12.5px;
  line-height: 1.6;
  white-space: pre-wrap;
  color: var(--hr-text);
}
@media (max-width: 1080px) {
  .org-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 720px) {
  .org-grid { grid-template-columns: 1fr; }
}
</style>
