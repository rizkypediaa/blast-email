// ==========================================
// EMAIL BLASTER — Client-Side Application
// ==========================================

const API = '';  // Same origin

// ==========================================
// AUTH TOKEN MANAGEMENT
// ==========================================
function getToken() {
  return localStorage.getItem('eb_token');
}

function authHeaders() {
  return {
    'Content-Type': 'application/json',
    'Authorization': 'Bearer ' + getToken()
  };
}

async function authFetch(url, options = {}) {
  if (!options.headers) options.headers = {};
  options.headers['Authorization'] = 'Bearer ' + getToken();
  if (!options.headers['Content-Type'] && !(options.body instanceof FormData)) {
    options.headers['Content-Type'] = 'application/json';
  }
  // Remove Content-Type for FormData (browser sets it with boundary)
  if (options.body instanceof FormData) {
    delete options.headers['Content-Type'];
  }

  const res = await fetch(url, options);

  if (res.status === 401) {
    localStorage.removeItem('eb_token');
    localStorage.removeItem('eb_user');
    window.location.href = '/login.html';
    throw new Error('Session expired');
  }

  return res;
}

// Check auth on page load
function checkAuth() {
  if (!getToken()) {
    window.location.href = '/login.html';
    return false;
  }
  return true;
}

if (!checkAuth()) {
  // Will redirect, stop execution
  throw new Error('Not authenticated');
}

// ==========================================
// QUILL EDITOR SETUP
// ==========================================
const quill = new Quill('#quill-editor', {
  modules: {
    toolbar: '#quill-toolbar'
  },
  placeholder: 'Tulis konten email di sini...',
  theme: 'snow'
});

// ==========================================
// STATE
// ==========================================
let uploadedFiles = [];
let selectedProvider = 'gmail';
let blastPollInterval = null;
let isSmtpConnected = false;
let currentTab = 'dashboard';

// ==========================================
// TOAST NOTIFICATION SYSTEM
// ==========================================
const TOAST_ICONS = {
  success: '✅',
  error: '❌',
  warning: '⚠️',
  info: 'ℹ️'
};

function showToast(type, title, message, duration = 5000) {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.innerHTML = `
    <span class="toast-icon">${TOAST_ICONS[type] || 'ℹ️'}</span>
    <div class="toast-content">
      <div class="toast-title">${title}</div>
      ${message ? `<div class="toast-message">${message}</div>` : ''}
    </div>
    <button class="toast-close" onclick="this.parentElement.classList.add('removing'); setTimeout(() => this.parentElement.remove(), 300)">&times;</button>
  `;
  container.appendChild(toast);

  if (duration > 0) {
    setTimeout(() => {
      if (toast.parentElement) {
        toast.classList.add('removing');
        setTimeout(() => toast.remove(), 300);
      }
    }, duration);
  }
}

