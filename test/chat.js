const assert = require('node:assert/strict');

(async () => {
  const { createUnread, badgeText } = await import('../app/chat-state.js');
  const unread = createUnread();
  unread.receive({ channelId: 'geral', mine: true });
  unread.receive({ channelId: 'geral', visible: true });
  assert.equal(unread.total, 0);
  unread.receive({ channelId: 'geral' });
  unread.receive({ channelId: 'geral', mention: true });
  for (let i = 0; i < 100; i++) unread.receive({ channelId: 'jogos' });
  assert.deepEqual(unread.get('geral'), { count: 2, mentions: 1 });
  assert.equal(badgeText(unread.get('jogos').count), '99+');
  assert.equal(badgeText(99), '99');
  assert.equal(badgeText(0), '');
  assert.equal(unread.total, 102);
  assert.equal(unread.read('geral'), true);
  assert.equal(unread.read('geral'), false);
  assert.deepEqual(unread.get('geral'), { count: 0, mentions: 0 });
  assert.equal(unread.total, 100);
  unread.retain(['geral']);
  assert.equal(unread.total, 0);
  unread.receive({ channelId: 'geral', mention: true });
  unread.clear();
  assert.equal(unread.total, 0);
  console.log('PASS: não lidas, menções, 99+, leitura e troca de sala');
})().catch(e => { console.error(e); process.exitCode = 1; });
