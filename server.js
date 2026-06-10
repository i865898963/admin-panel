const express = require('express');
const jwt = require('jsonwebtoken');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = 3000;
const SECRET = 'admin-panel-secret-key-2026';
const DATA_DIR = path.join(__dirname, 'data');

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

function readData(file) {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf-8'));
}

function writeData(file, data) {
  fs.writeFileSync(path.join(DATA_DIR, file), JSON.stringify(data, null, 2), 'utf-8');
}

function ensureSettings() {
  const p = path.join(DATA_DIR, 'settings.json');
  if (!fs.existsSync(p)) fs.writeFileSync(p, JSON.stringify({ amountPerCheckin: 0 }, null, 2), 'utf-8');
}

app.post('/api/login', (req, res) => {
  const { username, password } = req.body;
  const users = readData('users.json');
  const user = users.find(u => u.username === username && u.password === password);
  if (user) {
    const token = jwt.sign({ username }, SECRET, { expiresIn: '8h' });
    return res.json({ code: 0, token, msg: '登录成功' });
  }
  res.json({ code: 1, msg: '用户名或密码错误' });
});

function auth(req, res, next) {
  const token = req.headers.authorization?.replace('Bearer ', '');
  try {
    jwt.verify(token, SECRET);
    next();
  } catch {
    res.status(401).json({ code: 401, msg: '请重新登录' });
  }
}

function nextId(data) {
  return data.length > 0 ? Math.max(...data.map(d => d.id)) + 1 : 1;
}

app.get('/api/settings', auth, (req, res) => {
  ensureSettings();
  res.json({ code: 0, data: readData('settings.json') });
});

app.put('/api/settings', auth, (req, res) => {
  ensureSettings();
  const { amountPerCheckin } = req.body;
  if (amountPerCheckin == null || isNaN(amountPerCheckin) || amountPerCheckin < 0) {
    return res.json({ code: 1, msg: '请输入有效金额' });
  }
  writeData('settings.json', { amountPerCheckin: Number(amountPerCheckin) });
  res.json({ code: 0, msg: '保存成功' });
});

// 签到记录列表 — 增加 settled 筛选
app.get('/api/checkins', auth, (req, res) => {
  let data = readData('checkins.json');
  const { page = 1, pageSize = 10, keyword, date, settled } = req.query;

  if (keyword) data = data.filter(d => d.name.includes(keyword) || d.room.includes(keyword));
  if (date) data = data.filter(d => d.time.startsWith(date));
  if (settled !== '' && settled != null) data = data.filter(d => d.settled === (settled === '1'));

  const total = data.length;
  const start = (page - 1) * pageSize;
  const list = data.slice(start, start + Number(pageSize));

  res.json({ code: 0, data: { list, total, page: Number(page), pageSize: Number(pageSize) } });
});

// 添加签到记录
app.post('/api/checkins', auth, (req, res) => {
  const data = readData('checkins.json');
  const { name, room, time, settled } = req.body;
  if (!name || !room || !time) {
    return res.json({ code: 1, msg: '请填写完整信息' });
  }
  ensureSettings();
  const { amountPerCheckin } = readData('settings.json');
  const record = { id: nextId(data), name, room, time, settled: settled !== false, amount: amountPerCheckin };
  data.push(record);
  writeData('checkins.json', data);
  res.json({ code: 0, data: record, msg: '添加成功' });
});

// 修改签到记录
app.put('/api/checkins/:id', auth, (req, res) => {
  const data = readData('checkins.json');
  const id = Number(req.params.id);
  const idx = data.findIndex(d => d.id === id);
  if (idx === -1) return res.json({ code: 1, msg: '记录不存在' });
  const { name, room, time, settled } = req.body;
  if (!name || !room || !time) {
    return res.json({ code: 1, msg: '请填写完整信息' });
  }
  data[idx] = { ...data[idx], name, room, time, settled: settled !== false };
  writeData('checkins.json', data);
  res.json({ code: 0, msg: '修改成功' });
});

