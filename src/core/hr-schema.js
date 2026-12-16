import { ensureCoreSchema } from 'neigong-data';

export const HR_SCHEMA_VERSION = '1.0.0';

export const HR_SCHEMA_DDL = `
CREATE SCHEMA IF NOT EXISTS hr_biz;

CREATE TABLE IF NOT EXISTS hr_biz.departments (
  dept_code TEXT PRIMARY KEY,
  dept_name TEXT NOT NULL,
  parent_code TEXT DEFAULT '',
  leader_name TEXT NOT NULL DEFAULT '',
  headcount_budget INT NOT NULL DEFAULT 10,
  cost_center TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS hr_biz.employees (
  emp_no TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  username TEXT DEFAULT '',
  dept_code TEXT NOT NULL REFERENCES hr_biz.departments(dept_code) ON UPDATE CASCADE,
  job_title TEXT NOT NULL DEFAULT '',
  job_level TEXT NOT NULL DEFAULT 'P6',
  employment_type TEXT NOT NULL DEFAULT '正式',
  status TEXT NOT NULL DEFAULT '在职',
  city TEXT NOT NULL DEFAULT '北京',
  hire_date DATE NOT NULL,
  probation_end_date DATE,
  contract_end_date DATE,
  manager_name TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  email TEXT DEFAULT '',
  id_card TEXT DEFAULT '',
  base_salary NUMERIC(12,2) NOT NULL DEFAULT 0,
  perf_rating TEXT NOT NULL DEFAULT 'B+',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS hr_biz.attendance_monthly (
  id SERIAL PRIMARY KEY,
  emp_no TEXT NOT NULL REFERENCES hr_biz.employees(emp_no) ON DELETE CASCADE,
  stat_month TEXT NOT NULL,
  work_days INT NOT NULL DEFAULT 21,
  actual_days NUMERIC(5,1) NOT NULL DEFAULT 21,
  late_count INT NOT NULL DEFAULT 0,
  early_leave_count INT NOT NULL DEFAULT 0,
  missing_punch_count INT NOT NULL DEFAULT 0,
  leave_days NUMERIC(5,1) NOT NULL DEFAULT 0,
  absent_days NUMERIC(5,1) NOT NULL DEFAULT 0,
  overtime_hours NUMERIC(6,1) NOT NULL DEFAULT 0,
  source_system TEXT NOT NULL DEFAULT 'feishu',
  sync_batch_id TEXT NOT NULL DEFAULT '',
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(emp_no, stat_month)
);
ALTER TABLE hr_biz.attendance_monthly ADD COLUMN IF NOT EXISTS early_leave_count INT NOT NULL DEFAULT 0;
ALTER TABLE hr_biz.attendance_monthly ADD COLUMN IF NOT EXISTS missing_punch_count INT NOT NULL DEFAULT 0;
ALTER TABLE hr_biz.attendance_monthly ADD COLUMN IF NOT EXISTS absent_days NUMERIC(5,1) NOT NULL DEFAULT 0;
ALTER TABLE hr_biz.attendance_monthly ADD COLUMN IF NOT EXISTS source_system TEXT NOT NULL DEFAULT 'feishu';
ALTER TABLE hr_biz.attendance_monthly ADD COLUMN IF NOT EXISTS sync_batch_id TEXT NOT NULL DEFAULT '';
ALTER TABLE hr_biz.attendance_monthly ADD COLUMN IF NOT EXISTS synced_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS public.hr_attendance_sync_logs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  source_system TEXT NOT NULL DEFAULT 'feishu',
  stat_month TEXT NOT NULL,
  total_rows INT NOT NULL DEFAULT 0,
  upserted_rows INT NOT NULL DEFAULT 0,
  skipped_rows INT NOT NULL DEFAULT 0,
  actor_name TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS hr_biz.payroll_slips (
  id SERIAL PRIMARY KEY,
  emp_no TEXT NOT NULL REFERENCES hr_biz.employees(emp_no) ON DELETE CASCADE,
  stat_month TEXT NOT NULL,
  base_salary NUMERIC(12,2) NOT NULL DEFAULT 0,
  overtime_pay NUMERIC(12,2) NOT NULL DEFAULT 0,
  allowance NUMERIC(12,2) NOT NULL DEFAULT 600,
  bonus NUMERIC(12,2) NOT NULL DEFAULT 0,
  attendance_deduction NUMERIC(12,2) NOT NULL DEFAULT 0,
  social_security NUMERIC(12,2) NOT NULL DEFAULT 0,
  housing_fund NUMERIC(12,2) NOT NULL DEFAULT 0,
  income_tax NUMERIC(12,2) NOT NULL DEFAULT 0,
  gross_pay NUMERIC(12,2) NOT NULL DEFAULT 0,
  net_pay NUMERIC(12,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft',
  published_at TIMESTAMPTZ,
  published_by TEXT NOT NULL DEFAULT '',
  remark TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(emp_no, stat_month)
);

CREATE TABLE IF NOT EXISTS hr_biz.perf_cycles (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  period_code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'open',
  start_date DATE NOT NULL DEFAULT CURRENT_DATE,
  end_date DATE NOT NULL DEFAULT (CURRENT_DATE + interval '30 days')::date,
  target_dist_json JSONB NOT NULL DEFAULT '{"S":10,"A":25,"B+":45,"B":15,"C":5}'::jsonb,
  published_at TIMESTAMPTZ,
  published_by TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS hr_biz.perf_reviews (
  id SERIAL PRIMARY KEY,
  cycle_id TEXT NOT NULL REFERENCES hr_biz.perf_cycles(id) ON DELETE CASCADE,
  emp_no TEXT NOT NULL REFERENCES hr_biz.employees(emp_no) ON DELETE CASCADE,
  self_summary TEXT NOT NULL DEFAULT '',
  self_score NUMERIC(4,1),
  self_submitted_at TIMESTAMPTZ,
  manager_comment TEXT NOT NULL DEFAULT '',
  manager_rating TEXT NOT NULL DEFAULT '',
  calibrated_rating TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending_self',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(cycle_id, emp_no)
);

CREATE TABLE IF NOT EXISTS public.hr_change_requests (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  request_type TEXT NOT NULL,
  title TEXT NOT NULL,
  target_emp_no TEXT DEFAULT '',
  target_emp_name TEXT DEFAULT '',
  requester_id TEXT DEFAULT '',
  requester_name TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'web',
  reason TEXT NOT NULL DEFAULT '',
  before_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending',
  reviewer_id TEXT DEFAULT '',
  reviewer_name TEXT DEFAULT '',
  review_note TEXT DEFAULT '',
  executed_summary TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.hr_audit_logs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  actor_id TEXT DEFAULT '',
  actor_name TEXT NOT NULL DEFAULT '',
  actor_role TEXT DEFAULT '',
  action TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT '',
  target_id TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  detail_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.hr_runtime_settings (
  key TEXT PRIMARY KEY,
  value_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.hr_kb_profiles (
  kb_id TEXT PRIMARY KEY REFERENCES public.ng_knowledge_bases(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '通用制度',
  audience TEXT NOT NULL DEFAULT 'all_employees',
  sort_order INT NOT NULL DEFAULT 100,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.hr_onboarding_progress (
  user_id TEXT PRIMARY KEY,
  completed_keys JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.hr_certificates (
  cert_no TEXT PRIMARY KEY,
  verify_code TEXT NOT NULL,
  project_id TEXT NOT NULL,
  request_id TEXT NOT NULL UNIQUE,
  emp_no TEXT NOT NULL,
  full_name TEXT NOT NULL,
  dept_name TEXT NOT NULL DEFAULT '',
  job_title TEXT NOT NULL DEFAULT '',
  job_level TEXT NOT NULL DEFAULT '',
  hire_date TEXT NOT NULL DEFAULT '',
  id_card_masked TEXT NOT NULL DEFAULT '',
  purpose TEXT NOT NULL DEFAULT '常规在职证明',
  include_salary BOOLEAN NOT NULL DEFAULT FALSE,
  salary_statement TEXT NOT NULL DEFAULT '',
  company_name TEXT NOT NULL DEFAULT '星河数智科技有限公司',
  issued_by TEXT NOT NULL DEFAULT '',
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '30 days'),
  revoked_at TIMESTAMPTZ,
  revoked_reason TEXT NOT NULL DEFAULT ''
);
ALTER TABLE public.hr_certificates ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '30 days');
ALTER TABLE public.hr_certificates ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ;
ALTER TABLE public.hr_certificates ADD COLUMN IF NOT EXISTS revoked_reason TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS hr_biz.job_openings (
  id TEXT PRIMARY KEY,
  dept_code TEXT NOT NULL REFERENCES hr_biz.departments(dept_code) ON UPDATE CASCADE,
  title TEXT NOT NULL,
  job_level TEXT NOT NULL DEFAULT 'P6',
  city TEXT NOT NULL DEFAULT '北京',
  headcount INT NOT NULL DEFAULT 1,
  salary_range TEXT NOT NULL DEFAULT '22K–32K',
  hiring_manager TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  requirements TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS hr_biz.candidates (
  id TEXT PRIMARY KEY,
  opening_id TEXT REFERENCES hr_biz.job_openings(id) ON DELETE SET NULL,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '北京',
  education TEXT NOT NULL DEFAULT '',
  experience_years NUMERIC(4,1) NOT NULL DEFAULT 3,
  current_company TEXT NOT NULL DEFAULT '',
  skills_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  resume_filename TEXT NOT NULL DEFAULT '',
  resume_text TEXT NOT NULL DEFAULT '',
  stage TEXT NOT NULL DEFAULT 'new',
  source TEXT NOT NULL DEFAULT '社招直投',
  evaluations_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  offer_request_id TEXT NOT NULL DEFAULT '',
  hired_emp_no TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_hr_emp_dept ON hr_biz.employees(dept_code);
CREATE INDEX IF NOT EXISTS idx_hr_emp_status ON hr_biz.employees(status);
CREATE INDEX IF NOT EXISTS idx_hr_att_month ON hr_biz.attendance_monthly(stat_month);
CREATE INDEX IF NOT EXISTS idx_hr_req_project_status ON public.hr_change_requests(project_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_hr_audit_project ON public.hr_audit_logs(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_hr_kb_profiles_proj ON public.hr_kb_profiles(project_id, audience, sort_order);
CREATE INDEX IF NOT EXISTS idx_hr_cert_emp ON public.hr_certificates(emp_no, issued_at DESC);
CREATE INDEX IF NOT EXISTS idx_hr_cand_opening_stage ON hr_biz.candidates(opening_id, stage, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_hr_att_sync_proj ON public.hr_attendance_sync_logs(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_hr_payroll_month ON hr_biz.payroll_slips(stat_month, status);
CREATE INDEX IF NOT EXISTS idx_hr_payroll_emp ON hr_biz.payroll_slips(emp_no, stat_month DESC);
CREATE INDEX IF NOT EXISTS idx_hr_perf_reviews_cycle ON hr_biz.perf_reviews(cycle_id, status);
CREATE INDEX IF NOT EXISTS idx_hr_perf_reviews_emp ON hr_biz.perf_reviews(emp_no, cycle_id);
`;

export async function ensureHrSchema(pool) {
  await ensureCoreSchema(pool);
  await pool.query(HR_SCHEMA_DDL);
}
