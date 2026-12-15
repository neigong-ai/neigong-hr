<template>
  <div class="ng-page">
    <div class="ng-page-head">
      <div>
        <h1 class="ng-page-title">人事制度与多知识库管理</h1>
        <p class="ng-page-sub">按业务专题拆分知识库，并独立控制「全员可见」与「仅 HR 内部可见」权限边界；同步服务 HR 助手、员工门户与新人答疑。</p>
      </div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
        <button class="ng-btn" @click="openCreateKb">+ 新建知识库</button>
        <button class="ng-btn primary" :disabled="!activeKb" @click="triggerUpload">上传文档到当前库</button>
        <input ref="fileInput" type="file" accept=".pdf,.docx,.doc,.pptx,.ppt,.xlsx,.xls,.md,.txt,.html" style="display:none" @change="onUpload" />
      </div>
    </div>

    <!-- Multi-KB Selector Grid -->
    <div class="kb-grid">
      <div
        v-for="kb in kbs"
        :key="kb.id"
        class="kb-card"
        :class="{ active: activeKb?.id === kb.id }"
        @click="selectKb(kb)"
      >
        <div class="kb-card-top">
          <span class="ng-chip" :class="kb.audience === 'hr_only' ? 'amber' : 'emerald'">
            {{ kb.audience === 'hr_only' ? '仅 HR 内部可见' : '全员可见' }}
          </span>
          <span class="kb-cat">{{ kb.category }}</span>
        </div>
        <div class="kb-name">{{ kb.name }}</div>
        <div class="kb-desc">{{ kb.description || '专题人事制度与答疑知识库' }}</div>
        <div class="kb-stats">
          <span>{{ kb.doc_count || 0 }} 篇文档</span>
          <span>·</span>
          <span>{{ kb.chunk_count || 0 }} 个分段</span>
        </div>
      </div>
    </div>

    <!-- Active KB Toolbar -->
    <div v-if="activeKb" class="kb-toolbar">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <div class="ng-segmented">
          <button :class="{ active: tab === 'docs' }" @click="tab = 'docs'">文档列表（{{ docs.length }}）</button>
          <button :class="{ active: tab === 'reader' }" :disabled="!activeDoc" @click="tab = 'reader'">阅读与分段</button>
          <button :class="{ active: tab === 'hit' }" @click="tab = 'hit'">命中测试</button>
        </div>
      </div>
      <div style="display:flex;gap:8px;align-items:center">
        <button class="ng-btn sm" @click="openEditKb">编辑知识库 / 可见范围</button>
        <button v-if="kbs.length > 1" class="ng-btn sm danger-ghost" @click="deleteActiveKb">删除该库</button>
      </div>
    </div>

    <!-- Tab 1: Document List -->
    <div v-if="tab === 'docs' && activeKb" class="ng-card">
      <div class="ng-card-head">
        <div>
          <h2 class="ng-card-title">{{ activeKb.name }}</h2>
          <p class="ng-card-sub">
            {{ activeKb.audience === 'hr_only'
              ? '该知识库已开启 HR 内部隔离：仅 HR 管理员与 HRBP 可检索，员工自助门户与全员 MCP 不可见。'
              : '该知识库面向全员开放：同步服务 HR 智能助手、员工自助门户、新人答疑专区与全员 MCP。' }}
          </p>
        </div>
        <span class="ng-chip" :class="activeKb.audience === 'hr_only' ? 'amber' : 'emerald'">
          {{ activeKb.audience === 'hr_only' ? 'HR 专属隔离' : '全员自助可用' }}
        </span>
      </div>
      <div v-if="!docs.length" class="ng-card-body" style="color:var(--hr-text-muted)">
        当前知识库暂无文档，点击右上角「上传文档到当前库」即可导入 PDF / Word / PPT / Excel / Markdown。
      </div>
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
            <p class="ng-card-sub">所属知识库：{{ activeKb?.name }} · 共 {{ activeDoc.page_count }} 页 · {{ docChunks.length }} 个检索分段</p>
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
    <div v-else-if="tab === 'hit' && activeKb" class="ng-card ng-card-body">
      <div style="font-size:13px;color:var(--hr-text-muted);margin-bottom:10px">
        当前测试范围：<strong>{{ activeKb.name }}</strong>
      </div>
      <div style="display:flex;gap:10px;margin-bottom:16px">
        <input
          v-model.trim="hitQuery"
          class="hit-input"
          placeholder="输入制度或新人答疑问题，例如：报到材料、VPN、年假天数、试用期转正..."
          @keyup.enter="runHitTest"
        />
        <button class="ng-btn primary" @click="runHitTest">执行命中测试</button>
      </div>
      <div v-if="!hitResults.length" style="color:var(--hr-text-muted);font-size:13px">输入关键词即可验证当前知识库的混合检索召回效果。</div>
      <div v-for="(h, i) in hitResults" :key="i" class="chunk-card" style="margin-bottom:10px">
        <div style="display:flex;justify-content:space-between;margin-bottom:6px">
          <strong>#{{ i + 1 }} 《{{ h.filename }}》 · {{ h.heading }}</strong>
          <span class="ng-chip emerald">P{{ h.page_no }} · 相关度 {{ Number(h.score || 0).toFixed(2) }}</span>
        </div>
        <div style="font-size:13px;line-height:1.65;color:var(--hr-text-secondary)">{{ h.content || h.snippet }}</div>
      </div>
    </div>

    <!-- Create / Edit Knowledge Base Dialog -->
    <el-dialog v-model="kbDialog" :title="kbDialogMode === 'create' ? '新建人事专题知识库' : '编辑知识库与可见范围'" width="480px" append-to-body>
      <el-form label-position="top">
        <el-form-item label="知识库名称">
          <el-input v-model.trim="kbForm.name" placeholder="例如：校园招聘与实习生手册 / 差旅与报销制度" />
        </el-form-item>
        <el-form-item label="专题分类">
          <el-input v-model.trim="kbForm.category" placeholder="例如：新人答疑 / 考勤与行政 / 招聘与校招 / HR内部指引" />
        </el-form-item>
        <el-form-item label="可见范围（权限边界）">
          <el-select v-model="kbForm.audience" style="width:100%">
            <el-option value="all_employees" label="全员可见（同步开放给员工自助门户、新人答疑与全员 MCP）" />
            <el-option value="hr_only" label="仅 HR 内部可见（员工自助门户与全员 MCP 严禁检索）" />
          </el-select>
        </el-form-item>
        <el-form-item label="知识库说明">
          <el-input v-model="kbForm.description" type="textarea" :rows="3" placeholder="简述该知识库收录的文档范围和适用人群..." />
        </el-form-item>
      </el-form>
      <template #footer>
        <button class="ng-btn" @click="kbDialog = false">取消</button>
        <button class="ng-btn primary" style="margin-left:8px" @click="saveKb">保存</button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api } from '../api/client.js';
