<template>
  <div class="ng-page">
    <div class="ng-page-head">
      <div>
        <h1 class="ng-page-title">人力经营驾驶舱</h1>
        <p class="ng-page-sub">实时洞察组织编制、在岗结构、考勤负荷与风险预警，一键追问人事助手或转入审批处理。</p>
      </div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
        <button class="ng-btn" @click="router.push('/roster?view=org')">组织架构树</button>
        <button class="ng-btn" @click="router.push('/performance')">绩效校准</button>
        <button class="ng-btn" @click="load">刷新指标</button>
        <button class="ng-btn primary" @click="router.push('/assistant')">向人事助手提问</button>
      </div>
    </div>

    <div v-if="loading && !overview" class="ng-card ng-card-body" style="color:var(--hr-text-muted)">正在汇总实时人事经营指标...</div>

    <template v-else-if="overview">
      <!-- 5 KPI Cards -->
      <div class="kpi-grid">
        <div class="ng-card kpi-card">
          <div class="kpi-label">在岗总人数</div>
          <div class="kpi-val">{{ overview.kpis.active_headcount }}<span class="kpi-unit">人</span></div>
          <div class="kpi-meta">正式 {{ overview.kpis.regular_count }} · 试用期 {{ overview.kpis.probation_count }}</div>
        </div>
        <div class="ng-card kpi-card">
          <div class="kpi-label">总编制执行率</div>
          <div class="kpi-val">{{ overview.kpis.budget_utilization_pct }}<span class="kpi-unit">%</span></div>
          <div class="kpi-meta">年度总编制 {{ overview.kpis.total_budget }} 人</div>
        </div>
        <div class="ng-card kpi-card">
          <div class="kpi-label">月度出勤率</div>
          <div class="kpi-val">{{ overview.kpis.avg_attendance_rate }}<span class="kpi-unit">%</span></div>
          <div class="kpi-meta">人均加班 {{ overview.kpis.avg_overtime_hours }}h（{{ overview.kpis.latest_stat_month }}）</div>
        </div>
        <div class="ng-card kpi-card">
          <div class="kpi-label">平均在司年限</div>
          <div class="kpi-val">{{ overview.kpis.avg_tenure_years }}<span class="kpi-unit">年</span></div>
          <div class="kpi-meta">累计离职率 {{ overview.kpis.turnover_pct }}%</div>
        </div>
        <div class="ng-card kpi-card clickable" @click="router.push('/approvals')">
          <div class="kpi-label">待人工审批变更</div>
          <div class="kpi-val" :style="{ color: overview.kpis.pending_approvals_count > 0 ? '#d97706' : '#059669' }">
            {{ overview.kpis.pending_approvals_count }}<span class="kpi-unit">项</span>
          </div>
          <div class="kpi-meta">点击前往变更审批台 →</div>
        </div>
      </div>

      <!-- Live Risk Alerts -->
      <div class="ng-card" style="margin-top:20px" v-if="overview.alerts?.length">
        <div class="ng-card-head">
          <div>
            <h2 class="ng-card-title">实时人事预警与待办提醒</h2>
            <p class="ng-card-sub">自动扫描试用期到期、劳动合同续签窗口、编制异动与待复核审批单</p>
          </div>
          <span class="ng-chip amber">{{ overview.alerts.length }} 条提醒</span>
        </div>
        <div v-for="al in overview.alerts" :key="al.id" class="ng-list-row">
          <div style="display:flex;align-items:flex-start;gap:12px;min-width:0">
            <span class="alert-dot" :class="al.severity"></span>
            <div style="min-width:0">
              <div style="font-size:14px;font-weight:600;color:var(--hr-text)">{{ al.title }}</div>
              <div style="font-size:12.5px;color:var(--hr-text-muted);margin-top:3px;line-height:1.5">{{ al.description }}</div>
            </div>
          </div>
          <button class="ng-btn sm" @click="router.push(al.action_route)">{{ al.action_label }}</button>
        </div>
      </div>

      <!-- Charts Grid -->
      <div class="charts-grid">
        <div class="ng-card">
          <div class="ng-card-head">
            <div>
              <h2 class="ng-card-title">各部门编制与在岗人数对比</h2>
              <p class="ng-card-sub">识别满编与待补编部门</p>
            </div>
          </div>
          <div ref="deptChartEl" class="chart-box"></div>
        </div>

        <div class="ng-card">
          <div class="ng-card-head">
            <div>
              <h2 class="ng-card-title">在岗职级分布</h2>
              <p class="ng-card-sub">专业序列（P5–P8）与管理序列（M1–M3）</p>
            </div>
          </div>
          <div ref="levelChartEl" class="chart-box"></div>
        </div>

        <div class="ng-card">
          <div class="ng-card-head">
            <div>
              <h2 class="ng-card-title">绩效评级分布</h2>
              <p class="ng-card-sub">最近考核周期在岗人员分布</p>
            </div>
          </div>
          <div ref="perfChartEl" class="chart-box"></div>
        </div>
      </div>

      <!-- Department Budget List -->
      <div class="ng-card" style="margin-top:20px">
        <div class="ng-card-head">
          <div>
            <h2 class="ng-card-title">部门编制与用工健康度</h2>
            <p class="ng-card-sub">点击任意部门可直接查看对应脱敏花名册</p>
          </div>
        </div>
        <div v-for="d in overview.departments" :key="d.dept_code" class="ng-list-row" style="cursor:pointer" @click="router.push(`/roster?dept=${d.dept_code}`)">
          <div style="display:flex;align-items:center;gap:12px">
            <div class="ng-avatar slate">{{ d.dept_name.slice(0, 1) }}</div>
            <div>
              <div style="font-size:14px;font-weight:600">{{ d.dept_name }}</div>
              <div style="font-size:12.5px;color:var(--hr-text-muted)">负责人：{{ d.leader_name }} · 成本中心 {{ d.cost_center }}</div>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap">
            <div class="budget-bar-wrap">
              <div class="budget-bar">
                <div class="budget-bar-fill" :style="{ width: Math.min(100, d.utilization_pct) + '%' }"></div>
              </div>
              <span style="font-size:12px;color:var(--hr-text-secondary);min-width:96px;text-align:right">
                {{ d.active_count }} / {{ d.headcount_budget }} 人（{{ d.utilization_pct }}%）
              </span>
            </div>
            <span v-if="d.vacancy <= 0" class="ng-chip emerald">已满编</span>
            <span v-else class="ng-chip">空缺 {{ d.vacancy }}</span>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup>
