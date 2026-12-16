<template>
  <div class="hr-page">
    <div class="ng-page-head">
      <div>
        <h1 class="ng-page-title">考勤对接与薪酬台账</h1>
        <p class="ng-page-sub">
          对接企业现有外部打卡系统（飞书 / 钉钉 / 企微 / 考勤机），完成月度考勤核对、加班汇总与保密电子工资条发放。
        </p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="ng-btn" @click="webhookDialog = true">外部打卡 Webhook 接入指引</button>
        <button class="ng-btn emerald" @click="openImportDialog">导入外部打卡表 (.xlsx/.csv)</button>
      </div>
    </div>

    <!-- Architecture Notice: External Clock-in Integration -->
    <div class="sync-banner">
      <div>
        <div class="sync-banner-title">对接既有考勤打卡系统 · 不重复造打卡机</div>
        <div class="sync-banner-desc">
          原始打卡数据仍由企业现有的 <strong>飞书考勤 / 钉钉考勤 / 企微打卡 / 门禁考勤机</strong> 采集；NeiGong-HR 通过标准 Webhook 同步接口
          <code>POST /api/hr/attendance/sync</code> 或月结表导入完成考勤汇总，并自动关联已批准的请假单核算月度薪酬。
        </div>
      </div>
      <div class="sync-badges">
        <span class="ng-chip emerald">飞书考勤</span>
        <span class="ng-chip indigo">钉钉考勤</span>
        <span class="ng-chip">企微打卡</span>
        <span class="ng-chip">考勤机 Excel</span>
      </div>
    </div>

    <!-- Tabs -->
    <div class="ng-segmented" style="margin-bottom:16px">
      <button :class="{ active: activeTab === 'attendance' }" @click="activeTab = 'attendance'">
        考勤与加班汇总（{{ attData.kpis?.employee_count || 0 }} 人）
      </button>
      <button :class="{ active: activeTab === 'payroll' }" @click="switchPayrollTab">
        薪酬台账与工资条发放
      </button>
    </div>

    <!-- ==================== TAB 1: ATTENDANCE & OVERTIME ==================== -->
    <template v-if="activeTab === 'attendance'">
      <div class="kpi-grid">
        <div class="ng-card kpi-card">
          <div class="kpi-label">已核对人数</div>
          <div class="kpi-val">{{ attData.kpis?.employee_count || 0 }}</div>
          <div class="kpi-sub">{{ attMonth }} 月结快照</div>
        </div>
        <div class="ng-card kpi-card">
          <div class="kpi-label">平均出勤率</div>
          <div class="kpi-val">{{ attData.kpis?.avg_attendance_rate_pct ?? 100 }}%</div>
          <div class="kpi-sub">实出勤 / 应出勤天数</div>
        </div>
        <div class="ng-card kpi-card">
          <div class="kpi-label">团队总加班工时</div>
          <div class="kpi-val">{{ attData.kpis?.total_overtime_hours || 0 }} h</div>
          <div class="kpi-sub">将用于月度加班费 / 调休核算</div>
        </div>
        <div class="ng-card kpi-card">
          <div class="kpi-label">考勤异常待复核</div>
          <div class="kpi-val" :style="{ color: (attData.kpis?.abnormal_count || 0) > 0 ? '#dc2626' : '#0f172a' }">
            {{ attData.kpis?.abnormal_count || 0 }}
          </div>
          <div class="kpi-sub">迟到 > 3 次 / 旷工 / 缺卡 > 2 次</div>
        </div>
      </div>

      <div class="ng-card" style="margin-top:16px">
        <div class="ng-card-head" style="flex-wrap:wrap;gap:10px">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <select v-model="attMonth" class="hr-select" @change="loadAttendance">
              <option v-for="m in attMonths" :key="m" :value="m">{{ m }}</option>
            </select>
            <input
              v-model="attSearch"
              class="hr-input"
              placeholder="搜索姓名、工号或部门..."
              @keyup.enter="loadAttendance"
            />
            <button class="ng-btn sm" @click="loadAttendance">查询</button>
          </div>
          <button class="ng-btn sm" @click="exportAttendanceCsv">导出月度汇总 CSV</button>
        </div>

        <div class="table-wrap">
          <table class="hr-table">
            <thead>
              <tr>
                <th>工号 / 姓名</th>
                <th>部门 / 岗位</th>
                <th>外部来源</th>
                <th>应出勤 / 实出勤</th>
                <th>出勤率</th>
                <th>迟到 / 早退 / 缺卡</th>
                <th>请假 / 旷工</th>
                <th>加班工时</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in attData.items || []" :key="r.id">
                <td>
                  <strong>{{ r.full_name }}</strong>
                  <div class="sub-mono">{{ r.emp_no }}</div>
                </td>
                <td>
                  <div>{{ r.dept_name }}</div>
                  <div class="sub-muted">{{ r.job_title }}</div>
                </td>
                <td>
                  <span class="ng-chip" :class="r.source_system === 'feishu' ? 'emerald' : 'indigo'">
                    {{ r.source_label }}
                  </span>
                </td>
                <td class="mono">{{ r.work_days }} 天 / {{ r.actual_days }} 天</td>
                <td class="mono">{{ r.attendance_rate_pct }}%</td>
                <td class="mono">
                  <span :style="{ color: r.late_count > 3 ? '#dc2626' : '' }">{{ r.late_count }}</span> /
                  {{ r.early_leave_count || 0 }} / {{ r.missing_punch_count || 0 }}
                </td>
                <td class="mono">
                  {{ r.leave_days }} 天 /
                  <span :style="{ color: Number(r.absent_days) > 0 ? '#dc2626' : '' }">{{ r.absent_days || 0 }} 天</span>
                </td>
                <td class="mono"><strong>{{ r.overtime_hours }} h</strong></td>
              </tr>
              <tr v-if="!(attData.items || []).length">
                <td colspan="8" style="text-align:center;color:var(--hr-text-muted);padding:28px">
                  当前月份暂无考勤同步数据，请通过外部打卡 Webhook 或导入 Excel/CSV 写入。
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- Recent External Sync Batch Logs -->
      <div class="ng-card" style="margin-top:16px">
        <div class="ng-card-head">
          <div>
            <h2 class="ng-card-title">最近外部打卡同步与导入记录</h2>
            <p class="ng-card-sub">每次同步均保留来源系统、批次号与操作审计记录</p>
          </div>
        </div>
        <div v-if="!(attData.sync_logs || []).length" class="ng-card-body" style="color:var(--hr-text-muted);font-size:13px">
          暂无同步批次记录。
        </div>
        <div v-for="log in attData.sync_logs || []" :key="log.id" class="ng-list-row">
          <div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <span class="ng-chip emerald">{{ log.source_label }}</span>
              <strong style="font-size:13.5px">{{ log.stat_month }} · {{ log.note }}</strong>
            </div>
            <div style="font-size:12px;color:var(--hr-text-muted);margin-top:3px">
              批次 {{ log.id }} · 操作方 {{ log.actor_name }} · {{ String(log.created_at || '').replace('T', ' ').slice(0, 16) }}
            </div>
          </div>
          <span class="ng-chip">入库 {{ log.upserted_rows }} / 总计 {{ log.total_rows }}</span>
        </div>
      </div>
    </template>

    <!-- ==================== TAB 2: CONFIDENTIAL PAYROLL & PAYSLIPS ==================== -->
    <template v-else>
      <div v-if="!isHrAdmin" class="ng-card ng-card-body" style="padding:32px;text-align:center">
        <h3 style="margin:0 0 8px">全员薪酬台账仅限 HR 系统管理员（hr_admin）访问</h3>
        <p style="margin:0;color:var(--hr-text-muted);font-size:13.5px">
          依据《HR 敏感数据保密与劳动合规内控 SOP》，全员明文薪酬与个税台账属于 L3 机密数据；普通员工与 HRBP 请在员工自助门户查看本人已发放的加密工资条。
        </p>
      </div>

      <template v-else>
        <div class="kpi-grid">
          <div class="ng-card kpi-card">
            <div class="kpi-label">核算人数</div>
            <div class="kpi-val">{{ payrollData.summary?.employee_count || 0 }}</div>
            <div class="kpi-sub">已发 {{ payrollData.summary?.published_count || 0 }} · 草稿 {{ payrollData.summary?.draft_count || 0 }}</div>
          </div>
          <div class="ng-card kpi-card">
            <div class="kpi-label">税前应发总额</div>
            <div class="kpi-val">¥ {{ fmtNum(payrollData.summary?.total_gross_pay) }}</div>
            <div class="kpi-sub">{{ payMonth }} 应发合计</div>
          </div>
          <div class="ng-card kpi-card">
            <div class="kpi-label">代扣五险一金 + 个税</div>
            <div class="kpi-val">¥ {{ fmtNum((payrollData.summary?.total_social_housing || 0) + (payrollData.summary?.total_income_tax || 0)) }}</div>
            <div class="kpi-sub">其中个税 ¥ {{ fmtNum(payrollData.summary?.total_income_tax) }}</div>
          </div>
          <div class="ng-card kpi-card">
            <div class="kpi-label">税后实发总额</div>
            <div class="kpi-val" style="color:#059669">¥ {{ fmtNum(payrollData.summary?.total_net_pay) }}</div>
            <div class="kpi-sub">待银行代发净额</div>
          </div>
        </div>

        <div class="ng-card" style="margin-top:16px">
          <div class="ng-card-head" style="flex-wrap:wrap;gap:10px">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <input v-model="payMonth" class="hr-input" style="width:128px" placeholder="YYYY-MM" @keyup.enter="loadPayroll" />
              <select v-if="payMonths.length" v-model="payMonth" class="hr-select" @change="loadPayroll">
                <option v-for="m in payMonths" :key="m" :value="m">{{ m }}</option>
              </select>
              <button class="ng-btn sm" @click="loadPayroll">刷新台账</button>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button class="ng-btn sm" :disabled="generatingPay" @click="generatePayrollDraft">
                {{ generatingPay ? '核算中...' : '按考勤核算本月草稿' }}
              </button>
              <button
                class="ng-btn sm emerald"
                :disabled="publishingPay || !(payrollData.summary?.draft_count > 0)"
                @click="publishPayrollMonth"
              >
                {{ publishingPay ? '发放中...' : `正式发放本月工资条 (${payrollData.summary?.draft_count || 0})` }}
              </button>
            </div>
          </div>

          <div class="table-wrap">
            <table class="hr-table">
              <thead>
                <tr>
                  <th>员工</th>
                  <th>基本月薪</th>
                  <th>加班 / 补贴 / 奖金</th>
                  <th>考勤扣款</th>
                  <th>五险一金（个人）</th>
                  <th>代扣个税</th>
                  <th>税后实发</th>
                  <th>状态</th>
                  <th>保密工资单</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="s in payrollData.items || []" :key="s.id">
                  <td>
                    <strong>{{ s.full_name }}</strong>
                    <div class="sub-mono">{{ s.emp_no }} · {{ s.dept_name }}</div>
                  </td>
                  <td class="mono">¥ {{ fmtNum(s.base_salary) }}</td>
                  <td class="mono">
                    +{{ fmtNum(s.overtime_pay) }} / +{{ fmtNum(s.allowance) }} / +{{ fmtNum(s.bonus) }}
                  </td>
                  <td class="mono" :style="{ color: Number(s.attendance_deduction) > 0 ? '#dc2626' : '' }">
                    -{{ fmtNum(s.attendance_deduction) }}
                  </td>
                  <td class="mono">-{{ fmtNum(Number(s.social_security) + Number(s.housing_fund)) }}</td>
                  <td class="mono">-{{ fmtNum(s.income_tax) }}</td>
                  <td class="mono"><strong>¥ {{ fmtNum(s.net_pay) }}</strong></td>
                  <td>
                    <span class="ng-chip" :class="s.status === 'published' ? 'emerald' : 'amber'">
                      {{ s.status === 'published' ? '已发放' : '草稿' }}
                    </span>
                  </td>
                  <td>
                    <button class="ng-btn sm" @click="downloadPayslipPdf(s)">下载 PDF</button>
                  </td>
                </tr>
                <tr v-if="!(payrollData.items || []).length">
                  <td colspan="9" style="text-align:center;color:var(--hr-text-muted);padding:28px">
                    当前月份尚未生成薪酬草稿，请点击右上角「按考勤核算本月草稿」。
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </template>
    </template>

    <!-- Import Attendance Excel/CSV Modal -->
    <el-dialog v-model="importDialog" title="导入外部考勤打卡汇总表（.xlsx / .csv）" width="520px" append-to-body>
      <el-form label-position="top">
        <el-form-item label="外部打卡系统来源">
          <el-select v-model="importForm.source_system" style="width:100%">
            <el-option value="feishu" label="飞书考勤导出表" />
            <el-option value="dingtalk" label="钉钉考勤导出表" />
            <el-option value="wecom" label="企业微信打卡导出表" />
            <el-option value="hardware_gate" label="门禁考勤机导出表" />
            <el-option value="excel_import" label="通用 Excel / CSV 考勤表" />
          </el-select>
        </el-form-item>
        <el-form-item label="默认归属月份（表内若含「考勤月份」列则优先按行读取）">
          <el-input v-model="importForm.stat_month" placeholder="例如 2026-04" />
        </el-form-item>
        <el-form-item label="选择 .xlsx 或 .csv 文件" required>
          <input type="file" accept=".xlsx,.xls,.csv" @change="onImportFileChange" />
          <div style="font-size:12px;color:var(--hr-text-muted);margin-top:6px;line-height:1.5">
            支持自动识别中英文表头：<code>工号/emp_no</code>、<code>应出勤天数</code>、<code>实出勤天数</code>、<code>迟到次数</code>、<code>请假天数</code>、<code>旷工天数</code>、<code>加班小时</code>。
          </div>
        </el-form-item>
      </el-form>
      <template #footer>
        <button class="ng-btn" @click="importDialog = false">取消</button>
        <button class="ng-btn emerald" style="margin-left:8px" :disabled="importing || !importForm.file" @click="submitAttendanceImport">
          {{ importing ? '导入中...' : '确认导入并更新月结台账' }}
        </button>
      </template>
    </el-dialog>

    <!-- External Webhook Integration Guide Modal -->
    <el-dialog v-model="webhookDialog" title="外部打卡系统 Webhook 自动同步指引" width="640px" append-to-body>
      <p style="margin:0 0 10px;font-size:13px;color:var(--hr-text-muted);line-height:1.6">
        如果企业已部署飞书考勤、钉钉考勤或门禁考勤机，可通过定时任务或内功台自动化工作流直接向以下标准接口推送月结/每日考勤汇总（按 <code>emp_no + stat_month</code> 幂等覆盖）：
      </p>
      <pre class="code-box">{{ webhookCurlExample }}</pre>
      <template #footer>
        <button class="ng-btn" @click="copyWebhook">复制示例命令</button>
        <button class="ng-btn primary" style="margin-left:8px" @click="webhookDialog = false">知道了</button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { api, getToken } from '../api/client.js';
