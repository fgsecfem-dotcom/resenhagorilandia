// Evidência em paisagem, com a folha aberta e o subtítulo e a nota fora da confirmação.
const assert = require('node:assert/strict');

async function exerciseAppearance({ ev, wait, tap, shot, settings, size }) {
  await size();
  await settings();
  const sheet = '.modal.web-settings';
  const variant = `${sheet} [data-web-theme=caderno]`;
  await ev(`(() => {
    const body = document.querySelector('${sheet} > .body');
    const note = body.querySelector('.web-theme-note');
    const top = body.scrollTop + note.getBoundingClientRect().top - body.getBoundingClientRect().top;
    body.scrollTo({top: top - 96, behavior:'instant'});
  })()`);
  await wait(`(() => {
    const note = document.querySelector('${sheet} .web-theme-note');
    const {x,y,width,height} = note.getBoundingClientRect();
    return note.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  })()`);
  const read = () => ev(`(() => {
    const el = document.querySelector('${sheet}');
    const bounds = (node) => {
      if (!node) return null;
      const {x, y, right, bottom, width, height} = node.getBoundingClientRect();
      const hit = document.elementFromPoint(x + width / 2, y + height / 2);
      return {x, y, right, bottom, hit:node.contains(hit)};
    };
    const subtitle = el.querySelector('header p'), note = el.querySelector('.web-theme-note');
    const status = el.querySelector('footer [role=status]');
    const selected = el.querySelector('[data-web-theme=caderno]').getAttribute('aria-pressed');
    return {size:[innerWidth,innerHeight], subtitle:bounds(subtitle), note:bounds(note), status:bounds(status),
      statusText:status?.textContent, selected, theme:document.documentElement.dataset.tk,
      reduceMotion:document.documentElement.classList.contains('reduce-motion'),
      toast:[...document.querySelectorAll('#toasts .toast')].find(t => t.textContent.includes('Cores de Caderno'))?.textContent};
  })()`);
  await shot('tema-paisagem-antes');
  const before = await read();
  await tap(variant);
  await wait(`document.documentElement.dataset.tk === 'caderno'`);
  await shot('tema-paisagem-depois');
  const after = await read();
  console.log('Configurações em paisagem:', JSON.stringify({before, after}));
  assert.deepEqual(after.size, [844,390]);
  assert.equal(after.reduceMotion, true);
  assert.equal(before.selected, 'false');
  assert.ok(before.subtitle.hit && before.note.hit, 'antes do toque, subtítulo e nota precisam estar no enquadramento');
  assert.equal(after.selected, 'true');
  assert.match(after.statusText || '', /Cores de Caderno aplicadas/);
  assert.equal(after.toast, undefined, 'a confirmação da própria folha não pode ser um aviso flutuante');
  assert.deepEqual(after.subtitle, before.subtitle, 'o subtítulo não deve mover nem ficar coberto');
  for (const part of ['subtitle', 'note']) {
    assert.ok(after[part].hit, `${part} continua no enquadramento e sem bloqueio`);
    assert.ok(after[part].bottom <= after.status.y, `${part} fica acima da confirmação`);
  }
  assert.ok(after.status.hit);
  console.log('PASS: confirmação de cor na própria folha, sem cobrir o subtítulo nem a nota');
}

module.exports = { exerciseAppearance };
