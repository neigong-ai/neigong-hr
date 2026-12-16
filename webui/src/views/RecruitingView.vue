<template>
  <div class="ng-page">
    <div class="ng-page-head">
      <div>
        <h1 class="ng-page-title">招聘与 Offer 录用</h1>
        <p class="ng-page-sub">在招职位编制联动、简历文件自动解析建档、结构化面试评语与 Offer 审批自动转入试用期花名册。</p>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        <button class="ng-btn" @click="openNewOpening">+ 发布在招职位</button>
        <button class="ng-btn primary" @click="openUploadModal">上传简历自动解析</button>
      </div>
    </div>

    <!-- Open Positions aligned with Department Headcount Budget -->
    <div class="opening-grid">
      <div
        v-for="o in openings"
        :key="o.id"
        class="ng-card opening-card"
        :class="{ active: selectedOpeningId === o.id }"
        @click="toggleOpening(o.id)"
      >
        <div class="ng-card-body">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
            <span class="ng-chip" :class="o.status === 'open' ? 'emerald' : 'dark'">
              {{ o.status === 'open' ? '招聘中' : o.status === 'paused' ? '已暂停' : '已关闭' }}
            </span>
            <span style="font-size:12px;color:var(--hr-text-muted)">{{ o.dept_name }} · {{ o.city }}</span>
          </div>
          <div style="font-size:15px;font-weight:700;margin-top:10px;color:var(--hr-text)">{{ o.title }}</div>
          <div style="font-size:12.5px;color:var(--hr-text-secondary);margin-top:4px">
            职级 {{ o.job_level }} · 薪资 {{ o.salary_range }} · 负责人 {{ o.hiring_manager || '待指定' }}
          </div>
          <div class="opening-foot">
            <span>计划招 <strong>{{ o.headcount }}</strong> 人（已录 {{ o.hired_count || 0 }}）</span>
            <span>部门在岗 {{ o.dept_active_count }}/{{ o.headcount_budget }}</span>
          </div>
        </div>
      </div>
    </div>

    <!-- Candidate Pipeline Filter & Table -->
    <div class="ng-card" style="margin-top:20px">
      <div class="ng-card-head" style="flex-wrap:wrap;gap:12px">
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
          <button
            v-for="s in stageOptions"
            :key="s.value"
            class="stage-chip"
            :class="{ active: stageFilter === s.value }"
            @click="stageFilter = s.value; loadCandidates()"
          >
            {{ s.label }}
          </button>
          <span v-if="selectedOpeningId" class="ng-chip indigo" style="cursor:pointer" @click="selectedOpeningId = ''; loadCandidates()">
            已按职位筛选 ×
          </span>
        </div>
        <div style="display:flex;gap:8px;align-items:center">
          <input
            v-model.trim="searchQuery"
            class="search-input"
            placeholder="搜索姓名、公司、技能..."
            @keyup.enter="loadCandidates"
          />
          <button class="ng-btn sm" @click="loadCandidates">查询</button>
        </div>
      </div>

      <div v-if="!candidates.length" class="ng-card-body" style="color:var(--hr-text-muted);font-size:13.5px">
        当前筛选条件下暂无候选人，可点击右上角「上传简历自动解析」录入新候选人。
      </div>

      <div v-else class="table-wrap">
        <table class="hr-table">
          <thead>
            <tr>
              <th>候选人</th>
              <th>应聘职位 / 部门</th>
              <th>背景与技能</th>
              <th>阶段</th>
              <th>面试评价</th>
              <th style="text-align:right">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="c in candidates" :key="c.id">
              <td>
                <div style="font-weight:600;color:var(--hr-text)">{{ c.full_name }}</div>
                <div style="font-size:12px;color:var(--hr-text-muted)">{{ c.phone_masked }} · {{ c.city }}</div>
              </td>
              <td>
                <div style="font-weight:500">{{ c.opening_title || '通用人才库' }}</div>
                <div style="font-size:12px;color:var(--hr-text-muted)">{{ c.dept_name || '待定部门' }} · {{ c.source }}</div>
              </td>
              <td>
                <div style="font-size:12.5px;color:var(--hr-text-secondary)">
                  {{ c.education || '本科' }} · {{ c.experience_years }} 年经验{{ c.current_company ? ` · ${c.current_company}` : '' }}
                </div>
                <div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:4px">
                  <span v-for="sk in (c.skills || []).slice(0, 4)" :key="sk" class="ng-chip">{{ sk }}</span>
                </div>
              </td>
              <td>
                <span class="ng-chip" :class="stageTone(c.stage)">{{ stageLabel(c.stage) }}</span>
                <div v-if="c.hired_emp_no" style="font-size:11.5px;color:#059669;margin-top:3px">工号 {{ c.hired_emp_no }}</div>
              </td>
              <td>
                <span v-if="(c.evaluations || []).length" style="font-size:12.5px">
                  {{ c.evaluations.length }} 轮（最新 {{ c.evaluations[0].score }}★ · {{ c.evaluations[0].recommendation }}）
                </span>
                <span v-else style="font-size:12px;color:var(--hr-text-muted)">待面试评估</span>
              </td>
              <td style="text-align:right;white-space:nowrap">
                <button class="ng-btn sm" @click="openDetail(c.id)">档案与评估</button>
                <button
                  v-if="c.stage !== 'hired' && c.stage !== 'offer_pending' && c.stage !== 'rejected'"
                  class="ng-btn sm emerald"
                  style="margin-left:6px"
                  @click="openDetail(c.id, true)"
                >
                  发 Offer 审批
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- New Opening Modal -->
    <el-dialog v-model="openingModal" title="发布新在招职位" width="500px" append-to-body>
      <el-form label-position="top">
        <el-form-item label="职位名称">
          <el-input v-model="openingForm.title" placeholder="例如：资深数据平台工程师" />
        </el-form-item>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
          <el-form-item label="所属部门">
            <el-select v-model="openingForm.dept_code" style="width:100%">
              <el-option value="ENG" label="研发中心 (ENG)" />
              <el-option value="PROD" label="产品设计部 (PROD)" />
              <el-option value="OPS" label="内容运营部 (OPS)" />
              <el-option value="GROWTH" label="商业化增长部 (GROWTH)" />
              <el-option value="FIN" label="财务与法务部 (FIN)" />
              <el-option value="HR" label="人力资源部 (HR)" />
            </el-select>
          </el-form-item>
          <el-form-item label="职级">
            <el-input v-model="openingForm.job_level" placeholder="如 P6 / P7" />
          </el-form-item>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px">
          <el-form-item label="工作城市">
            <el-input v-model="openingForm.city" />
          </el-form-item>
          <el-form-item label="计划人数">
            <el-input-number v-model="openingForm.headcount" :min="1" :max="20" style="width:100%" />
          </el-form-item>
          <el-form-item label="薪资区间">
            <el-input v-model="openingForm.salary_range" placeholder="25K–35K" />
          </el-form-item>
        </div>
        <el-form-item label="岗位要求">
          <el-input v-model="openingForm.requirements" type="textarea" :rows="3" placeholder="输入核心技能与经验要求..." />
        </el-form-item>
      </el-form>
      <template #footer>
        <button class="ng-btn" @click="openingModal = false">取消</button>
        <button class="ng-btn primary" style="margin-left:8px" @click="createOpening">发布职位</button>
      </template>
    </el-dialog>

    <!-- Upload Resume Modal -->
    <el-dialog v-model="uploadModal" title="上传简历自动解析建档" width="500px" append-to-body>
      <el-form label-position="top">
        <el-form-item label="关联在招职位">
          <el-select v-model="uploadOpeningId" placeholder="选择应聘职位" style="width:100%">
            <el-option v-for="o in openings" :key="o.id" :value="o.id" :label="`${o.title}（${o.dept_name}）`" />
          </el-select>
        </el-form-item>
        <el-form-item label="渠道来源">
          <el-select v-model="uploadSource" style="width:100%">
            <el-option value="社招直投" label="社招直投" />
            <el-option value="员工内推" label="员工内推" />
            <el-option value="猎头推荐" label="猎头推荐" />
            <el-option value="校园招聘" label="校园招聘" />
          </el-select>
        </el-form-item>
        <el-form-item label="简历文件（支持 PDF / DOCX / Markdown / TXT）">
          <input ref="fileInputRef" type="file" accept=".pdf,.docx,.md,.txt" @change="onFilePicked" />
          <div v-if="pickedFile" style="font-size:12px;color:#059669;margin-top:6px">
            已选择：{{ pickedFile.name }}（{{ (pickedFile.size / 1024).toFixed(1) }} KB）
          </div>
        </el-form-item>
      </el-form>
      <template #footer>
        <button class="ng-btn" @click="uploadModal = false">取消</button>
        <button class="ng-btn primary" style="margin-left:8px" :disabled="uploading || !pickedFile" @click="submitResumeUpload">
          {{ uploading ? '解析建档中...' : '解析并录入候选人' }}
        </button>
      </template>
    </el-dialog>

    <!-- Candidate Detail, Evaluation & Offer Proposal Drawer -->
    <el-drawer v-model="detailDrawer" :title="activeCand ? `候选人档案 · ${activeCand.full_name}` : '候选人详情'" size="580px" append-to-body>
      <div v-if="activeCand" class="drawer-stack">
        <div class="info-box">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
            <div>
              <strong style="font-size:16px">{{ activeCand.full_name }}</strong>
              <span class="ng-chip" :class="stageTone(activeCand.stage)" style="margin-left:8px">{{ stageLabel(activeCand.stage) }}</span>
            </div>
            <el-select
              v-if="activeCand.stage !== 'hired' && activeCand.stage !== 'offer_pending'"
              :model-value="activeCand.stage"
              size="small"
              style="width:120px"
              @change="updateStage"
            >
              <el-option value="new" label="新投递" />
              <el-option value="screening" label="初筛通过" />
              <el-option value="interview" label="面试中" />
              <el-option value="rejected" label="淘汰" />
            </el-select>
          </div>
          <div class="meta-grid">
            <div>应聘职位：<strong>{{ activeCand.opening_title || '通用池' }}</strong></div>
            <div>联系方式：<strong>{{ activeCand.phone_masked }}</strong></div>
            <div>邮箱：<strong>{{ activeCand.email || '—' }}</strong></div>
            <div>学历/年限：<strong>{{ activeCand.education }} · {{ activeCand.experience_years }} 年</strong></div>
            <div>最近公司：<strong>{{ activeCand.current_company || '—' }}</strong></div>
            <div>所在城市：<strong>{{ activeCand.city }}</strong></div>
          </div>
          <div v-if="activeCand.hired_emp_no" class="hired-banner">
            ✓ 已通过 Offer 审批并自动写入花名册：工号 <strong>{{ activeCand.hired_emp_no }}</strong>（试用期）
          </div>
          <div v-else-if="activeCand.stage === 'offer_pending'" class="pending-banner">
            ⏳ Offer 审批单（{{ activeCand.offer_request_id }}）已在变更审批台等待 HR 复核。
            <button class="ng-btn sm primary" style="margin-left:8px" @click="router.push('/approvals')">前往审批台</button>
          </div>
        </div>

        <!-- Parsed Resume Text -->
        <div class="sub-section">
          <div class="sub-title">简历解析摘要（{{ activeCand.resume_filename || '文本录入' }}）</div>
          <pre class="resume-pre">{{ activeCand.resume_text || '暂无简历正文' }}</pre>
        </div>

        <!-- Interview Evaluations -->
        <div class="sub-section">
          <div class="sub-title">面试评价记录（{{ (activeCand.evaluations || []).length }} 轮）</div>
          <div v-for="ev in activeCand.evaluations" :key="ev.id" class="eval-item">
            <div style="display:flex;justify-content:space-between;font-size:12.5px">
              <strong>{{ ev.round }} · {{ ev.interviewer }}</strong>
              <span class="ng-chip emerald">{{ ev.score }}★ · {{ ev.recommendation }}</span>
            </div>
            <div style="font-size:13px;color:var(--hr-text-secondary);margin-top:4px">{{ ev.comment }}</div>
          </div>

          <div v-if="activeCand.stage !== 'hired'" class="eval-form">
            <div style="display:grid;grid-template-columns:1fr 90px 110px;gap:8px">
              <el-input v-model="evalForm.round" size="small" placeholder="面试轮次，如 技术一面" />
              <el-select v-model="evalForm.score" size="small">
                <el-option :value="5" label="5 ★" />
                <el-option :value="4" label="4 ★" />
                <el-option :value="3" label="3 ★" />
                <el-option :value="2" label="2 ★" />
              </el-select>
              <el-select v-model="evalForm.recommendation" size="small">
                <el-option value="强烈推荐" label="强烈推荐" />
                <el-option value="推荐录用" label="推荐录用" />
                <el-option value="待定" label="待定" />
                <el-option value="不推荐" label="不推荐" />
              </el-select>
            </div>
            <el-input v-model="evalForm.comment" type="textarea" :rows="2" placeholder="输入结构化面试评语..." style="margin-top:8px" />
            <button class="ng-btn sm primary" style="margin-top:8px" @click="submitEvaluation">保存面试评语</button>
          </div>
        </div>

        <!-- Offer Proposal (Human-in-the-Loop -> Auto Onboarding) -->
        <div v-if="activeCand.stage !== 'hired' && activeCand.stage !== 'offer_pending'" class="sub-section offer-box">
          <div class="sub-title">发起录用 Offer 审批（批准后自动写入试用期花名册）</div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:8px">
            <el-input v-model="offerForm.job_title" size="small" placeholder="录用岗位" />
            <el-input v-model="offerForm.job_level" size="small" placeholder="定级（如 P7）" />
            <el-input-number v-model="offerForm.base_salary" size="small" :min="5000" :step="1000" style="width:100%" />
            <el-input v-model="offerForm.hire_date" size="small" placeholder="预计入职日期 YYYY-MM-DD" />
          </div>
          <el-input v-model="offerForm.reason" type="textarea" :rows="2" placeholder="Offer 录用理由与薪资定级说明..." style="margin-top:8px" />
          <div style="margin-top:10px;display:flex;justify-content:flex-end">
            <button class="ng-btn emerald" :disabled="submittingOffer" @click="submitOfferProposal">
              {{ submittingOffer ? '提交中...' : '提交至变更审批台（HITL）' }}
            </button>
          </div>
        </div>
      </div>
    </el-drawer>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api } from '../api/client.js';
