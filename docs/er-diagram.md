# ER Diagram

```mermaid
erDiagram
  DEPARTMENTS ||--o{ EMPLOYEES : contains
  EMPLOYEES ||--o{ ATTENDANCE : records
  EMPLOYEES ||--o{ LEAVES : requests
  EMPLOYEES ||--o{ SALARY_COMPONENTS : receives
  EMPLOYEES ||--o{ PAYSLIPS : earns
  PAYROLL_RUNS ||--o{ PAYSLIPS : produces
  EMPLOYEES ||--o{ PERFORMANCE : reviewed
  EMPLOYEES ||--o{ DOCUMENTS : owns
  USERS ||--o{ AUDIT_LOGS : creates
```
