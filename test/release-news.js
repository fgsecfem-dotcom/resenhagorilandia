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
  assert.equal(consumeReleaseNews(old, '3.0.0', true), true);
  assert.equal(consumeReleaseNews(old, '3.0.0', true), false);
  assert.equal(consumeReleaseNews(old, '3.0.1', true), false);
});

test('instalação nova não recebe o cartão nem depois de salvar o nome', async () => {
  const { consumeReleaseNews } = await load;
  const fresh = profile();
  assert.equal(consumeReleaseNews(fresh, '3.0.0', false), false);
  assert.equal(consumeReleaseNews(fresh, '3.0.0', true), false);
});

test('um perfil web antigo pode atualizar mesmo sem marca de versão', async () => {
  const { consumeReleaseNews } = await load;
  assert.equal(consumeReleaseNews(profile(), '3.0.0', true), true);
  assert.equal(consumeReleaseNews(profile('3.1.0'), '3.0.0', true), false);
});

test('o cartão não aparece antes da 3.0 nem é consumido pela 2.5', async () => {
  const { consumeReleaseNews } = await load;
  const old = profile('2.5.0');
  assert.equal(consumeReleaseNews(old, '2.5.0', true), false);
  assert.equal(consumeReleaseNews(old, '3.0.0', true), true);
});

test('os destaques da rodada estão no cartão e o celular não promete recursos de PC', async () => {
  const { releaseNews } = await load;
  const desktop = releaseNews('win32');
  const web = releaseNews('web');
  assert.deepEqual(desktop.map(({ id }) => id), ['temas', 'sala', 'espera', 'microfone', 'conexao', 'jogo']);
  assert.match(desktop.find(({ id }) => id === 'jogo').text, /Vem ligado/);
  assert.deepEqual(web.map(({ id }) => id), ['temas', 'sala', 'espera', 'microfone', 'conexao']);
  assert.match(desktop.find(({ id }) => id === 'espera').text, /bandeja/);
  assert.doesNotMatch(web.map(({ text }) => text).join(' '), /bandeja|gire o Apê|Modo jogo|Desempenho/);
});
