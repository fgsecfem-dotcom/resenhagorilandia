// Câmera na call: quem recebe, quando pede, o que acontece ao sair e a convivência com versões antigas.
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), WebSocket = require('ws');
const { test } = require('node:test');
const { createServer } = require('../server');
const load = import('data:text/javascript;base64,' + fs.readFileSync(require.resolve('../app/camera.js')).toString('base64'));

function peer(connectionState = 'connected') {
  const p = { streams: new Map(), pc: { connectionState, senders: [], addTrack(track) { const s = { track }; this.senders.push(s); return s; }, removeTrack(s) { this.senders = this.senders.filter((x) => x !== s); } } };
  return p;
}
async function fixture({ features = ['camera'], getUserMedia } = {}) {
  const { createCamera } = await load, sent = [], signals = [], toasts = [], tuned = []; let n = 0, hidden = false;
  const track = () => ({ kind: 'video', readyState: 'live', muted: false, stop() { this.readyState = 'ended'; } });
  const stream = () => { const t = track(); return { id: 'cam-' + ++n, getTracks: () => [t], getVideoTracks: () => [t] }; };
  const V = { joined: true, channel: 'lobby', peers: new Map(), windowVisible: true, camera: null, screen: null };
  const S = { myId: 'eu', users: new Map(), features };
  const camera = createCamera({ V, S, settings: {}, sig: (to, data) => signals.push({ to, ...data }), send: (m) => sent.push(m), render: () => camera.sync(), toast: (m) => toasts.push(m),
    tuneSender: (s, e) => tuned.push(e), preferH264() {}, media: { getUserMedia: getUserMedia || (async () => stream()) }, isHidden: () => hidden });
  return { camera, V, S, sent, signals, toasts, tuned, stream, hide: (x) => { hidden = x; } };
}

test('o vídeo só vai para quem pede e para quando a pessoa esconde a janela', async () => {
  const f = await fixture(), bia = peer(), antigo = peer(); f.V.peers.set('bia', bia).set('antigo', antigo);
  await f.camera.start();
  assert.deepEqual(f.sent, [{ t: 'state', cameraStreamId: 'cam-1' }]);
  assert.equal(bia.pc.senders.length + antigo.pc.senders.length, 0, 'ligar a câmera não envia nada sozinho');
  assert.equal(f.camera.onSignal(bia, { camera: true, streamId: 'cam-1' }), true);
  assert.equal(bia.pc.senders.length, 1); assert.equal(f.tuned.at(-1).active, true);
  f.camera.onSignal(bia, { camera: false, streamId: 'cam-1' });
  assert.equal(f.tuned.at(-1).active, false, 'suspende sem refazer a conexão'); assert.equal(bia.pc.senders.length, 1);
  assert.equal(antigo.pc.senders.length, 0, 'versão antiga não pede e não recebe');
  assert.equal(f.camera.onSignal(bia, { camera: true, streamId: 'outra' }), true); assert.equal(bia.pc.senders.length, 1);
  assert.equal(f.camera.onSignal(bia, { watch: true }), false, 'pedido de live segue o caminho dele');
  f.camera.stop();
  assert.equal(bia.pc.senders.length, 0); assert.equal(f.V.camera, null); assert.deepEqual(f.sent.at(-1), { t: 'state', cameraStreamId: null });
});

test('espera a voz conectar antes de pedir a câmera, e pede uma vez só', async () => {
  const f = await fixture(), bia = peer('new'); f.V.peers.set('bia', bia); f.S.users.set('bia', { id: 'bia', voiceChannel: 'lobby', cameraStreamId: 'c1' });
  f.camera.sync(); assert.equal(f.signals.length, 0, 'pedir durante a primeira negociação travava a ligação inteira');
  bia.pc.connectionState = 'connected'; f.camera.sync(); f.camera.sync();
  assert.deepEqual(f.signals, [{ to: 'bia', camera: true, streamId: 'c1' }]);
  f.hide(true); f.camera.sync(); assert.equal(f.signals.at(-1).camera, false);
  f.hide(false); f.camera.sync(); assert.equal(f.signals.at(-1).camera, true); assert.equal(f.signals.length, 3);
  const video = f.stream(), t = video.getVideoTracks()[0]; bia.streams.set('c1', video); t.muted = true;
  assert.equal(f.camera.streamOf(f.S.users.get('bia')), null, 'sem quadro preto antes da imagem'); t.muted = false;
  assert.equal(f.camera.streamOf(f.S.users.get('bia')), video);
});

