const http = require('http');
const data = JSON.stringify({url:'https://example.com', maxDepth:0});
const ports = [3000, 3001]
function tryPort(i){
	if(i>=ports.length){
		console.error('All ports failed')
		process.exit(1)
	}
	const port = ports[i]
	const options = { hostname:'localhost', port, path:'/api/capture', method:'POST', headers:{ 'Content-Type':'application/json','Content-Length':Buffer.byteLength(data) } };
	const req = http.request(options, res => { console.log('STATUS', res.statusCode); let body=''; res.setEncoding('utf8'); res.on('data', d=>body+=d); res.on('end', ()=>{ console.log('BODY', body); }); });
	req.on('error', e => { console.error('REQERR on port', port, e.message || e); try{ console.error('REQERR full:', JSON.stringify(e, Object.getOwnPropertyNames(e))); }catch(_){ } tryPort(i+1) });
	req.write(data); req.end();
}

tryPort(0)
