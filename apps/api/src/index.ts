import "dotenv/config";
import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import swaggerUi from "swagger-ui-express";
import { pool, initDb } from "./db";

const app = express();
const PORT = Number(process.env.PORT || 4000);
const JWT_SECRET = process.env.JWT_SECRET || "local_only_change_me_please_32_chars_minimum";
type Role = "employee" | "manager" | "hr" | "payroll" | "admin";
type AuthRequest = Request & { user?: { id: number; role: Role; employeeId: number | null; name: string } };

app.use(helmet());
app.use(cors({ origin: process.env.WEB_ORIGIN?.split(",") || "http://localhost:3000", credentials: true }));
app.use(express.json({ limit: "1mb" }));
app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }));
app.use((req, res, next) => {
  const id = req.header("x-request-id") || randomUUID();
  res.setHeader("X-Request-Id", id);
  (req as any).requestId = id;
  next();
});

const asyncRoute = (fn: (req: AuthRequest, res: Response, next: NextFunction) => Promise<any>) =>
  (req: Request, res: Response, next: NextFunction) => Promise.resolve(fn(req as AuthRequest, res, next)).catch(next);

function auth(req: AuthRequest, res: Response, next: NextFunction) {
  const token = req.header("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return res.status(401).json({ error: "Authentication required" });
  try {
    req.user = jwt.verify(token, JWT_SECRET) as any;
    next();
  } catch { return res.status(401).json({ error: "Invalid or expired token" }); }
}
const allow = (...roles: Role[]) => (req: AuthRequest, res: Response, next: NextFunction) =>
  req.user && roles.includes(req.user.role) ? next() : res.status(403).json({ error: "Insufficient permissions" });

async function audit(req: AuthRequest, action: string, entity: string, entityId?: string, metadata: object = {}) {
  await pool.query(
    "INSERT INTO audit_logs(actor_id,action,entity,entity_id,metadata,request_id) VALUES($1,$2,$3,$4,$5,$6)",
    [req.user?.id || null, action, entity, entityId || null, JSON.stringify(metadata), (req as any).requestId]
  );
}

app.get("/health", asyncRoute(async (_req, res) => {
  await pool.query("SELECT 1");
  res.json({ status: "ok", database: "connected", service: "peoplecore-api" });
}));
app.get("/ready", asyncRoute(async (_req, res) => { await pool.query("SELECT 1"); res.json({ ready: true }); }));

app.post("/api/auth/login", asyncRoute(async (req, res) => {
  const schema = z.object({ email: z.string().email(), password: z.string().min(8) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Valid email and password are required", details: parsed.error.flatten() });
  const result = await pool.query("SELECT id,name,email,password_hash,role,employee_id,active FROM users WHERE email=$1", [parsed.data.email.toLowerCase()]);
  const user = result.rows[0];
  if (!user || !user.active || !(await bcrypt.compare(parsed.data.password, user.password_hash)))
    return res.status(401).json({ error: "Invalid email or password" });
  const token = jwt.sign({ id: user.id, role: user.role, employeeId: user.employee_id, name: user.name }, JWT_SECRET, { expiresIn: "8h" });
  await pool.query("INSERT INTO audit_logs(actor_id,action,entity,metadata,request_id) VALUES($1,'login','auth','{}',$2)", [user.id, (req as any).requestId]);
  res.json({ token, user: { id: user.id, name: user.name, email: user.email, role: user.role, employeeId: user.employee_id } });
}));

// Public signup always creates an employee role; callers cannot self-assign privileged roles.
app.post("/api/auth/register", asyncRoute(async (req, res) => {
  const schema = z.object({ name: z.string().min(2).max(100), email: z.string().email(), password: z.string().min(10) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid registration details", details: parsed.error.flatten() });
  const hash = await bcrypt.hash(parsed.data.password, 12);
  try {
    const result = await pool.query("INSERT INTO users(name,email,password_hash,role) VALUES($1,$2,$3,'employee') RETURNING id,name,email,role",
      [parsed.data.name, parsed.data.email.toLowerCase(), hash]);
    res.status(201).json({ user: result.rows[0] });
  } catch (e: any) { if (e.code === "23505") return res.status(409).json({ error: "Email already registered" }); throw e; }
}));

app.use("/api", auth);

const resources: Record<string, { table: string; columns: string[]; roles: Role[]; order: string }> = {
  employees: { table: "employees", columns: ["employee_code","first_name","last_name","email","phone","department_id","job_title","manager_id","employment_status","joining_date","base_salary"], roles: ["hr","admin","manager"], order: "id DESC" },
  departments: { table: "departments", columns: ["name","description","manager_name"], roles: ["hr","admin"], order: "name ASC" },
  attendance: { table: "attendance", columns: ["employee_id","work_date","check_in","check_out","status","hours"], roles: ["employee","manager","hr","admin"], order: "work_date DESC" },
  shifts: { table: "shifts", columns: ["name","start_time","end_time","break_minutes","timezone"], roles: ["hr","admin"], order: "id DESC" },
  "salary-components": { table: "salary_components", columns: ["employee_id","component_type","name","amount","recurring"], roles: ["payroll","hr","admin"], order: "id DESC" },
  performance: { table: "performance", columns: ["employee_id","reviewer_id","review_period","rating","strengths","improvements"], roles: ["manager","hr","admin"], order: "created_at DESC" },
  documents: { table: "documents", columns: ["employee_id","title","document_type","storage_key","uploaded_by"], roles: ["employee","manager","hr","admin"], order: "created_at DESC" }
};

function scopedWhere(req: AuthRequest, table: string) {
  if (req.user?.role === "employee" && req.user.employeeId && ["attendance","leaves","documents","performance"].includes(table))
    return { sql: " WHERE employee_id=$1", values: [req.user.employeeId] as any[] };
  return { sql: "", values: [] as any[] };
}

for (const [path, cfg] of Object.entries(resources)) {
  app.get(`/api/${path}`, asyncRoute(async (req, res) => {
    if (!req.user || !cfg.roles.includes(req.user.role)) return res.status(403).json({ error: "Insufficient permissions" });
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 50)));
    const scope = scopedWhere(req, cfg.table);
    const result = await pool.query(`SELECT * FROM ${cfg.table}${scope.sql} ORDER BY ${cfg.order} LIMIT $${scope.values.length+1} OFFSET $${scope.values.length+2}`,
      [...scope.values, limit, (page-1)*limit]);
    res.json({ data: result.rows, page, limit });
  }));
  app.post(`/api/${path}`, allow(...cfg.roles), asyncRoute(async (req, res) => {
    const keys = Object.keys(req.body || {}).filter(k => cfg.columns.includes(k));
    if (!keys.length) return res.status(400).json({ error: "No valid fields supplied" });
    if (req.user?.role === "employee" && ["attendance","documents"].includes(cfg.table) && req.user.employeeId) req.body.employee_id = req.user.employeeId;
    const safeKeys = Object.keys(req.body).filter(k => cfg.columns.includes(k));
    const vals = safeKeys.map(k => req.body[k]);
    const placeholders = safeKeys.map((_, i) => `$${i+1}`);
    const result = await pool.query(`INSERT INTO ${cfg.table}(${safeKeys.join(",")}) VALUES(${placeholders.join(",")}) RETURNING *`, vals);
    await audit(req, "create", cfg.table, String(result.rows[0].id));
    res.status(201).json({ data: result.rows[0] });
  }));
  app.patch(`/api/${path}/:id`, allow(...cfg.roles), asyncRoute(async (req, res) => {
    const keys = Object.keys(req.body || {}).filter(k => cfg.columns.includes(k));
    if (!keys.length) return res.status(400).json({ error: "No valid fields supplied" });
    const vals = keys.map(k => req.body[k]);
    const sets = keys.map((k,i) => `${k}=$${i+1}`);
    vals.push(Number(req.params.id));
    const result = await pool.query(`UPDATE ${cfg.table} SET ${sets.join(",")} WHERE id=$${vals.length} RETURNING *`, vals);
    if (!result.rowCount) return res.status(404).json({ error: "Record not found" });
    await audit(req, "update", cfg.table, String(req.params.id));
    res.json({ data: result.rows[0] });
  }));
  app.delete(`/api/${path}/:id`, allow("hr","admin"), asyncRoute(async (req, res) => {
    const result = await pool.query(`DELETE FROM ${cfg.table} WHERE id=$1 RETURNING id`, [req.params.id]);
    if (!result.rowCount) return res.status(404).json({ error: "Record not found" });
    await audit(req, "delete", cfg.table, String(req.params.id));
    res.json({ success: true });
  }));
}

app.get("/api/leaves", asyncRoute(async (req, res) => {
  const scope = scopedWhere(req, "leaves");
  const result = await pool.query(`SELECT l.*,e.first_name,e.last_name FROM leaves l JOIN employees e ON e.id=l.employee_id${scope.sql.replaceAll("employee_id","l.employee_id")} ORDER BY l.created_at DESC LIMIT 100`, scope.values);
  res.json({ data: result.rows });
}));
app.post("/api/leaves", asyncRoute(async (req, res) => {
  const schema = z.object({ employee_id: z.number().int().positive().optional(), leave_type: z.string().min(2), start_date: z.string(), end_date: z.string(), reason: z.string().max(500).optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid leave request", details: parsed.error.flatten() });
  const employeeId = req.user!.role === "employee" ? req.user!.employeeId : parsed.data.employee_id;
  if (!employeeId) return res.status(400).json({ error: "Employee record is required" });
  const overlap = await pool.query("SELECT id FROM leaves WHERE employee_id=$1 AND status IN ('pending','approved') AND daterange(start_date,end_date,'[]') && daterange($2::date,$3::date,'[]')", [employeeId, parsed.data.start_date, parsed.data.end_date]);
  if (overlap.rowCount) return res.status(409).json({ error: "Leave dates overlap an existing request" });
  const result = await pool.query("INSERT INTO leaves(employee_id,leave_type,start_date,end_date,reason) VALUES($1,$2,$3,$4,$5) RETURNING *",
    [employeeId, parsed.data.leave_type, parsed.data.start_date, parsed.data.end_date, parsed.data.reason || ""]);
  await audit(req, "create", "leaves", String(result.rows[0].id));
  res.status(201).json({ data: result.rows[0] });
}));
app.patch("/api/leaves/:id/decision", allow("manager","hr","admin"), asyncRoute(async (req, res) => {
  const schema = z.object({ status: z.enum(["approved","rejected"]), decision_note: z.string().max(500).optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Decision must be approved or rejected" });
  const result = await pool.query("UPDATE leaves SET status=$1,decided_by=$2,decision_note=$3 WHERE id=$4 AND status='pending' RETURNING *",
    [parsed.data.status, req.user!.id, parsed.data.decision_note || "", req.params.id]);
  if (!result.rowCount) return res.status(409).json({ error: "Request not found or already decided" });
  await audit(req, parsed.data.status, "leaves", String(req.params.id));
  res.json({ data: result.rows[0] });
}));

app.post("/api/payroll/runs", allow("payroll","hr","admin"), asyncRoute(async (req, res) => {
  const schema = z.object({ period_start: z.string(), period_end: z.string() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success || parsed.data.period_end < parsed.data.period_start) return res.status(400).json({ error: "Valid payroll period is required" });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("LOCK TABLE payroll_runs IN EXCLUSIVE MODE");
    const existing = await client.query("SELECT * FROM payroll_runs WHERE period_start=$1 AND period_end=$2", [parsed.data.period_start, parsed.data.period_end]);
    if (existing.rowCount) {
      const slips = await client.query("SELECT * FROM payslips WHERE payroll_run_id=$1", [existing.rows[0].id]);
      await client.query("COMMIT");
      return res.json({ data: existing.rows[0], payslips: slips.rows, reused: true });
    }
    const employees = await client.query("SELECT id,base_salary FROM employees WHERE employment_status='active'");
    let grossTotal = 0, netTotal = 0;
    const slipRows = [];
    for (const emp of employees.rows) {
      const components = await client.query("SELECT component_type,COALESCE(SUM(amount),0) amount FROM salary_components WHERE employee_id=$1 AND recurring=true GROUP BY component_type", [emp.id]);
      const map: any = { allowance: 0, deduction: 0, overtime: 0 };
      components.rows.forEach((r:any) => map[r.component_type] = Number(r.amount));
      const toCents = (value: number) => Math.round((value + Number.EPSILON) * 100);
      const grossCents = toCents(Number(emp.base_salary)) + toCents(map.allowance) + toCents(map.overtime);
      const deductionsCents = toCents(map.deduction);
      const gross = grossCents / 100;
      const deductions = deductionsCents / 100;
      const net = (grossCents - deductionsCents) / 100;
      grossTotal += gross; netTotal += net;
      slipRows.push({ employee_id: emp.id, gross, deductions, net, details: map });
    }
    const run = await client.query("INSERT INTO payroll_runs(period_start,period_end,total_gross,total_net) VALUES($1,$2,$3,$4) RETURNING *",
      [parsed.data.period_start, parsed.data.period_end, grossTotal, netTotal]);
    for (const s of slipRows) await client.query("INSERT INTO payslips(payroll_run_id,employee_id,gross,deductions,net,details) VALUES($1,$2,$3,$4,$5,$6)",
      [run.rows[0].id, s.employee_id, s.gross, s.deductions, s.net, JSON.stringify(s.details)]);
    await client.query("COMMIT");
    await audit(req, "create", "payroll_runs", String(run.rows[0].id), { period_start: parsed.data.period_start, period_end: parsed.data.period_end });
    res.status(201).json({ data: run.rows[0], payslips: slipRows, reused: false });
  } catch (e) { await client.query("ROLLBACK"); throw e; } finally { client.release(); }
}));
app.get("/api/payroll/runs", allow("payroll","hr","admin"), asyncRoute(async (_req, res) => {
  const r = await pool.query("SELECT * FROM payroll_runs ORDER BY created_at DESC LIMIT 50"); res.json({ data: r.rows });
}));
app.get("/api/payslips", asyncRoute(async (req, res) => {
  if (req.user!.role === "employee" && !req.user!.employeeId) return res.json({ data: [] });
  const own = req.user!.role === "employee";
  const r = await pool.query(`SELECT p.*,e.first_name,e.last_name,r.period_start,r.period_end FROM payslips p JOIN employees e ON e.id=p.employee_id JOIN payroll_runs r ON r.id=p.payroll_run_id ${own ? "WHERE p.employee_id=$1" : ""} ORDER BY p.id DESC LIMIT 100`, own ? [req.user!.employeeId] : []);
  if (!own && !["payroll","hr","admin"].includes(req.user!.role)) return res.status(403).json({ error: "Insufficient permissions" });
  res.json({ data: r.rows });
}));
app.get("/api/audit-logs", allow("hr","admin"), asyncRoute(async (_req, res) => {
  const r = await pool.query("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 100"); res.json({ data: r.rows });
}));
app.get("/api/analytics/summary", asyncRoute(async (_req, res) => {
  const [employees, attendance, leaves, payroll] = await Promise.all([
    pool.query("SELECT COUNT(*)::int count FROM employees WHERE employment_status='active'"),
    pool.query("SELECT COUNT(*)::int count FROM attendance WHERE work_date=CURRENT_DATE AND status='present'"),
    pool.query("SELECT COUNT(*)::int count FROM leaves WHERE status='pending'"),
    pool.query("SELECT COALESCE(SUM(net),0)::numeric(14,2) total FROM payslips WHERE payroll_run_id=(SELECT MAX(id) FROM payroll_runs)")
  ]);
  res.json({ employees: employees.rows[0].count, presentToday: attendance.rows[0].count, pendingLeaves: leaves.rows[0].count, latestPayrollNet: payroll.rows[0].total });
}));

const openapi = {
  openapi: "3.0.0", info: { title: "PeopleCore HRMS API", version: "1.0.0" },
  servers: [{ url: "http://localhost:4000" }],
  paths: {
    "/health": { get: { summary: "API and database health", responses: { "200": { description: "Healthy" } } } },
    "/api/auth/login": { post: { summary: "Login", responses: { "200": { description: "JWT and user" } } } },
    "/api/employees": { get: { summary: "List employees" }, post: { summary: "Create employee" } },
    "/api/leaves": { get: { summary: "List leave requests" }, post: { summary: "Submit leave request" } },
    "/api/payroll/runs": { get: { summary: "List payroll runs" }, post: { summary: "Run idempotent payroll" } }
  }
};
app.use("/docs", swaggerUi.serve, swaggerUi.setup(openapi));
app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
  const requestId = (req as any).requestId;
  console.error(JSON.stringify({ level: "error", requestId, message: err.message, code: err.code }));
  if (err.code === "23505") return res.status(409).json({ error: "A record with these details already exists", requestId });
  if (err.code === "23503" || err.code === "23514" || err.code === "22P02") return res.status(400).json({ error: "Invalid or related record data", requestId });
  res.status(500).json({ error: "Internal server error", requestId });
});

initDb().then(() => app.listen(PORT, () => console.log(`PeopleCore API listening on ${PORT}`)))
  .catch(err => { console.error("Database initialization failed", err); process.exit(1); });

export default app;