import { useHrStore } from '../stores/hr.js';

const store = useHrStore();
const isHrAdmin = computed(() => store.hrRole === 'hr_admin');
const activeTab = ref('attendance');

// Attendance state
const attMonth = ref('2026-03');
const attMonths = ref(['2026-03', '2026-02']);
const attSearch = ref('');
const attData = ref({ kpis: {}, items: [], sync_logs: [] });

// Payroll state
const payMonth = ref('2026-03');
const payMonths = ref(['2026-03', '2026-02']);
const payrollData = ref({ summary: {}, items: [] });
const generatingPay = ref(false);
const publishingPay = ref(false);

// Import & Webhook modals
const importDialog = ref(false);
const importing = ref(false);
const importForm = reactive({ source_system: 'feishu', stat_month: '2026-03', file: null });
const webhookDialog = ref(false);

const webhookCurlExample = computed(() => {
  const origin = window.location.origin;
  return `curl -X POST "${origin}/api/hr/attendance/sync" \\
  -H "Authorization: Bearer <HR_ADMIN_TOKEN>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "source_system": "feishu",
    "stat_month": "${attMonth.value}",
    "note": "飞书考勤月结定时推送",
    "records": [
      {
        "emp_no": "EMP002",
        "work_days": 22,
        "actual_days": 22,
        "late_count": 0,
        "leave_days": 0,
        "absent_days": 0,
        "overtime_hours": 10.5
      }
    ]
  }'`;
});

