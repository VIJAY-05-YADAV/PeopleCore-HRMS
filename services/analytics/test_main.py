from fastapi.testclient import TestClient
from main import app

client = TestClient(app)

def test_health():
    assert client.get("/health").json()["status"] == "ok"

def test_payroll_decimal_rounding():
    r = client.post("/payroll/calculate", json={"employee_id": 1, "base_salary": "10000.00", "allowances": "500.00", "deductions": "100.00", "unpaid_leave_days": 1, "working_days": 25})
    assert r.status_code == 200
    assert r.json()["gross"] == "10500.00"
    assert r.json()["unpaid_leave_deduction"] == "400.00"
    assert r.json()["net"] == "10000.00"

def test_negative_salary_rejected():
    r = client.post("/payroll/calculate", json={"employee_id": 1, "base_salary": "-1"})
    assert r.status_code == 422
