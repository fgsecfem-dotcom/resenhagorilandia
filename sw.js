// Resenha PWA · service worker.
// 1) Guarda os arquivos do app para abrir rápido (e atualiza quando sai versão nova: a página pergunta antes de trocar).
// 2) Pedidos para ".../tun/..." (fotos, anexos, banner, upload) vão para a página, que busca pelo túnel até o anfitrião.
const VERSION = "3.0.0-b6862f4f13";
const CACHE = 'resenha-pwa-' + VERSION;
const FILES = ["","acesso.css","acesso.js","ambient.js","boot-card.js","boot.js","brand.svg","chat-mentions.js","chat-reactions.css","chat-reactions.js","chat-search.js","chat-state.js","client-identity.js","client.js","command-controller.js","dm-storage.js","entrada.css","first-tips.js","fonts.css","fonts/Alegreya-italic-variable.woff2","fonts/Alegreya-variable.woff2","fonts/AlegreyaSC-500.woff2","fonts/AlegreyaSC-700.woff2","fonts/Barlow-400.woff2","fonts/Barlow-500.woff2","fonts/Barlow-600.woff2","fonts/Barlow-700.woff2","fonts/BarlowCondensed-italic-600.woff2","fonts/BarlowCondensed-italic-800.woff2","fonts/BarlowCondensed-italic-900.woff2","fonts/Figtree-OFL.txt","fonts/Figtree-variable.ttf","fonts/KronaOne.woff2","fonts/OFL-temas.txt","fonts/PirataOne.woff2","fonts/PublicSans-variable.woff2","fonts/Rubik-variable.woff2","fonts/SpaceGrotesk-variable.woff2","fonts/VT323.woff2","format-utils.js","glass.css","home.css","icon.png","icon.svg","icons.js","index.html","invite.mjs","manifest.webmanifest","mobile-setup.css","mobile.css","mobile.js","motion.js","mqtt.min.js","nav.css","overlay-client.js","overlay-ui.css","performance.js","pipoca.js","pwa-boot.js","pwa-icon-180.png","pwa-icon-192.png","pwa-icon-512.png","pwa-maskable-512.png","pwa.js","release-news.js","room-ui.css","room-ui.js","room.css","sala.css","screen-startup.js","settings-page.js","skins/ape.css","skins/ape.js","skins/caderno.css","skins/caderno.js","skins/mergulho.css","skins/mergulho.js","skins/news-conexao.webp","skins/news-espera.webp","skins/news-jogo.webp","skins/news-microfone.webp","skins/news-sala.webp","skins/sintonia.css","skins/sintonia.js","skins/skins.css","skins/skins.js","skins/thumb-ape.webp","skins/thumb-caderno.webp","skins/thumb-mergulho.webp","skins/thumb-resenha.webp","skins/thumb-sintonia.webp","skins/thumb-vidro.webp","styles-stitch.css","styles-v11.css","styles-v12.css","styles.css","themes-pro.css","themes.js","tunnel.js","turn.js","ui.css","usage.mjs","vendor/ns/LICENSE","vendor/ns/index.js","vendor/ns/rnnoise.wasm","vendor/ns/rnnoiseWorklet.js","vendor/ns/rnnoise_simd.wasm","voice-check.js","worklets/voice-fx.js"];
const BASE = new URL('./', self.location).pathname;

self.addEventListener('install', (e) => {
  // Uma versão só fica disponível se a interface inteira puder abrir offline.
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => BASE + f))));
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('resenha-pwa-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('message', (e) => { if (e.data === 'atualizar') self.skipWaiting(); });

async function viaTunnel(event) {
  const req = event.request, url = new URL(req.url);
  const client = (event.clientId && await self.clients.get(event.clientId)) || (await self.clients.matchAll({ type: 'window' }))[0];
  if (!client) return new Response('', { status: 503 });
  const body = ['GET', 'HEAD'].includes(req.method) ? null : await req.arrayBuffer();
  const headers = [...req.headers].filter(([k]) => /^(range|content-type|if-none-match|if-modified-since)$/i.test(k));
  const ch = new MessageChannel();
  // O corpo chega aos pedaços (stream): anexos grandes tocam sem ficar inteiros na memória do celular.
  let ctrl = null; const early = [];
  const push = (d) => {
    if (!ctrl) return early.push(d);
    try {
      if (d.t === 'chunk') ctrl.enqueue(new Uint8Array(d.body));
      else if (d.t === 'end') ctrl.close();
      else if (d.t === 'abort') ctrl.error(new Error(d.error || 'interrompido'));
    } catch {}
  };
  const stream = new ReadableStream({ start(c) { ctrl = c; for (const d of early.splice(0)) push(d); }, cancel() { try { ch.port1.close(); } catch {} } });
  const reply = new Promise((res) => {
    const t = setTimeout(() => res({ error: 'tempo' }), 130000);
    ch.port1.onmessage = (m) => {
      const d = m.data || {};
      if (d.t === 'head' || d.t === 'error' || !d.t) { clearTimeout(t); res(d); } // sem "t": página antiga, resposta inteira
      else push(d);
    };
  });
  client.postMessage({ t: 'tun-fetch', stream: true, method: req.method, path: url.pathname.slice((BASE + 'tun').length) + url.search, headers, body }, [ch.port2, ...(body ? [body] : [])]);
  const r = await reply;
  if (r.error) return new Response('', { status: 502, statusText: r.error });
  const empty = [101, 204, 205, 304].includes(r.status) || req.method === 'HEAD';
  const out = empty ? null : r.t === 'head' ? stream : r.body;
  return new Response(out, { status: r.status, statusText: r.statusText, headers: r.headers });
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith(BASE + 'tun/')) return event.respondWith(viaTunnel(event));
  if (event.request.method !== 'GET' || !url.pathname.startsWith(BASE)) return;
  // Só os arquivos desta versão, nunca uma versão que ainda está esperando.
  event.respondWith((async () => {
    const options = { cacheName: CACHE, ignoreSearch: event.request.mode === 'navigate' };
    const hit = await caches.match(event.request, options).catch(() => null);
    if (hit) return hit;
    try { return await fetch(event.request); }
    catch {
      if (event.request.mode !== 'navigate') return Response.error();
      const app = await caches.match(BASE + 'index.html', options).catch(() => null);
      if (app) return app;
      // O sistema pode liberar o cache quando o armazenamento estiver cheio.
      return new Response(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><title>Resenha · Sem internet</title><style>body{background:#0e0f13;color:#f5f4f2;font:16px system-ui;margin:3rem max(1.25rem,env(safe-area-inset-left))}a{color:#ffb36b;display:inline-grid;align-items:center;min-height:44px}</style><main><h1>Sem internet</h1><p>Conecte-se à rede para voltar à sala.</p><a href="./">Tentar novamente</a></main></html>`, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    }
  })());
});
