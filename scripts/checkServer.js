const http = require('http');
const req = http.request({ hostname: 'localhost', port: 3001, path: '/', method: 'GET' }, res => {
  console.log('STATUS', res.statusCode);
  let body = '';
  res.setEncoding('utf8');
  res.on('data', d => body += d);
  res.on('end', () => console.log('BODY LENGTH', body.length));
});
req.on('error', e => { console.error('ERR', e); process.exit(1); });
req.end();
