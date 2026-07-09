const express = require('express');
const nodemailer = require('nodemailer');
const multer = require('multer');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');

const app = express();
const PORT = process.env.PORT || 3000;

// --------------- Middleware ---------------
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// --------------- File Upload Config ---------------
const uploadDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const uniqueName = `${Date.now()}-${uuidv4().slice(0, 8)}-${file.originalname}`;
    cb(null, uniqueName);
  }
});
const upload = multer({ storage, limits: { fileSize: 25 * 1024 * 1024 } }); // 25MB per file

// --------------- Data Storage ---------------
const DATA_DIR = path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const TEMPLATES_FILE = path.join(DATA_DIR, 'templates.json');

let smtpConfig = null;
let transporter = null;
let templates = [];
let sendingStatus = [];
let scheduledEmails = [];
let activeBlast = null;

// --------------- Authentication ---------------
const AUTH_CONFIG = {
  username: process.env.AUTH_USERNAME || 'admin',
  password: process.env.AUTH_PASSWORD || 'admin123'
};
const activeSessions = new Map();

function authMiddleware(req, res, next) {
  // Skip auth for login endpoint
  if (req.path === '/login') return next();
  
  const token = req.headers.authorization?.replace('Bearer ', '');
  if (!token || !activeSessions.has(token)) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }
  // Refresh session activity
  activeSessions.get(token).lastActivity = Date.now();
  next();
}

// Apply auth middleware to all API routes
app.use('/api', authMiddleware);

// Load templates
function loadTemplates() {
  try {
    if (fs.existsSync(TEMPLATES_FILE)) {
      templates = JSON.parse(fs.readFileSync(TEMPLATES_FILE, 'utf8'));
    }
  } catch (e) { templates = []; }
}
function saveTemplates() {
  fs.writeFileSync(TEMPLATES_FILE, JSON.stringify(templates, null, 2));
}
loadTemplates();

// --------------- SMTP Presets ---------------
const SMTP_PRESETS = {
  gmail: { host: 'smtp.gmail.com', port: 587, secure: false },
  outlook: { host: 'smtp.office365.com', port: 587, secure: false },
  custom: {}
};

// --------------- Status Tracker ---------------
function addStatus(entry) {
  sendingStatus.unshift({ ...entry, timestamp: new Date().toISOString(), id: uuidv4() });
  if (sendingStatus.length > 500) sendingStatus = sendingStatus.slice(0, 500);
}

