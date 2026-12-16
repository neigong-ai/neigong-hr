<template>
  <div class="portal-page">
    <header class="portal-header">
      <div class="portal-brand">
        <div class="portal-logo">HR</div>
        <div>
          <div class="portal-title">NeiGong-HR · 员工自助门户</div>
          <div class="portal-sub">星河数智科技 · 新人入职答疑与制度自助办理</div>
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
      <!-- Greeting Hero Banner -->
      <section class="portal-hero">
        <div>
          <h1>你好，{{ displayName }}</h1>
          <p>
            无论是刚入职的新人报到、工牌/VPN 开通、导师制与试用期目标，还是日常考勤年假与报销制度，都可以直接提问获得带页码依据的答复。
          </p>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          <button class="ng-btn emerald" @click="openApply('employment_cert')">申请在职 / 收入证明</button>
          <button class="ng-btn portal-btn-light" @click="openApply('leave_request')">提交休假 / 调休申请</button>
        </div>
      </section>

      <!-- Top Mode Switcher: 新人答疑专区 vs 制度自助问答 -->
      <div class="portal-tabs-bar">
        <div class="ng-segmented">
          <button :class="{ active: portalTab === 'onboarding' }" @click="portalTab = 'onboarding'">
            新人入职答疑专区（{{ completedCount }}/{{ checklist.length || 6 }}）
          </button>
          <button :class="{ active: portalTab === 'policy' }" @click="portalTab = 'policy'">
            全员制度问答与办事
          </button>
          <button :class="{ active: portalTab === 'payroll' }" @click="portalTab = 'payroll'">
            我的考勤与工资条（{{ myPayslips.length }}）
          </button>
          <button :class="{ active: portalTab === 'performance' }" @click="portalTab = 'performance'">
            我的绩效考核（{{ myPerf.length }}）
          </button>
        </div>
        <span style="font-size:12.5px;color:var(--hr-text-muted)">
          已开放 {{ publicKbs.length }} 个全员知识库 · HR 内部指引与花名册数据已物理隔离
        </span>
      </div>

      <!-- TAB 1: New-Hire Onboarding & Q&A Hub -->
      <div v-if="portalTab === 'onboarding'" class="portal-grid">
        <section class="portal-left-col">
          <!-- Interactive New-Hire Checklist -->
          <div class="ng-card">
            <div class="ng-card-head">
              <div>
                <h2 class="ng-card-title">新员工入职通关清单</h2>
                <p class="ng-card-sub">勾选已完成事项自动云端保存；点击右侧「问指南」直接调取入职手册原件解答</p>
              </div>
              <span class="ng-chip emerald">已完成 {{ completedCount }} / {{ checklist.length }}</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill" :style="{ width: progressPct + '%' }"></div>
            </div>
            <div v-for="item in checklist" :key="item.key" class="ng-list-row check-row">
              <label class="check-label">
                <input type="checkbox" :checked="item.completed" @change="toggleTask(item.key)" />
                <div>
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                    <span class="ng-chip" :class="item.completed ? 'emerald' : ''">{{ item.stage }}</span>
                    <strong :class="{ done: item.completed }" style="font-size:13.5px">{{ item.title }}</strong>
                  </div>
                  <div style="font-size:12.5px;color:var(--hr-text-muted);margin-top:4px;line-height:1.5">{{ item.desc }}</div>
                </div>
              </label>
              <button class="ng-btn sm" @click="askOnboarding(item.qa_prompt)">问指南</button>
            </div>
          </div>

          <!-- 8 New-Hire High-Frequency FAQ Cards -->
          <div class="ng-card" style="margin-top:16px">
            <div class="ng-card-head">
              <div>
                <h2 class="ng-card-title">新人高频问题一键答疑（FAQ）</h2>
                <p class="ng-card-sub">点击任意卡片即刻检索《新人入职指南》与《新人 FAQ 答疑集》</p>
              </div>
            </div>
            <div class="faq-grid">
              <button v-for="f in faqs" :key="f.title" class="faq-card" @click="askOnboarding(f.question)">
                <span class="ng-chip indigo" style="align-self:flex-start">{{ f.tag }}</span>
                <strong>{{ f.title }}</strong>
                <span>{{ f.question }}</span>
              </button>
            </div>
          </div>
        </section>

        <!-- Right: Dedicated New-Hire Q&A Assistant -->
        <section class="ng-card portal-qa sticky-qa">
          <div class="ng-card-head">
            <div>
              <h2 class="ng-card-title">新人答疑助手</h2>
              <p class="ng-card-sub">当前限定检索「{{ onboardingKbName }}」</p>
            </div>
            <span class="ng-chip emerald">专属知识库</span>
          </div>
          <div class="portal-chat-body">
            <div v-if="!onboardingMsgs.length" class="qa-hint">
              欢迎加入星河数智科技！你可以点击左侧任意通关任务或 FAQ 卡片，或在下方直接输入你在报到、IT/VPN、导师制、试用期或报销方面遇到的任何疑问。
            </div>
            <div v-for="(m, idx) in onboardingMsgs" :key="idx" class="p-msg" :class="m.role">
              <div class="p-msg-who">{{ m.role === 'user' ? displayName : '新人答疑助手' }}</div>
              <div class="ng-md" v-html="renderMd(m.content)"></div>
              <div v-if="m.citations?.length" class="p-cits">
                <span v-for="c in m.citations" :key="c.index" class="ng-chip emerald">
                  [{{ c.index }}] 《{{ c.filename }}》P{{ c.page_no }}
                </span>
              </div>
            </div>
            <div v-if="askingOnboarding" class="p-msg assistant" style="color:var(--hr-text-muted)">正在查阅《新人入职与答疑手册》...</div>
          </div>
          <form class="portal-input" @submit.prevent="askOnboarding()">
            <input v-model="onboardingInput" type="text" placeholder="例如：VPN 怎么登录？试用期能请病假吗？发薪日是几号？" :disabled="askingOnboarding" />
            <button type="submit" class="ng-btn emerald" :disabled="askingOnboarding || !onboardingInput.trim()">提问</button>
          </form>
        </section>
      </div>

      <!-- TAB 2: All-Employee Multi-KB Policy Q&A & Self-Service -->
      <div v-else-if="portalTab === 'policy'" class="portal-grid">
        <section class="ng-card portal-qa">
          <div class="ng-card-head" style="flex-direction:column;align-items:flex-start;gap:10px">
            <div>
              <h2 class="ng-card-title">人事制度智能问答</h2>
              <p class="ng-card-sub">可自由切换专题知识库或全库检索，每条回答均附文档与页码依据</p>
            </div>
            <div class="kb-pills">
              <button class="kb-pill" :class="{ active: !selectedKbId }" @click="selectedKbId = ''">
                全部全员知识库（{{ publicKbs.length }}）
              </button>
              <button
                v-for="kb in publicKbs"
                :key="kb.id"
                class="kb-pill"
                :class="{ active: selectedKbId === kb.id }"
                @click="selectedKbId = kb.id"
              >
                {{ kb.name }}
              </button>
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
              <div class="p-msg-who">
                {{ m.role === 'user' ? displayName : '制度问答助手' }}
                <span v-if="m.matched_kb_name" class="ng-chip" style="margin-left:6px">命中：{{ m.matched_kb_name }}</span>
              </div>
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
                <h2 class="ng-card-title">我的标准证明底稿（待盖章 PDF）</h2>
                <p class="ng-card-sub">HR 批准后自动套版生成，30 天内有效；对外使用须加盖实体公章或合规第三方 CA 电子签章</p>
              </div>
              <button class="ng-btn sm" @click="loadMyCertificates">刷新</button>
            </div>
            <div v-if="!myCerts.length" class="ng-card-body" style="color:var(--hr-text-muted);font-size:13px">
              暂无已批准的证明底稿，可点击顶部「申请在职 / 收入证明」发起申请。
            </div>
            <div v-for="c in myCerts" :key="c.cert_no" class="ng-list-row">
              <div>
                <div style="font-size:13.5px;font-weight:600">
                  {{ c.cert_no }} · {{ c.purpose }}
                  <span v-if="c.status && c.status !== 'active'" class="ng-chip red" style="margin-left:6px">
                    {{ c.status === 'revoked' ? '已作废' : c.status === 'resigned' ? '离职失效' : '已过期' }}
                  </span>
                </div>
                <div style="font-size:12px;color:var(--hr-text-muted);margin-top:3px">
                  有效期至：{{ String(c.expires_at || '').slice(0, 10) || '30日内' }} · 复核人：{{ c.issued_by }}
                </div>
              </div>
              <div style="display:flex;gap:6px;flex-shrink:0">
                <button
                  class="ng-btn sm emerald"
                  :disabled="c.status && c.status !== 'active'"
                  @click="downloadCertPdf(c.cert_no)"
                >
                  下载待盖章 PDF
                </button>
              </div>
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
              <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
                <button v-if="r.status === 'approved' && r.payload_json?.cert_no" class="ng-btn sm emerald" @click="downloadCertPdf(r.payload_json.cert_no)">
                  下载 PDF
                </button>
                <span class="ng-chip" :class="r.status === 'approved' ? 'emerald' : r.status === 'rejected' ? 'red' : 'amber'">
                  {{ r.status === 'approved' ? '已办结' : r.status === 'rejected' ? '已驳回' : 'HR 审核中' }}
                </span>
              </div>
            </div>
          </div>
        </section>
      </div>

      <!-- TAB 3: My Attendance & Confidential Payslips (Zero-IDOR Self-Only) -->
      <div v-else-if="portalTab === 'payroll'" class="portal-grid">
        <section class="ng-card">
          <div class="ng-card-head">
            <div>
              <h2 class="ng-card-title">我的保密电子工资条</h2>
              <p class="ng-card-sub">仅展示您本人已正式发放的月度薪酬明细（Zero-IDOR 强隔离，下载须校验登录身份并记入审计）</p>
            </div>
            <button class="ng-btn sm" @click="loadMyAttendanceAndPayroll">刷新</button>
          </div>
          <div v-if="!myPayslips.length" class="ng-card-body" style="color:var(--hr-text-muted);font-size:13px">
            暂无已正式发放的个人工资条。
          </div>
          <div v-for="s in myPayslips" :key="s.id" class="payslip-item">
            <div class="payslip-head">
              <div>
                <strong style="font-size:15px">{{ s.stat_month }} 月度工资单</strong>
                <span class="ng-chip emerald" style="margin-left:8px">已发放</span>
              </div>
              <div style="display:flex;align-items:center;gap:10px">
                <div style="text-align:right">
                  <div style="font-size:11px;color:var(--hr-text-muted)">税后实发</div>
                  <strong style="font-size:17px;color:#059669">¥ {{ fmtMoney(s.net_pay) }}</strong>
                </div>
                <button class="ng-btn sm emerald" @click="downloadMyPayslipPdf(s)">下载保密 PDF</button>
              </div>
            </div>
            <div class="payslip-grid">
              <div><span>基本月薪</span><strong>¥ {{ fmtMoney(s.base_salary) }}</strong></div>
              <div><span>加班工资</span><strong>¥ {{ fmtMoney(s.overtime_pay) }}</strong></div>
              <div><span>餐补交通补贴</span><strong>¥ {{ fmtMoney(s.allowance) }}</strong></div>
              <div><span>奖金激励</span><strong>¥ {{ fmtMoney(s.bonus) }}</strong></div>
              <div><span>考勤扣款</span><strong style="color:#dc2626">-¥ {{ fmtMoney(s.attendance_deduction) }}</strong></div>
              <div><span>个人社保</span><strong>-¥ {{ fmtMoney(s.social_security) }}</strong></div>
              <div><span>个人公积金(12%)</span><strong>-¥ {{ fmtMoney(s.housing_fund) }}</strong></div>
              <div><span>代扣个税</span><strong>-¥ {{ fmtMoney(s.income_tax) }}</strong></div>
            </div>
          </div>
        </section>

        <section class="ng-card">
          <div class="ng-card-head">
            <div>
              <h2 class="ng-card-title">我的月度考勤与加班汇总</h2>
              <p class="ng-card-sub">实时同步自企业外部打卡系统（飞书/钉钉/考勤机），用于薪酬与调休核算</p>
            </div>
          </div>
          <div v-if="!myAttendance.length" class="ng-card-body" style="color:var(--hr-text-muted);font-size:13px">
            暂无本人月度考勤汇总记录。
          </div>
          <div v-for="a in myAttendance" :key="a.id" class="ng-list-row">
            <div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <strong style="font-size:14px">{{ a.stat_month }}</strong>
                <span class="ng-chip indigo">来源：{{ a.source_label }}</span>
              </div>
              <div style="font-size:12.5px;color:var(--hr-text-muted);margin-top:4px">
                应出勤 {{ a.work_days }} 天 · 实出勤 {{ a.actual_days }} 天 · 迟到 {{ a.late_count }} 次 · 请假 {{ a.leave_days }} 天
              </div>
            </div>
            <span class="ng-chip emerald">加班 {{ a.overtime_hours }} h</span>
          </div>
        </section>
      </div>

      <!-- TAB 4: My Performance Reviews & Self-Evaluation (Zero-IDOR Self-Only) -->
      <div v-else class="portal-grid">
        <section class="ng-card">
          <div class="ng-card-head">
            <div>
              <h2 class="ng-card-title">进行中的考核自评</h2>
              <p class="ng-card-sub">提交本人周期总结与自评分；校准结果仅在 HR 正式发布后可见</p>
            </div>
            <button class="ng-btn sm" @click="loadMyPerformance">刷新</button>
          </div>
          <div v-if="!openPerfItems.length" class="ng-card-body" style="color:var(--hr-text-muted);font-size:13px">
            当前暂无进行中的考核周期。
          </div>
          <div v-for="p in openPerfItems" :key="p.cycle_id" class="payslip-item">
            <div class="payslip-head">
              <div>
                <strong style="font-size:15px">{{ p.cycle_title }}</strong>
                <span class="ng-chip amber" style="margin-left:8px">{{ p.self_submitted_at ? '已提交自评 · 等待校准' : '待提交自评' }}</span>
              </div>
              <span style="font-size:12px;color:var(--hr-text-muted)">截止 {{ String(p.end_date || '').slice(0, 10) }}</span>
            </div>
            <div style="display:flex;flex-direction:column;gap:10px">
              <div>
                <div style="font-size:12px;color:var(--hr-text-muted);margin-bottom:4px">自评分（0–100）</div>
                <input
                  v-model.number="selfEvalDrafts[p.cycle_id].self_score"
                  type="number"
                  min="0"
                  max="100"
                  style="width:120px;padding:7px 10px;border:1px solid var(--hr-border-strong);border-radius:8px;font-size:13px"
                />
              </div>
              <div>
                <div style="font-size:12px;color:var(--hr-text-muted);margin-bottom:4px">核心业绩总结与亮点</div>
                <textarea
                  v-model="selfEvalDrafts[p.cycle_id].self_summary"
                  rows="3"
                  placeholder="请简述本考核周期的关键产出、系统稳定性或跨团队协同亮点..."
                  style="width:100%;padding:9px 11px;border:1px solid var(--hr-border-strong);border-radius:8px;font-size:13px;font-family:inherit"
                ></textarea>
              </div>
              <div>
                <button class="ng-btn emerald sm" :disabled="submittingPerfId === p.cycle_id" @click="submitSelfEval(p.cycle_id)">
                  {{ submittingPerfId === p.cycle_id ? '提交中...' : '提交 / 更新我的自评' }}
                </button>
              </div>
            </div>
          </div>
        </section>

        <section class="ng-card">
          <div class="ng-card-head">
            <div>
              <h2 class="ng-card-title">已发布的历史绩效结果</h2>
              <p class="ng-card-sub">严格仅本人可见（Zero-IDOR），含最终绩效等级与主管发展评语</p>
            </div>
          </div>
          <div v-if="!publishedPerfItems.length" class="ng-card-body" style="color:var(--hr-text-muted);font-size:13px">
            暂无已正式发布的历史绩效记录。
          </div>
          <div v-for="p in publishedPerfItems" :key="p.cycle_id" class="payslip-item">
            <div class="payslip-head">
              <strong style="font-size:14.5px">{{ p.cycle_title }}</strong>
              <span class="ng-chip emerald" style="font-size:13px;font-weight:700">最终等级：{{ p.calibrated_rating }}</span>
            </div>
            <div style="font-size:13px;color:var(--hr-text);line-height:1.6;margin-bottom:8px">
              <strong>主管评语：</strong>{{ p.manager_comment || '—' }}
            </div>
            <div style="font-size:12.5px;color:var(--hr-text-muted);line-height:1.55">
              <strong>本人自评：</strong>{{ p.self_summary || '—' }}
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
import { api, getToken } from '../api/client.js';
import { useHrStore } from '../stores/hr.js';

