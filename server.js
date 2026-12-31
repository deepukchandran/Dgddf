const express = require('express');
const app = express();
const http = require('http').createServer(app);
const io = require('socket.io')(http);

app.get('/', (req, res) => res.sendFile(__dirname + '/index.html'));
['manifest.json', 'icon.png'].forEach(f => app.get('/' + f, (req, res) => res.sendFile(__dirname + '/' + f)));

let waiting = null;
const reports = new Map(); // ip -> set of reporter ips
const ipOf = s => (s.handshake.headers['x-forwarded-for'] || s.handshake.address).split(',')[0].trim();

function leave(s) {
  if (waiting === s) waiting = null;
  const p = s.partner;
  if (p) {
    s.partner = p.partner = null;
    p.emit('left');
  }
}

io.on('connection', s => {
  if ((reports.get(ipOf(s))?.size || 0) >= 3) {
    s.emit('banned');
    return s.disconnect();
  }
  s.on('find', () => {
    leave(s);
    if (waiting && waiting.connected) {
      const p = waiting;
      waiting = null;
      s.partner = p;
      p.partner = s;
      p.emit('matched', false);
      s.emit('matched', true);
    } else waiting = s;
  });
  s.on('signal', d => s.partner?.emit('signal', d));
  s.on('report', () => {
    if (!s.partner) return;
    const ip = ipOf(s.partner);
    if (!reports.has(ip)) reports.set(ip, new Set());
    reports.get(ip).add(ipOf(s));
    leave(s);
  });
  s.on('stop', () => leave(s));
  s.on('disconnect', () => leave(s));
});

http.listen(process.env.PORT || 3000);
