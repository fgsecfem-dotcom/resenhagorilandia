const assert = require('node:assert/strict');
const { Tunnel } = require('../tunnel-main');
const now = require('node:perf_hooks').performance;
const delay = ms => new Promise(r => setTimeout(r, ms));

function setup() {
  let receive;
  const sent = [];
  const guest = new Tunnel(null, () => {}, { signalFactory: (_code, fn) => {
    receive = fn;
    return { connected: () => true, send: m => sent.push(m), close() {} };
  } });
  return { guest, sent, receive: m => receive(m) };
}
(async () => {
  const absent = setup();
  await absent.guest.guestStart('TEST1234');
  try {
    const start = now.now();
    assert.equal((await absent.guest.guestOffer({}, 5500, true)).error, 'notfound');
    assert(now.now() - start < 4500, 'a entrada interativa não esgota o prazo de negociação sem anúncio');
    assert(absent.sent.some(m => m.t === 'probe'));
    assert(absent.sent.some(m => m.t === 'join'));
  } finally { absent.guest.stop(); }

  const live = setup();
  await live.guest.guestStart('TEST1234');
  try {
    const offer = live.guest.guestOffer({}, 5500, true);
    live.receive({ t: 'host', hostId: 'outro-pc' });
    await delay(3650); // após a janela curta, uma sala anunciada ainda aceita a resposta
    const join = live.sent.find(m => m.t === 'join');
    live.receive({ t: 'answer', to: join.from, nonce: join.nonce, sdp: { type: 'answer' } });
    assert.deepEqual(await offer, { ok: true, sdp: { type: 'answer' } });
    const second = live.guest.guestOffer({}, 5500, true);
    live.guest.stop();
    assert.equal((await second).error, 'cancelado');
  } finally { live.guest.stop(); }
  console.log('PASS: silêncio tem prazo curto; sala anunciada mantém janela e cancelamento encerra a oferta');
})().catch(e => { console.error(e); process.exitCode = 1; });
