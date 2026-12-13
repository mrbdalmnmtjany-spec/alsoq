const express = require("express");
const session = require("express-session");
const FileStore = require("session-file-store")(session);
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const bcrypt = require("bcryptjs");
const fs = require("fs");
const path = require("path");
const http = require("http");
const https = require("https");

const app = express();
const ROOT = __dirname;
const DATA = path.join(ROOT, "data");
const BACKUPS = path.join(ROOT, "backups");
const SESSIONS = path.join(DATA, "sessions");
const CERTS = path.join(ROOT, "certs");
const PORT = Number(process.env.PORT || 3000);

for (const dir of [DATA, BACKUPS, SESSIONS]) fs.mkdirSync(dir, { recursive: true });

const files = {
  students: path.join(DATA, "students.json"),
  payments: path.join(DATA, "payments.json"),
  settings: path.join(DATA, "settings.json"),
  admin: path.join(DATA, "admin.json")
};

function ensureJson(file, value) {
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(value, null, 2));
}
ensureJson(files.students, []);
ensureJson(files.payments, []);
ensureJson(files.settings, {
  schoolName: "مدرستي",
  academicYear: "2026-2027",
  currency: "جنيه",
  defaultFees: 0
});

if (!fs.existsSync(files.admin)) {
  const username = process.env.ADMIN_USERNAME || "admin";
  const password = process.env.ADMIN_PASSWORD;
  if (!password) {
    console.error("أول تشغيل: عيّن ADMIN_PASSWORD في متغيرات البيئة قبل تشغيل الخادم.");
    process.exit(1);
  }
  fs.writeFileSync(files.admin, JSON.stringify({
    username,
    passwordHash: bcrypt.hashSync(password, 12)
  }, null, 2));
}

