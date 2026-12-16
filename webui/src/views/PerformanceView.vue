<template>
  <div class="hr-page">
    <div class="ng-page-head">
      <div>
        <h1 class="ng-page-title">绩效考核与校准</h1>
        <p class="ng-page-sub">
          管理半年度/年度绩效周期、强制分布配额校准（S/A/B+/B/C），正式发布后原子同步至员工花名册与自助门户。
        </p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="ng-btn" @click="cycleDialog = true">+ 开启新考核周期</button>
        <button
          v-if="isHrAdmin && activeCycle && activeCycle.status !== 'published'"
          class="ng-btn emerald"
          :disabled="publishing"
          @click="publishActiveCycle"
        >
          {{ publishing ? '发布中...' : '正式发布结果并同步花名册' }}
        </button>
      </div>
    </div>

    <!-- Cycle Selector Bar -->
    <div class="cycle-bar">
      <div class="cycle-pills">
        <button
          v-for="c in cycles"
          :key="c.id"
          class="cycle-pill"
          :class="{ active: c.id === activeCycleId }"
          @click="selectCycle(c.id)"
        >
          <strong>{{ c.title }}</strong>
          <span class="ng-chip" :class="c.status === 'published' ? 'emerald' : 'amber'">
            {{ c.status === 'published' ? '已发布锁定' : c.status === 'calibrating' ? '校准中' : '自评中' }}
          </span>
        </button>
      </div>
    </div>

    <!-- Forced-Distribution Calibration Panel -->
    <div v-if="distribution" class="ng-card" style="margin-bottom:16px">
      <div class="ng-card-head">
        <div>
          <h2 class="ng-card-title">强制分布配额监控（{{ activeCycle?.title }}）</h2>
          <p class="ng-card-sub">
            参与 {{ distribution.total }} 人 · 已自评 {{ distribution.self_submitted_count }} 人 · 已校准 {{ distribution.calibrated_count }} 人
          </p>
        </div>
        <span class="ng-chip" :class="distribution.warnings?.length ? 'red' : 'emerald'">
          {{ distribution.warnings?.length ? `${distribution.warnings.length} 项超配预警` : '分布符合配额标准' }}
        </span>
      </div>
      <div class="ng-card-body">
        <div class="dist-grid">
          <div v-for="b in distribution.buckets" :key="b.grade" class="dist-card" :class="{ warn: b.over_quota }">
            <div class="dist-head">
              <strong class="dist-grade">{{ b.grade }}</strong>
              <span class="dist-count">{{ b.count }} 人</span>
            </div>
            <div class="dist-pct">
              <strong>{{ b.actual_pct }}%</strong>
              <span>建议 {{ b.target_pct }}%</span>
            </div>
            <div class="dist-bar-bg">
              <div
                class="dist-bar-fill"
                :class="{ warn: b.over_quota }"
                :style="{ width: Math.min(100, b.actual_pct) + '%' }"
              ></div>
            </div>
          </div>
        </div>

        <div v-if="distribution.warnings?.length" class="warn-box">
          <strong>配额校准提醒：</strong>
          <span>{{ distribution.warnings.join('；') }}</span>
        </div>
      </div>
    </div>

    <!-- Calibration Table -->
    <div class="ng-card">
      <div class="ng-card-head" style="flex-wrap:wrap;gap:10px">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <input
            v-model="searchQ"
            class="hr-input"
            placeholder="搜索姓名、工号或部门..."
            @keyup.enter="loadReviews"
          />
          <button class="ng-btn sm" @click="loadReviews">筛选</button>
        </div>
        <span style="font-size:12px;color:var(--hr-text-muted)">
          {{ activeCycle?.status === 'published' ? '该周期已发布锁定，评级已同步至花名册' : '未发布前员工端仅可见本人自评，无法窥见校准等级与评语' }}
        </span>
      </div>

      <div class="table-wrap">
        <table class="hr-table">
          <thead>
            <tr>
              <th>员工</th>
              <th>部门 / 职级</th>
              <th>个人自评</th>
              <th>主管评语与校准说明</th>
              <th>校准等级</th>
              <th>状态</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in reviews" :key="r.id">
              <td>
                <strong>{{ r.full_name }}</strong>
                <div class="sub-mono">{{ r.emp_no }}</div>
              </td>
              <td>
                <div>{{ r.dept_name }}</div>
                <div class="sub-muted">{{ r.job_title }} · {{ r.job_level }}</div>
              </td>
              <td style="max-width:240px">
                <div v-if="r.self_summary" style="font-size:12.5px;line-height:1.45">
                  <span v-if="r.self_score != null" class="ng-chip indigo" style="margin-right:4px">自评 {{ r.self_score }}</span>
                  {{ r.self_summary }}
                </div>
                <span v-else class="ng-chip amber">待员工提交自评</span>
              </td>
              <td style="max-width:260px">
                <div style="font-size:12.5px;color:var(--hr-text-muted);line-height:1.45">
                  {{ r.manager_comment || '暂未填写校准评语' }}
                </div>
              </td>
              <td>
                <span class="ng-chip" :class="gradeChipClass(r.calibrated_rating || r.manager_rating)">
                  {{ r.calibrated_rating || r.manager_rating || '待定级' }}
                </span>
              </td>
              <td>
                <span class="ng-chip" :class="r.status === 'published' ? 'emerald' : r.status === 'calibrated' ? 'indigo' : 'amber'">
                  {{ statusLabel(r.status) }}
                </span>
              </td>
              <td>
                <button
                  class="ng-btn sm"
                  :disabled="activeCycle?.status === 'published'"
                  @click="openCalibrate(r)"
                >
                  {{ activeCycle?.status === 'published' ? '已锁定' : '校准评级' }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Calibrate Single Review Dialog -->
    <el-dialog v-model="calDialog" :title="`绩效校准 · ${calForm.full_name} (${calForm.emp_no})`" width="520px" append-to-body>
      <el-form label-position="top">
        <el-form-item label="校准后等级（S / A / B+ / B / C）" required>
          <el-select v-model="calForm.calibrated_rating" style="width:100%">
            <el-option value="S" label="S · 卓越突破（建议 ≤ 10%）" />
            <el-option value="A" label="A · 超出预期（建议 ≤ 25%）" />
            <el-option value="B+" label="B+ · 良好达标（建议 ~45%）" />
            <el-option value="B" label="B · 基本达标（建议 ~15%）" />
            <el-option value="C" label="C · 待改进 / 触发 PIP（建议 ≥ 5%）" />
          </el-select>
        </el-form-item>
        <el-form-item label="主管评语与校准意见">
          <el-input v-model="calForm.manager_comment" type="textarea" :rows="4" placeholder="填写具体交付评估与下周期发展建议..." />
        </el-form-item>
      </el-form>
      <template #footer>
        <button class="ng-btn" @click="calDialog = false">取消</button>
        <button class="ng-btn emerald" style="margin-left:8px" :disabled="savingCal" @click="submitCalibration">
          {{ savingCal ? '保存中...' : '保存校准结果' }}
        </button>
      </template>
    </el-dialog>

    <!-- Create New Cycle Dialog -->
    <el-dialog v-model="cycleDialog" title="开启新绩效考核周期" width="460px" append-to-body>
      <el-form label-position="top">
        <el-form-item label="周期名称" required>
          <el-input v-model="newCycle.title" placeholder="例如：2026-H2 年度绩效考核" />
        </el-form-item>
        <el-form-item label="周期编码" required>
          <el-input v-model="newCycle.period_code" placeholder="例如：2026-H2" />
        </el-form-item>
      </el-form>
      <template #footer>
        <button class="ng-btn" @click="cycleDialog = false">取消</button>
        <button class="ng-btn emerald" style="margin-left:8px" :disabled="creatingCycle" @click="submitCreateCycle">
          {{ creatingCycle ? '创建中...' : '开启考核并初始化名单' }}
        </button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../api/client.js';
import { useHrStore } from '../stores/hr.js';

const store = useHrStore();
const isHrAdmin = computed(() => store.hrRole === 'hr_admin');

const cycles = ref([]);
const activeCycleId = ref('');
const activeCycle = ref(null);
const distribution = ref(null);
const reviews = ref([]);
const searchQ = ref('');
const publishing = ref(false);

const calDialog = ref(false);
const savingCal = ref(false);
const calForm = reactive({ id: null, emp_no: '', full_name: '', calibrated_rating: 'B+', manager_comment: '' });

const cycleDialog = ref(false);
const creatingCycle = ref(false);
const newCycle = reactive({ title: '', period_code: '' });

function statusLabel(st) {
  if (st === 'published') return '已发布';
  if (st === 'calibrated') return '已校准';
  if (st === 'pending_manager') return '待主管评定';
  return '待自评';
}

function gradeChipClass(g) {
  if (g === 'S' || g === 'A') return 'emerald';
  if (g === 'C') return 'red';
  if (g === 'B') return 'amber';
  return 'indigo';
}

async function loadCycles() {
  const res = await api.get('/api/hr/performance/cycles');
  cycles.value = res.items || [];
  if (!activeCycleId.value && cycles.value.length) {
    activeCycleId.value = cycles.value[0].id;
  }
}

async function loadReviews() {
  if (!activeCycleId.value) return;
  const qs = new URLSearchParams();
  if (searchQ.value.trim()) qs.set('q', searchQ.value.trim());
  const res = await api.get(`/api/hr/performance/cycles/${encodeURIComponent(activeCycleId.value)}/reviews?${qs.toString()}`);
  activeCycle.value = res.cycle;
  distribution.value = res.distribution;
  reviews.value = res.items || [];
}

async function selectCycle(id) {
  activeCycleId.value = id;
  await loadReviews();
}

function openCalibrate(row) {
  Object.assign(calForm, {
    id: row.id,
    emp_no: row.emp_no,
    full_name: row.full_name,
    calibrated_rating: row.calibrated_rating || row.manager_rating || 'B+',
    manager_comment: row.manager_comment || '',
  });
  calDialog.value = true;
}

async function submitCalibration() {
  savingCal.value = true;
  try {
    await api.put(`/api/hr/performance/reviews/${calForm.id}`, {
      calibrated_rating: calForm.calibrated_rating,
      manager_comment: calForm.manager_comment,
    });
    ElMessage.success('绩效校准结果已保存');
    calDialog.value = false;
    await loadReviews();
    await loadCycles();
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    savingCal.value = false;
  }
}

async function publishActiveCycle() {
  if (!activeCycleId.value) return;
  publishing.value = true;
  try {
    const res = await api.post(`/api/hr/performance/cycles/${encodeURIComponent(activeCycleId.value)}/publish`, {});
    ElMessage.success(`已发布并同步 ${res.synced_employees} 人花名册绩效评级`);
    await loadCycles();
    await loadReviews();
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    publishing.value = false;
  }
}

async function submitCreateCycle() {
  if (!newCycle.title.trim() || !newCycle.period_code.trim()) {
    return ElMessage.warning('请填写周期名称与周期编码');
  }
  creatingCycle.value = true;
  try {
    const created = await api.post('/api/hr/performance/cycles', {
      title: newCycle.title.trim(),
      period_code: newCycle.period_code.trim(),
    });
    ElMessage.success(`已开启考核周期「${created.title}」`);
    cycleDialog.value = false;
    newCycle.title = '';
    newCycle.period_code = '';
    await loadCycles();
    activeCycleId.value = created.id;
    await loadReviews();
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    creatingCycle.value = false;
  }
}

onMounted(async () => {
  await loadCycles();
  await loadReviews();
});
</script>

<style scoped>
.cycle-bar {
  margin-bottom: 16px;
}
.cycle-pills {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}
.cycle-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 9px 14px;
  border-radius: 10px;
  border: 1px solid var(--hr-border);
  background: #ffffff;
  cursor: pointer;
  font-size: 13px;
  color: var(--hr-text);
}
.cycle-pill.active {
  border-color: #0f172a;
  box-shadow: 0 0 0 1px #0f172a inset;
}
.dist-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 12px;
}
.dist-card {
  border: 1px solid var(--hr-border);
  border-radius: 10px;
  padding: 12px 14px;
  background: #f8fafc;
}
.dist-card.warn {
  border-color: #fca5a5;
  background: #fef2f2;
}
.dist-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.dist-grade {
  font-size: 16px;
  color: var(--hr-text);
}
.dist-count {
  font-size: 12px;
  color: var(--hr-text-muted);
}
.dist-pct {
  margin-top: 6px;
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  font-size: 12px;
  color: var(--hr-text-muted);
}
.dist-pct strong {
  font-size: 18px;
  color: var(--hr-text);
}
.dist-bar-bg {
  margin-top: 8px;
  height: 6px;
  border-radius: 99px;
  background: #e2e8f0;
  overflow: hidden;
}
.dist-bar-fill {
  height: 100%;
  background: #059669;
  border-radius: 99px;
}
.dist-bar-fill.warn {
  background: #dc2626;
}
.warn-box {
  margin-top: 12px;
  padding: 10px 14px;
  border-radius: 8px;
  background: #fffbeb;
  border: 1px solid #fde68a;
  color: #92400e;
  font-size: 12.5px;
}
.hr-input {
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--hr-border);
  border-radius: 8px;
  background: #ffffff;
  font-size: 13px;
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
  vertical-align: top;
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
@media (max-width: 960px) {
  .dist-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