const router = useRouter();
const store = useHrStore();

const portalTab = ref('onboarding');
const displayName = computed(() => store.employeeProfile?.full_name || store.user?.full_name || store.user?.username || '同事');

// Multi-KB list (strictly all_employees only!)
const publicKbs = ref([]);
const selectedKbId = ref('');

// Onboarding Hub state
const onboardingKbId = ref('kb_hr_onboarding');
const onboardingKbName = ref('新人入职与答疑手册');
const checklist = ref([]);
const faqs = ref([]);
const onboardingMsgs = ref([]);
const onboardingInput = ref('');
const askingOnboarding = ref(false);

const completedCount = computed(() => checklist.value.filter((x) => x.completed).length);
const progressPct = computed(() => (checklist.value.length ? Math.round((completedCount.value / checklist.value.length) * 100) : 0));

// General Policy Q&A state
const qaMessages = ref([]);
const questionInput = ref('');
const asking = ref(false);
const myRequests = ref([]);
const myCerts = ref([]);
const myAttendance = ref([]);
const myPayslips = ref([]);
const myPerf = ref([]);
const selfEvalDrafts = ref({});
const submittingPerfId = ref('');

const openPerfItems = computed(() => myPerf.value.filter((p) => p.cycle_status !== 'published'));
const publishedPerfItems = computed(() => myPerf.value.filter((p) => p.cycle_status === 'published'));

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
  '员工年终奖绩效系数怎么核算？',
  '新员工报到第一天需要带什么材料？',
];

