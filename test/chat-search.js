const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
(async () => {
  const { createChatSearch } = await import('../app/chat-search.js');
  const search = createChatSearch();
  const message = (text, ts, id = String(ts)) => ({ id, text, ts, name: 'Júlia' });
  const history = { geral: [message('vamos ver o Café com pão', 10), message('CAFÉ COM PÃO! Já chegou.', 12), message('Pão fatiado com café quente', 20)],
    filmes: [message('cafe com pao', 5), message('Café sem açúcar', 30)] };
  assert.deepEqual(search(history, '  CAFÉ com PAO ').results.map(({ msg }) => msg.id), ['5', '12', '10', '20']);
  assert.equal(search(history, 'veR o cafe').results[0].channelId, 'geral');
  assert.match(search(history, 'veR o cafe').results[0].excerpt, /ver o Café/);
  assert.equal(search(history, 'fora da sala').total, 0);
  assert.equal(search(history, ' ').total, 0);
  history.filmes[0].text = 'Editada com açúcar';
  assert.deepEqual(search(history, 'editada').results.map(({ msg }) => msg.id), ['5']);
  history.filmes.splice(0, 1);
  assert.equal(search(history, 'editada').total, 0);
  const bulk = Object.fromEntries(Array.from({ length: 10 }, (_, c) => [`canal-${c}`, Array.from({ length: 1000 }, (_, i) => {
    const num = c * 1000 + i;
    return message(`Conversa de teste ${num}. ${num % 5 === 0 ? 'Reunião às 19h, vamos combinar a próxima sessão.' : 'O filme de sábado começa depois da call.'}`, num);
  })]));
  const start = performance.now();
  let answer = search(bulk, 'reuniao as 19h');
  const cold = performance.now() - start;
  assert.equal(answer.total, 2000);
  assert.equal(answer.results.length, 40);
  assert.equal(answer.results[0].msg.id, '9995');
  const warm = [];
  for (let n = 0; n < 21; n++) {
    const tick = performance.now(); answer = search(bulk, n % 2 ? 'sessao' : 'sabado'); warm.push(performance.now() - tick);
    assert.equal(answer.total, n % 2 ? 2000 : 8000);
  }
  warm.sort((a, b) => a - b);
  const p95 = warm[Math.ceil(warm.length * .95) - 1];
  console.log(JSON.stringify({ mensagens: 10000, consultasQuentes: warm.length, primeiraMs: +cold.toFixed(2), medianaMs: +warm[10].toFixed(2), p95Ms: +p95.toFixed(2) }));
  assert.ok(cold < 250, 'primeira busca com índice preguiçoso em até 250 ms');
  assert.ok(p95 < 80, 'p95 com índice construído em até 80 ms');
  console.log('PASS: normalização, ranking, contexto, edições e 10 mil mensagens');
})().catch(e => { console.error(e); process.exitCode = 1; });
