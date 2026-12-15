<template>
  <div class="mini-chart-wrap">
    <div class="mini-chart-head">
      <div class="mini-chart-title">{{ spec.title || '数据可视化' }}</div>
      <div class="mini-chart-tools">
        <div class="ng-segmented">
          <button :class="{ active: chartType === 'bar' }" @click="chartType = 'bar'">柱状图</button>
          <button :class="{ active: chartType === 'line' }" @click="chartType = 'line'">折线图</button>
          <button :class="{ active: chartType === 'pie' }" @click="chartType = 'pie'">占比图</button>
        </div>
        <button class="ng-btn sm" @click="exportPng">导出图片</button>
      </div>
    </div>
    <div ref="chartEl" class="mini-chart-canvas"></div>
  </div>
</template>

<script setup>
import { ref, watch, onMounted, onBeforeUnmount } from 'vue';
import * as echarts from 'echarts';

const props = defineProps({
  spec: { type: Object, required: true },
});

const chartEl = ref(null);
const chartType = ref(props.spec?.type || 'bar');
let instance = null;

const PALETTE = ['#0f172a', '#059669', '#4f46e5', '#d97706', '#0ea5e9', '#64748b'];

function render() {
  if (!chartEl.value || !props.spec?.data?.length) return;
  if (!instance) instance = echarts.init(chartEl.value);

  const xField = props.spec.xField;
  const yFields = props.spec.yFields || [];
  const data = props.spec.data || [];
  const categories = data.map((d) => String(d[xField] ?? ''));

  let option;
  if (chartType.value === 'pie') {
    const yf = yFields[0];
    option = {
      color: PALETTE,
      tooltip: { trigger: 'item', formatter: '{b}: {c} ({d}%)' },
      legend: { bottom: 0, textStyle: { color: '#475569', fontSize: 12 } },
      series: [{
        type: 'pie',
        radius: ['42%', '70%'],
        center: ['50%', '45%'],
        itemStyle: { borderRadius: 6, borderColor: '#fff', borderWidth: 2 },
        data: data.map((d) => ({ name: String(d[xField] ?? ''), value: Number(d[yf] || 0) })),
      }],
    };
  } else {
    option = {
      color: PALETTE,
      tooltip: { trigger: 'axis' },
      legend: { top: 4, right: 8, textStyle: { color: '#475569', fontSize: 12 } },
      grid: { top: 40, left: 48, right: 20, bottom: 32 },
      xAxis: {
        type: 'category',
        data: categories,
        axisLine: { lineStyle: { color: '#cbd5e1' } },
        axisLabel: { color: '#475569', fontSize: 12 },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#f1f5f9' } },
        axisLabel: { color: '#64748b', fontSize: 12 },
      },
      series: yFields.map((yf) => ({
        name: yf,
        type: chartType.value,
        barMaxWidth: 32,
        smooth: chartType.value === 'line',
        itemStyle: { borderRadius: chartType.value === 'bar' ? [6, 6, 0, 0] : 0 },
        data: data.map((d) => Number(d[yf] || 0)),
      })),
    };
  }
  instance.setOption(option, true);
}

function exportPng() {
  if (!instance) return;
  const url = instance.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: '#ffffff' });
  const a = document.createElement('a');
  a.href = url;
  a.download = `${props.spec?.title || 'hr-chart'}.png`;
  a.click();
}

const onResize = () => instance?.resize();
onMounted(() => {
  render();
  window.addEventListener('resize', onResize);
});
onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize);
  instance?.dispose();
});
watch([() => props.spec, chartType], render, { deep: true });
</script>

<style scoped>
.mini-chart-wrap {
  border: 1px solid var(--hr-border);
  border-radius: 10px;
  background: #ffffff;
  padding: 14px 16px;
  margin-top: 12px;
}
.mini-chart-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 10px;
  flex-wrap: wrap;
}
.mini-chart-title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--hr-text);
}
.mini-chart-tools {
  display: flex;
  align-items: center;
  gap: 8px;
}
.mini-chart-canvas {
  width: 100%;
  height: 260px;
}
</style>