function renderMd(t) {
  return marked.parse(String(t || ''));
}

async function toggleTask(key) {
  const target = checklist.value.find((x) => x.key === key);
  if (!target) return;
  target.completed = !target.completed;
  const completedKeys = checklist.value.filter((x) => x.completed).map((x) => x.key);
  try {
    await api.put('/api/hr/portal/onboarding', { completed_keys: completedKeys });
  } catch (err) {
    ElMessage.error(err.message);
  }
}

async function askOnboarding(qOverride) {
  const q = String(qOverride ?? onboardingInput.value).trim();
  if (!q || askingOnboarding.value) return;
  onboardingInput.value = '';
  onboardingMsgs.value.push({ role: 'user', content: q });
  askingOnboarding.value = true;
  try {
    const res = await api.post('/api/hr/portal/ask', {
      question: q,
      kb_id: onboardingKbId.value || undefined,
    });
    onboardingMsgs.value.push({
      role: 'assistant',
      content: res.content,
      citations: res.citations || [],
    });
  } catch (err) {
    onboardingMsgs.value.push({ role: 'assistant', content: `查询失败：${err.message}` });
  } finally {
    askingOnboarding.value = false;
  }
}

async function askPolicy(qOverride) {
  const q = String(qOverride ?? questionInput.value).trim();
  if (!q || asking.value) return;
  questionInput.value = '';
  qaMessages.value.push({ role: 'user', content: q });
  asking.value = true;
  try {
    const res = await api.post('/api/hr/portal/ask', {
      question: q,
      kb_id: selectedKbId.value || undefined,
    });
    qaMessages.value.push({
      role: 'assistant',
      content: res.content,
      citations: res.citations || [],
      matched_kb_name: res.matched_kb_name || '',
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

async function loadMyCertificates() {
  const res = await api.get('/api/hr/certificates');
  myCerts.value = res.items || [];
}

async function downloadCertPdf(certNo) {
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

function fmtMoney(v) {
  return Number(v || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

async function loadMyAttendanceAndPayroll() {
  const [attRes, payRes] = await Promise.all([
    api.get('/api/hr/attendance').catch(() => ({ items: [] })),
    api.get('/api/hr/payroll/my').catch(() => ({ items: [] })),
  ]);
  myAttendance.value = attRes.items || [];
  myPayslips.value = payRes.items || [];
}

function hydratePerfDrafts(items) {
  const next = {};
  for (const p of items || []) {
    next[p.cycle_id] = {
      self_score: p.self_score ?? 88,
      self_summary: p.self_summary || '',
    };
  }
  selfEvalDrafts.value = next;
}

async function loadMyPerformance() {
  const res = await api.get('/api/hr/performance/my').catch(() => ({ items: [] }));
  myPerf.value = res.items || [];
  hydratePerfDrafts(myPerf.value);
}

async function submitSelfEval(cycleId) {
  const draft = selfEvalDrafts.value[cycleId];
  if (!draft?.self_summary?.trim()) return ElMessage.warning('请填写本周期业绩总结与亮点');
  submittingPerfId.value = cycleId;
  try {
    await api.put(`/api/hr/performance/my/${encodeURIComponent(cycleId)}/self-eval`, {
      self_summary: draft.self_summary.trim(),
      self_score: draft.self_score,
    });
    ElMessage.success('个人绩效自评已提交');
    await loadMyPerformance();
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    submittingPerfId.value = '';
  }
}

async function downloadMyPayslipPdf(slip) {
  try {
    const res = await fetch(`/api/hr/payroll/${slip.id}/pdf`, {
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
    a.download = `payslip-${slip.emp_no}-${slip.stat_month}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  } catch (err) {
    ElMessage.error(err.message);
  }
}

async function loadPortalData() {
  const [kbRes, obRes, reqRes, certRes, attRes, payRes, perfRes] = await Promise.all([
    api.get('/api/hr/knowledge-bases'),
    api.get('/api/hr/portal/onboarding'),
    api.get('/api/hr/approvals?status=all'),
    api.get('/api/hr/certificates').catch(() => ({ items: [] })),
    api.get('/api/hr/attendance').catch(() => ({ items: [] })),
    api.get('/api/hr/payroll/my').catch(() => ({ items: [] })),
    api.get('/api/hr/performance/my').catch(() => ({ items: [] })),
  ]);
  publicKbs.value = (kbRes.items || []).filter((k) => k.audience !== 'hr_only');
  onboardingKbId.value = obRes.onboarding_kb_id || 'kb_hr_onboarding';
  onboardingKbName.value = obRes.onboarding_kb_name || '新人入职与答疑手册';
  checklist.value = obRes.checklist || [];
  faqs.value = obRes.faqs || [];
  myRequests.value = reqRes.items || [];
  myCerts.value = certRes.items || [];
  myAttendance.value = attRes.items || [];
  myPayslips.value = payRes.items || [];
  myPerf.value = perfRes.items || [];
  hydratePerfDrafts(myPerf.value);
}

function doLogout() {
  store.logout();
  router.push('/login');
}

onMounted(loadPortalData);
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
.portal-title { font-size: 15px; font-weight: 700; }
.portal-sub { font-size: 11.5px; color: var(--hr-text-muted); }
.portal-user { font-size: 13px; font-weight: 600; color: var(--hr-text-secondary); }

.portal-main {
  max-width: 1240px;
  margin: 0 auto;
  padding: 24px 28px 48px;
}
.portal-hero {
  background: #0f172a;
  color: #ffffff;
  border-radius: 16px;
  padding: 24px 28px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  flex-wrap: wrap;
  margin-bottom: 18px;
}
.portal-hero h1 { margin: 0; font-size: 23px; font-weight: 700; }
.portal-hero p { margin: 8px 0 0; font-size: 13.5px; color: #cbd5e1; max-width: 640px; line-height: 1.6; }
.portal-btn-light {
  background: #ffffff;
  color: #0f172a;
  border-color: #ffffff;
  font-weight: 600;
}
.portal-btn-light:hover { background: #f1f5f9; }

.portal-tabs-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 16px;
}

.portal-grid {
  display: grid;
  grid-template-columns: 1.25fr 0.95fr;
  gap: 18px;
  align-items: start;
}

.progress-track {
  height: 4px;
  background: #e2e8f0;
  width: 100%;
}
.progress-fill {
  height: 100%;
  background: #059669;
  transition: width 0.25s ease;
}
.check-row { align-items: flex-start; }
.check-label {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  cursor: pointer;
  flex: 1;
}
.check-label input[type="checkbox"] {
  width: 16px;
  height: 16px;
  margin-top: 3px;
  accent-color: #059669;
  cursor: pointer;
}
.check-label strong.done {
  text-decoration: line-through;
  color: var(--hr-text-muted);
}

.faq-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px;
  padding: 16px;
}
.faq-card {
  text-align: left;
  padding: 12px 14px;
  border-radius: 10px;
  border: 1px solid var(--hr-border);
  background: #f8fafc;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 6px;
  transition: all 0.14s ease;
}
.faq-card:hover {
  background: #ffffff;
  border-color: #059669;
}
.faq-card strong { font-size: 13px; color: var(--hr-text); }
.faq-card span:last-child { font-size: 12px; color: var(--hr-text-muted); line-height: 1.45; }

.sticky-qa {
  position: sticky;
  top: 20px;
}
.portal-qa {
  display: flex;
  flex-direction: column;
  min-height: 520px;
}
.portal-chat-body {
  flex: 1;
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  max-height: 500px;
  overflow-y: auto;
}
.qa-hint {
  padding: 14px 16px;
  border-radius: 10px;
  background: #ecfdf5;
  border: 1px solid #a7f3d0;
  color: #065f46;
  font-size: 13px;
  line-height: 1.65;
}

.kb-pills {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.kb-pill {
  padding: 5px 12px;
  border-radius: 999px;
  border: 1px solid var(--hr-border);
  background: #f8fafc;
  color: var(--hr-text-secondary);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.kb-pill.active {
  background: #0f172a;
  color: #ffffff;
  border-color: #0f172a;
}

.preset-chips { display: flex; flex-wrap: wrap; gap: 8px; }
.p-chip {
  padding: 8px 13px;
  border-radius: 10px;
  border: 1px solid var(--hr-border);
  background: #f8fafc;
  font-size: 13px;
  color: var(--hr-text);
  cursor: pointer;
}
.p-chip:hover { border-color: #059669; background: #ecfdf5; }
.p-msg {
  padding: 12px 15px;
  border-radius: 11px;
  border: 1px solid var(--hr-border);
  background: #ffffff;
  font-size: 13.5px;
}
.p-msg.user { background: #f8fafc; }
.p-msg-who { font-size: 11.5px; font-weight: 600; color: var(--hr-text-muted); margin-bottom: 4px; }
.p-cits { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 10px; }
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
.portal-input input:focus { border-color: #059669; }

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
.guide-item:hover { border-color: #059669; background: #ecfdf5; }
.guide-item strong { font-size: 13px; color: var(--hr-text); }
.guide-item span { font-size: 11.5px; color: var(--hr-text-muted); }

.payslip-item {
  padding: 16px 20px;
  border-bottom: 1px solid var(--hr-border);
}
.payslip-item:last-child { border-bottom: none; }
.payslip-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}
.payslip-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  background: #f8fafc;
  border: 1px solid var(--hr-border);
  border-radius: 10px;
  padding: 12px 14px;
}
.payslip-grid > div {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.payslip-grid span {
  font-size: 11.5px;
  color: var(--hr-text-muted);
}
.payslip-grid strong {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px;
  color: var(--hr-text);
}

@media (max-width: 960px) {
  .portal-grid, .faq-grid { grid-template-columns: 1fr; }
  .payslip-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
