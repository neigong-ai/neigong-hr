<div align="center">

# NeiGong-HR

**Standalone Open-Source AI HR Operating System**

[![License](https://img.shields.io/badge/License-Apache--2.0-059669.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522-0f172a.svg)](https://nodejs.org)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4f46e5.svg)](https://www.postgresql.org)
[![Protocol](https://img.shields.io/badge/MCP-Streamable%20HTTP-059669.svg)](#5-dual-scope-hr-mcp-server)
[![Engine](https://img.shields.io/badge/Engine-NeiGong--Data%20%2B%20DSH-0f172a.svg)](https://github.com/neigong-ai/neigong-data)

[简体中文](./README.md) | English

</div>

---

## 1. Overview

**NeiGong-HR** is a standalone, production-grade open-source AI operating system built specifically for Human Resources teams. Powered by the [NeiGong-Data](https://github.com/neigong-ai/neigong-data) engine and DeepSeek DSH (MIT), it unifies HR analytics, policy knowledge retrieval, privacy-masked roster management, Human-in-the-Loop (HITL) change approvals, an isolated Employee Self-Service Portal, and a dual-scope Streamable HTTP MCP Server.

### Key Capabilities
- **Executive HR Cockpit**: Live SQL KPIs (active headcount, budget utilization, attendance rate, average tenure, pending approvals), ECharts department/level/performance visualizations, and automated risk alerts (probation due, contract renewals, budget anomalies).
- **Hybrid HR Assistant**: Automatically routes HR questions across Read-Only NL2SQL (`hr_biz.*`), multi-format Policy RAG (with page-level citations), or parallel hybrid synthesis.
- **Privacy-Masked Roster & Batch Import**: Automatic masking for phone numbers, government IDs, and salary bands across REST APIs, roster views, SQL queries, and MCP responses, plus CSV/Excel upsert import.
- **Human-in-the-Loop (HITL) Approval Desk**: AI assistants, MCP callers, and employees can **never** mutate HR records directly. Every probation confirmation, department transfer, salary adjustment, or certificate request enters a `pending` queue with Before/After snapshots; only HR managers can approve transactional execution with immutable audit logs.
- **Multi-Knowledge-Base Governance**: Split HR documents into topic-scoped knowledge bases (`New-Hire Onboarding & FAQ`, `Attendance & Admin`, `Compensation & Promotion`, `HR Internal SOP`) with strict `all_employees` vs `hr_only` visibility boundaries enforced across Portal Q&A and MCP.
- **Role-Isolated Employee Self-Service Portal & New-Hire Onboarding Hub (`/portal`)**: Dedicated interactive 6-step New-Hire Onboarding Checklist (persisted in PostgreSQL), 8 high-frequency FAQ cards, cited multi-KB policy Q&A (zero access to `hr_only` KBs or roster data), and self-service certificate/leave requests.
- **Hybrid Decoupled Engine**: Runs standalone out-of-the-box with the bundled `neigong-data` engine, or delegates queries to an external remote `NeiGong-Data` deployment via Streamable HTTP MCP (`NEIGONG_DATA_URL` + `NEIGONG_DATA_API_KEY`).
- **Dual-Scope HR MCP Server (`POST /api/hr/mcp/v1`)**: Exposes separate HR-Admin and All-Employee MCP tokens for **NeiGong Desktop**, **Octop**, **Cursor**, or custom enterprise agents.

---

## 2. Live Screenshots

> All screenshots are captured from a running instance seeded with 100% fictionalized clean-room demo data.

| Executive HR Cockpit | Hybrid HR Assistant (SQL + Policy Citations) |
| :---: | :---: |
| ![HR Cockpit](./docs/screenshots/hr-cockpit.png) | ![HR Assistant](./docs/screenshots/hr-assistant.png) |

| Human-in-the-Loop Approval Desk | Isolated Employee Self-Service Portal |
| :---: | :---: |
| ![HR Approvals](./docs/screenshots/hr-approvals.png) | ![Employee Portal](./docs/screenshots/hr-portal.png) |

---

## 3. Quick Start

### Option A: Docker Compose (Recommended)

```bash
git clone https://github.com/neigong-ai/neigong-hr.git
cd neigong-hr
docker compose up --build
```

Open **http://127.0.0.1:8095**.

### Option B: From Source (Node.js ≥ 22 + PostgreSQL 16)

```bash
git clone https://github.com/neigong-ai/neigong-data.git
git clone https://github.com/neigong-ai/neigong-hr.git

cd neigong-hr
npm install
cd webui && npm install && npx vite build && cd ..

export NEIGONG_HR_DATABASE_URL="postgres://neigong@127.0.0.1:55439/neigong_hr"
npm run start:local
```

### Demo Accounts

| Role | Username | Password | Scope |
| :--- | :--- | :--- | :--- |
| **HR Director (Admin)** | `hr_admin` | `HrAdmin@NeiGong2026!` | Full HR Studio, approvals, models, remote engine bridge, audit logs |
| **Senior HRBP** | `hrbp` | `Hrbp@NeiGong2026!` | Cockpit, masked roster, policy KB, assistant, approvals |
| **Employee (Isolated)** | `employee` | `Employee@NeiGong2026!` | Strictly confined to `/portal` (`403` on all HR management APIs) |

---

## 4. Dual-Scope HR MCP Server

Endpoint: `POST /api/hr/mcp/v1` (Streamable HTTP JSON-RPC 2.0, `protocolVersion: 2025-03-26`).

- **HR Admin MCP (`ngk_hr_admin_2026`)**: `hr_ask_hybrid`, `hr_ask_data`, `hr_cockpit_summary`, `hr_list_pending_approvals`, `hr_ask_policy`, `hr_search_policies`, `hr_propose_change`.
- **All-Employee Policy & Onboarding MCP (`ngk_hr_employee_2026`)**: `hr_onboarding_qa`, `hr_ask_policy`, `hr_search_policies`, `hr_propose_change` (self-service certificates & leave only; data/cockpit/salary/HR-internal KB calls return JSON-RPC `-32003`).

```json
{
  "mcpServers": {
    "neigong-hr": {
      "transport": "streamable-http",
      "url": "http://127.0.0.1:8095/api/hr/mcp/v1",
      "headers": {
        "Authorization": "Bearer ngk_hr_admin_2026"
      }
    }
  }
}
```

---

## 5. Automated Testing

```bash
npm test
```

Verifies 3-role isolation, PII masking, CSV/JSON roster import, transactional HITL approval execution + audit logging, hybrid SQL+Policy assistant routing, and dual-scope HR MCP `-32003` enforcement.

---

## 6. License

Clean-room open-source software licensed under the **[Apache-2.0 License](./LICENSE)**. Part of the [neigong-ai](https://github.com/neigong-ai) ecosystem.
