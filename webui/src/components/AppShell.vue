<template>
  <div class="hr-shell">
    <aside class="hr-sidebar">
      <div class="hr-brand" @click="router.push('/cockpit')">
        <div class="hr-logo">HR</div>
        <div>
          <div class="hr-brand-name">NeiGong-HR</div>
          <div class="hr-brand-sub">星河数智 · 人力资源中心</div>
        </div>
      </div>

      <nav class="hr-nav">
        <div class="hr-nav-group">工作台</div>
        <router-link to="/cockpit" class="hr-nav-item" active-class="active">
          <span class="hr-dot"></span>
          <span>人力驾驶舱</span>
        </router-link>
        <router-link to="/assistant" class="hr-nav-item" active-class="active">
          <span class="hr-dot"></span>
          <span>智能人事助手</span>
        </router-link>

        <div class="hr-nav-group">人事与知识资产</div>
        <router-link to="/roster" class="hr-nav-item" active-class="active">
          <span class="hr-dot"></span>
          <span>组织与花名册</span>
        </router-link>
        <router-link to="/recruiting" class="hr-nav-item" active-class="active">
          <span class="hr-dot"></span>
          <span>招聘与录用</span>
        </router-link>
        <router-link to="/attendance" class="hr-nav-item" active-class="active">
          <span class="hr-dot"></span>
          <span>考勤与薪酬</span>
        </router-link>
        <router-link to="/performance" class="hr-nav-item" active-class="active">
          <span class="hr-dot"></span>
          <span>绩效考核</span>
        </router-link>
        <router-link to="/policies" class="hr-nav-item" active-class="active">
          <span class="hr-dot"></span>
          <span>人事制度库</span>
        </router-link>
        <router-link to="/approvals" class="hr-nav-item" active-class="active">
          <span class="hr-dot"></span>
          <span>变更审批台</span>
          <span v-if="store.pendingApprovalsCount > 0" class="hr-badge">{{ store.pendingApprovalsCount }}</span>
        </router-link>

        <div class="hr-nav-group">集成与治理</div>
        <router-link to="/mcp" class="hr-nav-item" active-class="active">
          <span class="hr-dot"></span>
          <span>MCP 与集成</span>
        </router-link>
        <router-link to="/settings" class="hr-nav-item" active-class="active">
          <span class="hr-dot"></span>
          <span>系统设置</span>
        </router-link>
      </nav>

      <div class="hr-sidebar-foot">
        <router-link to="/portal" class="hr-portal-link">
          <span>切换员工自助门户视图</span>
          <span>→</span>
        </router-link>

        <div class="hr-user-card">
          <div class="ng-avatar emerald">{{ initials }}</div>
          <div class="hr-user-meta">
            <div class="hr-user-name">{{ store.user?.full_name || store.user?.username }}</div>
            <div class="hr-user-role">{{ roleLabel }}</div>
          </div>
          <button class="hr-logout-btn" title="退出登录" @click="doLogout">退出</button>
        </div>
      </div>
    </aside>

    <main class="hr-main">
      <header class="hr-topbar">
        <div class="hr-crumb">
          <span class="muted">星河数智科技</span>
          <span class="sep">/</span>
          <span class="cur">{{ route.meta.title || '人力工作台' }}</span>
        </div>
        <div class="hr-topbar-right">
          <span class="ng-chip" :class="store.engineMode === 'remote' ? 'indigo' : 'emerald'">
            {{ store.engineMode === 'remote' ? '远端 NeiGong-Data 底座' : '内置独立引擎' }}
          </span>
          <span class="ng-chip">敏感字段已脱敏</span>
        </div>
      </header>
      <div class="hr-content">
        <slot />
      </div>
    </main>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useHrStore } from '../stores/hr.js';

const route = useRoute();
const router = useRouter();
const store = useHrStore();

const initials = computed(() => {
  const n = store.user?.full_name || store.user?.username || 'HR';
  return n.slice(0, 1).toUpperCase();
});

