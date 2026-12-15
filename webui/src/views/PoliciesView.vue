<template>
  <div class="ng-page">
    <div class="ng-page-head">
      <div>
        <h1 class="ng-page-title">人事制度库</h1>
        <p class="ng-page-sub">统一管理员工手册、考勤休假、薪酬晋升与合规文档；同时服务 HR 智能助手与全员自助门户。</p>
      </div>
      <div style="display:flex;gap:10px;align-items:center">
        <div class="ng-segmented">
          <button :class="{ active: tab === 'docs' }" @click="tab = 'docs'">制度文档（{{ docs.length }}）</button>
          <button :class="{ active: tab === 'reader' }" :disabled="!activeDoc" @click="tab = 'reader'">阅读与分段</button>
          <button :class="{ active: tab === 'hit' }" @click="tab = 'hit'">命中测试</button>
        </div>
        <button class="ng-btn primary" @click="triggerUpload">上传制度文档</button>
        <input ref="fileInput" type="file" accept=".pdf,.docx,.doc,.pptx,.ppt,.xlsx,.xls,.md,.txt,.html" style="display:none" @change="onUpload" />
      </div>
    </div>

    <!-- Tab 1: Document List -->
    <div v-if="tab === 'docs'" class="ng-card">
      <div class="ng-card-head">
        <div>
          <h2 class="ng-card-title">{{ activeKb?.name || '人事制度与员工手册知识库' }}</h2>
          <p class="ng-card-sub">支持 PDF / Word / PPT / Excel / Markdown，自动提取章节目录、表格结构与页码索引</p>
        </div>
        <span class="ng-chip emerald">混合检索已就绪</span>
      </div>
      <div v-if="!docs.length" class="ng-card-body" style="color:var(--hr-text-muted)">暂无制度文档，请点击右上角上传。</div>
      <div v-for="d in docs" :key="d.id" class="ng-list-row" style="cursor:pointer" @click="openDoc(d)">
        <div style="display:flex;align-items:center;gap:12px">
          <div class="ng-avatar indigo">{{ extLabel(d.filename) }}</div>
          <div>
            <div style="font-size:14.5px;font-weight:600">{{ d.filename }}</div>
            <div style="font-size:12.5px;color:var(--hr-text-muted);margin-top:2px">
              {{ d.page_count }} 页 · {{ Math.max(1, Math.round((d.file_size || 0) / 1024)) }} KB · 状态：{{ d.status === 'ready' ? '已解析就绪' : d.parse_stage || d.status }}
            </div>
          </div>
        </div>
        <div style="display:flex;gap:8px;align-items:center">
          <span class="ng-chip" :class="d.status === 'ready' ? 'emerald' : 'amber'">{{ d.status === 'ready' ? '已就绪' : '处理中' }}</span>
          <button class="ng-btn sm" @click.stop="openDoc(d)">阅读分段</button>
          <button class="ng-btn sm danger-ghost" @click.stop="removeDoc(d)">删除</button>
        </div>
      </div>
    </div>

    <!-- Tab 2: Clean 2-Pane Document Reader -->
    <div v-else-if="tab === 'reader' && activeDoc" class="reader-grid">
      <div class="ng-card">
        <div class="ng-card-head">
          <h3 class="ng-card-title">章节目录</h3>
        </div>
        <div class="outline-list">
          <button
            v-for="node in flatTree"
            :key="node.node_id"
            class="outline-item"
            :style="{ paddingLeft: (12 + (node.level - 1) * 14) + 'px' }"
            @click="selectedPage = node.start_page"
          >
            <span>{{ node.title }}</span>
            <span class="outline-p">P{{ node.start_page }}</span>
          </button>
        </div>
      </div>

      <div class="ng-card">
        <div class="ng-card-head">
          <div>
            <h3 class="ng-card-title">{{ activeDoc.filename }}</h3>
            <p class="ng-card-sub">共 {{ activeDoc.page_count }} 页 · {{ docChunks.length }} 个检索分段</p>
          </div>
          <div class="ng-segmented">
            <button :class="{ active: readerMode === 'text' }" @click="readerMode = 'text'">解析文本</button>
            <button :class="{ active: readerMode === 'chunks' }" @click="readerMode = 'chunks'">检索分段（{{ docChunks.length }}）</button>
          </div>
        </div>
        <div v-if="readerMode === 'text'" class="ng-card-body">
          <div v-for="p in docPages" :key="p.page" class="page-block" :class="{ active: selectedPage === p.page }">
            <div class="page-badge">第 {{ p.page }} 页 · {{ p.title }}</div>
            <pre class="page-text">{{ p.content }}</pre>
          </div>
        </div>
        <div v-else class="ng-card-body" style="display:flex;flex-direction:column;gap:10px">
          <div v-for="ch in docChunks" :key="ch.id" class="chunk-card">
            <div style="display:flex;justify-content:space-between;margin-bottom:6px">
              <strong style="font-size:13px">{{ ch.section_path || ch.heading || `分段 #${ch.chunk_index + 1}` }}</strong>
              <span class="ng-chip">P{{ ch.page_no }} · {{ ch.token_count || 0 }} tokens</span>
            </div>
            <div style="font-size:13px;line-height:1.65;color:var(--hr-text-secondary);white-space:pre-wrap">{{ ch.content }}</div>
          </div>
        </div>
      </div>
    </div>

    <!-- Tab 3: Hit Test -->
    <div v-else-if="tab === 'hit'" class="ng-card ng-card-body">
      <div style="display:flex;gap:10px;margin-bottom:16px">
        <input
          v-model.trim="hitQuery"
          class="hit-input"
          placeholder="输入员工常见制度问题，例如：年假天数、试用期转正提前几天、婚假多少天..."
          @keyup.enter="runHitTest"
        />
        <button class="ng-btn primary" @click="runHitTest">执行命中测试</button>
      </div>
      <div v-if="!hitResults.length" style="color:var(--hr-text-muted);font-size:13px">输入关键词即可验证制度分段的混合检索召回效果。</div>
      <div v-for="(h, i) in hitResults" :key="i" class="chunk-card" style="margin-bottom:10px">
        <div style="display:flex;justify-content:space-between;margin-bottom:6px">
          <strong>#{{ i + 1 }} 《{{ h.filename }}》 · {{ h.heading }}</strong>
          <span class="ng-chip emerald">P{{ h.page_no }} · 相关度 {{ Number(h.score || 0).toFixed(2) }}</span>
        </div>
        <div style="font-size:13px;line-height:1.65;color:var(--hr-text-secondary)">{{ h.content || h.snippet }}</div>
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
const tab = ref('docs');
const activeKb = ref(null);
const docs = ref([]);
const activeDoc = ref(null);
const docPages = ref([]);
const docChunks = ref([]);
const docTree = ref([]);
const readerMode = ref('text');
const selectedPage = ref(1);
const fileInput = ref(null);