import { useHrStore } from '../stores/hr.js';

const store = useHrStore();
const tab = ref('docs');
const kbs = ref([]);
const activeKb = ref(null);
const docs = ref([]);
const activeDoc = ref(null);
const docPages = ref([]);
const docChunks = ref([]);
const docTree = ref([]);
const readerMode = ref('text');
const selectedPage = ref(1);
const fileInput = ref(null);

const hitQuery = ref('新员工报到第一天需要带什么材料');
const hitResults = ref([]);

const kbDialog = ref(false);
const kbDialogMode = ref('create');
const kbForm = ref({
  name: '',
  category: '专题制度',
  audience: 'all_employees',
  description: '',
});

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

async function loadKbs(preferId) {
  const res = await api.get('/api/hr/knowledge-bases');
  kbs.value = res.items || [];
  const next = kbs.value.find((k) => k.id === (preferId || activeKb.value?.id)) || kbs.value[0] || null;
  activeKb.value = next;
  if (next) {
    await loadDocs(next.id);
  } else {
    docs.value = [];
  }
}

async function loadDocs(kbId) {
  const res = await api.get(`/api/projects/${store.projectId}/knowledge-bases/${kbId}/documents`);
  docs.value = res.items || res || [];
}

async function selectKb(kb) {
  activeKb.value = kb;
  activeDoc.value = null;
  hitResults.value = [];
  tab.value = 'docs';
  await loadDocs(kb.id);
}

