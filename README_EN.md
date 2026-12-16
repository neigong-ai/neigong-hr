<div align="center">

# NeiGong-HR

**Standalone Open-Source AI HR Operating System + Native Adaptive NeiGong Desktop App (`@dsh-neigong/hr-app`)**

[![License](https://img.shields.io/badge/License-Apache--2.0-059669.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522-0f172a.svg)](https://nodejs.org)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4f46e5.svg)](https://www.postgresql.org)
[![Protocol](https://img.shields.io/badge/MCP-13%20Tools%20Dual--Scope-059669.svg)](#3-dual-scope-hr-mcp-server-13-tools)
[![NeiGong App](https://img.shields.io/badge/NeiGong%20App-@dsh--neigong%2Fhr--app-0f172a.svg)](./neigong-app/README.md)

[简体中文](./README.md) | English

</div>

---

## 1. Two-Layer Decoupled Architecture

**NeiGong-HR** cleanly decouples backend HR governance from employee-facing desktop UX via standard Streamable HTTP MCP — zero hardcoded URLs, zero client-side secrets:

1. **Standalone HR Governance Server (`:8095`)**: Owns the `hr_biz.*` PostgreSQL schema, CSV/Excel roster import, PII column masking (`phone`, `id_card`, `base_salary`), **multi-knowledge-base governance** (`all_employees` vs `hr_only` visibility isolation), transactional Human-in-the-Loop (HITL) approvals + immutable audit logs, hybrid embedded/remote [NeiGong-Data](https://github.com/neigong-ai/neigong-data) runtime, and a **13-tool Dual-Scope Streamable HTTP MCP Server** (`POST /api/hr/mcp/v1`).
2. **Native Adaptive NeiGong App Plugin (`@dsh-neigong/hr-app` in [`neigong-app/`](./neigong-app/README.md))**: A standard `npm pack` DSH plugin that auto-discovers authorized `NeiGong-HR` MCP tools from `ctx.tools` and **automatically adapts its UI to the user's permissions**:
   - **Employees & New Hires** (All-Employee MCP token): Renders the interactive 6-step New-Hire Onboarding Checklist, 8 FAQ cards, multi-KB policy Q&A (strictly 3 public KBs), self-service certificate/leave requests, and `/hr` slash command.
   - **HR Directors & HRBPs** (HR Admin MCP token): Unlocks the Executive Cockpit (KPIs + SVG department budget chart + risk alerts), masked roster search, HITL approval review desk, and all 4 KBs (including HR-internal SOPs).

![NeiGong-HR Architecture](./docs/screenshots/architecture.jpg)

---

## 2. Live Screenshots

> Captured from live runs seeded with 100% fictionalized clean-room enterprise demo data.

### Native NeiGong App (`@dsh-neigong/hr-app`) — Dual-Role Adaptive UI

| Employee & New-Hire Adaptive Mode (7 Safe MCP Tools) | HR Admin Adaptive Mode (All 13 MCP Tools) |
| :---: | :---: |
| ![NeiGong HR App - Employee](./docs/screenshots/neigong-hr-app-employee.png) | ![NeiGong HR App - HR Admin](./docs/screenshots/neigong-hr-app-admin.png) |

### Standalone HR Governance Studio (`:8095`)

| Multi-KB Audience Isolation (`all_employees` vs `hr_only`) | Executive HR Cockpit |
| :---: | :---: |
| ![Multi-KB Governance](./docs/screenshots/hr-policies.png) | ![HR Cockpit](./docs/screenshots/hr-cockpit.png) |

| Human-in-the-Loop Approval Desk | Standalone Employee Portal (`/portal`) |
| :---: | :---: |
| ![HR Approvals](./docs/screenshots/hr-approvals.png) | ![Employee Portal](./docs/screenshots/hr-portal.png) |

---

## 3. Dual-Scope HR MCP Server (13 Tools)

Endpoint: `POST /api/hr/mcp/v1` (Streamable HTTP JSON-RPC 2.0, `protocolVersion: 2025-03-26`).

- **All-Employee & Onboarding MCP (`ngk_hr_employee_2026` — 7 Tools)**:
  - `hr_list_knowledge_bases` (returns ONLY `all_employees` KBs — hides `kb_hr_internal_sop`)
  - `hr_onboarding_checklist` (get/update 6-step new-hire checklist + 8 FAQs)
  - `hr_onboarding_qa` (locked strictly to `kb_hr_onboarding` with page citations)
  - `hr_ask_policy` & `hr_search_policies` (scoped strictly to public KBs; querying `kb_hr_internal_sop` returns `-32003`)
  - `hr_propose_change` (restricted strictly to `employment_cert` & `leave_request` -> `pending` queue; HR writes return `-32003`)
  - `hr_list_my_requests` (self-service request status tracking)
- **HR Admin MCP (`ngk_hr_admin_2026` — All 13 Tools)**:
  - Adds `hr_cockpit_summary`, `hr_ask_hybrid`, `hr_ask_data`, `hr_list_roster` (PII-masked), `hr_list_pending_approvals`, and `hr_review_approval` (transactional HITL approve/reject + immutable audit log), plus access to `kb_hr_internal_sop`.

---

## 4. Quick Start

```bash
# Option A: Docker Compose
git clone https://github.com/neigong-ai/neigong-hr.git
cd neigong-hr
docker compose up --build

# Option B: Pack native NeiGong Desktop plugin (@dsh-neigong/hr-app)
cd neigong-app && npm test && npm pack
```

### Demo Accounts

| Role | Username | Password | Scope |
| :--- | :--- | :--- | :--- |
| **HR Director** | `hr_admin` | `HrAdmin@NeiGong2026!` | Full HR Studio, 4 KBs, approvals, audit logs |
| **Senior HRBP** | `hrbp` | `Hrbp@NeiGong2026!` | Cockpit, masked roster, KBs, assistant, approvals |
| **Employee** | `employee` | `Employee@NeiGong2026!` | Confined to `/portal` (3 public KBs + onboarding; `403` on HR APIs) |

---

## 5. Testing & License

```bash
npm test && (cd neigong-app && npm test)
```

100% clean-room open-source software licensed under **[Apache-2.0](./LICENSE)** within the **[neigong-ai](https://github.com/neigong-ai)** ecosystem ([dsh-neigong](https://github.com/neigong-ai/dsh-neigong) · [neigong-data](https://github.com/neigong-ai/neigong-data) · [neigong-hr](https://github.com/neigong-ai/neigong-hr)).
