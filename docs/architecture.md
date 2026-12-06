# Architecture & Data Flow

```mermaid
flowchart LR
  Browser[Next.js / React UI] -->|HTTPS / JSON + JWT| API[Express REST API]
  API --> DB[(PostgreSQL)]
  API --> Redis[(Redis)]
  API -->|Payroll calculation / analytics| PY[FastAPI service]
  API --> Audit[Audit log table]
```

## Ownership
- Express API owns identity, employee lifecycle, attendance, leave, payroll records, documents metadata and audit history.
- PostgreSQL is the system of record.
- FastAPI is stateless and owns calculation/analytics algorithms only; it does not persist authoritative HR records.
- Redis is provisioned for cache/queue integration. No critical write depends on Redis availability in this starter implementation.

## Security
JWT bearer authentication, password hashing, server-side role checks, parameterized SQL, input validation for sensitive workflows, Helmet, CORS allowlist and rate limiting. Salary routes are restricted to payroll/HR/admin roles; employee payslip reads are self-scoped.

## Data integrity
Unique employee codes/emails, foreign keys, check constraints, unique attendance per employee/day, leave overlap detection and unique payroll period/payslip per employee. Payroll creation runs in a database transaction. A repeated period returns the prior payroll run.

## Production hardening still required
TLS termination, secret manager, refresh-token rotation/revocation, object storage and malware scanning, durable job queue, backups/restore drills, metrics/alerting and formal authorization review.
