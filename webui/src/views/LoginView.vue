<template>
  <div class="login-page">
    <div class="login-left">
      <div class="login-brand">
        <div class="login-logo">HR</div>
        <div>
          <div class="login-brand-name">NeiGong-HR</div>
          <div class="login-brand-tag">Open-Source AI HR Operating System</div>
        </div>
      </div>

      <h1 class="login-hero">
        把组织数据、制度文档<br />与人事审批，装进同一套<br />安全可控的 AI 工作台。
      </h1>
      <p class="login-desc">
        面向人力资源部的独立开源系统：支持只读问数与敏感字段脱敏、多格式制度页码溯源、写前人工复核审批，以及面向全员隔离的员工自助门户与标准 MCP 服务。
      </p>

      <div class="login-pillars">
        <div class="pillar">
          <div class="pillar-title">敏感字段强制脱敏</div>
          <div class="pillar-sub">手机号、证件号与月薪默认启用脱敏守卫，全员通道零花名册权限</div>
        </div>
        <div class="pillar">
          <div class="pillar-title">写前人工复核闭环</div>
          <div class="pillar-sub">AI 仅可起草转正、调岗与调薪单，经 HR 核对快照批准后落库并留痕</div>
        </div>
        <div class="pillar">
          <div class="pillar-title">双模式解耦底座</div>
          <div class="pillar-sub">内置独立运行或无缝接入远端 NeiGong-Data MCP，一份底座多端分发</div>
        </div>
      </div>
    </div>

    <div class="login-right">
      <div class="login-card">
        <h2>登录工作台</h2>
        <p class="login-card-sub">选择下方演示角色快速体验，或输入您的企业账号密码。</p>

        <div class="demo-roles">
          <button type="button" class="role-pill" @click="fillDemo('hr_admin', 'HrAdmin@NeiGong2026!')">
            <span class="role-title">人力总监</span>
            <span class="role-meta">hr_admin · 完整管理台</span>
          </button>
          <button type="button" class="role-pill" @click="fillDemo('hrbp', 'Hrbp@NeiGong2026!')">
            <span class="role-title">高级 HRBP</span>
            <span class="role-meta">hrbp · 审批与花名册</span>
          </button>
          <button type="button" class="role-pill emerald" @click="fillDemo('employee', 'Employee@NeiGong2026!')">
            <span class="role-title">普通员工</span>
            <span class="role-meta">employee · 自助门户隔离</span>
          </button>
        </div>

        <form class="login-form" @submit.prevent="submit">
          <label>
            <span>账号</span>
            <input v-model.trim="username" type="text" placeholder="请输入用户名（如 hr_admin）" required />
          </label>
          <label>
            <span>密码</span>
            <input v-model="password" type="password" placeholder="请输入登录密码" required />
          </label>
          <div v-if="errorMsg" class="login-error">{{ errorMsg }}</div>
          <button type="submit" class="ng-btn primary login-submit" :disabled="submitting">
            {{ submitting ? '正在验证身份...' : '进入 NeiGong-HR' }}
          </button>
        </form>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { useHrStore } from '../stores/hr.js';

const router = useRouter();
const store = useHrStore();

const username = ref('hr_admin');
const password = ref('HrAdmin@NeiGong2026!');
const submitting = ref(false);
const errorMsg = ref('');

function fillDemo(u, p) {
  username.value = u;
  password.value = p;
  errorMsg.value = '';
}

async function submit() {
  errorMsg.value = '';
  submitting.value = true;
  try {
    const role = await store.login(username.value, password.value);
    router.push(role === 'employee' ? '/portal' : '/cockpit');
  } catch (err) {
    errorMsg.value = err.message || '账号或密码错误';
  } finally {
    submitting.value = false;
  }
}
</script>

<style scoped>
.login-page {
  min-height: 100vh;
  display: grid;
  grid-template-columns: 1.15fr 0.85fr;
  background: #ffffff;
}
.login-left {
  background: #0f172a;
  color: #f8fafc;
  padding: 56px 64px;
  display: flex;
  flex-direction: column;
  justify-content: center;
}
.login-brand {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 42px;
}
.login-logo {
  width: 40px;
  height: 40px;
  border-radius: 12px;
  background: linear-gradient(135deg, #10b981 0%, #059669 100%);
  color: #022c22;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 800;
  font-size: 15px;
}
.login-brand-name {
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.02em;
}
.login-brand-tag {
  font-size: 12px;
  color: #94a3b8;
}
.login-hero {
  font-size: 34px;
  line-height: 1.3;
  font-weight: 700;
  letter-spacing: -0.025em;
  margin: 0 0 18px;
}
.login-desc {
  font-size: 14.5px;
  line-height: 1.7;
  color: #cbd5e1;
  max-width: 520px;
  margin: 0 0 36px;
}
.login-pillars {
  display: grid;
  gap: 14px;
  max-width: 520px;
}
.pillar {
  padding: 14px 16px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.1);
}
.pillar-title {
  font-size: 13.5px;
  font-weight: 600;
  color: #34d399;
}
.pillar-sub {
  font-size: 12.5px;
  color: #cbd5e1;
  margin-top: 4px;
  line-height: 1.5;
}

.login-right {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 40px 32px;
  background: #f8fafc;
}
.login-card {
  width: 100%;
  max-width: 420px;
  background: #ffffff;
  border: 1px solid var(--hr-border);
  border-radius: 16px;
  padding: 32px 28px;
  box-shadow: var(--hr-shadow-md);
}
.login-card h2 {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
}
.login-card-sub {
  margin: 6px 0 20px;
  font-size: 13px;
  color: var(--hr-text-muted);
}

.demo-roles {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  margin-bottom: 22px;
}
.role-pill {
  text-align: left;
  padding: 10px 10px;
  border-radius: 10px;
  border: 1px solid var(--hr-border);
  background: #f8fafc;
  cursor: pointer;
  transition: all 0.14s ease;
}
.role-pill:hover {
  border-color: #0f172a;
  background: #ffffff;
}
.role-pill.emerald:hover {
  border-color: #059669;
  background: #ecfdf5;
}
.role-title {
  display: block;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--hr-text);
}
.role-meta {
  display: block;
  font-size: 11px;
  color: var(--hr-text-muted);
  margin-top: 3px;
}

.login-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.login-form label {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13px;
  font-weight: 500;
  color: var(--hr-text-secondary);
}
.login-form input {
  padding: 10px 12px;
  border-radius: 9px;
  border: 1px solid var(--hr-border-strong);
  font-size: 14px;
  outline: none;
}
.login-form input:focus {
  border-color: #0f172a;
  box-shadow: 0 0 0 3px rgba(15, 23, 42, 0.08);
}
.login-error {
  padding: 9px 12px;
  border-radius: 8px;
  background: #fef2f2;
  color: #b91c1c;
  border: 1px solid #fecaca;
  font-size: 12.5px;
}
.login-submit {
  width: 100%;
  padding: 11px 16px;
  font-size: 14px;
  margin-top: 4px;
}

@media (max-width: 960px) {
  .login-page { grid-template-columns: 1fr; }
  .login-left { display: none; }
}
</style>
