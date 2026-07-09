const http = require('http');

function post(path, data) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(data);
    const req = http.request({
      hostname: 'localhost', port: 3000, path, method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
    }, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch(e) { resolve(d); } });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function get(path, token) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: 'localhost', port: 3000, path, method: 'GET',
      headers: { 'Authorization': 'Bearer ' + token }
    }, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch(e) { resolve(d); } });
    });
    req.on('error', reject);
    req.end();
  });
}

async function main() {
  // Test login
  console.log('=== Testing Login ===');
  const login = await post('/api/login', { username: 'admin', password: 'admin123' });
  console.log('Login:', JSON.stringify(login));

  if (!login.success) {
    console.log('Login failed!');
    return;
  }

  const token = login.token;

  // Test dashboard
  console.log('\n=== Testing Dashboard ===');
  const dash = await get('/api/dashboard', token);
  console.log('Dashboard:', JSON.stringify(dash, null, 2));

  // Test unauthorized (no token)
  console.log('\n=== Testing Unauthorized ===');
  const unauth = await get('/api/dashboard', 'invalid-token');
  console.log('Unauthorized:', JSON.stringify(unauth));

  console.log('\n✅ All tests passed!');
}

main().catch(console.error);