import { useHrStore } from '../stores/hr.js';

const router = useRouter();
const store = useHrStore();

const openings = ref([]);
const candidates = ref([]);
const selectedOpeningId = ref('');
const stageFilter = ref('all');
const searchQuery = ref('');

const stageOptions = [
  { value: 'all', label: '全部候选人' },
  { value: 'new', label: '新投递' },
  { value: 'screening', label: '初筛通过' },
  { value: 'interview', label: '面试中' },
  { value: 'offer_pending', label: 'Offer 审批中' },
  { value: 'hired', label: '已录用入职' },
  { value: 'rejected', label: '已淘汰' },
];

const openingModal = ref(false);
const openingForm = ref({ title: '', dept_code: 'ENG', job_level: 'P6', city: '北京', headcount: 1, salary_range: '25K–35K', requirements: '' });

const uploadModal = ref(false);
const uploadOpeningId = ref('');
const uploadSource = ref('社招直投');
const pickedFile = ref(null);
const uploading = ref(false);

const detailDrawer = ref(false);
const activeCand = ref(null);
const evalForm = ref({ round: '复试评估', score: 4, recommendation: '推荐录用', comment: '' });
const offerForm = ref({ dept_code: 'ENG', job_title: '', job_level: 'P6', base_salary: 28000, hire_date: '', reason: '' });
const submittingOffer = ref(false);

