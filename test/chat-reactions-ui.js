const { test } = require('node:test');
const assert = require('node:assert/strict');

test('pílula separa contagem, reação própria e nomes sem interpretar HTML', async () => {
  const { reactionPills } = await import('../app/chat-reactions.js');
  const html = reactionPills([
    { emoji: '👍', userId: 'a', name: 'Júlia' },
    { emoji: '👍', userId: 'b', name: 'Ana <3' },
    { emoji: '👍', userId: 'c', name: 'João' },
    { emoji: '🔥', userId: 'c', name: 'João' },
  ], 'a');
  assert.match(html, /aria-pressed="true" aria-label="👍 3 pessoas, inclusive você"/);
  assert.match(html, /title="Júlia, Ana &lt;3, João"/);
  assert.match(html, /aria-pressed="false" aria-label="🔥 1 pessoa"/);
});

test('só notifica a pessoa que escreveu a mensagem, sem se notificar nem repetir no histórico', async () => {
  const { reactionNotice } = await import('../app/chat-reactions.js');
  const msg = { userId: 'a' }, added = { emoji: '🔥', userId: 'b', name: 'Bia' };
  assert.equal(reactionNotice(msg, added, 'a'), 'Bia reagiu à sua mensagem com 🔥');
  assert.equal(reactionNotice({ from: 'a' }, added, 'a'), 'Bia reagiu à sua mensagem com 🔥');
  assert.equal(reactionNotice(msg, added, 'b'), null);
  assert.equal(reactionNotice(msg, added, 'c'), null);
  assert.equal(reactionNotice(msg, { ...added, userId: 'a' }, 'a'), null);
  assert.equal(reactionNotice(msg, undefined, 'a'), null);
});
