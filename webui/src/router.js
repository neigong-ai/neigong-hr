import { createRouter, createWebHistory } from 'vue-router';
import { useHrStore } from './stores/hr.js';
import { getToken } from './api/client.js';

import LoginView from './views/LoginView.vue';
import CockpitView from './views/CockpitView.vue';
import AssistantView from './views/AssistantView.vue';
import RosterView from './views/RosterView.vue';
import RecruitingView from './views/RecruitingView.vue';
import AttendancePayrollView from './views/AttendancePayrollView.vue';
import PerformanceView from './views/PerformanceView.vue';
import PoliciesView from './views/PoliciesView.vue';
import ApprovalsView from './views/ApprovalsView.vue';
import McpStudioView from './views/McpStudioView.vue';
import SettingsView from './views/SettingsView.vue';
import EmployeePortalView from './views/EmployeePortalView.vue';

const routes = [
  { path: '/login', name: 'login', component: LoginView, meta: { public: true } },
  { path: '/cockpit', name: 'cockpit', component: CockpitView, meta: { hrOnly: true, title: '人力驾驶舱' } },
  { path: '/assistant', name: 'assistant', component: AssistantView, meta: { hrOnly: true, title: '智能人事助手' } },
  { path: '/roster', name: 'roster', component: RosterView, meta: { hrOnly: true, title: '组织与花名册' } },
  { path: '/recruiting', name: 'recruiting', component: RecruitingView, meta: { hrOnly: true, title: '招聘与录用' } },
  { path: '/attendance', name: 'attendance', component: AttendancePayrollView, meta: { hrOnly: true, title: '考勤与薪酬' } },
  { path: '/performance', name: 'performance', component: PerformanceView, meta: { hrOnly: true, title: '绩效考核与校准' } },
  { path: '/policies', name: 'policies', component: PoliciesView, meta: { hrOnly: true, title: '人事制度库' } },
  { path: '/approvals', name: 'approvals', component: ApprovalsView, meta: { hrOnly: true, title: '变更审批台' } },
  { path: '/mcp', name: 'mcp', component: McpStudioView, meta: { hrOnly: true, title: 'MCP 与集成' } },
  { path: '/settings', name: 'settings', component: SettingsView, meta: { hrOnly: true, title: '系统设置' } },
  { path: '/portal', name: 'portal', component: EmployeePortalView, meta: { portal: true, title: '员工自助门户' } },
  { path: '/', redirect: '/cockpit' },
  { path: '/:pathMatch(.*)*', redirect: '/cockpit' },
];

const router = createRouter({
  history: createWebHistory(),
  routes,
});

router.beforeEach(async (to) => {
  const store = useHrStore();
  if (!store.loaded && getToken()) {
    await store.fetchMe();
  }
  if (to.meta.public) {
    if (store.isAuthenticated) {
      return store.isHrManager ? '/cockpit' : '/portal';
    }
    return true;
  }
  if (!store.isAuthenticated) {
    return '/login';
  }
  // Strict role isolation: regular employees ONLY access /portal
  if (to.meta.hrOnly && !store.isHrManager) {
    return '/portal';
  }
  return true;
});

export default router;