function stageLabel(s) {
  return { new: '新投递', screening: '初筛通过', interview: '面试中', offer_pending: 'Offer 审批中', hired: '已录用入职', rejected: '已淘汰' }[s] || s;
}
function stageTone(s) {
  if (s === 'hired') return 'emerald';
  if (s === 'offer_pending') return 'amber';
  if (s === 'interview') return 'indigo';
  if (s === 'rejected') return 'red';
  return '';
}

function toggleOpening(id) {
  selectedOpeningId.value = selectedOpeningId.value === id ? '' : id;
  loadCandidates();
}

async function loadOpenings() {
  const res = await api.get('/api/hr/recruiting/openings');
  openings.value = res.items || [];
}

async function loadCandidates() {
  const params = new URLSearchParams();
  if (selectedOpeningId.value) params.set('opening_id', selectedOpeningId.value);
  if (stageFilter.value !== 'all') params.set('stage', stageFilter.value);
  if (searchQuery.value) params.set('q', searchQuery.value);
  const res = await api.get(`/api/hr/recruiting/candidates?${params.toString()}`);
  candidates.value = res.items || [];
}

function openNewOpening() {
  openingForm.value = { title: '', dept_code: 'ENG', job_level: 'P6', city: '北京', headcount: 1, salary_range: '25K–35K', requirements: '' };
  openingModal.value = true;
}

