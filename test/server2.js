// Testa servidor: canais, editar/excluir/responder.
const path = require('path');
const fs = require('fs');
const WebSocket = require('ws');
const { createServer } = require('../server');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const data = path.join(__dirname, 'rs-data2');
  fs.rmSync(data, { recursive: true, force: true });
  const s = createServer({ port: 7792, roomName: 'T', dataDir: data, log: () => {} });
  await s.listen();
  const mk = (n) => new Promise((r) => { const w = new WebSocket('ws://127.0.0.1:7792'); w.msgs = []; w.on('message', (d) => { const m = JSON.parse(d); w.msgs.push(m); if (m.t === 'welcome') { w.id = m.id; w.token = m.token; w.welcome = m; r(w); } }); w.on('open', () => w.send(JSON.stringify({ t: 'hello', name: n }))); });
  const a = await mk('Ana'), b = await mk('Beto');
  const J = (w, o) => w.send(JSON.stringify(o));
  const last = (w, t) => [...w.msgs].reverse().find((m) => m.t === t);
  console.log('canais', a.welcome.channels.map((c) => c.type + ':' + c.name));
  J(a, { t: 'ch-create', type: 'text', name: 'Memes Bons' }); J(a, { t: 'ch-create', type: 'voice', name: 'Jogando CS' });
  await sleep(200);
  let ch = last(b, 'channels').channels; console.log('após criar', ch.map((c) => c.type + ':' + c.name));
  const memes = ch.find((c) => c.name === 'memes-bons');
  J(a, { t: 'ch-rename', id: memes.id, name: 'memes' }); await sleep(100);
  console.log('renomeado', last(b, 'channels').channels.map((c) => c.name));
  J(a, { t: 'chat', channelId: memes.id, text: 'oi @Beto', mentions: ['Beto'] }); await sleep(150);
  const m1 = last(b, 'chat').msg;
  J(b, { t: 'chat', channelId: memes.id, text: 'fala', replyTo: m1.id }); await sleep(150);
  console.log('resposta', JSON.stringify(last(a, 'chat').msg.replyTo), 'mentions', m1.mentions);
  J(b, { t: 'edit', id: m1.id, text: 'hack' }); J(a, { t: 'edit', id: m1.id, text: 'oi editado' }); await sleep(150);
  console.log('edit', JSON.stringify(b.msgs.filter((m) => m.t === 'msg-edit').map((m) => m.text)));
  J(b, { t: 'delete', id: m1.id }); await sleep(100); console.log('delete por outro (não pode):', b.msgs.filter((m) => m.t === 'msg-delete').length);
  J(a, { t: 'delete', id: m1.id }); await sleep(100); console.log('delete pelo autor:', b.msgs.filter((m) => m.t === 'msg-delete').length);
  a.close(); b.close(); await s.close();
  fs.rmSync(data, { recursive: true, force: true });
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
