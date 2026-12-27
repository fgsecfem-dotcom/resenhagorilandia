// Hospedeiro dos temas com sala própria (2.6): Sintonia, Apê, Caderno e Mergulho.
// Cada tema chama ResenhaSkins.register('nome', { mount(root, actions), update(model), speaking(ids), unmount() }).
// - mount: monta o DOM dentro de root (um <div class="skin-root"> por cima de #main). Guarde actions; é a única saída para o app.
// - update: recebe o retrato da sala (client.js → skinModel) a cada mudança. Atualize só o que mudou (o retrato chega muitas vezes).
// - speaking: Set com os ids de quem fala agora; chamado várias vezes por segundo, então só troca classes.
// - unmount: pare timers, animações e <video> (srcObject = null). O root é removido depois.
// Regras: nada de mexer em S/V nem no DOM fora do root; animações param com "Reduzir animações" (model.reduceMotion)
// e com a janela escondida (html.bg-paused); a live sempre na proporção real do vídeo, sem barras e sem corte.
window.ResenhaSkins = (() => {
  const reg = new Map(); let cur = null, curName = '', root = null;
  const html = document.documentElement;
  function stop() {
    if (!cur) return;
    try { cur.unmount?.(); } catch (e) { console.error('[skin] unmount', curName, e); }
    dropCameras(); root?.remove(); root = null; cur = null; curName = ''; delete html.dataset.skin;
  }
  function sync(theme, model, actions) {
    const skin = model && window.THEMES?.[theme]?.skin ? reg.get(theme) : null;
    if (cur && cur !== skin) stop();
    if (!skin) return;
    if (!cur) {
      root = document.createElement('div'); root.className = 'skin-root'; root.id = 'skin-root';
      document.getElementById('main').append(root); html.dataset.skin = theme;
      cur = skin; curName = theme;
      try { skin.mount(root, actions); } catch (e) { console.error('[skin] mount', theme, e); stop(); return; }
    }
    try { cur.update(model); cameras(model, actions); window.ResenhaA11y?.syncSkinChannels(root); } catch (e) { console.error('[skin] update', theme, e); }
  }
  // Câmeras: a mesma fileira nos quatro temas; cada um só escolhe o lugar e a moldura no CSS (.skin-cams).
  // Um clique amplia a câmera da pessoa; outro devolve o tamanho.
  let bigCam = '', box = null;
  function dropCameras() { if (box) for (const el of box.children) el.firstChild.srcObject = null; box?.remove(); box = null; bigCam = ''; }
  function cameras(model, actions) {
    const people = model.call?.joined ? model.voice.flatMap((c) => c.here ? c.users : []).filter((u) => u.camera) : [];
    if (!people.length) return dropCameras();
    if (!box) { box = document.createElement('div'); box.className = 'skin-cams'; box.setAttribute('aria-label', 'Câmeras'); root.append(box); }
    box.classList.toggle('with-live', model.live.some((l) => l.stream));
    if (!people.some((u) => u.id === bigCam)) bigCam = '';
    for (const el of [...box.children]) if (!people.some((u) => u.id === el.dataset.cam)) { el.firstChild.srcObject = null; el.remove(); }
    people.forEach((u, i) => {
      let el = [...box.children].find((x) => x.dataset.cam === u.id);
      if (!el) {
        el = document.createElement('button'); el.type = 'button'; el.dataset.cam = u.id;
        el.innerHTML = '<video autoplay playsinline muted></video><span></span>'; el.firstChild.muted = true;
        el.onclick = () => { bigCam = bigCam === u.id ? '' : u.id; for (const x of box.children) x.classList.toggle('is-big', x.dataset.cam === bigCam); };
        el.oncontextmenu = (e) => { e.preventDefault(); actions.userMenu(e, u.id); };
      }
      if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null);
      if (el.firstChild.srcObject !== u.camera) { el.firstChild.srcObject = u.camera; el.firstChild.play().catch(() => {}); }
      el.classList.toggle('is-me', u.me);
      if (el.lastChild.textContent !== u.name) { el.lastChild.textContent = u.name; el.setAttribute('aria-label', `Câmera de ${u.name}: ampliar ou diminuir`); }
      el.classList.toggle('is-speaking', u.speaking);
    });
  }
  function speaking(ids) { for (const el of box?.children || []) el.classList.toggle('is-speaking', ids.has(el.dataset.cam)); try { cur?.speaking?.(ids); } catch (e) { console.error('[skin] speaking', curName, e); } }
  function voiceBadge(parent, quality, existing) {
    let badge = existing || parent.querySelector(':scope > .voice-quality');
    if (!quality && !badge) return;
    if (!badge) { badge = document.createElement('span'); parent.append(badge); }
    badge.classList.add('voice-quality');
    badge.hidden = !quality;
    if (!quality) return;
    if (badge.title === quality.label) return;
    badge.dataset.state = quality.state;
    badge.title = quality.label;
    badge.textContent = quality.ms == null ? { direct: 'Direta', relay: 'Repasse', bad: 'Ruim' }[quality.state] : `${quality.ms} ms`;
  }
  return { voiceBadge, register: (name, skin) => reg.set(name, skin), has: (name) => reg.has(name), sync, speaking, stop, shortcut: (action) => cur?.shortcut?.(action), get active() { return curName; } };
})();