const roleLabel = computed(() => {
  if (store.hrRole === 'hr_admin') return 'HR 系统管理员';
  if (store.hrRole === 'hrbp') return 'HRBP 维护者';
  return '员工';
});

function doLogout() {
  store.logout();
  router.push('/login');
}
</script>

<style scoped>
.hr-shell {
  display: flex;
  min-height: 100vh;
  background: var(--hr-bg);
}
.hr-sidebar {
  width: 248px;
  flex-shrink: 0;
  background: #ffffff;
  border-right: 1px solid var(--hr-border);
  display: flex;
  flex-direction: column;
  position: sticky;
  top: 0;
  height: 100vh;
}
.hr-brand {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 18px 18px 16px;
  border-bottom: 1px solid var(--hr-border);
  cursor: pointer;
}
.hr-logo {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: linear-gradient(135deg, #0f172a 0%, #059669 100%);
  color: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 800;
  font-size: 13px;
  letter-spacing: 0.04em;
}
.hr-brand-name {
  font-size: 15px;
  font-weight: 700;
  color: var(--hr-text);
  letter-spacing: -0.02em;
}
.hr-brand-sub {
  font-size: 11.5px;
  color: var(--hr-text-muted);
  margin-top: 1px;
}

.hr-nav {
  flex: 1;
  padding: 12px 12px;
  overflow-y: auto;
}
.hr-nav-group {
  font-size: 11px;
  font-weight: 600;
  color: #94a3b8;
  letter-spacing: 0.04em;
  padding: 12px 10px 6px;
}
.hr-nav-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 11px;
  border-radius: 9px;
  font-size: 13.5px;
  font-weight: 500;
  color: var(--hr-text-secondary);
  text-decoration: none;
  margin-bottom: 2px;
  transition: all 0.14s ease;
}
.hr-nav-item:hover {
  background: #f8fafc;
  color: var(--hr-text);
}
.hr-nav-item.active {
  background: #0f172a;
  color: #ffffff;
  font-weight: 600;
}
.hr-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #cbd5e1;
  flex-shrink: 0;
}
.hr-nav-item.active .hr-dot {
  background: #34d399;
}
.hr-badge {
  margin-left: auto;
  background: #dc2626;
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
  padding: 1px 7px;
  border-radius: 999px;
}
.hr-nav-item.active .hr-badge {
  background: #10b981;
  color: #052e16;
}

.hr-sidebar-foot {
  padding: 12px;
  border-top: 1px solid var(--hr-border);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.hr-portal-link {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 9px 12px;
  border-radius: 9px;
  background: #ecfdf5;
  border: 1px solid #a7f3d0;
  color: #047857;
  font-size: 12.5px;
  font-weight: 600;
  text-decoration: none;
  transition: background 0.14s ease;
}
.hr-portal-link:hover {
  background: #d1fae5;
}
.hr-user-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 4px;
}
.hr-user-meta {
  flex: 1;
  min-width: 0;
}
.hr-user-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--hr-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hr-user-role {
  font-size: 11.5px;
  color: var(--hr-text-muted);
}
.hr-logout-btn {
  border: none;
  background: transparent;
  font-size: 12px;
  color: var(--hr-text-muted);
  cursor: pointer;
  padding: 4px 6px;
  border-radius: 6px;
}
.hr-logout-btn:hover {
  background: #f1f5f9;
  color: var(--hr-danger);
}

.hr-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.hr-topbar {
  height: 54px;
  background: rgba(255, 255, 255, 0.92);
  backdrop-filter: blur(8px);
  border-bottom: 1px solid var(--hr-border);
  padding: 0 28px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  position: sticky;
  top: 0;
  z-index: 20;
}
.hr-crumb {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13.5px;
}
.hr-crumb .muted { color: var(--hr-text-muted); }
.hr-crumb .sep { color: #cbd5e1; }
.hr-crumb .cur { font-weight: 600; color: var(--hr-text); }
.hr-topbar-right {
  display: flex;
  align-items: center;
  gap: 8px;
}
.hr-content {
  flex: 1;
}
</style>