function openCreateKb() {
  kbDialogMode.value = 'create';
  kbForm.value = { name: '', category: '专题制度', audience: 'all_employees', description: '' };
  kbDialog.value = true;
}

function openEditKb() {
  if (!activeKb.value) return;
  kbDialogMode.value = 'edit';
  kbForm.value = {
    name: activeKb.value.name,
    category: activeKb.value.category || '专题制度',
    audience: activeKb.value.audience || 'all_employees',
    description: activeKb.value.description || '',
  };
  kbDialog.value = true;
}

async function saveKb() {
  if (!kbForm.value.name.trim()) {
    ElMessage.warning('请输入知识库名称');
    return;
  }
  try {
    if (kbDialogMode.value === 'create') {
      const created = await api.post('/api/hr/knowledge-bases', kbForm.value);
      ElMessage.success('知识库已创建');
      kbDialog.value = false;
      await loadKbs(created.id);
    } else {
      await api.put(`/api/hr/knowledge-bases/${activeKb.value.id}`, kbForm.value);
      ElMessage.success('知识库配置已更新');
      kbDialog.value = false;
      await loadKbs(activeKb.value.id);
    }
  } catch (err) {
    ElMessage.error(err.message);
  }
}

async function deleteActiveKb() {
  if (!activeKb.value) return;
  try {
    await ElMessageBox.confirm(`确认删除知识库「${activeKb.value.name}」及其全部文档吗？`, '删除知识库', {
      type: 'warning',
      confirmButtonText: '确认删除',
      cancelButtonText: '取消',
    });
    await api.del(`/api/hr/knowledge-bases/${activeKb.value.id}`);
    ElMessage.success('知识库已删除');
    activeKb.value = null;
    await loadKbs();
  } catch (err) {
    if (err !== 'cancel') ElMessage.error(err?.message || '删除失败');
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
    ElMessage.success(`《${f.name}》已导入「${activeKb.value.name}」`);
    await loadKbs(activeKb.value.id);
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
    await loadKbs(activeKb.value?.id);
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

onMounted(() => loadKbs());
</script>

<style scoped>
.kb-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 14px;
  margin-bottom: 18px;
}
.kb-card {
  background: #ffffff;
  border: 1px solid var(--hr-border);
  border-radius: 12px;
  padding: 15px 16px;
  cursor: pointer;
  transition: all 0.14s ease;
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.kb-card:hover {
  border-color: #94a3b8;
  transform: translateY(-1px);
}
.kb-card.active {
  border-color: #0f172a;
  box-shadow: 0 0 0 2px rgba(15, 23, 42, 0.12);
}
.kb-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.kb-cat {
  font-size: 11.5px;
  color: var(--hr-text-muted);
  font-weight: 500;
  white-space: nowrap;
}
.kb-name {
  font-size: 15px;
  font-weight: 700;
  color: var(--hr-text);
}
.kb-desc {
  font-size: 12px;
  line-height: 1.5;
  height: 36px;
  color: var(--hr-text-muted);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.kb-stats {
  display: flex;
  gap: 6px;
  font-size: 12px;
  color: var(--hr-text-secondary);
  font-weight: 500;
  padding-top: 8px;
  margin-top: auto;
  border-top: 1px solid var(--hr-border);
}

.kb-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
  flex-wrap: wrap;
}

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

@media (max-width: 1120px) {
  .kb-grid { grid-template-columns: repeat(2, 1fr); }
}
@media (max-width: 720px) {
  .kb-grid, .reader-grid { grid-template-columns: 1fr; }
}
</style>
