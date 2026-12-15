import { defineStore } from 'pinia';
import { api, getToken, setToken } from '../api/client.js';

export const useHrStore = defineStore('hr', {
  state: () => ({
    loaded: false,
    user: null,
    projectId: 'proj_hr_main',
    hrRole: 'employee',
    isHrManager: false,
    isHrAdmin: false,
    employeeProfile: null,
    pendingApprovalsCount: 0,
    myRequestsCount: 0,
    engineMode: 'embedded',
  }),
  getters: {
    isAuthenticated: (state) => Boolean(state.user && getToken()),
  },
  actions: {
    async login(username, password) {
      const data = await api.post('/api/auth/login', { username, password });
      setToken(data.access_token || data.token);
      await this.fetchMe();
      return this.hrRole;
    },
    async fetchMe() {
      if (!getToken()) {
        this.reset();
        this.loaded = true;
        return null;
      }
      try {
        const data = await api.get('/api/hr/me');
        this.user = data.user;
        this.projectId = data.project_id || 'proj_hr_main';
        this.hrRole = data.hr_role || 'employee';
        this.isHrManager = Boolean(data.is_hr_manager);
        this.isHrAdmin = Boolean(data.is_hr_admin);
        this.employeeProfile = data.employee_profile || null;
        this.pendingApprovalsCount = Number(data.pending_approvals_count || 0);
        this.myRequestsCount = Number(data.my_requests_count || 0);
        this.engineMode = data.engine_mode || 'embedded';
        this.loaded = true;
        return data;
      } catch {
        this.reset();
        this.loaded = true;
        return null;
      }
    },
    logout() {
      setToken('');
      this.reset();
    },
    reset() {
      this.user = null;
      this.hrRole = 'employee';
      this.isHrManager = false;
      this.isHrAdmin = false;
      this.employeeProfile = null;
      this.pendingApprovalsCount = 0;
      this.myRequestsCount = 0;
    },
  },
});
