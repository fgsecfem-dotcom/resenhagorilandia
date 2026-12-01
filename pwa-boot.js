// Instalação e atualização do Resenha que roda fora da rede local.
'use strict';
(() => {
  let installEvent = null, installed = false;
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; });
  addEventListener('appinstalled', () => { installed = true; installEvent = null; });
  window.ResenhaInstall = {
    standalone: () => installed || navigator.standalone === true || matchMedia('(display-mode: standalone)').matches,
    async prompt() {
      if (!installEvent) return false;
      const prompt = installEvent; installEvent = null;
      try { await prompt.prompt(); return true; } catch { return false; }
    },
  };
  // O shell já deve estar usável mesmo se o módulo principal nunca executar.
  document.body.classList.add('web-viewer');
  document.documentElement.classList.add('web-shell');
  document.querySelector('#btn-create-toggle').hidden = true;
  document.querySelector('.home-brand p').textContent = 'Entre para conversar, falar e assistir à live da galera.';
  const join = document.querySelector('#btn-join');
  join.disabled = true;
  const entry = document.createElement('p');
  entry.id = 'pwa-entry-status'; entry.className = 'muted small'; entry.setAttribute('role', 'status');
  entry.textContent = 'Preparando a entrada na sala…';
  document.querySelector('#home-error').before(entry);
  let pending = true;
  const stop = () => {
    pending = false;
    clearTimeout(deadline);
    removeEventListener('error', scriptError, true);
  };
  const fail = () => {
    if (!pending) return;
    stop();
    entry.textContent = 'Não deu para carregar a entrada na sala. Recarregue e tente de novo.';
    join.textContent = 'Recarregar';
    join.onclick = () => location.reload();
    join.disabled = false;
  };
  const scriptError = (e) => { if (e.target?.matches?.('script[type="module"][src="client.js"]')) fail(); };
  // Cobre também download pendurado, exceção no módulo e importação que nunca resolve.
  const deadline = setTimeout(fail, 6000);
  addEventListener('error', scriptError, true);
  window.ResenhaEntry = {
    ready(enter) {
      if (!pending) return; // uma chegada tardia não troca o botão sob o dedo
      stop();
      entry.hidden = true;
      join.onclick = enter;
      join.disabled = false;
    },
    fail,
  };

  const offline = document.createElement('p');
  offline.id = 'pwa-offline'; offline.setAttribute('role', 'status');
  offline.textContent = 'Sem internet. Volte à rede para entrar na sala.';
  document.querySelector('.home-main').prepend(offline);
  const showConnection = () => { offline.hidden = navigator.onLine; };
  addEventListener('online', showConnection); addEventListener('offline', showConnection); showConnection();

  const serviceWorker = navigator.serviceWorker;
  if (!serviceWorker) return;
  let asked = false, reloading = false;
  const showUpdate = (reg) => {
    if (document.getElementById('pwa-update')) return;
    const b = document.createElement('button');
    b.id = 'pwa-update'; b.type = 'button'; b.textContent = 'Nova versão · atualizar';
    b.onclick = () => {
      if (!reg.waiting) return b.remove();
      asked = true; b.disabled = true; b.textContent = 'Atualizando…';
      reg.waiting.postMessage('atualizar');
    };
    document.body.appendChild(b);
  };
  serviceWorker.addEventListener('controllerchange', () => {
    // O primeiro controle e a atualização pedida por outra aba não derrubam esta call.
    document.getElementById('pwa-update')?.remove();
    if (asked && !reloading) { reloading = true; location.reload(); }
  });
  serviceWorker.register('sw.js', { scope: './' }).then((reg) => {
    const check = () => { if (reg.waiting && serviceWorker.controller) showUpdate(reg); };
    check();
    reg.addEventListener('updatefound', () => {
      reg.installing?.addEventListener('statechange', check);
    });
    const update = () => { if (navigator.onLine) reg.update().then(check).catch(() => {}); };
    document.addEventListener('visibilitychange', () => { if (!document.hidden) update(); });
    addEventListener('online', update);
    setInterval(update, 30 * 60 * 1000);
  }).catch((e) => console.warn('[pwa] service worker', e));
})();
