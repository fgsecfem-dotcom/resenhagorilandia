const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../app/client.js'), 'utf8');
const code = 'TEST-1234', room = { code: 'TEST1234', revision: 8 };
const flush = () => new Promise(setImmediate);
function fixture({ mobile = false, saved = false, opens = false, error = 'notfound' } = {}) {
  const button = { disabled: false }, addr = '127.0.0.1:9464', timers = new Map();
  const info = { app: 'resenha', name: 'Teste' };
  let calls = 0, status, restored, connection, next = 0, previewsHidden = 0;
  const enter = async () => {
    calls++;
    if (opens && calls > 1) return { addr };
    throw Error(error);
  };
  const tun = { guestConnect: enter, guestClose() {} };
  const pwa = { connect: enter, close() {}, http: async () => ({body: new TextEncoder().encode(JSON.stringify(info))}) };
  const context = vm.createContext({
    AbortController, AbortSignal, TextDecoder, navigator: { onLine: true },
    $: s => s === '#btn-join' ? button : {}, checkName: () => true, fmtCode: c => c.includes('-') ? c : `${c.slice(0,4)}-${c.slice(4)}`, awayGuard: async () => true,
    window: { Tun: tun }, Tun: tun, RESENHA_PWA: mobile ? pwa : null, pendingRoomOpen: null,
    native: mobile ? null : { rooms: { list: async () => saved ? [room] : [] } },
    openStoredRoom: async (r, options) => { restored = [r, options]; }, confirmModal: async () => false,
    S: {}, LS: {set() {}}, clearJoinPreview: () => { previewsHidden++; }, setHomeStatus: (text, opts = {}) => { status = { text, ...opts }; },
    parseAddr: text => ({text}), fetch: async () => ({ json: async () => info }), addRecent() {},
    connect: (a, password) => { connection = [a, password]; },
    setTimeout(fn, ms) { timers.set(++next, { fn, ms }); return next; }, clearTimeout(id) { timers.delete(id); },
  });
  vm.runInContext(source.slice(source.indexOf('async function joinByCode('), source.indexOf('// Conexão caiu no PWA:')), context);
  return { begin: () => context.joinByCode(code, 'original'), status: () => status, restored: () => restored, connection: () => connection, count: () => calls, previewsHidden: () => previewsHidden, button, timers, tick() { const [id, t] = timers.entries().next().value; timers.delete(id); t.fn(); return t.ms; } };
}
(async () => {
  const saved = fixture({ saved: true });
  await saved.begin();
  assert.equal(saved.restored()?.[0], room, 'código aciona a mesma retomada do card');
  assert.equal(saved.restored()[1].password, 'original');
  assert.equal(saved.restored()[1].fromCode, true);
  assert.equal(saved.timers.size, 0);

  for (const mobile of [false, true]) {
    const waiting = fixture({ mobile });
    const attempt = waiting.begin(); await flush();
    assert.match(waiting.status().text, /Ainda não encontrei a sala TEST-1234.*Confere se o código/);
    assert.equal(/celular/.test(waiting.status().text), mobile);
    assert.equal(waiting.previewsHidden(), 1, 'a prévia antiga não contradiz a espera');
    const status = waiting.status();
    assert.equal(waiting.tick(), 2000); await flush();
    assert.strictEqual(waiting.status(), status, 'retry não desmonta o botão Cancelar focado');
    assert.equal(waiting.tick(), 4000); await flush();
    waiting.status().actions.find(a => a.label === 'Cancelar').fn();
    await attempt;
    assert.equal(waiting.count(), 3); assert.equal(waiting.button.disabled, false);
    assert.equal(waiting.timers.size, 0);
  }
  const pwa = fixture({ mobile: true, opens: true });
  const coming = pwa.begin(); await flush(); pwa.tick(); await coming;
  assert(pwa.connection(), 'entra sozinho se o PC abrir a sala');
  assert.equal(pwa.count(), 2);
  const offline = fixture({ error: 'nobroker' });
  await offline.begin();
  assert.match(offline.status().text, /Sem internet/);
  assert.equal(offline.timers.size, 0);
  console.log('PASS: código retoma cópia, PC/PWA esperam com backoff e cancelamento, celular entra quando o PC abre');
})().catch(e => { console.error(e); process.exitCode = 1; });