// ==========================================
// NAVIGATION / TAB SWITCHING
// ==========================================
function switchTab(tab) {
  currentTab = tab;

  // Update nav buttons
  document.querySelectorAll('.nav-tab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });

  // Show/hide views
  document.querySelectorAll('.view').forEach(view => {
    view.classList.remove('active');
  });
  const targetView = document.getElementById(`view-${tab}`);
  if (targetView) targetView.classList.add('active');

  // Load dashboard data when switching to it
  if (tab === 'dashboard') {
    loadDashboard();
  }
}

// ==========================================
// DASHBOARD
// ==========================================
async function loadDashboard() {
  try {
    const res = await authFetch(`${API}/api/dashboard`);
    const data = await res.json();

    // Update stat cards
    document.getElementById('dash-total-sent').textContent = data.totalSent;
    document.getElementById('dash-success').textContent = data.successCount;
    document.getElementById('dash-failed').textContent = data.failedCount;
    document.getElementById('dash-scheduled').textContent = data.activeSchedules;
    document.getElementById('dash-rate').textContent = data.successRate + '%';
    document.getElementById('dash-templates-count').textContent = `${data.templateCount} templates saved`;

    // Update SMTP status
    const smtpConnEl = document.getElementById('dash-smtp-connected');
    const emailRow = document.getElementById('dash-smtp-email-row');
    const hostRow = document.getElementById('dash-smtp-host-row');

    if (data.smtpConnected) {
      smtpConnEl.innerHTML = '<span class="indicator-dot-sm connected"></span> Connected';
      emailRow.style.display = 'flex';
      hostRow.style.display = 'flex';
      document.getElementById('dash-smtp-email').textContent = data.smtpEmail;
      document.getElementById('dash-smtp-host').textContent = `${data.smtpHost}:${data.smtpPort}`;
      isSmtpConnected = true;
      updateSMTPIndicator(true, data.smtpEmail);
    } else {
      smtpConnEl.innerHTML = '<span class="indicator-dot-sm disconnected"></span> Disconnected';
      emailRow.style.display = 'none';
      hostRow.style.display = 'none';
    }

    // Update recent activity
    renderRecentActivity(data.recentActivity || []);
  } catch (err) {
    console.error('Dashboard load error:', err);
  }
}

function renderRecentActivity(entries) {
  const log = document.getElementById('dash-recent-activity');

  if (entries.length === 0) {
    log.innerHTML = `
      <div class="empty-state">
        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>
        <p>Belum ada aktivitas. Mulai compose email pertama Anda!</p>
      </div>
    `;
    return;
  }

  log.innerHTML = entries.map(entry => `
    <div class="status-entry ${entry.status}">
      <span class="status-icon">${entry.status === 'success' ? '✅' : '❌'}</span>
      <div class="status-content">
        <div class="status-to">${escapeHtml(entry.to)}</div>
        ${entry.error ? `<div class="status-error">${escapeHtml(entry.error)}</div>` : ''}
      </div>
      <span class="status-type-badge ${entry.type}">${entry.type}</span>
      <span class="status-time">${formatTime(entry.timestamp)}</span>
    </div>
  `).join('');
}

// ==========================================
// LOGOUT
// ==========================================
async function logout() {
  try {
    await authFetch(`${API}/api/logout`, { method: 'POST' });
  } catch (e) { /* ignore */ }
  localStorage.removeItem('eb_token');
  localStorage.removeItem('eb_user');
  window.location.href = '/login.html';
}

// ==========================================
// MODAL MANAGEMENT
// ==========================================
function openModal(id) {
  document.getElementById(id).classList.add('active');
}

function closeModal(id) {
  document.getElementById(id).classList.remove('active');
}

function closeModalOnOverlay(e) {
  if (e.target === e.currentTarget) {
    e.target.classList.remove('active');
  }
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active'));
  }
});

// ==========================================
// SMTP CONFIGURATION
// ==========================================
function selectProvider(provider) {
  selectedProvider = provider;
  document.querySelectorAll('.provider-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.provider === provider);
  });

  const customFields = document.getElementById('custom-smtp-fields');
  const passwordHint = document.getElementById('password-hint');

  if (provider === 'custom') {
    customFields.style.display = 'block';
    passwordHint.textContent = '';
  } else {
    customFields.style.display = 'none';
    passwordHint.textContent = provider === 'gmail' ? '(Gmail: gunakan App Password)' : '(Outlook: gunakan password biasa)';
  }

  const statusMsg = document.getElementById('smtp-status-msg');
  statusMsg.className = 'smtp-status-msg';
  statusMsg.style.display = 'none';
}

async function connectSMTP() {
  const email = document.getElementById('smtp-email').value.trim();
  const password = document.getElementById('smtp-password').value;
  const host = document.getElementById('smtp-host').value.trim();
  const port = document.getElementById('smtp-port').value;
  const secure = document.getElementById('smtp-secure').checked;

  if (!email || !password) {
    showToast('warning', 'Validasi', 'Email dan password harus diisi.');
    return;
  }

  const btn = document.getElementById('btn-connect-smtp');
  const statusMsg = document.getElementById('smtp-status-msg');
  btn.classList.add('loading');
  btn.disabled = true;

  try {
    const res = await authFetch(`${API}/api/config`, {
      method: 'POST',
      body: JSON.stringify({ provider: selectedProvider, host, port, secure, email, password })
    });

    const data = await res.json();

    if (data.success) {
      statusMsg.className = 'smtp-status-msg success';
      statusMsg.textContent = data.message;
      statusMsg.style.display = 'block';
      updateSMTPIndicator(true, email);
      isSmtpConnected = true;
      showToast('success', 'SMTP Connected', `Terhubung sebagai ${email}`);
      setTimeout(() => closeModal('smtp-modal'), 1500);
      if (currentTab === 'dashboard') loadDashboard();
    } else {
      statusMsg.className = 'smtp-status-msg error';
      statusMsg.textContent = data.message;
      statusMsg.style.display = 'block';
      showToast('error', 'Connection Failed', data.message);
    }
  } catch (err) {
    statusMsg.className = 'smtp-status-msg error';
    statusMsg.textContent = 'Network error: ' + err.message;
    statusMsg.style.display = 'block';
    showToast('error', 'Network Error', err.message);
  } finally {
    btn.classList.remove('loading');
    btn.disabled = false;
  }
}

