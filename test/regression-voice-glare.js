// 3.0.1: duas pessoas entram na call no mesmo instante. Nenhuma vê a outra na lista ao entrar, então ninguém criava a
// ligação de voz (o sinal da outra é descartado e o "user-update" só tocava o som). Agora quem já está na call
// cria a ligação se a oferta não chegar em 1,5 s.
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const WebSocket = require('ws');
const { createServer } = require('../server');
const { declaration } = require('./helpers/characterization-client');
const source = fs.readFileSync(require.resolve('../app/client.js'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  // 1) Com o servidor real: dois estados de voz simultâneos. Cada lado só fica sabendo do outro por "user-update".
  const data = path.join(__dirname, 'rs-data-glare');
  fs.rmSync(data, { recursive: true, force: true });
  const s = createServer({ port: 9591, roomName: 'T', dataDir: data, log: () => {} });
  await s.listen();
  const mk = (n) => new Promise((r) => { const w = new WebSocket('ws://127.0.0.1:9591'); w.msgs = []; w.on('message', (d) => { const m = JSON.parse(d); w.msgs.push(m); if (m.t === 'welcome') { w.welcome = m; r(w); } }); w.on('open', () => w.send(JSON.stringify({ t: 'hello', name: n }))); });
  const a = await mk('A'), b = await mk('B');
  const vc = a.welcome.channels.find((c) => c.type === 'voice').id;
  a.send(JSON.stringify({ t: 'state', voiceChannel: vc })); b.send(JSON.stringify({ t: 'state', voiceChannel: vc }));
  await sleep(300);
  const sawOther = (w, id) => w.msgs.some((m) => m.t === 'user-update' && m.user.id === id && m.user.voiceChannel === vc);
  assert.ok(sawOther(a, b.welcome.id) && sawOther(b, a.welcome.id), 'cada lado só fica sabendo da entrada do outro por user-update');
  a.close(); b.close(); await s.close?.(); fs.rmSync(data, { recursive: true, force: true });

  // 2) O cliente: o user-update de quem entrou na minha call agenda a criação da ligação.
  assert.match(source, /if \(!wasHere && isHere\) ensureVoicePeerSoon\(m\.user\.id\);/, 'user-update chama ensureVoicePeerSoon');
  const run = async (mutate) => {
    const timers = []; const made = [];
    const V = { joined: true, channel: 'v1', peers: new Map() };
    const S = { users: new Map([['x', { id: 'x', voiceChannel: 'v1' }]]) };
    const ctx = vm.createContext({ V, S, getPeer: (id) => { made.push(id); V.peers.set(id, {}); }, setTimeout: (fn, ms) => timers.push({ fn, ms }) });
    vm.runInContext(declaration(source, 'ensureVoicePeerSoon'), ctx);
    ctx.ensureVoicePeerSoon('x');
    assert.equal(timers.length, 1); assert.ok(timers[0].ms >= 1000 && timers[0].ms <= 2000);
    assert.equal(made.length, 0, 'não cria na hora: quem chegou manda a oferta primeiro');
    mutate && mutate(V, S); timers[0].fn(); return made;
  };
  assert.deepEqual(await run(), ['x'], 'sem oferta em 1,5 s, cria a ligação');
  assert.deepEqual(await run((V) => V.peers.set('x', {})), [], 'se a oferta chegou, não duplica');
  assert.deepEqual(await run((V, S) => S.users.get('x').voiceChannel = null), [], 'saiu da call: não cria');
  assert.deepEqual(await run((V) => V.joined = false), [], 'eu saí da call: não cria');
  console.log('regression-voice-glare ok');
})().catch((e) => { console.error(e); process.exit(1); });