// --------------- Email HTML Wrapper ---------------
function wrapEmailTemplate(bodyHtml) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    body { margin:0; padding:0; font-family:'Segoe UI',Tahoma,Geneva,Verdana,sans-serif; background:#f4f4f7; }
    .email-wrapper { max-width:600px; margin:0 auto; background:#ffffff; border-radius:8px; overflow:hidden; box-shadow:0 2px 8px rgba(0,0,0,0.08); }
    .email-body { padding:32px 28px; color:#333333; line-height:1.7; font-size:15px; }
    .email-body img { max-width:100%; height:auto; }
    .email-body a { color:#6366f1; }
    .email-footer { padding:16px 28px; text-align:center; font-size:11px; color:#999999; border-top:1px solid #eeeeee; }
  </style>
</head>
<body>
  <div class="email-wrapper">
    <div class="email-body">${bodyHtml}</div>
    <div class="email-footer">Sent via Email Blaster</div>
  </div>
</body>
</html>`;
}

// =============== API ROUTES ===============

// --- Authentication ---
app.post('/api/login', (req, res) => {
  const { username, password } = req.body;
  
  if (username === AUTH_CONFIG.username && password === AUTH_CONFIG.password) {
    const token = uuidv4();
    activeSessions.set(token, {
      username,
      loginTime: Date.now(),
      lastActivity: Date.now()
    });
    res.json({ success: true, token, username, message: 'Login berhasil!' });
  } else {
    res.status(401).json({ success: false, message: 'Username atau password salah.' });
  }
});

app.post('/api/logout', (req, res) => {
  const token = req.headers.authorization?.replace('Bearer ', '');
  if (token) activeSessions.delete(token);
  res.json({ success: true, message: 'Logout berhasil.' });
});

app.get('/api/me', (req, res) => {
  const token = req.headers.authorization?.replace('Bearer ', '');
  const session = activeSessions.get(token);
  res.json({ username: session?.username || 'admin' });
});

// --- Dashboard Stats ---
app.get('/api/dashboard', (req, res) => {
  const totalSent = sendingStatus.length;
  const successCount = sendingStatus.filter(s => s.status === 'success').length;
  const failedCount = sendingStatus.filter(s => s.status === 'failed').length;
  const successRate = totalSent > 0 ? Math.round((successCount / totalSent) * 100) : 0;
  const activeSchedules = scheduledEmails.filter(s => s.status === 'scheduled').length;
  
  res.json({
    totalSent,
    successCount,
    failedCount,
    successRate,
    templateCount: templates.length,
    activeSchedules,
    smtpConnected: !!transporter,
    smtpEmail: smtpConfig?.email || null,
    smtpHost: smtpConfig?.host || null,
    smtpPort: smtpConfig?.port || null,
    blastActive: activeBlast?.status === 'running',
    recentActivity: sendingStatus.slice(0, 10)
  });
});

// --- SMTP Configuration ---
app.post('/api/config', (req, res) => {
  const { provider, host, port, secure, email, password } = req.body;

  let smtpOpts;
  if (provider === 'custom') {
    smtpOpts = { host, port: parseInt(port), secure: secure === true || secure === 'true' };
  } else if (SMTP_PRESETS[provider]) {
    smtpOpts = { ...SMTP_PRESETS[provider] };
  } else {
    return res.json({ success: false, message: 'Unknown provider' });
  }

  smtpOpts.auth = { user: email, pass: password };

  smtpConfig = { ...smtpOpts, provider, email };

  transporter = nodemailer.createTransport({
    host: smtpOpts.host,
    port: smtpOpts.port,
    secure: smtpOpts.secure,
    auth: smtpOpts.auth,
    tls: { rejectUnauthorized: false }
  });

  transporter.verify((error) => {
    if (error) {
      transporter = null;
      smtpConfig = null;
      res.json({ success: false, message: 'SMTP connection failed: ' + error.message });
    } else {
      res.json({ success: true, message: 'SMTP connected successfully!' });
    }
  });
});

app.get('/api/config', (req, res) => {
  if (!smtpConfig) return res.json({ configured: false });
  res.json({
    configured: true,
    provider: smtpConfig.provider,
    email: smtpConfig.email,
    host: smtpConfig.host,
    port: smtpConfig.port
  });
});

// --- File Upload ---
app.post('/api/upload', upload.array('files', 10), (req, res) => {
  if (!req.files || req.files.length === 0) {
    return res.json({ success: false, message: 'No files uploaded' });
  }
  const files = req.files.map(f => ({
    id: uuidv4(),
    originalName: f.originalname,
    filename: f.filename,
    path: f.path,
    size: f.size,
    mimetype: f.mimetype
  }));
  res.json({ success: true, files });
});

app.delete('/api/upload/:filename', (req, res) => {
  const filepath = path.join(uploadDir, req.params.filename);
  try {
    if (fs.existsSync(filepath)) fs.unlinkSync(filepath);
    res.json({ success: true });
  } catch (e) {
    res.json({ success: false, message: e.message });
  }
});

// --- Send Test Email ---
app.post('/api/send-test', async (req, res) => {
  if (!transporter) return res.status(400).json({ success: false, message: 'SMTP belum dikonfigurasi. Silakan setup SMTP terlebih dahulu.' });

  const { to, subject, body, attachments } = req.body;

  if (!to || !subject) {
    return res.status(400).json({ success: false, message: 'Recipient dan subject harus diisi.' });
  }

  try {
    const mailOpts = {
      from: `"Email Blaster" <${smtpConfig.email}>`,
      to,
      subject,
      html: wrapEmailTemplate(body || ''),
      attachments: (attachments || []).map(a => ({
        filename: a.originalName,
        path: a.path
      }))
    };

    const info = await transporter.sendMail(mailOpts);

    addStatus({
      type: 'test',
      to,
      subject,
      status: 'success',
      messageId: info.messageId
    });

    res.json({ success: true, message: `✅ Test email berhasil dikirim ke ${to}`, messageId: info.messageId });
  } catch (error) {
    addStatus({ type: 'test', to, subject, status: 'failed', error: error.message });
    res.json({ success: false, message: `❌ Gagal mengirim: ${error.message}` });
  }
});

// --- Send Blast ---
app.post('/api/send-blast', async (req, res) => {
  if (!transporter) return res.status(400).json({ success: false, message: 'SMTP belum dikonfigurasi.' });

  const { recipients, subject, body, attachments, batchSize, intervalMinutes } = req.body;

  const recipientList = recipients
    .split(/[,;\n]+/)
    .map(e => e.trim())
    .filter(e => e && e.includes('@'));

  if (recipientList.length === 0) {
    return res.json({ success: false, message: 'Tidak ada recipient valid.' });
  }

  if (activeBlast && activeBlast.status === 'running') {
    return res.json({ success: false, message: 'Blast sedang berjalan. Batalkan dulu sebelum memulai yang baru.' });
  }

  const blastId = uuidv4();
  const batch = Math.max(1, parseInt(batchSize) || 10);
  const interval = Math.max(1, parseInt(intervalMinutes) || 10);
  const totalBatches = Math.ceil(recipientList.length / batch);
  const estimatedMinutes = (totalBatches - 1) * interval;

  activeBlast = {
    id: blastId,
    total: recipientList.length,
    sent: 0,
    failed: 0,
    status: 'running',
    startTime: new Date().toISOString(),
    currentBatch: 0,
    totalBatches,
    batchSize: batch,
    intervalMinutes: interval
  };

  // Run blast in background
  processBlast(blastId, recipientList, subject, body, attachments, batch, interval);

  res.json({
    success: true,
    message: `🚀 Blast dimulai! ${recipientList.length} recipients, batch ${batch}, interval ${interval} menit.`,
    blastId,
    totalRecipients: recipientList.length,
    totalBatches,
    estimatedMinutes
  });
});

async function processBlast(blastId, recipients, subject, body, attachments, batchSize, intervalMinutes) {
  for (let i = 0; i < recipients.length; i += batchSize) {
    if (!activeBlast || activeBlast.status === 'cancelled') break;

    const batch = recipients.slice(i, i + batchSize);
    activeBlast.currentBatch = Math.floor(i / batchSize) + 1;

    for (const recipient of batch) {
      if (!activeBlast || activeBlast.status === 'cancelled') break;

      try {
        await transporter.sendMail({
          from: `"Email Blaster" <${smtpConfig.email}>`,
          to: recipient,
          subject,
          html: wrapEmailTemplate(body || ''),
          attachments: (attachments || []).map(a => ({
            filename: a.originalName,
            path: a.path
          }))
        });
        activeBlast.sent++;
        addStatus({ type: 'blast', to: recipient, subject, status: 'success', blastId });
      } catch (error) {
        activeBlast.failed++;
        addStatus({ type: 'blast', to: recipient, subject, status: 'failed', error: error.message, blastId });
      }
    }

    // Wait between batches (not after the last one)
    const hasMore = i + batchSize < recipients.length;
    if (hasMore && activeBlast && activeBlast.status === 'running') {
      activeBlast.nextBatchAt = new Date(Date.now() + intervalMinutes * 60 * 1000).toISOString();
      await new Promise(resolve => setTimeout(resolve, intervalMinutes * 60 * 1000));
    }
  }

  if (activeBlast) {
    activeBlast.status = activeBlast.status === 'cancelled' ? 'cancelled' : 'completed';
    activeBlast.endTime = new Date().toISOString();
    delete activeBlast.nextBatchAt;
  }
}

app.post('/api/cancel-blast', (req, res) => {
  if (activeBlast && activeBlast.status === 'running') {
    activeBlast.status = 'cancelled';
    res.json({ success: true, message: 'Blast dibatalkan.' });
  } else {
    res.json({ success: false, message: 'Tidak ada blast aktif.' });
  }
});

app.get('/api/blast-status', (req, res) => {
  res.json({ blast: activeBlast });
});

// --- Schedule Email ---
app.post('/api/schedule', (req, res) => {
  if (!transporter) return res.status(400).json({ success: false, message: 'SMTP belum dikonfigurasi.' });

  const { recipients, subject, body, attachments, scheduledTime, batchSize, intervalMinutes } = req.body;
  const scheduleDate = new Date(scheduledTime);
  const now = new Date();
  const delay = scheduleDate.getTime() - now.getTime();

  if (delay <= 0) {
    return res.json({ success: false, message: 'Waktu jadwal harus di masa depan.' });
  }

  const scheduleId = uuidv4();
  const recipientList = recipients
    .split(/[,;\n]+/)
    .map(e => e.trim())
    .filter(e => e && e.includes('@'));

  const timeout = setTimeout(() => {
    const entry = scheduledEmails.find(s => s.id === scheduleId);
    if (entry) entry.status = 'sending';
    processBlast(
      scheduleId, recipientList, subject, body, attachments,
      parseInt(batchSize) || 10,
      parseInt(intervalMinutes) || 10
    );
  }, delay);

  scheduledEmails.push({
    id: scheduleId,
    recipientCount: recipientList.length,
    subject,
    scheduledTime: scheduleDate.toISOString(),
    status: 'scheduled',
    timeout
  });

  res.json({
    success: true,
    message: `📅 Email dijadwalkan pada ${scheduleDate.toLocaleString('id-ID')}`,
    scheduleId
  });
});

app.get('/api/scheduled', (req, res) => {
  res.json(scheduledEmails.map(s => ({
    id: s.id,
    recipientCount: s.recipientCount,
    subject: s.subject,
    scheduledTime: s.scheduledTime,
    status: s.status
  })));
});

app.delete('/api/scheduled/:id', (req, res) => {
  const idx = scheduledEmails.findIndex(s => s.id === req.params.id);
  if (idx >= 0) {
    clearTimeout(scheduledEmails[idx].timeout);
    scheduledEmails.splice(idx, 1);
    res.json({ success: true, message: 'Jadwal dibatalkan.' });
  } else {
    res.json({ success: false, message: 'Jadwal tidak ditemukan.' });
  }
});

// --- Templates ---
app.get('/api/templates', (req, res) => {
  res.json(templates);
});

app.post('/api/templates', (req, res) => {
  const { name, subject, body } = req.body;
  if (!name) return res.json({ success: false, message: 'Nama template harus diisi.' });

  const template = {
    id: uuidv4(),
    name,
    subject: subject || '',
    body: body || '',
    createdAt: new Date().toISOString()
  };
  templates.push(template);
  saveTemplates();
  res.json({ success: true, template });
});

app.put('/api/templates/:id', (req, res) => {
  const tmpl = templates.find(t => t.id === req.params.id);
  if (!tmpl) return res.json({ success: false, message: 'Template tidak ditemukan.' });

  const { name, subject, body } = req.body;
  if (name) tmpl.name = name;
  if (subject !== undefined) tmpl.subject = subject;
  if (body !== undefined) tmpl.body = body;
  tmpl.updatedAt = new Date().toISOString();
  saveTemplates();
  res.json({ success: true, template: tmpl });
});

app.delete('/api/templates/:id', (req, res) => {
  const before = templates.length;
  templates = templates.filter(t => t.id !== req.params.id);
  if (templates.length < before) {
    saveTemplates();
    res.json({ success: true });
  } else {
    res.json({ success: false, message: 'Template tidak ditemukan.' });
  }
});

// --- Status Log ---
app.get('/api/status', (req, res) => {
  const limit = Math.min(parseInt(req.query.limit) || 50, 200);
  res.json(sendingStatus.slice(0, limit));
});

app.delete('/api/status', (req, res) => {
  sendingStatus = [];
  res.json({ success: true });
});

// =============== START SERVER ===============
app.listen(PORT, () => {
  console.log('');
  console.log('  ⚡ ═══════════════════════════════════════════');
  console.log(`  ⚡  Email Blaster running at http://localhost:${PORT}`);
  console.log('  ⚡ ═══════════════════════════════════════════');
  console.log('');
});