function updateSMTPIndicator(connected, email) {
  const indicator = document.getElementById('smtp-indicator');
  const text = indicator.querySelector('.indicator-text');

  if (connected) {
    indicator.className = 'smtp-indicator connected';
    text.textContent = email || 'Connected';
  } else {
    indicator.className = 'smtp-indicator disconnected';
    text.textContent = 'Not Connected';
  }
}

function togglePassword() {
  const input = document.getElementById('smtp-password');
  const eyeOpen = document.getElementById('pw-eye-open');
  const eyeClosed = document.getElementById('pw-eye-closed');

  if (input.type === 'password') {
    input.type = 'text';
    eyeOpen.style.display = 'none';
    eyeClosed.style.display = 'block';
  } else {
    input.type = 'password';
    eyeOpen.style.display = 'block';
    eyeClosed.style.display = 'none';
  }
}

// ==========================================
// RECIPIENT COUNTER
// ==========================================
document.getElementById('recipients').addEventListener('input', (e) => {
  const count = e.target.value
    .split(/[,;\n]+/)
    .map(s => s.trim())
    .filter(s => s && s.includes('@')).length;
  document.getElementById('recipient-count').textContent = `${count} recipient(s)`;
});

// ==========================================
// FILE UPLOAD / DRAG & DROP
// ==========================================
const dropZone = document.getElementById('drop-zone');
const fileInput = document.getElementById('file-input');

dropZone.addEventListener('click', () => fileInput.click());

dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropZone.classList.add('drag-over');
});

dropZone.addEventListener('dragleave', () => {
  dropZone.classList.remove('drag-over');
});

dropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropZone.classList.remove('drag-over');
  handleFiles(e.dataTransfer.files);
});

fileInput.addEventListener('change', (e) => {
  handleFiles(e.target.files);
  fileInput.value = '';
});

async function handleFiles(files) {
  if (!files || files.length === 0) return;

  const formData = new FormData();
  for (const file of files) {
    formData.append('files', file);
  }

  try {
    const res = await authFetch(`${API}/api/upload`, {
      method: 'POST',
      body: formData
    });
    const data = await res.json();

    if (data.success) {
      uploadedFiles.push(...data.files);
      renderFileList();
      showToast('success', 'File Uploaded', `${data.files.length} file berhasil diupload.`);
    } else {
      showToast('error', 'Upload Failed', data.message);
    }
  } catch (err) {
    showToast('error', 'Upload Error', err.message);
  }
}

function renderFileList() {
  const list = document.getElementById('file-list');

  if (uploadedFiles.length === 0) {
    list.innerHTML = '';
    return;
  }

  list.innerHTML = uploadedFiles.map((f, i) => `
    <div class="file-item">
      <div class="file-item-info">
        <svg class="file-item-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
        <span class="file-item-name">${escapeHtml(f.originalName)}</span>
        <span class="file-item-size">${formatSize(f.size)}</span>
      </div>
      <button class="file-item-remove" onclick="removeFile(${i})" title="Remove">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
      </button>
    </div>
  `).join('');
}

async function removeFile(index) {
  const file = uploadedFiles[index];
  try {
    await authFetch(`${API}/api/upload/${file.filename}`, { method: 'DELETE' });
  } catch (e) { /* ignore */ }
  uploadedFiles.splice(index, 1);
  renderFileList();
}

// ==========================================
// SEND TEST EMAIL
// ==========================================
function sendTest() {
  if (!isSmtpConnected) {
    showToast('warning', 'SMTP Required', 'Konfigurasi SMTP terlebih dahulu.');
    openModal('smtp-modal');
    return;
  }

  if (!document.getElementById('subject').value.trim()) {
    showToast('warning', 'Validasi', 'Subject harus diisi.');
    return;
  }

  openModal('test-modal');
}