// 删除签到记录
app.delete('/api/checkins/:id', auth, (req, res) => {
  const data = readData('checkins.json');
  const id = Number(req.params.id);
  const idx = data.findIndex(d => d.id === id);
  if (idx === -1) return res.json({ code: 1, msg: '记录不存在' });
  data.splice(idx, 1);
  writeData('checkins.json', data);
  res.json({ code: 0, msg: '删除成功' });
});

// 切换结款状态
app.patch('/api/checkins/:id/toggle-settled', auth, (req, res) => {
  const data = readData('checkins.json');
  const id = Number(req.params.id);
  const idx = data.findIndex(d => d.id === id);
  if (idx === -1) return res.json({ code: 1, msg: '记录不存在' });
  data[idx].settled = !data[idx].settled;
  writeData('checkins.json', data);
  res.json({ code: 0, data: data[idx], msg: '已更新' });
});

// 数据统计
app.get('/api/statistics', auth, (req, res) => {
  const data = readData('checkins.json');
  ensureSettings();
  const { amountPerCheckin } = readData('settings.json');

  const now = new Date();
  const month = req.query.month || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const [year, mon] = month.split('-').map(Number);
  const daysInMonth = new Date(year, mon, 0).getDate();

  const monthPrefix = `${year}-${String(mon).padStart(2, '0')}`;
  const monthData = data.filter(r => r.time.startsWith(monthPrefix));

  const settleFilter = req.query.settled;
  const filteredData = settleFilter !== '' && settleFilter != null
    ? data.filter(d => d.settled === (settleFilter === '1'))
    : data;

  const allDays = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${monthPrefix}-${String(d).padStart(2, '0')}`;
    const dayRecords = monthData.filter(r => r.time.startsWith(dateStr));
    const count = dayRecords.length;
    const names = dayRecords.map(r => r.name).join('、');
    const settled = dayRecords.filter(r => r.settled);
    const unsettled = dayRecords.filter(r => !r.settled);
    // 金额按每条记录存储的amount累加
    const totalMoney = dayRecords.reduce((s, r) => s + (r.amount || 0), 0);
    const settledMoney = settled.reduce((s, r) => s + (r.amount || 0), 0);
    const unsettledMoney = unsettled.reduce((s, r) => s + (r.amount || 0), 0);
    allDays.push({ date: dateStr, count, names, money: totalMoney, settledCount: settled.length, settledMoney, unsettledCount: unsettled.length, unsettledMoney });
  }

  const roomMap = {};
  filteredData.forEach(d => {
    if (!roomMap[d.room]) roomMap[d.room] = { total: 0, money: 0 };
    roomMap[d.room].total++;
    roomMap[d.room].money += d.amount || 0;
  });
  const byRoom = Object.entries(roomMap).map(([name, v]) => ({
    name, total: v.total, money: v.money
  }));

  const monthTotal = allDays.reduce((s, d) => s + d.count, 0);
  const monthMoney = allDays.reduce((s, d) => s + d.money, 0);
  const allTotal = filteredData.length;
  const allTotalMoney = filteredData.reduce((s, r) => s + (r.amount || 0), 0);

  const allSettled = data.filter(d => d.settled);
  const allUnsettled = data.filter(d => !d.settled);
  const settledCount = allSettled.length;
  const unsettledCount = allUnsettled.length;
  const settledMoney = allSettled.reduce((s, r) => s + (r.amount || 0), 0);
  const unsettledMoney = allUnsettled.reduce((s, r) => s + (r.amount || 0), 0);

  res.json({
    code: 0,
    data: {
      amountPerCheckin,
      month,
      daysInMonth,
      overview: { totalPeople: allTotal, totalMoney: allTotalMoney, monthTotal, monthMoney,
        settledCount, settledMoney, unsettledCount, unsettledMoney },
      byRoom,
      byDate: allDays
    }
  });
});

app.listen(PORT, () => {
  console.log(`后台管理系统运行在 http://localhost:${PORT}`);
});