const hitQuery = ref('试用期转正提前多少天评估');
const hitResults = ref([]);

const flatTree = computed(() => {
  const out = [];
  const walk = (nodes) => {
    for (const n of nodes || []) {
      out.push(n);
      if (n.children?.length) walk(n.children);
    }
  };
  walk(docTree.value);
  return out;
});

function extLabel(fn) {
  const m = /\.([a-z0-9]+)$/i.exec(fn || '');
  return (m ? m[1] : 'DOC').toUpperCase().slice(0, 4);
}

async function loadKb() {
  const kbs = await api.get(`/api/projects/${store.projectId}/knowledge-bases`);
  const list = kbs.items || kbs || [];
  activeKb.value = list[0] || null;
  if (activeKb.value) {
    const res = await api.get(`/api/projects/${store.projectId}/knowledge-bases/${activeKb.value.id}/documents`);
    docs.value = res.items || res || [];
  }
}

async function openDoc(d) {
  const [detail, chRes] = await Promise.all([
    api.get(`/api/projects/${store.projectId}/documents/${d.id}`),
    api.get(`/api/projects/${store.projectId}/documents/${d.id}/chunks`),
  ]);
  activeDoc.value = detail.document || detail;
  docPages.value = activeDoc.value.pages_json || [];
  docTree.value = activeDoc.value.tree_index_json || [];
  docChunks.value = chRes.items || chRes.chunks || [];
  selectedPage.value = 1;
  tab.value = 'reader';
}

function triggerUpload() {
  fileInput.value?.click();
}

async function onUpload(e) {
  const f = e.target.files?.[0];
  if (!f || !activeKb.value) return;
  try {
    const fd = new FormData();
    fd.append('file', f);
    await api.post(`/api/projects/${store.projectId}/knowledge-bases/${activeKb.value.id}/documents`, fd);
    ElMessage.success(`《${f.name}》上传并解析成功`);
    await loadKb();
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    e.target.value = '';
  }
}

async function removeDoc(d) {
  try {
    await api.del(`/api/projects/${store.projectId}/documents/${d.id}`);
    ElMessage.success('已删除制度文档');
    await loadKb();
  } catch (err) {
    ElMessage.error(err.message);
  }
}

async function runHitTest() {
  if (!activeKb.value || !hitQuery.value) return;
  const res = await api.post(`/api/projects/${store.projectId}/knowledge-bases/${activeKb.value.id}/retrieve`, {
    query: hitQuery.value,
    top_k: 6,
  });
  hitResults.value = res.hits || res.chunks || res.items || [];
}

onMounted(loadKb);
</script>

<style scoped>
.reader-grid {
  display: grid;
  grid-template-columns: 280px 1fr;
  gap: 16px;
  align-items: start;
}
.outline-list {
  padding: 8px 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.outline-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  border: none;
  background: transparent;
  padding: 8px 10px;
  border-radius: 8px;
  font-size: 13px;
  color: var(--hr-text-secondary);
  text-align: left;
  cursor: pointer;
}
.outline-item:hover {
  background: #f1f5f9;
  color: var(--hr-text);
}
.outline-p {
  font-size: 11px;
  color: var(--hr-text-muted);
}
.page-block {
  border: 1px solid var(--hr-border);
  border-radius: 10px;
  padding: 14px 16px;
  margin-bottom: 12px;
  background: #ffffff;
}
.page-block.active {
  border-color: #059669;
  box-shadow: 0 0 0 2px rgba(5, 150, 105, 0.12);
}
.page-badge {
  font-size: 12px;
  font-weight: 600;
  color: #047857;
  margin-bottom: 8px;
}
.page-text {
  margin: 0;
  white-space: pre-wrap;
  font-family: inherit;
  font-size: 13.5px;
  line-height: 1.7;
  color: var(--hr-text);
}
.chunk-card {
  padding: 12px 14px;
  border-radius: 10px;
  border: 1px solid var(--hr-border);
  background: #f8fafc;
}
.hit-input {
  flex: 1;
  padding: 9px 14px;
  border-radius: 9px;
  border: 1px solid var(--hr-border-strong);
  font-size: 13.5px;
  outline: none;
}
.hit-input:focus {
  border-color: #0f172a;
}
</style>