async function confirmSendTest() {
  const testEmail = document.getElementById('test-email').value.trim();
  if (!testEmail) {
    showToast('warning', 'Validasi', 'Masukkan email tujuan test.');
    return;
  }

  const btn = document.getElementById('btn-confirm-test');
  btn.classList.add('loading');
  btn.disabled = true;

  try {
    const res = await authFetch(`${API}/api/send-test`, {
      method: 'POST',
      body: JSON.stringify({
        to: testEmail,
        subject: document.getElementById('subject').value.trim(),
        body: quill.root.innerHTML,
        attachments: uploadedFiles
      })
    });

    const data = await res.json();

    if (data.success) {
      showToast('success', 'Test Email Sent', data.message);
      closeModal('test-modal');
    } else {
      showToast('error', 'Send Failed', data.message);
    }

    loadStatus();
  } catch (err) {
    showToast('error', 'Network Error', err.message);
  } finally {
    btn.classList.remove('loading');
    btn.disabled = false;
  }
}

// ==========================================
// SEND BLAST
// ==========================================
async function sendBlast() {
  if (!isSmtpConnected) {
    showToast('warning', 'SMTP Required', 'Konfigurasi SMTP terlebih dahulu.');
    openModal('smtp-modal');
    return;
  }

  const recipients = document.getElementById('recipients').value.trim();
  const subject = document.getElementById('subject').value.trim();

  if (!recipients) {
    showToast('warning', 'Validasi', 'Recipients harus diisi.');
    return;
  }
  if (!subject) {
    showToast('warning', 'Validasi', 'Subject harus diisi.');
    return;
  }

  const recipientCount = recipients
    .split(/[,;\n]+/)
    .map(s => s.trim())
    .filter(s => s && s.includes('@')).length;

  if (!confirm(`Kirim email blast ke ${recipientCount} recipient(s)?\n\nPastikan Anda sudah melakukan test terlebih dahulu.`)) {
    return;
  }

  try {
    const res = await authFetch(`${API}/api/send-blast`, {
      method: 'POST',
      body: JSON.stringify({
        recipients,
        subject,
        body: quill.root.innerHTML,
        attachments: uploadedFiles,
        batchSize: document.getElementById('batch-size').value,
        intervalMinutes: document.getElementById('interval-minutes').value
      })
    });

    const data = await res.json();

    if (data.success) {
      showToast('success', 'Blast Started', data.message, 8000);
      startBlastPolling();
    } else {
      showToast('error', 'Blast Failed', data.message);
    }
  } catch (err) {
    showToast('error', 'Network Error', err.message);
  }
}

// ==========================================
// BLAST PROGRESS POLLING
// ==========================================
function startBlastPolling() {
  if (blastPollInterval) clearInterval(blastPollInterval);
  document.getElementById('blast-progress-card').style.display = 'block';

  pollBlastStatus();
  blastPollInterval = setInterval(pollBlastStatus, 3000);
}

async function pollBlastStatus() {
  try {
    const res = await authFetch(`${API}/api/blast-status`);
    const data = await res.json();

    if (!data.blast) {
      stopBlastPolling();
      return;
    }

    const blast = data.blast;
    const total = blast.total || 1;
    const sent = blast.sent || 0;
    const failed = blast.failed || 0;
    const pct = Math.round(((sent + failed) / total) * 100);

    document.getElementById('blast-progress-bar').style.width = pct + '%';
    document.getElementById('blast-sent').textContent = sent;
    document.getElementById('blast-total').textContent = total;
    document.getElementById('blast-failed').textContent = failed;
    document.getElementById('blast-batch-info').textContent = `Batch ${blast.currentBatch || 0}/${blast.totalBatches || 0}`;

    const failedWrap = document.getElementById('blast-failed-wrap');
    failedWrap.style.display = failed > 0 ? 'inline' : 'none';

    const statusText = document.getElementById('blast-status-text');
    const cancelBtn = document.getElementById('btn-cancel-blast');

    if (blast.status === 'completed') {
      statusText.className = 'badge badge-completed';
      statusText.textContent = 'Completed';
      cancelBtn.style.display = 'none';
      stopBlastPolling();
      showToast('success', 'Blast Completed', `${sent} email berhasil dikirim, ${failed} gagal.`);
      loadStatus();
    } else if (blast.status === 'cancelled') {
      statusText.className = 'badge badge-cancelled';
      statusText.textContent = 'Cancelled';
      cancelBtn.style.display = 'none';
      stopBlastPolling();
      loadStatus();
    } else {
      statusText.className = 'badge badge-running';
      statusText.textContent = 'Running';
      cancelBtn.style.display = 'inline-flex';
    }

    loadStatus();
  } catch (err) {
    console.error('Blast poll error:', err);
  }
}

