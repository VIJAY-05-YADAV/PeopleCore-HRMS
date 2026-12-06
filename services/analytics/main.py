from decimal import Decimal, ROUND_HALF_UP
from typing import List
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
from datetime import date

app = FastAPI(title="PeopleCore Payroll & Workforce Analytics", version="1.0.0")

def money(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

class PayrollInput(BaseModel):
    employee_id: int = Field(gt=0)
    base_salary: Decimal = Field(ge=0, max_digits=12, decimal_places=2)
    allowances: Decimal = Field(default=Decimal("0"), ge=0)
    overtime: Decimal = Field(default=Decimal("0"), ge=0)
    deductions: Decimal = Field(default=Decimal("0"), ge=0)
    unpaid_leave_days: int = Field(default=0, ge=0, le=31)
    working_days: int = Field(default=26, gt=0, le=31)

class PayrollResult(BaseModel):
    employee_id: int
    gross: Decimal
    deductions: Decimal
    unpaid_leave_deduction: Decimal
    net: Decimal

@app.get("/health")
def health():
    return {"status": "ok", "service": "peoplecore-analytics"}

@app.post("/payroll/calculate", response_model=PayrollResult)
def calculate_payroll(data: PayrollInput):
    daily = data.base_salary / Decimal(data.working_days)
    unpaid = money(daily * data.unpaid_leave_days)
    gross = money(data.base_salary + data.allowances + data.overtime)
    total_deductions = money(data.deductions + unpaid)
    net = money(gross - total_deductions)
    if net < 0:
        raise HTTPException(status_code=422, detail="Deductions cannot exceed gross pay")
    return PayrollResult(employee_id=data.employee_id, gross=gross, deductions=money(data.deductions),
                        unpaid_leave_deduction=unpaid, net=net)

class EmployeeMetric(BaseModel):
    employee_id: int
    department: str
    status: str = "active"
    hired_on: date | None = None
    left_on: date | None = None
    present_days: int = Field(default=0, ge=0)
    working_days: int = Field(default=0, ge=0)
    leave_days: int = Field(default=0, ge=0)

class AnalyticsInput(BaseModel):
    employees: List[EmployeeMetric]

@app.post("/analytics/workforce")
def workforce(data: AnalyticsInput):
    people = data.employees
    active = [p for p in people if p.status == "active"]
    total_workdays = sum(p.working_days for p in people)
    present = sum(p.present_days for p in people)
    leave = sum(p.leave_days for p in people)
    departments = {}
    for p in active:
        departments[p.department] = departments.get(p.department, 0) + 1
    return {
        "headcount": len(active),
        "total_records": len(people),
        "attendance_rate": round((present / total_workdays * 100), 2) if total_workdays else 0,
        "leave_days": leave,
        "department_headcount": departments,
        "attrition_count": sum(1 for p in people if p.status == "inactive" and p.left_on is not None)
    }