test('sair da call enquanto a câmera abre não deixa a câmera ligada', async () => {
  let abrir; const f = await fixture({ getUserMedia: () => new Promise((r) => { abrir = r; }) });
  const pedido = f.camera.start(); f.camera.stop(true); const tarde = f.stream(); abrir(tarde); await pedido;
  assert.equal(tarde.getTracks()[0].readyState, 'ended'); assert.equal(f.V.camera, null); assert.equal(f.sent.length, 0);
});

test('explica por que não ligou: sala antiga, bloqueio e aparelho sem câmera', async () => {
  const antiga = await fixture({ features: ['watch'] }); await antiga.camera.start(); assert.match(antiga.toasts[0], /versão antiga/); assert.equal(antiga.V.camera, null);
  for (const [name, texto] of [['NotAllowedError', /bloqueada/], ['NotFoundError', /nenhuma câmera/], ['NotReadableError', /outro app/]]) {
    const f = await fixture({ getUserMedia: async () => { throw Object.assign(new Error(name), { name }); } }); await f.camera.start();
    assert.match(f.toasts[0], texto); assert.equal(f.sent.length, 0);
  }
});

test('baixa para 360p com mais de duas pessoas vendo ou com a live ligada', async () => {
  const f = await fixture(); await f.camera.start(); const p = ['a', 'b', 'c'].map((id) => { const x = peer(); f.V.peers.set(id, x); return x; });
  for (const x of p.slice(0, 2)) f.camera.onSignal(x, { camera: true, streamId: 'cam-1' });
  assert.equal(f.camera.encoding(p[0]).scaleResolutionDownBy, 1);
  f.camera.onSignal(p[2], { camera: true, streamId: 'cam-1' }); assert.equal(f.camera.encoding(p[0]).scaleResolutionDownBy, 2);
  f.V.peers.delete('c'); f.camera.sync(); assert.equal(f.camera.encoding(p[0]).scaleResolutionDownBy, 1);
  f.V.screen = {}; f.camera.sync(); assert.equal(f.camera.encoding(p[0]).scaleResolutionDownBy, 2);
});

test('quadros 16:9 cabem na área', async () => {
  const { cameraGrid } = await load;
  assert.equal(cameraGrid(0, 800, 600), null);
  for (const [n, w, h] of [[1, 720, 690], [2, 720, 690], [3, 1400, 700], [5, 500, 900]]) {
    const g = cameraGrid(n, w, h), rows = Math.ceil(n / g.cols);
    assert.ok(g.width * g.cols + 8 * (g.cols - 1) <= w && g.height * rows + 8 * (rows - 1) <= h); assert.ok(Math.abs(g.width / g.height - 16 / 9) < .02);
  }
});

test('o servidor anuncia a câmera para a sala e limpa ao sair da voz', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'resenha-camera-')), server = createServer({ port: 17893, dataDir, log: () => {} }), sockets = [];
  try {
    await server.listen();
    const entrar = (name) => new Promise((resolve, reject) => { const ws = new WebSocket(`ws://127.0.0.1:17893`); ws.log = []; sockets.push(ws); ws.on('error', reject); ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', name })));
      ws.on('message', (raw) => { const m = JSON.parse(raw); ws.log.push(m); if (m.t === 'welcome') { ws.me = m.id; ws.features = m.features; resolve(ws); } }); });
    const a = await entrar('Ana'), b = await entrar('Bia'); assert.ok(a.features.includes('camera'));
    const visto = async (valor, mudo = false) => { for (let i = 0; i < 100; i++) { const u = b.log.filter((m) => m.t === 'user-update' && m.user.id === a.me).at(-1)?.user; if (u && u.cameraStreamId === valor && u.muted === mudo) return u; await new Promise((r) => setTimeout(r, 20)); } assert.fail('cameraStreamId não virou ' + valor); };
    const canal = a.log.find((m) => m.t === 'welcome').channels.find((c) => c.type === 'voice').id, estado = (m) => a.send(JSON.stringify({ t: 'state', ...m }));
    estado({ cameraStreamId: 'fora-da-call' }); await visto(null);
    estado({ voiceChannel: canal }); estado({ cameraStreamId: 'cam-1' }); await visto('cam-1');
    estado({ muted: true }); await visto('cam-1', true); // outras mudanças não derrubam a câmera
    estado({ voiceChannel: null }); await visto(null, true);
  } finally { sockets.forEach((ws) => ws.terminate()); await server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); }
});
