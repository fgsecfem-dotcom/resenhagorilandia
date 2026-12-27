const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const props = {}, classes = {};
const appearance = { matches: false, addEventListener: (_, fn) => { appearance.change = fn; } };
const ctx = vm.createContext({ window: {}, matchMedia: () => appearance, document: { documentElement: { dataset: {}, style: { setProperty: (k,v) => props[k]=v }, classList: { toggle: (k,v) => classes[k]=v } } } });
vm.runInContext(fs.readFileSync(require.resolve('../app/themes.js'),'utf8'),ctx);
const W = ctx.window;
assert.deepEqual([...W.VISIBLE_THEMES], ['resenha']);
for (const [k,p] of Object.entries({vidro:'pipoca', sintonia:'vinho', ape:'marinho', caderno:'marmore', mergulho:'marinho'})) {
  assert.equal(W.RETIRED_THEMES[k], 'resenha');
  assert.equal(W.RETIRED_PALETTES[k], p);
  assert.deepEqual({...W.savedTheme(k, 'gelo')}, {theme:'resenha', color:p});
  W.applyTheme(k, 'gelo');
  assert.equal(ctx.document.documentElement.dataset.palette, p);
}
for (const key of [null,22,'__proto__','constructor','antigo',{},['gelo']]) {
  assert.equal(W.savedTheme(key,key).color,'auto');
  assert.equal(W.savedTheme('resenha',key).color,'auto');
  assert.doesNotThrow(() => W.applyTheme(key,key));
}
assert.equal(Object.keys(W.RESENHA_PALETTES).length, 9);
for (const k of W.VISIBLE_THEMES) assert.ok(W.THEMES[k], 'tema existe: ' + k);
for (const [old, now] of Object.entries(W.RETIRED_THEMES)) { assert.ok(W.VISIBLE_THEMES.includes(now), old + ' vai para um tema visível'); assert.ok(!W.VISIBLE_THEMES.includes(old)); }
for (const [old, p] of Object.entries(W.RETIRED_PALETTES)) assert.ok(W.RESENHA_PALETTES[p], 'paleta de ' + old + ' existe');
// Automático segue o Windows ao vivo (Lona no claro, Pipoca no escuro); paleta escolhida fica.
W.applyTheme('resenha','auto'); assert.equal(classes.light, true); assert.equal(props['--bg-main'], '#faf8f4');
appearance.matches=true;appearance.change();assert.equal(classes.light,false);assert.equal(props['--bg-main'],'#19191b');
W.applyTheme('resenha','gelo');appearance.matches=false;appearance.change();assert.equal(props['--bg-main'],'#f8f9fb','paleta escolhida não muda com o Windows');
W.applyTheme('arcLight','auto'); assert.equal(ctx.document.documentElement.dataset.tk, 'resenha', 'tema antigo vira Resenha');
// Contraste: texto, secundário, texto no destaque e destaque em texto passam de 4,5:1 em todas as paletas e temas.
const C = W.colorContrast;
const all = Object.keys(W.RESENHA_PALETTES).map(k => [k, W.resenhaTokens(k)]);
for (const [k, v] of all) {
 for (const [fg, bg] of [['text','bg-main'],['muted','bg-main'],['muted2','bg-main'],['on-accent','accent'],['link','bg-main']]) assert.ok(C(v[fg], v[bg]) >= 4.5, `${k}: ${fg} sobre ${bg} = ${C(v[fg], v[bg]).toFixed(2)}`);
 for (const bg of ['bg-main','bg-panel','bg-side','bg-input','bg-float','active','hover','btn','btn-h']) {
   for (const fg of ['text','muted','muted2','link','red','green','yellow','icon','edge','focus'])
     assert.ok(C(v[fg],v[bg]) >= (['icon','edge','focus'].includes(fg) ? 3 : 4.5), k+' '+fg+' em '+bg);
 }
}
console.log('PASS: um tema, migração dos antigos, Automático ao vivo e contraste das paletas');

// Janela escondida: as animações decorativas pausam (sem mudar o visual com a janela em uso).
{
 const client = fs.readFileSync(require.resolve('../app/client.js'), 'utf8');
 const css = fs.readFileSync(require.resolve('../app/system.css'), 'utf8');
 assert.match(client, /onWindowVisible[^\n]*syncBgPaused\(\)/);
 assert.match(client, /visibilitychange[^\n]*syncBgPaused\(\)/);
 assert.doesNotMatch(css, /animation:[^;]*infinite/);
 assert.ok(/html\.bg-paused \.uname\[class\*="fx-"\][^{]*\{ animation-play-state: paused !important; \}/.test(css), 'sistema pausa efeitos de nome');
 assert.ok(!/html\.bg-paused[^{]*\{[^}]*animation:/.test(css), 'bg-paused só pausa, não troca a animação');
}
console.log('PASS: animações decorativas pausam com a janela escondida');

// O botão pode escurecer ou clarear no hover; cada superfície tem a própria tinta.
for (const [key, v] of all) {
  for (const [fg, bg] of [['on-accent', 'accent'], ['on-primary', 'blurple'], ['on-primary-hover', 'blurple-h']])
    assert.ok(C(v[fg] || '#ffffff', v[bg]) >= 4.5 && v[fg], `${key}: ${fg} em ${bg}`);
}
for (const c of ['#67b9a0', '#fee75c', '#ff6420', '#a535f5', '#00868a', '#0e0e10']) {
  assert.ok(C(W.avatarInk(c), c) >= 4.5, `Inicial em ${c}`);
}

// Lateral e chat usam neutros da mesma família.
for (const [key, v] of all) {
  W.applyTheme(W.THEMES[key] ? key : 'resenha', key);
  const side = [v['bg-side'], v.hover, v.active];
  for (const c of ['#fee75c', '#57f287', '#5865f2', '#ff6420', '#321432', '#ffffff', '#000000']) {
    for (const bg of side) assert.ok(C(W.readableColor(c, 'sidebar'), bg) >= 4.5, `${key}: ${c} na lista`);
    for (const bg of [v['bg-main'], v['bg-panel'], v['bg-input'], v['bg-float'], v.active]) assert.ok(C(W.readableColor(c), bg) >= 4.5, `${key}: ${c} no chat`);
  }
  for (const bg of side) assert.ok(C(v['side-speak'], bg) >= 3, `${key}: anel na lista`);
}

for (const [key, v] of all) {
  for (const bg of ['bg-main', 'bg-panel', 'bg-input', 'bg-float']) assert.ok(C(v.focus, v[bg]) >= 3, `${key}: foco em ${bg}`);
  if (v['side-text']) assert.ok(C(v['focus-inv'], v.c30) >= 3, `${key}: foco na lateral escura`);
}

for (const [key,v] of all) {
  for (const bg of ['bg-main','bg-input','bg-panel','bg-side','bg-float','active','hover','btn','btn-h']) {
    for (const fg of ['text','link','muted','muted2','green','red','yellow','icon','edge','focus']) {
      assert.ok(C(v[fg],v[bg]) >= (['focus','edge','icon'].includes(fg) ? 3 : 4.5), [key,fg,bg].join(' '));
    }
  }
}