import { ref, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { useRouter } from 'vue-router';
import * as echarts from 'echarts';
import { api } from '../api/client.js';
import { useHrStore } from '../stores/hr.js';

const router = useRouter();
const store = useHrStore();

const loading = ref(true);
const overview = ref(null);
const deptChartEl = ref(null);
const levelChartEl = ref(null);
const perfChartEl = ref(null);

let deptChart = null;
let levelChart = null;
let perfChart = null;

function renderCharts() {
  const ov = overview.value;
  if (!ov) return;

  if (deptChartEl.value) {
    deptChart?.dispose();
    deptChart = echarts.init(deptChartEl.value);
    deptChart.setOption({
      color: ['#0f172a', '#cbd5e1'],
      tooltip: { trigger: 'axis' },
      legend: { top: 4, right: 12, textStyle: { fontSize: 12, color: '#475569' } },
      grid: { top: 40, left: 42, right: 16, bottom: 36 },
      xAxis: {
        type: 'category',
        data: ov.departments.map((d) => d.dept_name.replace(/部|中心/, '')),
        axisLine: { lineStyle: { color: '#cbd5e1' } },
        axisLabel: { color: '#475569', fontSize: 11.5, interval: 0 },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#f1f5f9' } },
        axisLabel: { color: '#64748b', fontSize: 12 },
      },
      series: [
        { name: '在岗人数', type: 'bar', barMaxWidth: 22, itemStyle: { borderRadius: [5, 5, 0, 0] }, data: ov.departments.map((d) => d.active_count) },
        { name: '编制预算', type: 'bar', barMaxWidth: 22, itemStyle: { borderRadius: [5, 5, 0, 0] }, data: ov.departments.map((d) => d.headcount_budget) },
      ],
    });
  }

  if (levelChartEl.value) {
    levelChart?.dispose();
    levelChart = echarts.init(levelChartEl.value);
    levelChart.setOption({
      color: ['#059669'],
      tooltip: { trigger: 'axis' },
      grid: { top: 24, left: 40, right: 16, bottom: 32 },
      xAxis: {
        type: 'category',
        data: ov.level_distribution.map((x) => x.name),
        axisLine: { lineStyle: { color: '#cbd5e1' } },
        axisLabel: { color: '#475569', fontSize: 12 },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#f1f5f9' } },
        axisLabel: { color: '#64748b', fontSize: 12 },
      },
      series: [{
        name: '人数',
        type: 'bar',
        barMaxWidth: 28,
        itemStyle: { borderRadius: [6, 6, 0, 0] },
        data: ov.level_distribution.map((x) => x.value),
      }],
    });
  }

  if (perfChartEl.value) {
    perfChart?.dispose();
    perfChart = echarts.init(perfChartEl.value);
    perfChart.setOption({
      color: ['#0f172a', '#059669', '#4f46e5', '#d97706', '#94a3b8'],
      tooltip: { trigger: 'item', formatter: '{b}: {c}人 ({d}%)' },
      legend: {
        bottom: 6,
        textStyle: { color: '#475569', fontSize: 11.5 },
        formatter: (name) => {
          const item = ov.perf_distribution.find((x) => x.name === name);
          return item ? `${name} (${item.value})` : name;
        },
      },
      series: [{
        type: 'pie',
        radius: ['44%', '68%'],
        center: ['50%', '42%'],
        label: { show: false },
        itemStyle: { borderRadius: 6, borderColor: '#ffffff', borderWidth: 2 },
        data: ov.perf_distribution,
      }],
    });
  }
}

async function load() {
  loading.value = true;
  try {
    overview.value = await api.get('/api/hr/overview');
    store.pendingApprovalsCount = overview.value.kpis.pending_approvals_count;
    await nextTick();
    renderCharts();
  } finally {
    loading.value = false;
  }
}

const onResize = () => {
  deptChart?.resize();
  levelChart?.resize();
  perfChart?.resize();
};

onMounted(() => {
  load();
  window.addEventListener('resize', onResize);
});

onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize);
  deptChart?.dispose();
  levelChart?.dispose();
  perfChart?.dispose();
});
</script>