function readJson(key) {
  return JSON.parse(fs.readFileSync(files[key], "utf8"));
}
function writeJson(key, value) {
  const target = files[key];
  const temp = target + ".tmp";
  fs.writeFileSync(temp, JSON.stringify(value, null, 2));
  fs.renameSync(temp, target);
}
function id(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`.toUpperCase();
}
function requireAuth(req, res, next) {
  if (!req.session || !req.session.admin) return res.status(401).json({ error: "يلزم تسجيل الدخول." });
  next();
}
function validText(value, max = 120) {
  return typeof value === "string" && value.trim().length > 0 && value.trim().length <= max;
}

app.disable("x-powered-by");
// Render terminates HTTPS at its proxy; trust the single proxy hop.
app.set("trust proxy", 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "1mb" }));
const sessionStore = new FileStore({
  path: SESSIONS,
  ttl: 8 * 60 * 60,
  retries: 0,
  reapInterval: -1
});

app.use(session({
  name: "school.sid",
  secret: process.env.SESSION_SECRET || "change-this-session-secret-before-use",
  resave: false,
  saveUninitialized: false,
  store: sessionStore,
  cookie: { httpOnly: true, sameSite: "lax", secure: "auto", maxAge: 8 * 60 * 60 * 1000 }
}));
app.use("/api/login", rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false }));

app.post("/api/login", (req, res) => {
  const { username, password } = req.body || {};
  const admin = JSON.parse(fs.readFileSync(files.admin, "utf8"));
  if (username !== admin.username || typeof password !== "string" || !bcrypt.compareSync(password, admin.passwordHash)) {
    return res.status(401).json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة." });
  }
  req.session.regenerate(err => {
    if (err) return res.status(500).json({ error: "تعذر إنشاء الجلسة." });
    req.session.admin = true;
    req.session.save(saveErr => {
      if (saveErr) return res.status(500).json({ error: "تعذر حفظ جلسة الدخول." });
      res.json({ ok: true });
    });
  });
});
app.post("/api/logout", requireAuth, (req, res) => req.session.destroy(() => res.json({ ok: true })));
app.get("/api/session", (req, res) => res.json({ authenticated: !!(req.session && req.session.admin) }));

app.get("/api/dashboard", requireAuth, (req, res) => {
  const students = readJson("students");
  const payments = readJson("payments");
  const settings = readJson("settings");
  const totalFees = students.reduce((s, x) => s + Number(x.fees || 0), 0);
  const paid = payments.reduce((s, x) => s + Number(x.amount || 0), 0);
  res.json({
    students: students.length,
    totalFees,
    paid,
    remaining: Math.max(0, totalFees - paid),
    paidPercent: totalFees ? Math.min(100, Math.round(paid / totalFees * 100)) : 0,
    settings
  });
});

app.get("/api/students", requireAuth, (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  let students = readJson("students");
  if (q) students = students.filter(s => [s.name, s.studentNumber, s.grade, s.className, s.phone].some(v => String(v || "").toLowerCase().includes(q)));
  res.json(students.sort((a, b) => a.name.localeCompare(b.name, "ar")));
});
app.post("/api/students", requireAuth, (req, res) => {
  const b = req.body || {};
  if (!validText(b.name) || !validText(b.grade) || !validText(b.studentNumber, 40)) return res.status(400).json({ error: "الاسم والرقم والصف حقول مطلوبة." });
  const students = readJson("students");
  if (students.some(s => s.studentNumber === b.studentNumber.trim())) return res.status(409).json({ error: "رقم الطالب مستخدم مسبقاً." });
  const student = {
    id: id("STU"), studentNumber: b.studentNumber.trim(), name: b.name.trim(),
    grade: b.grade.trim(), className: String(b.className || "").trim(),
    phone: String(b.phone || "").trim(), guardian: String(b.guardian || "").trim(),
    address: String(b.address || "").trim(), notes: String(b.notes || "").trim(),
    fees: Math.max(0, Number(b.fees || 0)), createdAt: new Date().toISOString()
  };
  students.push(student); writeJson("students", students); res.status(201).json(student);
});
app.put("/api/students/:id", requireAuth, (req, res) => {
  const students = readJson("students");
  const i = students.findIndex(s => s.id === req.params.id);
  if (i < 0) return res.status(404).json({ error: "الطالب غير موجود." });
  const b = req.body || {};
  if (!validText(b.name) || !validText(b.grade) || !validText(b.studentNumber, 40)) return res.status(400).json({ error: "الاسم والرقم والصف حقول مطلوبة." });
  if (students.some((s, n) => n !== i && s.studentNumber === b.studentNumber.trim())) return res.status(409).json({ error: "رقم الطالب مستخدم مسبقاً." });
  students[i] = { ...students[i], studentNumber: b.studentNumber.trim(), name: b.name.trim(), grade: b.grade.trim(),
    className: String(b.className || "").trim(), phone: String(b.phone || "").trim(),
    guardian: String(b.guardian || "").trim(), address: String(b.address || "").trim(),
    notes: String(b.notes || "").trim(), fees: Math.max(0, Number(b.fees || 0)) };
  writeJson("students", students); res.json(students[i]);
});
app.delete("/api/students/:id", requireAuth, (req, res) => {
  const students = readJson("students");
  const student = students.find(s => s.id === req.params.id);
  if (!student) return res.status(404).json({ error: "الطالب غير موجود." });
  writeJson("students", students.filter(s => s.id !== req.params.id));
  res.json({ ok: true });
});
app.get("/api/students/:id", requireAuth, (req, res) => {
  const s = readJson("students").find(x => x.id === req.params.id || x.studentNumber === req.params.id);
  if (!s) return res.status(404).json({ error: "الطالب غير موجود." });
  const payments = readJson("payments").filter(p => p.studentId === s.id);
  const paid = payments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
  res.json({ ...s, payments, paid, remaining: Math.max(0, s.fees - paid), paidPercent: s.fees ? Math.min(100, Math.round(paid / s.fees * 100)) : 0 });
});

app.get("/api/payments", requireAuth, (req, res) => {
  const students = readJson("students");
  res.json(readJson("payments").map(p => ({ ...p, studentName: students.find(s => s.id === p.studentId)?.name || "طالب محذوف" })).sort((a,b) => b.date.localeCompare(a.date)));
});
app.post("/api/payments", requireAuth, (req, res) => {
  const b = req.body || {};
  const amount = Number(b.amount);
  const student = readJson("students").find(s => s.id === b.studentId);
  if (!student || !Number.isFinite(amount) || amount <= 0) return res.status(400).json({ error: "اختر طالباً وأدخل مبلغاً صحيحاً." });
  const payment = { id: id("PAY"), studentId: student.id, amount, method: String(b.method || "نقداً"), note: String(b.note || "").slice(0, 250), date: new Date().toISOString() };
  const payments = readJson("payments"); payments.push(payment); writeJson("payments", payments);
  res.status(201).json(payment);
});
app.delete("/api/payments/:id", requireAuth, (req, res) => {
  const payments = readJson("payments");
  if (!payments.some(p => p.id === req.params.id)) return res.status(404).json({ error: "العملية غير موجودة." });
  writeJson("payments", payments.filter(p => p.id !== req.params.id)); res.json({ ok: true });
});

app.get("/api/settings", requireAuth, (req, res) => res.json(readJson("settings")));
app.put("/api/settings", requireAuth, (req, res) => {
  const b = req.body || {};
  const settings = { schoolName: String(b.schoolName || "مدرستي").slice(0, 100), academicYear: String(b.academicYear || "").slice(0, 30), currency: String(b.currency || "جنيه").slice(0, 20), defaultFees: Math.max(0, Number(b.defaultFees || 0)) };
  writeJson("settings", settings); res.json(settings);
});

app.get("/api/backup", requireAuth, (req, res) => {
  const snapshot = { exportedAt: new Date().toISOString(), students: readJson("students"), payments: readJson("payments"), settings: readJson("settings") };
  res.setHeader("Content-Disposition", `attachment; filename="school-backup-${new Date().toISOString().slice(0,10)}.json"`);
  res.json(snapshot);
});
app.post("/api/restore", requireAuth, (req, res) => {
  const b = req.body || {};
  if (!Array.isArray(b.students) || !Array.isArray(b.payments) || typeof b.settings !== "object") return res.status(400).json({ error: "ملف النسخة الاحتياطية غير صالح." });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  fs.copyFileSync(files.students, path.join(BACKUPS, `students-before-restore-${stamp}.json`));
  fs.copyFileSync(files.payments, path.join(BACKUPS, `payments-before-restore-${stamp}.json`));
  writeJson("students", b.students); writeJson("payments", b.payments); writeJson("settings", b.settings);
  res.json({ ok: true });
});

app.use(express.static(path.join(ROOT, "public")));
app.get("*", (req, res) => res.sendFile(path.join(ROOT, "public", "index.html")));

const key = path.join(CERTS, "server.key"), cert = path.join(CERTS, "server.crt");
if (fs.existsSync(key) && fs.existsSync(cert)) {
  https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, app).listen(PORT, "0.0.0.0", () => console.log(`HTTPS server: https://0.0.0.0:${PORT}`));
} else {
  http.createServer(app).listen(PORT, "0.0.0.0", () => console.log(`HTTP server: http://0.0.0.0:${PORT}`));
  console.log("تنبيه: الكاميرا عبر الهاتف تحتاج HTTPS موثوقاً؛ راجع README.");
}
