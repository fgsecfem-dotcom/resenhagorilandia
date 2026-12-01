const assert = require('node:assert/strict');
(async () => {
  const { mentionMatches, mentionContext, mentionSuggestions } = await import('../app/chat-mentions.js');
  const names = ['Ana', 'Ana Paula', 'João (TI)', 'todos'];
  const text = '@ANA PAULA e @João (TI), valeu! @TODOS.';
  assert.deepEqual(mentionMatches(text, names).map(m => [m.name, m.start, m.end, text.slice(m.start, m.end)]), [
    ['Ana Paula', 0, 10, '@ANA PAULA'], ['João (TI)', 13, 23, '@João (TI)'], ['todos', 32, 38, '@TODOS'],
  ]);
  assert.deepEqual(mentionMatches('oi@Ana.test @Anabela @Ana_2 @@Ana https://site.test/@Ana `@Ana` ```\n@Ana\n```', names), []);
  assert.deepEqual(mentionMatches('oi, (@Ana)!', names).map(m => m.name), ['Ana']);
  assert.deepEqual(mentionSuggestions(names, 'joao'), ['João (TI)']);
  assert.deepEqual(mentionSuggestions(names, 'ana p'), ['Ana Paula']);
  assert.deepEqual(mentionContext('Oi @Ana P depois', 9), { start: 3, query: 'Ana P' });
  assert.equal(mentionContext('oi@Ana', 6), null);
  assert.equal(mentionContext('oi @Ana; x', 10), null);
  console.log('PASS: menções com nomes compostos, limites, código, URL e sugestões sem acento');
})().catch(e => { console.error(e); process.exitCode = 1; });