async function createOpening() {
  try {
    await api.post('/api/hr/recruiting/openings', openingForm.value);
    ElMessage.success('在招职位已发布');
    openingModal.value = false;
    await loadOpenings();
  } catch (err) {
    ElMessage.error(err.message);
  }
}

function openUploadModal() {
  pickedFile.value = null;
  uploadOpeningId.value = selectedOpeningId.value || openings.value[0]?.id || '';
  uploadModal.value = true;
}

function onFilePicked(e) {
  pickedFile.value = e.target.files?.[0] || null;
}

async function submitResumeUpload() {
  if (!pickedFile.value) return;
  uploading.value = true;
  try {
    const fd = new FormData();
    fd.append('file', pickedFile.value);
    if (uploadOpeningId.value) fd.append('opening_id', uploadOpeningId.value);
    fd.append('source', uploadSource.value);
    const created = await api.post('/api/hr/recruiting/candidates', fd);
    ElMessage.success(`已解析简历并建档：${created.full_name}`);
    uploadModal.value = false;
    await Promise.all([loadOpenings(), loadCandidates()]);
    openDetail(created.id);
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    uploading.value = false;
  }
}

async function openDetail(id) {
  const detail = await api.get(`/api/hr/recruiting/candidates/${id}`);
  activeCand.value = detail;
  offerForm.value = {
    dept_code: detail.dept_code || 'ENG',
    job_title: detail.opening_title || '高级工程师',
    job_level: detail.opening_level || 'P6',
    base_salary: 28000,
    hire_date: new Date(Date.now() + 14 * 86400 * 1000).toISOString().slice(0, 10),
    reason: `候选人 ${detail.full_name} 面试评估通过，建议发放录用 Offer 并在批准后自动建档入职。`,
  };
  evalForm.value = { round: `第 ${(detail.evaluations || []).length + 1} 轮面试`, score: 4, recommendation: '推荐录用', comment: '' };
  detailDrawer.value = true;
}