<style scoped>
.kpi-grid {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 14px;
}
.kpi-card {
  padding: 18px 20px;
}
.kpi-card.clickable {
  cursor: pointer;
  transition: border-color 0.14s ease, transform 0.14s ease;
}
.kpi-card.clickable:hover {
  border-color: #0f172a;
  transform: translateY(-1px);
}
.kpi-label {
  font-size: 12.5px;
  color: var(--hr-text-muted);
  font-weight: 500;
}
.kpi-val {
  font-size: 28px;
  font-weight: 700;
  color: var(--hr-text);
  letter-spacing: -0.02em;
  margin: 8px 0 4px;
}
.kpi-unit {
  font-size: 13px;
  font-weight: 500;
  color: var(--hr-text-muted);
  margin-left: 3px;
}
.kpi-meta {
  font-size: 12px;
  color: var(--hr-text-muted);
}

.alert-dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  margin-top: 6px;
  flex-shrink: 0;
}
.alert-dot.urgent { background: #dc2626; }
.alert-dot.warning { background: #d97706; }
.alert-dot.info { background: #4f46e5; }

.charts-grid {
  display: grid;
  grid-template-columns: 1.3fr 1fr 0.9fr;
  gap: 16px;
  margin-top: 20px;
}
.chart-box {
  height: 270px;
  padding: 8px 12px 12px;
}

.budget-bar-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
}
.budget-bar {
  width: 110px;
  height: 7px;
  background: #e2e8f0;
  border-radius: 999px;
  overflow: hidden;
}
.budget-bar-fill {
  height: 100%;
  background: #0f172a;
  border-radius: 999px;
}

@media (max-width: 1180px) {
  .kpi-grid { grid-template-columns: repeat(3, 1fr); }
  .charts-grid { grid-template-columns: 1fr; }
}
</style>