function fmtNum(v) {
  return Number(v || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

async function loadAttendance() {
  try {
    const qs = new URLSearchParams();
    if (attMonth.value) qs.set('month', attMonth.value);
    if (attSearch.value.trim()) qs.set('q', attSearch.value.trim());
    const res = await api.get(`/api/hr/attendance?${qs.toString()}`);
    attData.value = res;
    if (res.months?.length) {
      attMonths.value = res.months;
      if (!res.months.includes(attMonth.value)) attMonth.value = res.month;
    }
  } catch (err) {
    ElMessage.error(err.message);
  }
}

async function loadPayroll() {
  if (!isHrAdmin.value) return;
  try {
    const res = await api.get(`/api/hr/payroll?month=${encodeURIComponent(payMonth.value)}`);
    payrollData.value = res;
    if (res.months?.length) {
      const merged = Array.from(new Set([payMonth.value, ...res.months])).sort().reverse();
      payMonths.value = merged;
    }
  } catch (err) {
    ElMessage.error(err.message);
  }
}

function switchPayrollTab() {
  activeTab.value = 'payroll';
  if (isHrAdmin.value) loadPayroll();
}

function openImportDialog() {
  importForm.stat_month = attMonth.value || '2026-03';
  importForm.file = null;
  importDialog.value = true;
}

function onImportFileChange(e) {
  importForm.file = e.target.files?.[0] || null;
}

async function submitAttendanceImport() {
  if (!importForm.file) return;
  importing.value = true;
  try {
    const fd = new FormData();
    fd.append('source_system', importForm.source_system);
    fd.append('stat_month', importForm.stat_month);
    fd.append('file', importForm.file);
    const res = await api.post('/api/hr/attendance/import', fd);
    ElMessage.success(`导入成功：入库 ${res.upserted} 条，跳过 ${res.skipped} 条`);
    importDialog.value = false;
    attMonth.value = res.stat_month || attMonth.value;
    await loadAttendance();
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    importing.value = false;
  }
}

async function exportAttendanceCsv() {
  try {
    const res = await fetch(`/api/hr/attendance/export?month=${encodeURIComponent(attMonth.value)}`, {
      headers: { Authorization: `Bearer ${getToken()}` },
    });
    if (!res.ok) throw new Error(`导出失败 (${res.status})`);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `attendance-${attMonth.value}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  } catch (err) {
    ElMessage.error(err.message);
  }
}

async function generatePayrollDraft() {
  generatingPay.value = true;
  try {
    const res = await api.post('/api/hr/payroll/generate', { stat_month: payMonth.value });
    ElMessage.success(`已核算 ${res.stat_month} 工资单草稿（生成/更新 ${res.generated} 份）`);
    await loadPayroll();
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    generatingPay.value = false;
  }
}

async function publishPayrollMonth() {
  publishingPay.value = true;
  try {
    const res = await api.post('/api/hr/payroll/publish', { stat_month: payMonth.value });
    ElMessage.success(`已正式发放 ${res.stat_month} 电子工资条（${res.published_count} 份）`);
    await loadPayroll();
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    publishingPay.value = false;
  }
}

async function downloadPayslipPdf(slip) {
  try {
    const res = await fetch(`/api/hr/payroll/${slip.id}/pdf`, {
      headers: { Authorization: `Bearer ${getToken()}` },
    });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      throw new Error(j.message || `下载失败 (${res.status})`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `payslip-${slip.emp_no}-${slip.stat_month}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  } catch (err) {
    ElMessage.error(err.message);
  }
}

async function copyWebhook() {
  try {
    await navigator.clipboard.writeText(webhookCurlExample.value);
    ElMessage.success('已复制 Webhook 调用示例');
  } catch {
    ElMessage.info('请手动选中并复制上方示例命令');
  }
}

onMounted(async () => {
  await loadAttendance();
});
</script>

<style scoped>
.sync-banner {
  background: #ffffff;
  border: 1px solid var(--hr-border);
  border-radius: 12px;
  padding: 16px 20px;
  margin-bottom: 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}
.sync-banner-title {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--hr-text);
}
.sync-banner-desc {
  margin-top: 4px;
  font-size: 12.5px;
  color: var(--hr-text-muted);
  line-height: 1.6;
}
.sync-banner-desc code {
  background: #f1f5f9;
  padding: 1px 6px;
  border-radius: 5px;
  font-size: 12px;
}
.sync-badges {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px;
}
.kpi-card {
  padding: 16px 18px;
}
.kpi-label {
  font-size: 12px;
  color: var(--hr-text-muted);
}
.kpi-val {
  margin-top: 6px;
  font-size: 24px;
  font-weight: 700;
  color: var(--hr-text);
}
.kpi-sub {
  margin-top: 4px;
  font-size: 11.5px;
  color: var(--hr-text-muted);
}
.hr-select,
.hr-input {
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--hr-border);
  border-radius: 8px;
  background: #ffffff;
  font-size: 13px;
  color: var(--hr-text);
}
.table-wrap {
  overflow-x: auto;
}
.hr-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
.hr-table th {
  text-align: left;
  padding: 11px 14px;
  font-size: 12px;
  font-weight: 600;
  color: var(--hr-text-muted);
  background: #fafafa;
  border-bottom: 1px solid var(--hr-border);
  white-space: nowrap;
}
.hr-table td {
  padding: 11px 14px;
  border-bottom: 1px solid var(--hr-border);
  vertical-align: middle;
}
.sub-mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  color: var(--hr-text-muted);
  margin-top: 2px;
}
.sub-muted {
  font-size: 11.5px;
  color: var(--hr-text-muted);
  margin-top: 2px;
}
.mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12.5px;
}
.code-box {
  background: #0f172a;
  color: #e2e8f0;
  padding: 14px 16px;
  border-radius: 10px;
  font-size: 12px;
  line-height: 1.55;
  overflow-x: auto;
  margin: 0;
}
@media (max-width: 960px) {
  .kpi-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