async function updateStage(nextStage) {
  if (!activeCand.value) return;
  try {
    await api.patch(`/api/hr/recruiting/candidates/${activeCand.value.id}/stage`, { stage: nextStage });
    activeCand.value.stage = nextStage;
    ElMessage.success('候选人阶段已更新');
    await loadCandidates();
  } catch (err) {
    ElMessage.error(err.message);
  }
}

async function submitEvaluation() {
  if (!activeCand.value || !evalForm.value.comment.trim()) {
    return ElMessage.warning('请填写面试评语');
  }
  try {
    const res = await api.post(`/api/hr/recruiting/candidates/${activeCand.value.id}/evaluations`, evalForm.value);
    activeCand.value.evaluations = res.evaluations;
    activeCand.value.stage = res.stage;
    evalForm.value.comment = '';
    ElMessage.success('面试评价已记录');
    await loadCandidates();
  } catch (err) {
    ElMessage.error(err.message);
  }
}

async function submitOfferProposal() {
  if (!activeCand.value) return;
  submittingOffer.value = true;
  try {
    const created = await api.post(`/api/hr/recruiting/candidates/${activeCand.value.id}/propose-offer`, offerForm.value);
    activeCand.value.stage = 'offer_pending';
    activeCand.value.offer_request_id = created.id;
    store.pendingApprovalsCount = (store.pendingApprovalsCount || 0) + 1;
    ElMessage.success('Offer 审批单已提交至变更审批台，批准后自动写入花名册');
    await Promise.all([loadOpenings(), loadCandidates()]);
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    submittingOffer.value = false;
  }
}