function stopBlastPolling() {
  if (blastPollInterval) {
    clearInterval(blastPollInterval);
    blastPollInterval = null;
  }
}

async function cancelBlast() {
  if (!confirm('Batalkan email blast yang sedang berjalan?')) return;

  try {
    const res = await authFetch(`${API}/api/cancel-blast`, { method: 'POST' });
    const data = await res.json();
    showToast(data.success ? 'warning' : 'error', data.success ? 'Blast Cancelled' : 'Error', data.message);
  } catch (err) {
    showToast('error', 'Error', err.message);
  }
}

// ==========================================
// SCHEDULE EMAIL
// ==========================================
async function scheduleEmail() {
  if (!isSmtpConnected) {
    showToast('warning', 'SMTP Required', 'Konfigurasi SMTP terlebih dahulu.');
    openModal('smtp-modal');
    return;
  }

  const recipients = document.getElementById('recipients').value.trim();
  const subject = document.getElementById('subject').value.trim();
  const scheduledTime = document.getElementById('schedule-time').value;

  if (!recipients) {
    showToast('warning', 'Validasi', 'Recipients harus diisi.');
    return;
  }
  if (!subject) {
    showToast('warning', 'Validasi', 'Subject harus diisi.');
    return;
  }
  if (!scheduledTime) {
    showToast('warning', 'Validasi', 'Pilih waktu jadwal terlebih dahulu.');
    return;
  }

  try {
    const res = await authFetch(`${API}/api/schedule`, {
      method: 'POST',
      body: JSON.stringify({
        recipients,
        subject,
        body: quill.root.innerHTML,
        attachments: uploadedFiles,
        scheduledTime,
        batchSize: document.getElementById('batch-size').value,
        intervalMinutes: document.getElementById('interval-minutes').value
      })
    });

    const data = await res.json();

    if (data.success) {
      showToast('success', 'Email Scheduled', data.message);
      loadScheduled();
    } else {
      showToast('error', 'Schedule Failed', data.message);
    }
  } catch (err) {
    showToast('error', 'Network Error', err.message);
  }
}

async function loadScheduled() {
  try {
    const res = await authFetch(`${API}/api/scheduled`);
    const data = await res.json();

    const card = document.getElementById('scheduled-card');
    const list = document.getElementById('scheduled-list');

    if (data.length === 0) {
      card.style.display = 'none';
      return;
    }

    card.style.display = 'block';
    list.innerHTML = data.map(s => `
      <div class="scheduled-item">
        <div class="scheduled-item-info">
          <div class="scheduled-item-subject">${escapeHtml(s.subject || 'No Subject')}</div>
          <div class="scheduled-item-meta">
            <span>📧 ${s.recipientCount} recipients</span>
            <span>📅 ${new Date(s.scheduledTime).toLocaleString('id-ID')}</span>
            <span class="badge badge-${s.status === 'scheduled' ? 'running' : 'completed'}">${s.status}</span>
          </div>
        </div>
        <button onclick="cancelSchedule('${s.id}')" title="Cancel">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>
    `).join('');
  } catch (err) {
    console.error('Failed to load scheduled:', err);
  }
}

