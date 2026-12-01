const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const read = file => fs.readFileSync(require.resolve('../pwa/' + file), 'utf8');
const flush = () => new Promise(resolve => setImmediate(resolve));

(async () => {
  const source = fs.readFileSync(require.resolve('../app/mobile.js'));
  const { inviteCode } = await import('data:text/javascript;base64,' + source.toString('base64'));
  assert.equal(inviteCode('k7p4qx9m'), 'K7P4-QX9M');
  assert.equal(inviteCode('https://example.test/resenha/#k7p4-qx9m'), 'K7P4-QX9M');
  assert.equal(inviteCode('https://example.test/resenha/?c=k7p4-qx9m#%xy'), 'K7P4-QX9M');
  for(const raw of ['aaaa-bbbb-ccc', 'https://example.test/#%xy', 'file:///whatever#K7P4-QX9M']) assert.equal(inviteCode(raw), '');

  const elements = new Map(), handlers = new Map();
  const eventTarget = { addEventListener(type, listener) {
    const previous = handlers.get(type);
    handlers.set(type, () => { previous?.(); listener(); });
  } };
  let reloads = 0, messages = [];
  const createElement = () => ({ setAttribute() {}, remove() { elements.delete(this.id); } });
  const reg = { ...eventTarget, update: async () => {}, waiting: { postMessage: data => messages.push(data) } };
  const sw = { ...eventTarget, controller: null, register: async () => reg, ready: Promise.resolve(reg) };
  const home = { prepend: el => elements.set(el.id, el), before: el => elements.set(el.id, el) };
  const doc = { ...eventTarget, createElement, querySelector: () => home, getElementById: id => elements.get(id),
    documentElement: { classList: { add() {} } },
    body: { classList: { add() {} }, appendChild: el => elements.set(el.id, el) } };
  const boot = { window: {}, addEventListener: eventTarget.addEventListener, matchMedia: () => ({matches:false}),
    document: doc, navigator: {serviceWorker:sw,onLine:true}, location: { reload: () => reloads++ }, setTimeout() {}, setInterval() {}, console };
  vm.runInNewContext(read('pwa-boot.js'), boot);
  await flush();
  sw.controller = {};
  handlers.get('controllerchange')();
  assert.equal(reloads, 0, 'assumir a página na primeira visita não pode recarregar');
  const w = { ...eventTarget, state:'installed' }; reg.installing = w;
  handlers.get('updatefound')(); handlers.get('statechange')();
  const prompt = elements.get('pwa-update'); assert(prompt, 'avisa quando houver versão esperando');
  prompt.onclick(); assert.deepEqual(messages, ['atualizar']);
  handlers.get('controllerchange')(); assert.equal(reloads, 1, 'só recarrega nesta aba após pedido explícito');
  boot.navigator.onLine = false; handlers.get('offline')();
  assert.equal(elements.get('pwa-offline').hidden, false, 'aviso offline visível na entrada');
  boot.navigator.onLine = true; handlers.get('online')(); assert.equal(elements.get('pwa-offline').hidden, true);

  const events = {};
  let failCache = true, cachedIndex;
  const context = { URL, Response, console: { warn() {} }, fetch: async () => { throw Error('offline'); },
    self: { location: new URL('https://example.test/resenha/sw.js'), addEventListener: (k, fn) => { events[k] = fn; } },
    caches: { open: async () => ({ addAll: async () => { if(failCache) throw Error('falha de cache'); } }), match: async req => {
      if (typeof req === 'string' && req.endsWith('/index.html')) return cachedIndex;
    } } };
  vm.runInNewContext(read('sw.js').replace('__FILES__', '["", "index.html"]'), context);
  let promise;
  events.install({ waitUntil: p => { promise = p; } });
  await assert.rejects(promise, /falha de cache/, 'não instala versão com arquivos faltando');
  failCache = false;
  events.install({ waitUntil: p => { promise = p; } }); await promise;
  const navigate = () => {
    events.fetch({ request: { url:'https://example.test/resenha/?c=k7p4-qx9m', mode:'navigate', method:'GET' }, respondWith: p => { promise = p; } });
    return promise;
  };
  cachedIndex = new Response('Resenha cacheado'); assert.equal(await (await navigate()).text(), 'Resenha cacheado');
  cachedIndex = undefined; assert.match(await (await navigate()).text(), /Sem internet/);
  console.log('PASS: código/link, instalação atômica, página offline e atualização só por escolha da pessoa');
})().catch(e => { console.error(e); process.exitCode = 1; });
