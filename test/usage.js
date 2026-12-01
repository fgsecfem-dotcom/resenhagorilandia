const assert = require('node:assert/strict');

(async () => {
  const { createUsage } = await import('../app/usage.mjs');
  const { default: worker } = await import('../turn-worker/src/index.js');
  const { usagePanel } = await import('../turn-worker/src/usage.js');
  const writes = [], sends = [], cells = new Map();
  const storage = { getItem: key => cells.get(key) ?? null, setItem: (key, value) => cells.set(key, value) };
  let clock = new Date().setUTCHours(12, 0, 0, 0) - 864e5, allowed = true;
  const expectedDay = new Date(clock).toISOString().slice(0, 10);
  const lock = { request: (_, fn) => Promise.resolve().then(fn) };
  const options = { storage, locks: lock, enabled: () => allowed, now: () => clock, send: data => { sends.push(data); } };
  const counter = createUsage(options), otherTab = createUsage(options);
  await counter.record('abriu');
  await counter.record('tema_vidro');
  await otherTab.record('call');
  await counter.record('call', 'dado que não entra no payload');
  await counter.record('sala_secreta');
  assert.equal(sends.length, 0, 'não envia o dia incompleto');
  clock += 864e5;
  await Promise.all([counter.flush(), otherTab.flush()]);
  assert.deepEqual(sends, [{ day: expectedDay, counts: { abriu: 1, tema_vidro: 1, call: 2 } }]);
  await counter.record('live');
  allowed = false;
  await counter.flush();
  await counter.record('tema_resenha');
  allowed = true;
  await counter.record('busca');
  clock += 864e5;
  await counter.flush();
  assert.deepEqual(sends[1].counts, { busca: 1 }, 'desligar descarta a coleta ainda não enviada');

  const queries = [], auth = 'fixture-panel-key';
  const env = { USAGE: { writeDataPoint: data => writes.push(data) }, ANALYTICS_TOKEN: 'token-da-api-cloudflare', USO_PAINEL_SENHA: auth, CF_ACCOUNT_ID: 'test-account',
    USAGE_LIMIT: { limit: async ({ key }) => { assert.equal(key, 'uso'); return { success: true }; } } };
  const base = 'https://example.test';
  const post = (data) => worker.fetch(new Request(base + '/uso', { method: 'POST', body: JSON.stringify(data), headers: { 'cf-connecting-ip': '192.0.2.17' } }), env);
  const received = await post(sends[0]);
  assert.equal(received.status, 204);
  assert.equal(received.headers.get('access-control-allow-origin'), '*');
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].indexes, [expectedDay]);
  assert.deepEqual(Object.keys(writes[0]).sort(), ['doubles','indexes']);
  assert.equal(writes[0].doubles.reduce((a,b) => a+b, 0), 4);
  for (const data of [{ ...sends[0], nome: 'Pessoal' }, { day: expectedDay, counts: { sala: 1 } },
    { day: expectedDay, counts: { call: -1 } }, { day: expectedDay, counts: { call: 0.5 } },
    { day: '2038-12-01', counts: { call: 1 } }, { day: expectedDay, counts: { call: 10001 } },
    { day: expectedDay, counts: { call: 1, msg: 'a'.repeat(3000) } }]) assert([400, 413].includes((await post(data)).status));
  assert.equal(writes.length, 1);
  const panelReq = (authorization, query = '') => new Request(base + '/uso/painel' + query, { headers: authorization ? { authorization } : {} });
  const queryApi = async (url, init) => {
    queries.push([url, init]);
    return Response.json({ data: [{ dia: expectedDay, n1: 12 }, { dia: '<script>alert(1)</script>', n1: 25 }] });
  };
  assert.equal((await worker.fetch(panelReq(null, '?token=' + auth), env, null, queryApi)).status, 401);
  assert.equal((await worker.fetch(panelReq('Bearer errado'), env, null, queryApi)).status, 401);
  assert.equal(queries.length, 0);
  const panel = await usagePanel(panelReq('Basic ' + btoa('resenha:' + auth)), env, queryApi);
  assert.equal(panel.status, 200);
  assert.equal(panel.headers.get('cache-control'), 'no-store');
  assert.match(queries[0][0], /test-account\/analytics_engine\/sql$/);
  assert.match(queries[0][1].body, /SUM\(_sample_interval \* double1\)/);
  const html = await panel.text();
  assert.match(html, new RegExp(expectedDay + '</th><td>12</td>'));
  assert(!html.includes('<script>'));
  assert.equal((html.match(/scope="row"/g) || []).length, 30);
  console.log('PASS: agregação/opt-out, armazenamento sem identificador, validação e painel protegido de 30 dias');
})().catch(e => { console.error(e); process.exitCode = 1; });
