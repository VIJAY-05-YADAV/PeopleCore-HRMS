import { Pool } from "pg";
import bcrypt from "bcryptjs";

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL || "postgres://peoplecore:peoplecore@localhost:5432/peoplecore",
  max: 15,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000
});

export async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('employee','manager','hr','payroll','admin')),
      employee_id INTEGER, active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS departments (
      id SERIAL PRIMARY KEY, name TEXT UNIQUE NOT NULL, description TEXT DEFAULT '',
      manager_name TEXT DEFAULT '', created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS employees (
      id SERIAL PRIMARY KEY, employee_code TEXT UNIQUE NOT NULL, first_name TEXT NOT NULL,
      last_name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, phone TEXT DEFAULT '',
      department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
      job_title TEXT NOT NULL, manager_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
      employment_status TEXT NOT NULL DEFAULT 'active' CHECK (employment_status IN ('active','onboarding','offboarding','inactive')),
      joining_date DATE NOT NULL DEFAULT CURRENT_DATE, base_salary NUMERIC(12,2) NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW()
    );
    ALTER TABLE users DROP CONSTRAINT IF EXISTS users_employee_id_fkey;
    DO $$ BEGIN
      ALTER TABLE users ADD CONSTRAINT users_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE SET NULL;
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    CREATE TABLE IF NOT EXISTS shifts (
      id SERIAL PRIMARY KEY, name TEXT NOT NULL, start_time TIME NOT NULL, end_time TIME NOT NULL,
      break_minutes INTEGER NOT NULL DEFAULT 30, timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata'
    );
    CREATE TABLE IF NOT EXISTS attendance (
      id SERIAL PRIMARY KEY, employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      work_date DATE NOT NULL, check_in TIMESTAMPTZ, check_out TIMESTAMPTZ,
      status TEXT NOT NULL DEFAULT 'present' CHECK (status IN ('present','absent','late','half_day','leave')),
      hours NUMERIC(5,2) NOT NULL DEFAULT 0, UNIQUE(employee_id, work_date)
    );
    CREATE TABLE IF NOT EXISTS leaves (
      id SERIAL PRIMARY KEY, employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      leave_type TEXT NOT NULL, start_date DATE NOT NULL, end_date DATE NOT NULL,
      reason TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
      decided_by INTEGER REFERENCES users(id), decision_note TEXT DEFAULT '', created_at TIMESTAMPTZ DEFAULT NOW(),
      CHECK (end_date >= start_date)
    );
    CREATE TABLE IF NOT EXISTS salary_components (
      id SERIAL PRIMARY KEY, employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      component_type TEXT NOT NULL CHECK (component_type IN ('allowance','deduction','overtime')),
      name TEXT NOT NULL, amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0), recurring BOOLEAN DEFAULT TRUE
    );
    CREATE TABLE IF NOT EXISTS payroll_runs (
      id SERIAL PRIMARY KEY, period_start DATE NOT NULL, period_end DATE NOT NULL,
      status TEXT NOT NULL DEFAULT 'completed', total_gross NUMERIC(14,2) NOT NULL DEFAULT 0,
      total_net NUMERIC(14,2) NOT NULL DEFAULT 0, created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(period_start, period_end), CHECK(period_end >= period_start)
    );
    CREATE TABLE IF NOT EXISTS payslips (
      id SERIAL PRIMARY KEY, payroll_run_id INTEGER NOT NULL REFERENCES payroll_runs(id) ON DELETE CASCADE,
      employee_id INTEGER NOT NULL REFERENCES employees(id), gross NUMERIC(12,2) NOT NULL,
      deductions NUMERIC(12,2) NOT NULL, net NUMERIC(12,2) NOT NULL,
      details JSONB NOT NULL DEFAULT '{}'::jsonb, UNIQUE(payroll_run_id, employee_id)
    );
    CREATE TABLE IF NOT EXISTS performance (
      id SERIAL PRIMARY KEY, employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      reviewer_id INTEGER REFERENCES users(id), review_period TEXT NOT NULL,
      rating NUMERIC(3,1) NOT NULL CHECK(rating BETWEEN 1 AND 5), strengths TEXT DEFAULT '',
      improvements TEXT DEFAULT '', created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS documents (
      id SERIAL PRIMARY KEY, employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      title TEXT NOT NULL, document_type TEXT NOT NULL, storage_key TEXT NOT NULL,
      uploaded_by INTEGER REFERENCES users(id), created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS audit_logs (
      id BIGSERIAL PRIMARY KEY, actor_id INTEGER REFERENCES users(id), action TEXT NOT NULL,
      entity TEXT NOT NULL, entity_id TEXT, metadata JSONB DEFAULT '{}'::jsonb,
      request_id TEXT, created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_employees_department ON employees(department_id);
    CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance(work_date);
    CREATE INDEX IF NOT EXISTS idx_leaves_status ON leaves(status);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
  `);

  const existing = await pool.query("SELECT id FROM users WHERE email=$1", ["admin@peoplecore.local"]);
  if (existing.rowCount === 0) {
    const hash = await bcrypt.hash("PeopleCore@123", 12);
    const user = await pool.query(
      "INSERT INTO users(name,email,password_hash,role) VALUES($1,$2,$3,'admin') RETURNING id",
      ["PeopleCore Administrator", "admin@peoplecore.local", hash]
    );
    const dept = await pool.query("INSERT INTO departments(name,description) VALUES('People & Culture','Human Resources') ON CONFLICT(name) DO UPDATE SET name=EXCLUDED.name RETURNING id");
    const emp = await pool.query(
      `INSERT INTO employees(employee_code,first_name,last_name,email,department_id,job_title,employment_status,base_salary)
       VALUES('PC-0001','Aarav','Sharma','aarav.sharma@peoplecore.local',$1,'HR Director','active',85000)
       ON CONFLICT(employee_code) DO UPDATE SET employee_code=EXCLUDED.employee_code RETURNING id`,
      [dept.rows[0].id]
    );
    await pool.query("UPDATE users SET employee_id=$1 WHERE id=$2", [emp.rows[0].id, user.rows[0].id]);
    await pool.query(
      `INSERT INTO employees(employee_code,first_name,last_name,email,department_id,job_title,employment_status,base_salary)
       VALUES
       ('PC-0002','Neha','Kapoor',$1,$2,'Product Manager','active',72000),
       ('PC-0003','Rohan','Verma',$3,$2,'Software Engineer','active',58000),
       ('PC-0004','Priya','Singh',$4,$2,'People Operations','active',52000)
       ON CONFLICT(employee_code) DO NOTHING`,
      ["neha.kapoor@peoplecore.local", dept.rows[0].id, "rohan.verma@peoplecore.local", "priya.singh@peoplecore.local"]
    );
    await pool.query("INSERT INTO shifts(name,start_time,end_time,break_minutes) VALUES('General Shift','09:00','18:00',60) ON CONFLICT DO NOTHING");
  }
}
