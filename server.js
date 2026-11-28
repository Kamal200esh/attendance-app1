const express = require('express');
const { DatabaseSync } = require('node:sqlite');   // built into Node.js 22.13+ / 24
const path = require('path');

// The whole database is this single file, created automatically on first start
const db = new DatabaseSync(path.join(__dirname, 'attendance.db'));
db.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS employees (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    emp_code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    department TEXT,
    descriptor TEXT NOT NULL,
    photo TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS attendance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    emp_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    att_date TEXT NOT NULL,
    check_in TEXT,
    check_out TEXT,
    UNIQUE (emp_id, att_date)
  );
`);

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const wrap = fn => (req, res) => {
  try { fn(req, res); }
  catch (e) {
    if (/UNIQUE constraint failed: employees/.test(e.message)) return res.status(409).json({ message: 'Employee ID already exists' });
    console.error(e); res.status(500).json({ message: 'Database error' });
  }
};

app.get('/api/employees', wrap((req, res) => {
  res.json(db.prepare('SELECT id, emp_code, name, department, descriptor, photo FROM employees ORDER BY name').all());
}));

app.post('/api/employees', wrap((req, res) => {
  const { code, name, dept, descriptor, photo } = req.body;
  if (!code || !name || !Array.isArray(descriptor)) return res.status(400).json({ message: 'Missing fields' });
  db.prepare('INSERT INTO employees (emp_code, name, department, descriptor, photo) VALUES (?,?,?,?,?)')
    .run(code, name, dept || null, JSON.stringify(descriptor), photo || null);
  res.json({ ok: true });
}));

app.delete('/api/employees/:id', wrap((req, res) => {
  db.prepare('DELETE FROM employees WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
}));

// Check in / check out (uses the server clock so times can't be faked)
app.post('/api/attendance', wrap((req, res) => {
  const { empId, type } = req.body;
  const emp = db.prepare('SELECT name FROM employees WHERE id = ?').get(empId);
  if (!emp) return res.status(404).json({ ok: false, message: 'Employee not found' });
  const rec = db.prepare("SELECT id, check_in FROM attendance WHERE emp_id = ? AND att_date = date('now','localtime')").get(empId);
  const { t } = db.prepare("SELECT time('now','localtime') AS t").get();

  if (type === 'in') {
    if (rec) return res.json({ ok: false, message: `${emp.name} already checked in at ${rec.check_in}` });
    db.prepare("INSERT INTO attendance (emp_id, att_date, check_in) VALUES (?, date('now','localtime'), ?)").run(empId, t);
    return res.json({ ok: true, message: `Welcome, ${emp.name}. Checked in at ${t}` });
  }
  if (!rec) return res.json({ ok: false, message: `${emp.name} has not checked in today` });
  db.prepare('UPDATE attendance SET check_out = ? WHERE id = ?').run(t, rec.id);
  res.json({ ok: true, message: `Goodbye, ${emp.name}. Checked out at ${t}` });
}));

// Records with optional filters: ?from=YYYY-MM-DD&to=YYYY-MM-DD&q=text
app.get('/api/attendance', wrap((req, res) => {
  const { from, to, q } = req.query;
  let sql = `SELECT a.att_date AS date, e.emp_code AS code, e.name, e.department AS dept, e.photo, a.check_in, a.check_out
             FROM attendance a JOIN employees e ON e.id = a.emp_id WHERE 1=1`;
  const p = [];
  if (from) { sql += ' AND a.att_date >= ?'; p.push(from); }
  if (to) { sql += ' AND a.att_date <= ?'; p.push(to); }
  if (q) { sql += ' AND (e.name LIKE ? OR e.emp_code LIKE ?)'; p.push(`%${q}%`, `%${q}%`); }
  sql += ' ORDER BY a.att_date DESC, a.check_in DESC';
  res.json(db.prepare(sql).all(...p));
}));

app.listen(3000, () => console.log('Attendance app running at http://localhost:3000'));
