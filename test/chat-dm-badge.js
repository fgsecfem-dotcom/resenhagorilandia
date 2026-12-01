const assert = require('node:assert/strict');
var globalThis2;
const fs = require('node:fs'), vm = require('node:vm');
const client = fs.readFileSync('app/client.js', 'utf8'), main = fs.readFileSync('main.js', 'utf8');
// (1) bandeja e barra de tarefas recebem salas + conversas privadas (o mesmo n do ícone do chat)
const fn = client.slice(client.indexOf('function updateChatBadge()'));
const body = fn.slice(0, fn.indexOf('\nfunction receiveDM'));
const sent = [], S = { unread: { total: 0 } }, dmUnread = new Set();
const el = () => ({ setAttribute() {}, remove() {}, append() {}, textContent: '' });
vm.runInNewContext('let sentUnreadTotal = 0;' + body + ';globalThis.run=updateChatBadge', Object.assign(globalThis2 = {}, { S, dmUnread, badgeText: (n) => String(n), badgeText: (n) => String(n), native: { chatBadge: (n) => sent.push(n) }, $: () => null, document: { createElement: el } }));
const run = globalThis2.run;
S.unread.total = 2; dmUnread.add('a'); dmUnread.add('b'); run();
dmUnread.delete('a'); run(); dmUnread.clear(); S.unread.total = 0; run(); run();
dmUnread.add('c'); run(); // só DM
assert.deepEqual(sent, [4, 3, 0, 1]);
// (2) busca diz que é só desta sala
assert.match(client, /Buscar nesta sala · conversas privadas não entram/);
// (3) ícone: anel branco + vermelho escuro, e altura dobrada no overlay (sem base)
assert.match(main, /0xff1a1ab4/); assert.match(main, /sy = !base && text\.length <= 2 \? 2 : 1/);
// o desenho cabe em 16 px (base 16: anel inferior em y=15; sem base: y 0..15)
for (const [base, len] of [[1, 1], [1, 2], [1, 3], [0, 1], [0, 2], [0, 3]]) {
  const sy = !base && len <= 2 ? 2 : 1, bw = len * 4 + 2, bh = 5 * sy + 4, top = base ? 16 - bh - 1 : Math.floor((16 - bh) / 2), left = Math.floor((16 - bw) / 2);
  assert.ok(top - 1 >= 0 && top + bh <= 15 && left - 1 >= 0 && left + bw <= 15, `cabe em 16px base=${base} len=${len}`);
}
console.log('PASS: DMs no total da bandeja/overlay, texto da busca, ícone de 16 px');
