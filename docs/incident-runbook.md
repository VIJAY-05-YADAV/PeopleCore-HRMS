# Incident Runbook

## Duplicate payroll
1. Inspect `payroll_runs` for the exact period.
2. Verify the unique `(period_start, period_end)` constraint.
3. Compare payslip counts and totals.
4. Re-run the same request: API returns the existing run (`reused: true`).
5. Add a regression test before changing payroll logic.

## Incorrect net pay
1. Capture request ID from response header.
2. Inspect salary components and payslip `details`.
3. Recalculate with `POST /payroll/calculate` on the analytics service.
4. Correct source component records with authorized HR/payroll access.
5. Never edit a closed payroll silently; use a documented adjustment run in a production system.

## Unauthorized salary access
1. Confirm caller role and token claims.
2. Check endpoint authorization and audit events.
3. Revoke access by disabling the user; rotate JWT signing secret if compromised.
4. Add a negative authorization test.

## Attendance discrepancy
1. Check employee/date unique key and timestamps/time zone.
2. Compare source attendance event and approved correction.
3. Record correction with actor and reason; do not overwrite evidence without an audit record.
