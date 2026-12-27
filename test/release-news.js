const assert = require('node:assert/strict');
const { test } = require('node:test');
const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '../app/release-news.js'), 'utf8');
const load = import(`data:text/javascript,${encodeURIComponent(source)}`);

function profile(seen) {
  const data = new Map(seen ? [['whatsNewSeen', seen]] : []);
  return { get: (key, fallback) => data.get(key) ?? fallback, set: (key, value) => !!data.set(key, value) };
}

test('as novidades aparecem uma vez para quem atualizou da 2.5, inclusive ao reabrir', async () => {
  const { consumeReleaseNews } = await load;
  const old = profile('2.5.0');
  assert.equal(consumeReleaseNews(old, '3.1.0', true), true);
  assert.equal(consumeReleaseNews(old, '3.1.0', true), false);
  assert.equal(consumeReleaseNews(old, '3.1.1', true), false);
});

test('instalação nova não recebe o cartão nem depois de salvar o nome', async () => {
  const { consumeReleaseNews } = await load;
  const fresh = profile();
  assert.equal(consumeReleaseNews(fresh, '3.1.0', false), false);
  assert.equal(consumeReleaseNews(fresh, '3.1.0', true), false);
});

test('um perfil web antigo pode atualizar mesmo sem marca de versão', async () => {
  const { consumeReleaseNews } = await load;
  assert.equal(consumeReleaseNews(profile(), '3.1.0', true), true);
  assert.equal(consumeReleaseNews(profile('3.1.0'), '3.1.0', true), false);
});

test('o cartão não aparece antes da 3.1 nem é consumido pela 2.5', async () => {
  const { consumeReleaseNews } = await load;
  const old = profile('2.5.0');
  assert.equal(consumeReleaseNews(old, '2.5.0', true), false);
  assert.equal(consumeReleaseNews(old, '3.1.0', true), true);
});

test('quem já viu o cartão da 3.0 vê o da 3.1, e a 3.0 não mostra nada', async () => {
  const { consumeReleaseNews } = await load;
  const user = profile(); user.set('whatsNew3Seen', true);
  assert.equal(consumeReleaseNews(user, '3.0.1', true), false);
  assert.equal(consumeReleaseNews(user, '3.1.0', true), true);
  assert.equal(consumeReleaseNews(user, '3.1.0', true), false);
});

test('os destaques da rodada estão no cartão e as imagens existem', async () => {
  const { releaseNews } = await load;
  const fs = require('node:fs'), path = require('node:path');
  assert.deepEqual(releaseNews().map(({ id }) => id), ['visual', 'camera', 'cores']);
  for (const { image } of releaseNews()) assert(fs.existsSync(path.join(__dirname, '../app', image)), image);
});