onMounted(async () => {
  await Promise.all([loadOpenings(), loadCandidates()]);
});
</script>

<style scoped>
.opening-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 14px;
}
.opening-card {
  cursor: pointer;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
.opening-card:hover {
  border-color: #94a3b8;
}
.opening-card.active {
  border-color: #0f172a;
  box-shadow: 0 0 0 1px #0f172a;
}
.opening-foot {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--hr-border);
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: var(--hr-text-muted);
}
.stage-chip {
  padding: 5px 12px;
  border-radius: 999px;
  border: 1px solid var(--hr-border);
  background: #ffffff;
  font-size: 12.5px;
  color: var(--hr-text-secondary);
  cursor: pointer;
}
.stage-chip.active {
  background: #0f172a;
  color: #ffffff;
  border-color: #0f172a;
}
.search-input {
  padding: 7px 11px;
  border-radius: 8px;
  border: 1px solid var(--hr-border-strong);
  font-size: 13px;
  width: 210px;
  outline: none;
}
.table-wrap {
  overflow-x: auto;
}
.hr-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
.hr-table th, .hr-table td {
  padding: 12px 18px;
  border-top: 1px solid var(--hr-border);
  text-align: left;
  vertical-align: middle;
}
.hr-table th {
  border-top: none;
  background: #f8fafc;
  font-size: 12px;
  font-weight: 600;
  color: var(--hr-text-muted);
}
.drawer-stack {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.info-box {
  padding: 14px 16px;
  border-radius: 12px;
  border: 1px solid var(--hr-border);
  background: #f8fafc;
}
.meta-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-top: 12px;
  font-size: 12.5px;
  color: var(--hr-text-secondary);
}
.hired-banner {
  margin-top: 12px;
  padding: 9px 12px;
  border-radius: 9px;
  background: #ecfdf5;
  border: 1px solid #a7f3d0;
  color: #047857;
  font-size: 12.5px;
}
.pending-banner {
  margin-top: 12px;
  padding: 9px 12px;
  border-radius: 9px;
  background: #fffbeb;
  border: 1px solid #fde68a;
  color: #92400e;
  font-size: 12.5px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.sub-section {
  border: 1px solid var(--hr-border);
  border-radius: 12px;
  padding: 14px 16px;
  background: #ffffff;
}
.offer-box {
  background: #f8fafc;
}
.sub-title {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--hr-text);
  margin-bottom: 8px;
}
.resume-pre {
  margin: 0;
  white-space: pre-wrap;
  font-family: inherit;
  font-size: 12.5px;
  line-height: 1.65;
  color: var(--hr-text-secondary);
  max-height: 180px;
  overflow-y: auto;
}
.eval-item {
  padding: 10px 0;
  border-bottom: 1px solid var(--hr-border);
}
.eval-form {
  margin-top: 12px;
}
@media (max-width: 1024px) {
  .opening-grid { grid-template-columns: 1fr; }
}
</style>
