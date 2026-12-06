# PeopleCore — HRMS & Workforce Management

A runnable educational HRMS monorepo built to the supplied Project 07 assessment brief.

## Stack
- Web: Next.js 14, React, TypeScript, Tailwind CSS, Recharts
- API: Node.js, Express, PostgreSQL (`pg`), JWT, Zod, Helmet, rate limiting
- Payroll/analytics service: Python, FastAPI, Pydantic, Decimal
- Infrastructure: PostgreSQL, Redis, Docker Compose
- Tests: Node test runner / Supertest, pytest
- API docs: Swagger UI at `/docs`; Postman collection included

## Quick start (Docker Desktop required)
1. Copy `.env.example` to `.env`.
2. Change `JWT_SECRET` and database passwords before any non-local use.
3. From this folder run:
   ```powershell
   docker compose up --build
   ```
4. Open:
   - Web: http://localhost:3000
   - API health: http://localhost:4000/health
   - Swagger: http://localhost:4000/docs
   - Analytics: http://localhost:8000/health

Demo login (local seed only): `admin@peoplecore.local` / `PeopleCore@123`
Change/remove demo credentials before deployment. Synthetic data only.

## Local development (without Docker)
- PostgreSQL and Redis must be running.
- API: `cd apps/api && npm install && npm run dev`
- Web: `cd apps/web && npm install && npm run dev`
- Analytics: `cd services/analytics && python -m venv .venv`; activate it, `pip install -r requirements.txt`, then `uvicorn main:app --reload --port 8000`

## Useful commands
```bash
docker compose up --build
docker compose down
docker compose down -v       # deletes local database volume
docker compose logs -f api
```

## Implemented modules
Employee directory, departments, onboarding/offboarding status, attendance, shifts, leave requests and approvals, salary components, idempotent payroll runs, payslips, performance reviews, documents metadata, audit log, RBAC, analytics, health/readiness, request IDs, Swagger, Docker and CI.

## API overview
All protected routes use `Authorization: Bearer <token>`.
- `POST /api/auth/login`
- `GET|POST /api/employees`, `GET|PATCH|DELETE /api/employees/:id`
- `GET|POST /api/departments`
- `GET|POST /api/attendance`
- `GET|POST /api/leaves`, `PATCH /api/leaves/:id/decision`
- `GET|POST /api/shifts`
- `GET|POST /api/salary-components`
- `GET|POST /api/payroll/runs`
- `GET /api/payslips`
- `GET|POST /api/performance`
- `GET|POST /api/documents`
- `GET /api/audit-logs` (HR/Admin only)
- `GET /api/analytics/summary`

## Payroll rules (demo configuration)
Gross = base salary + allowances + overtime. Net = gross - deductions - unpaid leave deduction.
All monetary values are calculated using Python `Decimal` in the payroll service and rounded half-up to 2 decimal places. A payroll period is unique; repeated execution returns the existing run rather than creating duplicate payslips. This is a teaching implementation, not a statutory payroll calculator.

## Security and responsible use
Uses synthetic demo data. Never upload real payroll, bank, identity or employee-sensitive data. Configure HTTPS, secrets manager, private database networking, backups, retention, monitoring and production-grade review before real deployment. Documented external integrations are intentionally sandbox/mock only; no real bank instructions or payments are sent.

## Known limitations
This project is an assessment-ready local implementation, not a certification of legal or payroll compliance. Email/calendar and bank export are mock adapters. File records store metadata; production object storage and malware scanning must be configured separately. Run the included tests and complete live review/evidence steps before claiming deployment or production readiness.