async function cancelSchedule(id) {
  if (!confirm('Batalkan jadwal email ini?')) return;

  try {
    const res = await authFetch(`${API}/api/scheduled/${id}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      showToast('success', 'Schedule Cancelled', data.message || 'Jadwal dibatalkan.');
      loadScheduled();
    }
  } catch (err) {
    showToast('error', 'Error', err.message);
  }
}

// ==========================================
// TEMPLATES
// ==========================================
function saveTemplate() {
  const subject = document.getElementById('subject').value.trim();
  const body = quill.root.innerHTML;

  if (!subject && body === '<p><br></p>') {
    showToast('warning', 'Validasi', 'Isi subject atau body terlebih dahulu sebelum menyimpan template.');
    return;
  }

  openModal('template-modal');
}

async function confirmSaveTemplate() {
  const name = document.getElementById('template-name').value.trim();
  if (!name) {
    showToast('warning', 'Validasi', 'Nama template harus diisi.');
    return;
  }

  try {
    const res = await authFetch(`${API}/api/templates`, {
      method: 'POST',
      body: JSON.stringify({
        name,
        subject: document.getElementById('subject').value.trim(),
        body: quill.root.innerHTML
      })
    });

    const data = await res.json();

    if (data.success) {
      showToast('success', 'Template Saved', `Template "${name}" berhasil disimpan.`);
      closeModal('template-modal');
      document.getElementById('template-name').value = '';
      loadTemplates();
    } else {
      showToast('error', 'Save Failed', data.message);
    }
  } catch (err) {
    showToast('error', 'Error', err.message);
  }
}

function loadTemplate(tmpl) {
  // Switch to compose tab first
  switchTab('compose');
  document.getElementById('subject').value = tmpl.subject || '';
  quill.root.innerHTML = tmpl.body || '';
  showToast('info', 'Template Loaded', `Template "${tmpl.name}" berhasil dimuat.`);
}

async function deleteTemplate(id, name) {
  if (!confirm(`Hapus template "${name}"?`)) return;

  try {
    await authFetch(`${API}/api/templates/${id}`, { method: 'DELETE' });
    showToast('success', 'Deleted', `Template "${name}" dihapus.`);
    loadTemplates();
  } catch (err) {
    showToast('error', 'Error', err.message);
  }
}

async function loadTemplates() {
  try {
    const res = await authFetch(`${API}/api/templates`);
    const data = await res.json();
    const list = document.getElementById('templates-list');

    if (data.length === 0) {
      list.innerHTML = `
        <div class="empty-state">
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
          <p>Belum ada template tersimpan</p>
        </div>
      `;
      return;
    }

    list.innerHTML = data.map(t => `
      <div class="template-item">
        <div class="template-item-info" onclick='loadTemplate(${JSON.stringify(t).replace(/'/g, "\\'")})'>
          <div class="template-item-name">${escapeHtml(t.name)}</div>
          <div class="template-item-subject">${escapeHtml(t.subject || 'No Subject')}</div>
        </div>
        <div class="template-item-actions">
          <button class="btn-use" onclick='loadTemplate(${JSON.stringify(t).replace(/'/g, "\\'")})' title="Use template">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11"/></svg>
          </button>
          <button class="btn-del" onclick="deleteTemplate('${t.id}', '${escapeHtml(t.name)}')" title="Delete template">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg>
          </button>
        </div>
      </div>
    `).join('');
  } catch (err) {
    console.error('Failed to load templates:', err);
  }
}

// ==========================================
// STATUS LOG
// ==========================================
async function loadStatus() {
  try {
    const res = await authFetch(`${API}/api/status?limit=50`);
    const data = await res.json();
    const log = document.getElementById('status-log');

    if (data.length === 0) {
      log.innerHTML = `
        <div class="empty-state">
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>
          <p>Belum ada aktivitas pengiriman</p>
        </div>
      `;
      return;
    }

    log.innerHTML = data.map(entry => `
      <div class="status-entry ${entry.status}">
        <span class="status-icon">${entry.status === 'success' ? '✅' : '❌'}</span>
        <div class="status-content">
          <div class="status-to">${escapeHtml(entry.to)}</div>
          ${entry.error ? `<div class="status-error">${escapeHtml(entry.error)}</div>` : ''}
        </div>
        <span class="status-type-badge ${entry.type}">${entry.type}</span>
        <span class="status-time">${formatTime(entry.timestamp)}</span>
      </div>
    `).join('');
  } catch (err) {
    console.error('Failed to load status:', err);
  }
}

async function clearStatus() {
  if (!confirm('Hapus semua log status?')) return;
  try {
    await authFetch(`${API}/api/status`, { method: 'DELETE' });
    loadStatus();
    showToast('info', 'Cleared', 'Status log dibersihkan.');
  } catch (err) {
    showToast('error', 'Error', err.message);
  }
}

// ==========================================
// UTILITY FUNCTIONS
// ==========================================
function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text || '';
  return div.innerHTML;
}

function formatSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

function formatTime(ts) {
  const d = new Date(ts);
  return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

// ==========================================
// INITIALIZATION
// ==========================================
async function init() {
  // Display username
  const user = localStorage.getItem('eb_user') || 'admin';
  document.getElementById('user-display').textContent = `👤 ${user}`;

  // Load dashboard on start
  await loadDashboard();

  // Load compose view data
  loadTemplates();
  loadStatus();
  loadScheduled();

  // Check for active blast
  try {
    const res = await authFetch(`${API}/api/blast-status`);
    const data = await res.json();
    if (data.blast && data.blast.status === 'running') {
      startBlastPolling();
    }
  } catch (e) { /* ignore */ }
}

init();
