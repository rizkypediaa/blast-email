const http = require('http');

// Step 1: Configure SMTP
function postJSON(path, data) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(data);
    const req = http.request({
      hostname: 'localhost',
      port: 3000,
      path,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
    }, (res) => {
      let chunks = '';
      res.on('data', c => chunks += c);
      res.on('end', () => {
        try { resolve(JSON.parse(chunks)); } catch(e) { resolve(chunks); }
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

async function main() {
  console.log('🔧 Configuring SMTP...');
  const configResult = await postJSON('/api/config', {
    provider: 'custom',
    host: 'mx9.mailspace.id',
    port: '465',
    secure: true,
    email: 'rizky@aniky.id',
    password: 'Rizky2003@'
  });
  console.log('SMTP Config:', JSON.stringify(configResult, null, 2));

  if (!configResult.success) {
    console.log('❌ SMTP connection failed. Aborting.');
    return;
  }

  console.log('\n📧 Sending test email to rizky14556@gmail.com...');
  const testResult = await postJSON('/api/send-test', {
    to: 'rizky14556@gmail.com',
    subject: 'Test Email Blaster ⚡',
    body: '<h2 style="color:#6366f1;">Hello dari Email Blaster! 🚀</h2><p>Ini adalah <b>test email</b> yang dikirim dari aplikasi <b>Email Blaster</b>.</p><p>Jika Anda menerima email ini, berarti konfigurasi SMTP berhasil! ✅</p><br><p style="color:#94a3b8;font-size:13px;">Sent at: ' + new Date().toLocaleString('id-ID') + '</p>',
    attachments: []
  });
  console.log('Send Test:', JSON.stringify(testResult, null, 2));
}

main().catch(console.error);
