const express = require('express');
const app = express();
const http = require('http').createServer(app);
const io = require('socket.io')(http, { maxHttpBufferSize: 64 * 1024 });

app.get('/', (req, res) => res.sendFile(__dirname + '/index.html'));
['manifest.json', 'icon.png', 'privacy.html'].forEach(f => app.get('/' + f, (req, res) => res.sendFile(__dirname + '/' + f)));

let waiting = [];
const reports = new Map(); // ip -> set of reporter ips
// Render serves through Cloudflare, which sets cf-connecting-ip itself
const ipOf = s => s.handshake.headers['cf-connecting-ip'] || s.handshake.address;

function leave(s) {
  waiting = waiting.filter(w => w !== s);
  const p = s.partner;
  if (p) {
    s.partner = p.partner = null;
    s.last = p;
    p.last = s;
    p.emit('left');
  }
}

io.on('connection', s => {
  if ((reports.get(ipOf(s))?.size || 0) >= 3) {
    s.emit('banned');
    return s.disconnect();
  }
  let count = 0, since = Date.now();
  s.use((packet, next) => {
    if (Date.now() - since > 10000) { count = 0; since = Date.now(); }
    if (++count > 200) return s.disconnect(true);
    next();
  });
  s.on('find', (d) => {
    leave(s);
    s.me = d?.me;
    s.want = d?.want;
    s.keys = (Array.isArray(d?.keys) ? d.keys : []).filter(k => typeof k === 'string').slice(0, 2).map(k => k.slice(0, 10));
    const fits = w => w.me === s.want && w.want === s.me && w !== s.last;
    let i = waiting.findIndex(w => fits(w) && w.keys.some(k => s.keys.includes(k)));
    if (i < 0) i = waiting.findIndex(fits);
    if (i >= 0) {
      const p = waiting.splice(i, 1)[0];
      s.partner = p;
      p.partner = s;
      p.emit('matched', false);
      s.emit('matched', true);
    } else waiting.push(s);
  });
  s.on('signal', d => {
    if (d && typeof d === 'object') s.partner?.emit('signal', d);
  });
  s.on('report', () => {
    if (!s.partner) return;
    const ip = ipOf(s.partner);
    if (!reports.has(ip)) reports.set(ip, new Set());
    reports.get(ip).add(ipOf(s));
    leave(s);
    if (reports.get(ip).size >= 3) {
      for (const other of io.sockets.sockets.values()) {
        if (ipOf(other) === ip) {
          other.emit('banned');
          other.disconnect(true);
        }
      }
    }
  });
  s.on('stop', () => leave(s));
  s.on('disconnect', () => leave(s));
});

http.listen(process.env.PORT || 3000);
