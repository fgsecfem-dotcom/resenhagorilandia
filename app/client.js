import { createDMStorage } from './dm-storage.js';
import { createCommandController } from './command-controller.js';
import { esc, clamp, fmtCode } from './format-utils.js';
import { setScreenRemoteDescription } from './screen-startup.js';
import { createRoomUI } from './room-ui.js';
import { createMusic } from './music.js';
import { createOverlayClient } from './overlay-client.js';
import { badgeText, createUnread } from './chat-state.js';
import { mentionMatches, mentionContext, mentionSuggestions } from './chat-mentions.js';
import { createChatSearch } from './chat-search.js';
import { clientIdentitySecret } from './client-identity.js';
import { readVoiceStats, classifyVoice, patchVoiceQuality, micCaptureIssue, micTrackIssue, micLevelIssue, micHint, diagnoseVoice } from './voice-check.js';
// Resenha: cliente (UI + voz WebRTC + chat + DJ). Módulo ES.
let RnnoiseWorkletNode;
let roomUI = null;

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const native = window.resenhaNative || null;
let overlayClient = null; // ilha por cima do jogo (criada depois da música)
const DJ_ID = 'dj-resenha';
const DJ_NAME = 'DJ Resenha';
const WEB_VIEWER = !native && location.protocol.startsWith('http');
const WEB_VOICE = WEB_VIEWER && window.isSecureContext && !!navigator.mediaDevices?.getUserMedia;
let mobileUI = null, roomMenuBack, ctxBack;
// The web viewer also works over LAN HTTP, where AudioWorkletNode is unavailable.
// 2.4: o celular (com voz) também carrega o filtro de ruído com IA; se falhar, a call segue sem ele.
if ((native || WEB_VOICE) && typeof AudioWorkletNode === 'function') { try { ({ RnnoiseWorkletNode } = await import('./vendor/ns/index.js')); } catch (e) { console.warn('rnnoise', e); } }

// ---------------- Persistência ----------------
const LS = {
  get(k, d) { try { const v = localStorage.getItem('resenha.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('resenha.' + k, JSON.stringify(v)); return true; } catch (e) { console.warn('Não foi possível salvar preferência local:', k, e.name); return false; } },
};
const COLORS = ['#5865f2', '#eb459e', '#57f287', '#fee75c', '#ed4245', '#f47b67', '#3ba55c', '#faa61a', '#9b59b6', '#1abc9c'];
const me = LS.get('profile', { name: '', color: COLORS[Math.floor(Math.random() * COLORS.length)], avatar: null });
const SHORTCUTS = {
  mute: ['keyMute', 'Mutar/desmutar microfone'], deafen: ['keyDeafen', 'Mutar som e microfone'],
  ptt: ['keyPtt', 'Apertar para falar'], share: ['keyShare', 'Compartilhar/parar tela'], leave: ['keyLeave', 'Sair da call'],
  chat: ['keyChat', 'Abrir/fechar chat'], liveFull: ['keyLiveFull', 'Tela cheia da live'],
};
const settings = Object.assign({
  mutedRooms: {}, doNotDisturb: false,
  inputDevice: 'default', outputDevice: 'default', micGain: 100, autoSens: true, threshold: -55,
  aiNoise: true, vadSens: 60, echoCancellation: true, autoGain: true, sounds: true,
  voiceFx: 'normal', pitchSemis: 0, theme: 'resenha', themeColor: 'auto', stageStyle: 'roda',
  ...Object.fromEntries(Object.values(SHORTCUTS).map(([k]) => [k, ''])), pttRelease: 0, chatWidth: 360, sidebarWidth: 264,
  layout: ['sidebar', 'call', 'chat'], tileOrder: [], pipCorner: 'br', fontScale: 100, compact: false, reduceMotion: 'auto', keepAnimatingInBackground: false, appIcon: 'quentinha', translucent: true,
  userVolumes: {}, userMuted: {}, streamVolumes: {}, perfTelemetry: true, gameModeEnabled: false,
}, LS.get('settings', {}));
// Migração do antigo padrão desligado; o desligado explícito da nova opção é preservado.
if (!LS.get('motionAuto', false)) { if (settings.reduceMotion === false) settings.reduceMotion = 'auto'; LS.set('settings', settings); LS.set('motionAuto', true); }
const systemReducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const applyReduceMotion = () => {
  if (window.resenhaMotion?.setPreference) return window.resenhaMotion.setPreference(settings.reduceMotion);
  document.documentElement.classList.toggle('reduce-motion', settings.reduceMotion === 'auto' ? systemReducedMotion.matches : settings.reduceMotion === true);
};
applyReduceMotion();
if (!window.resenhaMotion?.setPreference) systemReducedMotion.addEventListener('change', applyReduceMotion);
globalThis.PIPOCA?.applyLogo(settings.appIcon); // logo da interface na variação escolhida
if ('noiseSuppression' in settings) { settings.aiNoise = settings.noiseSuppression; delete settings.noiseSuppression; }
// O padrão antigo (IA ligada, sem escolha de filtro) passa para o RNNoise.
function noiseModeFromSettings(saved) { return saved.noiseMode === 'dfn' ? 'dfn' : 'rnnoise'; }
settings.noiseMode = noiseModeFromSettings(settings);
const saveSettings = () => LS.set('settings', settings);
// 1.6 layout: move untouched old default widths (440/240) to the new ones once; custom widths stay.
if (!LS.get('layout16', false)) { if (settings.chatWidth === 440) settings.chatWidth = 360; if (settings.sidebarWidth === 240) settings.sidebarWidth = 264; saveSettings(); LS.set('layout16', true); }
// Legacy id for older hosts and election tie-breaking. Updated hosts derive the
// public participant id from IDENTITY_SECRET, preserving it across host transfer.
const CID = LS.get('cid') || (() => { const c = [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, '0')).join(''); LS.set('cid', c); return c; })();
const IDENTITY_SECRET = clientIdentitySecret(LS, crypto);
// Per-connection key for banner uploads and reconnecting to legacy hosts.
// Per tab, survives reloads; never shared in public room data.
const sessionResume = () => { if (S.resume) return S.resume; try { return sessionStorage.getItem('resenha.resume') || undefined; } catch { return undefined; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const FX = {
  normal: { name: 'Normal', semis: 0, robot: 0 },
  grave: { name: 'Grave', semis: -4, robot: 0 },
  monstro: { name: 'Monstro', semis: -8, robot: 0 },
  agudo: { name: 'Agudo', semis: 4, robot: 0 },
  esquilo: { name: 'Esquilo', semis: 9, robot: 0 },
  robo: { name: 'Robô', semis: 0, robot: 0.85 },
  demonio: { name: 'Demônio', semis: -10, robot: 0.35 },
  custom: { name: 'Personalizado', semis: null, robot: 0 },
};

// ---------------- Estado ----------------
const S = {
  ws: null, addr: null, base: '', token: '', myId: null, turn: null, isHost: false, hostKey: null, password: '',
  users: new Map(), roomName: '', serverOffset: 0, closing: false, reconnectTries: 0, lastPing: null, away: false,
  channels: [], history: {}, textChannel: null, unread: createUnread(), typing: new Map(),
  replyTo: null, editing: null, dj: null, djAvailable: false,
};
const V = {
  joined: false, channel: null, muted: LS.get('muted', false), deafened: LS.get('deafened', false), mutedBeforeDeafen: false,
  ctx: null, raw: null, src: null, micGain: null, rn: null, rnReady: false, dfn: null, dfnReady: false, nsAn: null, fx: null, analyser: null, gate: null, dest: null,
  gateOpen: false, gateHold: 0, vadOpen: false, vadLevel: 0,
  master: null, screenMaster: null, peers: new Map(), speaking: new Set(), selfLevel: -100,
  screen: null, screenSenders: new Map(), watching: new Map(), previewHidden: true,
  relayId: null, relayed: new Set(), relayVia: new Map(), relayOut: new Map(), directOnly: new Set(), // live relay, see routeViewer()
  windowVisible: true, focus: null, monitor: null,
  djAudio: null, djGain: null, djAnalyser: null, djTrack: null,
};
let pttPressed = false, pttTimer;
const heldMicBlocked = () => !!settings.keyPtt && !pttPressed;
const micMuted = () => V.muted || V.deafened || heldMicBlocked();
const semisToRatio = (s) => Math.pow(2, s / 12);

// ---------------- Utilidades de UI ----------------
function toast(msg, type = '', ms = 3500) {
  for (const old of $$('#toasts .toast')) if (old.textContent === msg) old.remove();
  const t = document.createElement('div');
  t.className = 'toast ' + type; t.setAttribute('role', 'status');
  $('#toasts').appendChild(t);
  t.textContent = msg;
  globalThis.ResenhaA11y?.announce(msg);
  let remaining = ms, started = 0, timer;
  const resume = () => { started = performance.now(); timer = setTimeout(() => t.remove(), remaining); };
  t.addEventListener('pointerenter', () => { clearTimeout(timer); remaining = Math.max(0, remaining - (performance.now() - started)); });
  t.addEventListener('pointerleave', resume);
  resume();
}
function initials(name) { return (name || '?').trim().split(/\s+/).map((p) => p[0]).join('').slice(0, 2).toUpperCase() || '?'; }
function avatarHTML(u, cls = '') {
  if (u.bot || u.id === DJ_ID) return `<div class="avatar dj-av ${cls}">${icon('music', 18)}</div>`;
  const bg = u.avatar ? `background-image:url(${u.avatar})` : `background-color:${u.color || '#5865f2'};color:${window.avatarInk?.(u.color || '#5865f2', /\btile-av\b/.test(cls) ? 3 : 4.5) || '#fff'}`; // no avatar grande da call a letra é grande: 3:1 basta // inicial escura em fundo claro (amarelo, menta)
  return `<div class="avatar ${cls}" style="${esc(bg)}">${u.avatar ? '' : esc(initials(u.name))}</div>`;
}
function setAvatarEl(el, u) {
  el.style.backgroundImage = u.avatar ? `url(${u.avatar})` : '';
  el.style.backgroundColor = u.avatar ? '' : (u.color || '#5865f2');
  el.style.color = u.avatar ? '' : (window.avatarInk?.(u.color || '#5865f2') || '');
  el.textContent = u.avatar ? '' : initials(u.name);
}
function fmtSize(b) { if (b < 1024) return b + ' B'; if (b < 1048576) return (b / 1024).toFixed(1) + ' KB'; if (b < 1073741824) return (b / 1048576).toFixed(1) + ' MB'; return (b / 1073741824).toFixed(2) + ' GB'; }
function fmtTime(ts) {
  const d = new Date(ts), now = new Date();
  const hm = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return hm;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Ontem às ' + hm;
  return d.toLocaleDateString('pt-BR') + ' ' + hm;
}
function fmtDur(ms) { const s = Math.max(0, Math.floor(ms / 1000)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); }
const serverNow = () => Date.now() + S.serverOffset;
function copy(text) { navigator.clipboard.writeText(text).then(() => toast('Copiado!', 'ok', 1500)); }

function openModal(html, { wide = false, onClose, cls = '', label = '', opener = document.activeElement } = {}) {
  if (!WEB_VIEWER && roomUI && cls === 'dm-panel') return roomUI.dmModal(html, {onClose});
  if (!WEB_VIEWER && roomUI && cls === 'dj-modal') return roomUI.floatingModal(html, {onClose});
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `<div class="modal ${wide ? 'wide' : ''} ${cls}">${html}</div>`;
  const root = $('#modal-root'), modal = ov.firstElementChild;
  let closed = false, untrack;
  const dialog = label || WEB_VIEWER;
  const top = () => [...root.children].filter((x) => !x.inert).at(-1) === ov;
  const focusables = () => $$('button, [href], input, select, textarea, summary, [tabindex]', modal)
    .filter((x) => x.tabIndex >= 0 && !x.matches(':disabled') && x.getClientRects().length && getComputedStyle(x).visibility === 'visible');
  const initial = () => ($('[data-close]', modal) || focusables()[0] || modal).focus({ preventScroll: true });
  const onFocus = (e) => { if (top() && !ov.contains(e.target)) initial(); };
  const close = () => {
    if (closed) return;
    closed = true; ov.inert = true;
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('focusin', onFocus);
    if (!WEB_VIEWER && globalThis.resenhaMotion?.closeOverlay) globalThis.resenhaMotion.closeOverlay(ov); else ov.remove();
    untrack?.();
    onClose?.();
    if (dialog || opener?.closest('.settings-dialog')) opener?.focus({ preventScroll: true });
  };
  const onKey = (e) => {
    if (!top()) return;
    if (e.key === 'Escape' && !e.target.closest?.('.kbd.rec')) { e.preventDefault(); e.stopPropagation(); close(); }
    if (!dialog || e.key !== 'Tab') return;
    const items = focusables(), i = items.indexOf(document.activeElement);
    if (i === -1 || i === (e.shiftKey ? 0 : items.length - 1)) {
      e.preventDefault(); (items[e.shiftKey ? items.length - 1 : 0] || modal).focus();
    }
  };
  if (dialog) {
    modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true'); modal.tabIndex = -1;
    if (label) modal.setAttribute('aria-labelledby', label);
    else modal.setAttribute('aria-label', $('h2', modal)?.textContent || 'Resenha');
  }
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) { if (label) e.preventDefault(); close(); } });
  document.addEventListener('keydown', onKey, true);
  root.appendChild(ov);
  $$('[data-close]', ov).forEach((b) => (b.onclick = close));
  if (dialog) document.addEventListener('focusin', onFocus);
  if (dialog || opener?.closest('.settings-dialog')) initial();
  untrack = mobileUI?.track(close);
  return { el: ov, close };
}
function promptModal(title, { value = '', placeholder = '', ok = 'Salvar', extra = '', inputType='text', maxLength=32 } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const m = openModal(`<header><div><h2>${esc(title)}</h2></div><button class="icon-btn" data-close>${icon('x')}</button></header>
      <div class="body">${extra}<div class="field"><input id="pm-in" type="${inputType==='password'?'password':'text'}" maxlength="${maxLength}" value="${esc(value)}" placeholder="${esc(placeholder)}"></div></div>
      <footer><button class="btn" data-close>Cancelar</button><button class="btn primary" id="pm-ok">${esc(ok)}</button></footer>`, { onClose: () => { if (!done) resolve(null); } });
    const inp = $('#pm-in', m.el); inp.focus(); inp.select();
    const go = () => { done = true; const r = { value: inp.value.trim(), el: m.el }; m.close(); resolve(r); };
    $('#pm-ok', m.el).onclick = go;
    inp.onkeydown = (e) => { if (e.key === 'Enter') go(); };
  });
}
function confirmModal(title, text, ok = 'Confirmar', danger = true) {
  return new Promise((resolve) => {
    let done = false;
    const m = openModal(`<header><div><h2>${esc(title)}</h2><p>${text}</p></div></header>
      <footer><button class="btn" data-close>Cancelar</button><button class="btn ${danger ? 'danger' : 'primary'}" id="cm-ok">${esc(ok)}</button></footer>`, { onClose: () => { if (!done) resolve(false); } });
    $('#cm-ok', m.el).onclick = () => { done = true; m.close(); resolve(true); };
  });
}

// Menu de contexto genérico
let ctxOrigin, ctxRevision = 0;
function showMenu(e, html, bindFn) {
  ctxRevision++;
  ctxOrigin = e.origin || window.ResenhaA11y.originFor(e.target);
  e.preventDefault(); e.stopPropagation();
  const menu = $('#ctx-menu');
  ctxBack ||= mobileUI?.track(() => hideMenu(true));
  menu.inert = false;
  menu.innerHTML = html;
  menu.classList.toggle('has-card', !!menu.querySelector('.pcard')); // size the profile card before placing it
  menu.classList.remove('hidden');
  const r = menu.getBoundingClientRect();
  menu.style.left = clamp(e.clientX, 4, innerWidth - r.width - 4) + 'px';
  menu.style.top = clamp(e.clientY, 4, innerHeight - r.height - 4) + 'px';
  globalThis.resenhaMotion?.popIn(menu); // nasce do nome ou avatar clicado
  bindFn && bindFn(menu);
  window.ResenhaA11y.contextMenu(menu, hideMenu);
}
function hideMenu(restoreFocus = false) {
  const menu = $('#ctx-menu'); if (menu.classList.contains('hidden')) return;
  ctxBack?.(); ctxBack = null;
  const revision = ++ctxRevision, origin = ctxOrigin;
  if (restoreFocus || menu.contains(document.activeElement)) window.ResenhaA11y.restore(origin);
  menu.inert = true;
  const hide = () => { if (revision === ctxRevision) menu.classList.add('hidden'); };
  if (globalThis.resenhaMotion?.popOut) globalThis.resenhaMotion.popOut(menu, hide); else hide();
}

// ---------------- Sons (sintetizados) ----------------
let sfxCtx = null;
function sfx(kind) {
  if (!settings.sounds) return;
  try {
    if (!sfxCtx) { sfxCtx = new AudioContext(); if (settings.outputDevice !== 'default' && sfxCtx.setSinkId) sfxCtx.setSinkId(settings.outputDevice).catch(() => {}); }
    const seq = { join: [[523, 0], [784, .09]], leave: [[784, 0], [523, .09]], mute: [[440, 0], [330, .07]], unmute: [[330, 0], [440, .07]], msg: [[880, 0], [1175, .06]], mention: [[988, 0], [1319, .07], [1568, .14]], share: [[523, 0], [659, .07], [784, .14]], shareEnd: [[784, 0], [659, .07], [523, .14]] }[kind] || [[600, 0]];
    const t0 = sfxCtx.currentTime + 0.01;
    for (const [f, dt] of seq) {
      const o = sfxCtx.createOscillator(), g = sfxCtx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0, t0 + dt); g.gain.linearRampToValueAtTime(0.12, t0 + dt + 0.01); g.gain.exponentialRampToValueAtTime(0.001, t0 + dt + 0.16);
      o.connect(g).connect(sfxCtx.destination); o.start(t0 + dt); o.stop(t0 + dt + 0.18);
    }
  } catch {}
}

// ---------------- Prévia de quem está na sala (antes de entrar) ----------------
// Só leitura: native.rooms.inspect sonda o código sem entrar na sala, com limite de ~3 s. Sem resposta, não mostra ponto.
const presenceCache = new Map(), presenceRequests = new Map();
const PRESENCE_TTL = 20000;
const previewVisible = () => document.visibilityState === 'visible' && !$('#home').classList.contains('hidden');
const validPreviewCode = (raw) => /^[a-z0-9]{4}-?[a-z0-9]{4}$/i.test(String(raw || '').trim());
function inspectRoom(code) {
  if (!native?.rooms?.inspect || !previewVisible() || !validPreviewCode(code)) return Promise.resolve(null);
  const key = normCode(code);
  if (presenceRequests.has(key)) return presenceRequests.get(key);
  const request = (async () => {
    const res = await native.rooms.inspect(key, { presence: true, cover: true });
    if (!res || res.state === 'unknown') { presenceCache.delete(key); return null; }
    const entry = { at: Date.now(), state: res.state, presence: res.presence ?? null };
    presenceCache.set(key, entry);
    if (presenceCache.size > 64) presenceCache.delete(presenceCache.keys().next().value);
    return entry;
  })().catch(() => { presenceCache.delete(key); return null; }).finally(() => presenceRequests.delete(key));
  presenceRequests.set(key, request);
  return request;
}
// 'Felipe, Ana +2 · Lobby'
function presenceLine(p) {
  if (!p.total) return 'Ninguém na sala';
  if (!p.people.length) return p.total + (p.total === 1 ? ' pessoa na sala' : ' pessoas na sala');
  const shown = p.people.slice(0, 2).map((x) => x.name), rest = p.total - shown.length;
  return shown.join(', ') + (rest > 0 ? ' +' + rest : '') + (p.channel && p.inCall ? ' · ' + p.channel : '');
}
// '5 na sala · 3 na call · Felipe ao vivo'
function presenceCounts(p) {
  const parts = [p.total + ' na sala', p.inCall + ' na call'];
  const live = p.people.filter((x) => x.live);
  if (live.length === 1 && p.live <= 1) parts.push(live[0].name + ' ao vivo'); else if (p.live) parts.push(p.live + ' ao vivo');
  return parts.join(' · ');
}
function presenceStack(p, max = 4) {
  const shown = p.people.slice(0, max), more = p.total - shown.length;
  if (!shown.length) return '';
  return '<span class="pv-stack" aria-hidden="true">' + shown.map((x) => `<i class="pv-av" style="--c:${esc(x.color)}" title="${esc(x.name)}">${x.avatar ? `<img src="${esc(x.avatar)}" alt="">` : esc(x.initial || initials(x.name))}</i>`).join('') + (more > 0 ? `<i class="pv-more">+${more}</i>` : '') + '</span>';
}
const presenceDot = (p) => `<i class="pv-dot${p.inCall ? ' on' : ''}" title="${p.inCall ? 'Gente na call' : 'Ninguém na call'}"></i>`;

// Linha de status da tela inicial: altura reservada (o layout não pula), spinner de 14 px e vermelho só em falha confirmada.
let lastHomeStatus = '';
function setHomeStatus(text, o = {}) {
  const el = $('#home-error'); if (!el) return;
  el.replaceChildren();
  el.classList.toggle('neutral', !!(o.busy || o.note)); el.classList.toggle('busy', !!o.busy);
  if (text) { const s = document.createElement('span'); s.className = 'st-text'; s.textContent = text; el.append(s); }
  for (const a of o.actions || []) { const b = document.createElement('button'); b.type = 'button'; b.className = 'st-btn'; b.textContent = a.label; b.onclick = a.fn; el.append(b); }
  lastHomeStatus = el.textContent;
}
// Se outro trecho escrever direto no texto, o estilo neutro/spinner some junto.
(() => { const el = document.getElementById('home-error'); if (el) new MutationObserver(() => { if (el.textContent !== lastHomeStatus) el.classList.remove('neutral', 'busy'); }).observe(el, { childList: true, characterData: true, subtree: true }); })();

let roomsRenderToken=0;
let shownRooms = [];
let storedRooms = [], savingRoomFailed = false, staleRoomWarned = false;
async function renderMyRooms(check=false) {
  if(!native?.rooms)return;
  const token=++roomsRenderToken;
  storedRooms=await native.rooms.list();
  const showOld=!!renderMyRooms.showOld,rooms=showOld?storedRooms:visibleRooms(storedRooms),hiddenCount=storedRooms.length-visibleRooms(storedRooms).length;
  const root=$('#my-rooms');if(!root)return;
  root.classList.toggle('hidden',!storedRooms.length);
  shownRooms=rooms;
  // Fileira de cards (estilo Apple TV): arte com a cor ou o ícone da sala, nome, status e botão.
  root.innerHTML='<h2>Minhas salas</h2><div class="shelf-wrap"><button class="shelf-arrow prev" aria-label="Salas anteriores">'+icon('chevronLeft',18)+'</button><div class="room-shelf">'+rooms.map((r,i)=>`<div class="saved-room ${r.look?.cover ? 'has-cover' : ''}" data-room-row="${i}" style="--room-color:${r.look?.color || serverColor(r.code)}${r.look?.cover ? `;--room-cover:url('${esc(r.look.cover)}')` : ''}"><button class="saved-room-hide" data-hide-room="${esc(normCode(r.code))}" title="Ocultar esta sala da lista (não apaga nada)" aria-label="Ocultar sala">${icon('x',13)}</button><div class="saved-room-art">${r.icon?`<img src="${esc(r.icon)}" alt="">`:`<span class="saved-room-badge" aria-hidden="true">${esc(initials(r.name))}</span>`}${normCode(r.code)===favoriteCode()?`<i class="saved-room-fav" title="Abre ao iniciar">${icon('star',11)}</i>`:''}<span class="saved-room-live" data-room-live="${i}" hidden>Ao vivo</span></div><div class="saved-room-info"><b>${esc(r.name)}</b><span class="saved-room-status" data-room-status="${i}" title="${esc(fmtCode(r.code))}">${check?'Procurando…':esc(fmtCode(r.code))}</span><div class="saved-room-pv" data-room-pv="${i}"></div></div><button class="btn" data-open-room="${i}">Abrir sala</button></div>`).join('')+'</div><button class="shelf-arrow next" aria-label="Mais salas">'+icon('chevronLeft',18)+'</button></div>'
    +(hiddenCount&&!showOld?`<button class="rooms-old" data-rooms-old>Mostrar ${hiddenCount} ${hiddenCount===1?'sala oculta':'salas ocultas'}</button>`:showOld&&hiddenCount?'<button class="rooms-old" data-rooms-old>Esconder salas antigas</button>':'');
  root.classList.toggle('hidden',!rooms.length&&!hiddenCount);
  $$('[data-hide-room]',root).forEach(b=>b.onclick=(e)=>{e.stopPropagation();const h=new Set(LS.get('hiddenRooms',[]));h.add(b.dataset.hideRoom);LS.set('hiddenRooms',[...h]);renderMyRooms();refreshStoredRooms();});
  $('[data-rooms-old]',root)?.addEventListener('click',()=>{renderMyRooms.showOld=!showOld;if(renderMyRooms.showOld)LS.set('hiddenRooms',[]);renderMyRooms(true);});
  setupShelf($('.shelf-wrap',root));
  $$('[data-open-room]',root).forEach(b=>b.onclick=()=>openStoredRoom(rooms[+b.dataset.openRoom]));
  $$('[data-room-row]',root).forEach(c=>c.onclick=(e)=>{if(!e.target.closest('button'))$('[data-open-room]',c)?.click();}); // o card inteiro abre a sala
  renderRecent();
  paintCachedRooms();
  if(check)checkRoomsPresence(token);
}
// Pinta o cartão da sala com o que a sondagem trouxe (ou nada, se não houve resposta).
function paintRoom(i, entry) {
  const root = $('#my-rooms'), row = root && $(`[data-room-row="${i}"]`, root); if (!row) return;
  const status = $(`[data-room-status="${i}"]`, row), pv = $(`[data-room-pv="${i}"]`, row), live = $(`[data-room-live="${i}"]`, row), btn = $(`[data-open-room="${i}"]`, row);
  const p = entry?.presence, code = fmtCode(shownRooms[i]?.code);
  row.dataset.state = entry?.state || 'unknown';
  if (entry?.state === 'online' && p) status.innerHTML = presenceDot(p) + '<span>' + esc(presenceLine(p)) + '</span>';
  else status.textContent = entry?.state === 'online' ? 'Sala aberta' : entry?.state === 'offline' ? 'Sala fechada' : 'Sem resposta agora';
  status.title = p ? `${presenceLine(p)} · ${code}` : code;
  pv.innerHTML = p ? presenceStack(p) : '';
  live.hidden = !p?.live;
  const cover = p?.cover || shownRooms[i]?.look?.cover;
  if (cover) { row.style.setProperty('--room-cover', `url("${cover}")`); row.classList.add('has-cover'); }
  btn.textContent = entry?.state === 'online' ? 'Entrar' : 'Abrir sala'; btn.classList.toggle('primary', entry?.state === 'online');
}
function paintCachedRooms() {
  shownRooms.forEach((r, i) => { const hit = presenceCache.get(normCode(r.code)); if (hit && Date.now() - hit.at < PRESENCE_TTL) paintRoom(i, hit); });
}
let lastPresenceCheck = 0;
async function checkRoomsPresence(token) {
  if (!previewVisible()) return;
  lastPresenceCheck = Date.now();
  const list = shownRooms.slice(); let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const i = next++;
      if (token !== roomsRenderToken || !previewVisible()) return;
      const entry = await inspectRoom(list[i].code);
      if (token !== roomsRenderToken || !previewVisible()) return;
      paintRoom(i, entry);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
}
// Atualiza a cada ~20 s, só enquanto a tela inicial está visível.
let presenceBusy = false;
function refreshPresenceNow() {
  if (presenceBusy || !native?.rooms || !previewVisible()) return;
  presenceBusy = true;
  Promise.all([checkRoomsPresence(roomsRenderToken), refreshJoinPreview()]).catch(() => {}).finally(() => { presenceBusy = false; });
}
function startPresenceWatch() {
  setInterval(refreshPresenceNow, PRESENCE_TTL);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - lastPresenceCheck > PRESENCE_TTL) refreshPresenceNow(); });
}
// Cartão de quem digitou um código válido: nome, capa e quem está lá, antes de clicar em Entrar.
let joinPreviewToken = 0, previewDebounce;
function clearJoinPreview() {
  joinPreviewToken++;
  clearTimeout(previewDebounce);
  const box = $('#join-preview');
  if (box) { box.hidden = true; box.replaceChildren(); }
}
async function refreshJoinPreview() {
  const box = $('#join-preview'), field = $('#join-addr');
  if (!box || !field || !native?.rooms || pendingCodeJoin || pendingRoomOpen || !previewVisible() || !validPreviewCode(field.value)) return;
  const code = normCode(field.value), token = ++joinPreviewToken;
  const entry = await inspectRoom(code);
  if (token !== joinPreviewToken || normCode(field.value) !== code || !previewVisible()) return;
  if (!entry) { box.hidden = true; box.replaceChildren(); return; }
  const stored = storedRooms.find((r) => normCode(r.code) === code), p = entry.presence;
  if (entry.state === 'offline' && !stored) {
    box.hidden = false; box.className = 'join-preview note';
    box.textContent = 'Não achei essa sala agora. Confere o código com quem te convidou ou espera o anfitrião abrir.'; return;
  }
  const name = p?.name || stored?.name || 'Sala do Resenha', color = p?.color || stored?.look?.color || serverColor(code), cover = p?.cover || stored?.look?.cover || '';
  box.hidden = false; box.className = 'join-preview';
  box.innerHTML = `<span class="jp-art${cover ? ' has-cover' : ''}" style="--room-color:${esc(color)}${cover ? `;--room-cover:url('${esc(cover)}')` : ''}" aria-hidden="true">${cover ? '' : esc(initials(name))}</span>`
    + `<span class="jp-info"><b>${esc(name)}</b><span class="jp-counts">${entry.state === 'online' ? (p ? presenceDot(p) + esc(presenceCounts(p)) : 'Sala aberta') : 'Sala fechada · você pode abrir'}</span></span>`
    + (p && p.total ? presenceStack(p) : '') + (p && p.live > 0 ? '<span class="jp-live">Ao vivo</span>' : '');
}
let pendingRoomOpen = null;
async function openStoredRoom(room, { password: enteredPassword, fromCode = false } = {}) {
  if(!room||!native||!checkName()||pendingRoomOpen?.committing)return;
  if(S.away&&!await awayGuard(room.code))return;
  pendingCodeJoin?.();
  pendingRoomOpen?.cancel();
  const code=fmtCode(room.code), controller=new AbortController(), signal=controller.signal;
  let timer, resolveStop;
  const stop=new Promise(r=>{resolveStop=r;});
  const cancel=()=>{controller.abort();resolveStop();setHomeStatus('');};
  const retry=()=>openStoredRoom(room);
  const actions=[{label:'Tentar de novo',fn:retry},{label:'Cancelar',fn:cancel}];
  const active={cancel,committing:false}; pendingRoomOpen=active;
  const wait=promise=>Promise.race([promise,stop]);
  endBoot(); // os botões de status precisam ficar visíveis também na volta automática
  try {
    let password=enteredPassword ?? ($('#join-pass').value || $('#host-pass').value);
    setHomeStatus('Procurando a sala…',{busy:true,actions:[actions[1]]});
    timer=setTimeout(()=>{cancel();setHomeStatus('A sala está demorando para responder.',{note:true,actions});},8000);
    const hit=presenceCache.get(normCode(room.code));
    const result=!fromCode&&hit?.state==='online'&&Date.now()-hit.at<PRESENCE_TTL?{state:'online'}:await wait(native.rooms.claim({code:room.code,id:CID}));
    if(signal.aborted)return;
    if(result.state==='online'||result.state==='lost'){
      if(result.state==='lost')await wait(new Promise(r=>setTimeout(r,1200)));
      if(!signal.aborted)await wait(joinByCode(code,password,{signal,onStatus:(text)=>setHomeStatus(text,{busy:true,actions:[actions[1]]})}));
      return;
    }
    if(result.state==='unknown'){setHomeStatus('Não consegui localizar a sala agora.',{note:true,actions});return;}
    if(result.state!=='won')throw new Error('Não foi possível abrir esta sala.');
    clearTimeout(timer);
    if((room.configuration?.needsPassword||room.configuration?.legacyPasswordUnknown)&&!password){
      setHomeStatus('');
      const answer=await promptModal(room.configuration?.legacyPasswordUnknown?'Senha da sala antiga (deixe vazio se não havia)':'Senha original da sala',{placeholder:'Senha que vocês já usam',inputType:'password',maxLength:512});
      if(!answer||signal.aborted)return;
      password=answer.value;
    }
    active.committing=true;
    setHomeStatus('Abrindo a sala…',{busy:true});
    const snap=result.snapshot;
    const r=await native.startHost({roomName:snap.name,port:7777,autoPort:true,password,code:snap.code,restore:snap,resume:true});
    if(!r.ok)throw new Error(r.error);
    S.code=fmtCode(snap.code);S.isHost=true;S.hostKey=r.hostKey;S.viaCode=null;S.joinedAt=Date.now();S.epoch=0;S.forceGuest=false;
    connect(parseAddr('127.0.0.1:'+r.port),password,true);
    toast('Sala retomada com a revisão '+snap.revision+'. A cópia pode não conter as últimas mensagens do anfitrião anterior.','',8000);
  } catch(e){if(!signal.aborted)setHomeStatus(e.message,{actions});}
  finally{clearTimeout(timer);if(pendingRoomOpen===active)pendingRoomOpen=null;}
}

// ---------------- Servidores: fileira de bolinhas, favorito e ícone ----------------
// A "servidor" is a saved room (permanent code). The row lists them; the favourite opens on start.
const SERVER_COLORS=['#d6402b','#0369a1','#047857','#b45309','#be185d','#6a4bb3'];
const normCode=c=>String(c||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
const serverColor=c=>SERVER_COLORS[[...normCode(c)].reduce((a,ch)=>a+ch.charCodeAt(0),0)%SERVER_COLORS.length];
const favoriteCode=()=>LS.get('favoriteRoom','');
// Salas sem atividade há mais de ROOM_IDLE_DAYS dias somem das listas (nada é apagado; "Mostrar salas ocultas" traz de volta).
// O favorito, a sala atual e a última sala aberta sempre aparecem.
const ROOM_IDLE_DAYS=7;
function visibleRooms(list){
  const hidden=new Set(LS.get('hiddenRooms',[])),keep=new Set([favoriteCode(),normCode(S.code),normCode(LS.get('lastRoom',null)?.code)].filter(Boolean)),cutoff=Date.now()-ROOM_IDLE_DAYS*864e5;
  return list.filter(r=>{const c=normCode(r.code);return keep.has(c)||(!hidden.has(c)&&(Number(r.updatedAt)||0)>=cutoff);});
}
// Setas e pontas esmaecidas da fileira de salas, como as fileiras do Apple TV.
function setupShelf(wrap){
  const shelf=wrap?.querySelector('.room-shelf');if(!shelf)return;
  const prev=wrap.querySelector('.prev'),next=wrap.querySelector('.next');
  const update=()=>{const l=shelf.scrollLeft>4,r=shelf.scrollLeft+shelf.clientWidth<shelf.scrollWidth-4;shelf.classList.toggle('more-l',l);shelf.classList.toggle('more-r',r);prev.classList.toggle('on',l);next.classList.toggle('on',r);};
  const page=(d)=>shelf.scrollBy({left:d*Math.max(230,shelf.clientWidth-120)});
  prev.onclick=()=>page(-1);next.onclick=()=>page(1);
  shelf.addEventListener('scroll',update,{passive:true});
  shelf.addEventListener('wheel',(e)=>{if(Math.abs(e.deltaY)>Math.abs(e.deltaX)&&shelf.scrollWidth>shelf.clientWidth){e.preventDefault();shelf.scrollBy({left:e.deltaY});}},{passive:false});
  new ResizeObserver(update).observe(shelf);update();
}
// A lista de salas guardadas alimenta o menu da sala ("Suas salas") e a tela inicial.
async function refreshStoredRooms(){
  if(!native?.rooms)return;
  try{storedRooms=await native.rooms.list();}catch{}
}
// Início (a casa) abre a tela inicial SEM derrubar a call nem a live: a sala continua conectada ("fora da tela"),
// uma pílula "Na call · Lobby · Voltar" leva de volta e só "Sair da sala" desconecta de verdade.
async function goHome(focus){
  if (S.away) return;
  if ((S.myId || V.joined || S.addr) && !$('#main').classList.contains('hidden')) {
    S.away = true;
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    if (!S.away) return;
    closeRoomMenu();hideMenu();djPanel?.close();
    $('#main').classList.add('hidden');$('#home').classList.remove('hidden');$('#web-nav').classList.add('hidden');
    document.documentElement.classList.add('away');
    syncSkinSoon();renderAwayPill();
    if(native?.rooms)renderMyRooms(false);
    setTimeout(()=>$(focus||'#join-addr')?.focus({preventScroll:true}),50);
    return;
  }
  if (focus) $(focus)?.focus({preventScroll:true});
}
function backToRoom(){
  if(!S.away)return;
  S.away=false;document.documentElement.classList.remove('away');
  $('#away-pill')?.remove();
  $('#home').classList.add('hidden');$('#main').classList.remove('hidden');
  renderAll();renderChatHeader();layoutGrid();requestAnimationFrame(()=>{layoutGrid();document.querySelectorAll('#call .tile.is-screen').forEach((t)=>t.refreshFrame?.());});
}
function exitAway(){S.away=false;document.documentElement.classList.remove('away');$('#away-pill')?.remove();}
function renderAwayPill(){
  if(!S.away)return;
  let p=$('#away-pill');
  if(!p){
    p=document.createElement('div');p.id='away-pill';p.setAttribute('role','group');p.setAttribute('aria-label','Você continua na sala');
    p.innerHTML=`<button type="button" class="away-back"><span class="away-dot" aria-hidden="true"></span><span class="away-txt"></span><b>Voltar</b></button><button type="button" class="away-leave" title="Sair da sala" aria-label="Sair da sala">${icon('logout',16)}</button>`;
    document.body.append(p);
    $('.away-back',p).onclick=backToRoom;
    $('.away-leave',p).onclick=()=>leaveRoomAsked();
  }
  const where=V.joined?`Na call · ${chanById(V.channel)?.name||'call'}`:`Na sala · ${S.roomName||'sala'}`;
  $('.away-txt',p).textContent=where+(V.screen?' · ao vivo':'')+' · ';
  p.classList.toggle('in-call',!!V.joined);
}
// "Sair da sala" desconecta de verdade. Só pede confirmação (leve) quando você está na call.
async function leaveRoomAsked(){
  if(V.joined&&!await confirmModal('Sair da sala?','Você está na call. Sair da sala desconecta a call'+(V.screen?' e encerra sua live':'')+'.','Sair da sala',false))return;
  forgetLastRoom();
  await leaveRoom();
}
// Entrar em outra sala (ou na mesma) enquanto você está no Início: volta para a atual ou pede para sair dela.
async function awayGuard(code){
  if(!S.away)return true;
  if(code&&normCode(code)===normCode(S.code)){backToRoom();return false;}
  if(V.joined&&!await confirmModal('Trocar de sala?','Você está numa call. Entrar em outra sala sai dela.','Trocar',false))return false;
  forgetLastRoom();await leaveRoom();return true;
}
async function switchServer(code){
  const room=storedRooms.find(r=>normCode(r.code)===code);
  if(!room||code===normCode(S.code))return;
  if(V.joined&&!await confirmModal('Trocar de sala',`Você vai sair da call e entrar em ${esc(room.name)}.`,'Trocar',false))return;
  await leaveRoom();
  await openStoredRoom(room);
}
// On start the app opens the favourite, else the last server you were in (left via home or "Sair" clears it).
const rememberRoom=()=>{if(native?.rooms&&S.code)LS.set('lastRoom',{code:normCode(S.code),name:S.roomName||''});};
const forgetLastRoom=()=>LS.set('lastRoom',null);
// Card da sala para a tela de carregamento (boot-card.js): nome, cor, capa, ícone. Guarda só as 6 salas mais recentes.
function rememberRoomCard(){
  if(!native?.rooms||!S.code||!S.roomName)return;
  const code=normCode(S.code),look=S.roomLook||{},card={name:S.roomName,color:look.color||serverColor(code),about:look.about||'',cover:look.cover||'',icon:S.roomIcon||''};
  try{
    const prev=LS.get('card.'+code,null);if(prev&&JSON.stringify(prev)===JSON.stringify(card))return;
    LS.set('card.'+code,card);
    const idx=[code,...LS.get('cardIndex',[]).filter((c)=>c!==code)];
    for(const old of idx.slice(6))localStorage.removeItem('resenha.card.'+old);
    LS.set('cardIndex',idx.slice(0,6));
  }catch{}
}
function endBoot(){document.documentElement.classList.remove('booting');}
let startTried=false;
let pendingLaunchJoin = null;
async function openStartServer(){
  if(startTried)return;startTried=true;
  if(!native?.rooms||WEB_VIEWER)return endBoot();
  const intent=await native.launchIntent?.().catch(()=>null);
  if(intent?.type==='join'&&intent.code){
    const code=fmtCode(intent.code);
    $('#join-addr').value=code;
    endBoot();
    if(!me.name.trim()){pendingLaunchJoin=code;refreshJoinPreview();return;}
    return joinRoom(code,$('#join-pass').value);
  }
  if(!me.name.trim()&&intent?.type!=='host')return endBoot();
  if(intent?.type==='host'){endBoot();showCreate(true);return;}
  const code=intent?.type==='room'&&intent.code?normCode(intent.code):favoriteCode()||LS.get('lastRoom',null)?.code;
  const room=code&&(storedRooms.length?storedRooms:await native.rooms.list()).find(r=>normCode(r.code)===code);
  if(!room||$('#home').classList.contains('hidden'))return endBoot();
  await openStoredRoom(room);
  // Give the connection time to say hello; if it never does, show the home screen with the reason.
  for(let i=0;i<30&&$('#main').classList.contains('hidden');i++)await new Promise(r=>setTimeout(r,500));
  endBoot();
}
function toggleFavorite(){
  const code=normCode(S.code);if(!code)return;
  const on=favoriteCode()!==code;LS.set('favoriteRoom',on?code:'');LS.set('favoriteRoomName',on?S.roomName:'');
  toast(on?`${S.roomName} vai abrir quando você iniciar o Resenha.`:'O Resenha volta a abrir na página inicial.');
  refreshStoredRooms();
}
function pickServerIcon(){
  const inp=$('#avatar-input');inp.value='';
  inp.onchange=()=>{const f=inp.files[0];if(!f)return;const img=new Image();
    img.onload=()=>{const c=document.createElement('canvas');c.width=c.height=96;const s=Math.min(img.width,img.height);
      c.getContext('2d').drawImage(img,(img.width-s)/2,(img.height-s)/2,s,s,0,0,96,96);URL.revokeObjectURL(img.src);
      wsSend({t:'room',name:S.roomName,icon:c.toDataURL('image/jpeg',0.85)});};
    img.src=URL.createObjectURL(f);};
  inp.click();
}

// Personalizar sala (só o anfitrião): foto de capa do grupo, ícone, nome, descrição e cor. Todos veem na hora.
const ROOM_COLORS = ['#e0533a', '#f59e0b', '#10b981', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899', '#64748b'];
function shrinkImage(file, w, h, maxBytes) { // corta no centro para w×h e reduz até caber em maxBytes
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const k = Math.max(w / img.width, h / img.height), sw = w / k, sh = h / k;
      c.getContext('2d').drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, 0, 0, w, h);
      URL.revokeObjectURL(img.src);
      for (let q = 0.85; q >= 0.4; q -= 0.08) { const d = c.toDataURL('image/jpeg', q); if (d.length <= maxBytes) return resolve(d); }
      reject(new Error('A imagem ficou grande demais.'));
    };
    img.onerror = () => reject(new Error('Não consegui abrir essa imagem.'));
    img.src = URL.createObjectURL(file);
  });
}
function openRoomLook() {
  if (!S.isHost) return;
  const look = { ...(S.roomLook || {}) }; let name = S.roomName, iconData = S.roomIcon || '';
  const m = openModal(`<header><div><h2>Personalizar sala</h2><p>Todo mundo na sala vê as mudanças na hora.</p></div><button class="icon-btn" data-close>${icon('x')}</button></header>
    <div class="body room-look">
      <div class="rl-preview"><div class="rl-cover"></div><div class="rl-id"><span class="rl-icon"></span><div><b class="rl-name"></b><span class="rl-about muted small"></span></div></div></div>
      <div class="rl-actions"><button class="btn" id="rl-cover">Escolher foto de capa</button><button class="btn" id="rl-nocover">Remover capa</button><button class="btn" id="rl-icon">Escolher ícone</button><button class="btn" id="rl-noicon">Remover ícone</button></div>
      <div class="field"><label>Nome da sala</label><input id="rl-name" maxlength="40"></div>
      <div class="field"><label>Descrição <span class="muted">(até 140 letras)</span></label><input id="rl-about-in" maxlength="140" placeholder="Ex.: Os ranqueados de quinta"></div>
      <div class="field"><label>Cor da sala</label><div class="rl-colors">${ROOM_COLORS.map((c) => `<button class="rl-color" data-color="${c}" style="--c:${c}" aria-label="Cor ${c}"></button>`).join('')}<input type="color" id="rl-custom" title="Outra cor"></div></div>
      <p class="muted small" id="rl-err"></p>
    </div>
    <footer><button class="btn" data-close>Cancelar</button><button class="btn primary" id="rl-save">Salvar</button></footer>`, { wide: true });
  const el = m.el, $e = (q) => $(q, el);
  const pick = (cb) => { const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*'; inp.onchange = () => inp.files[0] && cb(inp.files[0]); inp.click(); };
  const paint = () => {
    const color = look.color || serverColor(S.code || S.roomName);
    $e('.rl-cover').style.background = look.cover ? `center/cover no-repeat url("${look.cover}")` : `linear-gradient(135deg, ${color}, color-mix(in srgb, ${color} 55%, #000))`;
    $e('.rl-icon').innerHTML = iconData ? `<img src="${iconData}" alt="">` : esc(initials(name || 'S'));
    $e('.rl-icon').style.background = color;
    $e('.rl-name').textContent = name || 'Sala'; $e('.rl-about').textContent = look.about || 'Sem descrição';
    $e('#rl-nocover').disabled = !look.cover; $e('#rl-noicon').disabled = !iconData;
    $$('.rl-color', el).forEach((b) => b.classList.toggle('sel', b.dataset.color === look.color));
  };
  $e('#rl-name').value = name; $e('#rl-about-in').value = look.about || ''; $e('#rl-custom').value = look.color || '#8b5cf6';
  $e('#rl-name').oninput = (e) => { name = e.target.value; paint(); };
  $e('#rl-about-in').oninput = (e) => { look.about = e.target.value; paint(); };
  $$('.rl-color', el).forEach((b) => b.onclick = () => { look.color = b.dataset.color; paint(); });
  $e('#rl-custom').oninput = (e) => { look.color = e.target.value; paint(); };
  const err = (t) => { $e('#rl-err').textContent = t || ''; };
  $e('#rl-cover').onclick = () => pick(async (f) => { try { err('Preparando a foto…'); look.cover = await shrinkImage(f, 960, 320, 185 * 1024); err(); paint(); } catch (e) { err(e.message); } });
  $e('#rl-nocover').onclick = () => { delete look.cover; paint(); };
  $e('#rl-icon').onclick = () => pick(async (f) => { try { iconData = await shrinkImage(f, 96, 96, 46 * 1024); err(); paint(); } catch (e) { err(e.message); } });
  $e('#rl-noicon').onclick = () => { iconData = ''; paint(); };
  $e('#rl-save').onclick = () => {
    const clean = {}; if (look.cover) clean.cover = look.cover; if ((look.about || '').trim()) clean.about = look.about.trim(); if (look.color) clean.color = look.color;
    if (!wsSend({ t: 'room', name: (name || '').trim() || S.roomName, icon: iconData, look: clean })) return err('Sem conexão com a sala.');
    m.close(); toast('Sala atualizada.', 'ok', 2500);
  };
  paint();
}

// ---------------- Tela inicial ----------------
function parseAddr(s) {
  s = String(s || '').trim().replace(/^(https?|wss?):\/\//i, '').replace(/\/.*$/, '');
  if (!s) return null;
  let host, port;
  if (s.startsWith('[')) { const m = /^\[([^\]]+)\](?::(\d+))?$/.exec(s); if (!m) return null; host = m[1]; port = m[2]; }
  else if ((s.match(/:/g) || []).length > 1) host = s;
  else [host, port] = s.split(':');
  port = Number(port) || 7777;
  if (!host) return null;
  const hf = host.includes(':') ? `[${host}]` : host;
  return { host, port, hf, text: `${hf}:${port}` };
}
const CODE_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode() {
  const r = crypto.getRandomValues(new Uint8Array(8));
  const s = [...r].map((b) => CODE_ABC[b % CODE_ABC.length]).join('');
  return s.slice(0, 4) + '-' + s.slice(4);
}
const looksLikeAddr = (s) => /[.:[]/.test(String(s || '').trim());

// Home: "Criar sala" abre o bloco de criar (fechado por padrão, como no Hub); a senha de entrada só aparece se a sala pedir.
function showCreate(open) { const box = $('#home-create'); if (!box) return; box.hidden = !open; $('#btn-create-toggle')?.setAttribute('aria-expanded', String(open)); if (open) $('#host-name')?.focus(); }
function showJoinPass() { const d = $('#join-more'); if (d) d.open = true; $('#join-pass').focus(); }
// Primeira vez: sem nome, o perfil vira um passo claro acima do código ('Como a galera te chama?'). Com nome, é só um popover.
function setupWelcome() {
  const d = $('#home-profile-d'); if (!d) return;
  const first = !me.name.trim();
  d.classList.toggle('first-run', first); d.closest('.home-top')?.classList.toggle('first-run', first);
  $('#welcome-ask').hidden = $('#welcome-go').hidden = !first;
  d.open = first;
  if (first) window.FirstTips?.prepare();
}
function closeWelcome() {
  const d = $('#home-profile-d'); d.classList.remove('first-run'); d.closest('.home-top')?.classList.remove('first-run');
  $('#welcome-ask').hidden = $('#welcome-go').hidden = true; d.open = false;
}
function finishWelcome() {
  if (!checkName()) return;
  $('#home-error').textContent = '';
  const code = pendingLaunchJoin; pendingLaunchJoin = null;
  if (code && $('#join-addr').value === code) return joinRoom(code, $('#join-pass').value);
  $('#join-addr').focus();
}
function initHome() {
  $('#home-name').value = me.name;
  $('#home-color').value = me.color;
  setAvatarEl($('#home-avatar'), me);
  $('#home-avatar').classList.add('avatar');
  const greet = () => { const h = new Date().getHours(), part = h >= 5 && h < 12 ? 'Bom dia' : h >= 12 && h < 18 ? 'Boa tarde' : 'Boa noite'; const g = $('#home-greeting'); if (g) g.textContent = me.name.trim() ? `${part}, ${me.name.trim()}` : part; };
  greet();
  $('#home-name').oninput = () => { me.name = $('#home-name').value; LS.set('profile', me); setAvatarEl($('#home-avatar'), me); greet(); };
  $('#home-avatar').onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#home-avatar').click(); } };
  $('#home-color').oninput = () => { me.color = $('#home-color').value; LS.set('profile', me); setAvatarEl($('#home-avatar'), me); };
  $('#home-avatar').onclick = () => pickAvatar(() => setAvatarEl($('#home-avatar'), me));
  const last = LS.get('lastHost', {});
  $('#host-name').value = last.name || '';
  $('#host-port').value = last.port || 7777;
  $('#btn-host').onclick = hostRoom;
  $('#btn-create-toggle').onclick = () => showCreate($('#home-create').hidden);
  setupWelcome();
  $('#welcome-go').onclick = finishWelcome;
  $('#home-name').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); finishWelcome(); } });
  // Popover do perfil (quando já existe nome): Esc e clique fora fecham.
  document.addEventListener('keydown', (e) => { const d = $('#home-profile-d'); if (e.key === 'Escape' && d?.open && !d.classList.contains('first-run') && !$('#home').classList.contains('hidden')) { d.open = false; d.querySelector('summary')?.focus(); } });
  document.addEventListener('pointerdown', (e) => { const d = $('#home-profile-d'); if (d?.open && !d.classList.contains('first-run') && !d.contains(e.target)) d.open = false; });
  $('#join-addr').addEventListener('input', () => {
    pendingCodeJoin?.();
    clearJoinPreview();
    if (validPreviewCode($('#join-addr').value)) previewDebounce = setTimeout(refreshJoinPreview, 350);
  });
  startPresenceWatch();
  if (!globalThis.RESENHA_PWA) $('#btn-join').onclick = () => joinRoom($('#join-addr').value, $('#join-pass').value);
  $('#join-addr').onkeydown = $('#join-pass').onkeydown = (e) => { if (e.key === 'Enter') $('#btn-join').click(); };
  if (!native) { $('#btn-host').disabled = true; $('#btn-host').textContent = 'Criar sala só no app'; }
  else native.version().then((v) => { $('#home-version').textContent = 'Resenha v' + v; });
  renderRecent();
  if(native?.rooms){
    native.rooms.import(LS.get('roomCodes',{})).then(()=>{renderMyRooms(true);openStartServer();}).catch(e=>{endBoot();throw e;}).catch(e=>toast('Não consegui ler as cópias de salas: '+e.message,'err'));
  } else $('#my-rooms').classList.add('hidden');
}
function renderRecent() {
  const list = LS.get('recent', []);
  // Sala que já aparece em "Minhas salas" não repete em "Recentes".
  const mine = new Set(shownRooms.map((r) => normCode(r.code)));
  const rows = list.map((r, i) => ({ r, i })).filter(({ r }) => looksLikeAddr(r.addr) || !mine.has(normCode(r.addr)));
  $('#recent').innerHTML = rows.length ? `<div class="field" style="margin:0"><label>Recentes</label></div>` + rows.map(({ r, i }) =>
    `<div class="recent-item" data-i="${i}"><span><b>${esc(r.name || 'Sala')}</b> <span class="muted small">${esc(r.addr)}</span></span><button type="button" class="x" data-x="${i}" title="Tirar da lista" aria-label="Tirar da lista">${icon('x', 16)}</button></div>`).join('') : '';
  const drop = (i) => { const l = LS.get('recent', []); l.splice(i, 1); LS.set('recent', l); renderRecent(); };
  $$('.recent-item', $('#recent')).forEach((el) => {
    el.onclick = (e) => {
      const i = +el.dataset.i;
      if (e.target.closest('[data-x]')) return drop(i);
      $('#join-addr').value = list[i].addr; joinRoom(list[i].addr, $('#join-pass').value);
    };
  });
}
function addRecent(addr, name) {
  const list = LS.get('recent', []).filter((r) => r.addr !== addr);
  list.unshift({ addr, name }); LS.set('recent', list.slice(0, 6));
}
function pickAvatar(done) {
  const inp = $('#avatar-input');
  inp.value = '';
  inp.onchange = () => {
    const f = inp.files[0]; if (!f) return;
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = c.height = 128;
      const s = Math.min(img.width, img.height);
      c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 128, 128);
      me.avatar = c.toDataURL('image/jpeg', 0.85); LS.set('profile', me);
      URL.revokeObjectURL(img.src); if (done) done(); sendProfile();
    };
    img.src = URL.createObjectURL(f);
  };
  inp.click();
}
function checkName() {
  if (!me.name.trim()) { setupWelcome(); $('#home-name').focus(); return false; }
  if ($('#home-profile-d').classList.contains('first-run')) { closeWelcome(); $('#home-error').textContent = ''; }
  return true;
}

async function hostRoom() {
  if (!checkName()||pendingRoomOpen?.committing) return;
  pendingCodeJoin?.();
  pendingRoomOpen?.cancel();
  const roomName = $('#host-name').value.trim() || `Sala do ${me.name}`;
  const port = Number($('#host-port').value) || 7777;
  const password = $('#host-pass').value;
  LS.set('lastHost', { name: $('#host-name').value.trim(), port });
  $('#btn-host').disabled = true; $('#home-error').textContent = '';
  const codes = LS.get('roomCodes', {});
  const code = codes[roomName] || (codes[roomName] = newCode());
  const existing = storedRooms.find(r=>fmtCode(r.code)===fmtCode(code));
  if(existing){$('#btn-host').disabled=false;return openStoredRoom(existing);} 
  if (!await awayGuard(null)) { $('#btn-host').disabled = false; return; }
  LS.set('roomCodes', codes);
  const r = await native.startHost({ roomName, port, password, code, rank: [0, Date.now(), CID] });
  $('#btn-host').disabled = false;
  if (!r.ok) { $('#home-error').textContent = r.error; return; }
  S.code = code; S.isHost = true; S.hostKey = r.hostKey; S.viaCode = null; S.joinedAt = Date.now(); S.epoch = 0; S.forceGuest = false;
  connect(parseAddr('127.0.0.1:' + r.port), password, true);
}

async function joinRoom(addrText, password) {
  if (!checkName()) return;
  if(pendingRoomOpen?.committing)return;
  pendingCodeJoin?.();
  pendingRoomOpen?.cancel();
  pendingLaunchJoin = null;
  if (addrText && !looksLikeAddr(addrText)) return joinByCode(addrText, password);
  const a = parseAddr(addrText);
  if (!a) { $('#home-error').textContent = 'Código ou endereço inválido. Exemplo: K7P4-QX9M'; return; }
  $('#btn-join').disabled = true; $('#home-error').textContent = 'Conectando...';
  try {
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 7000);
    const info = await fetch(`${WEB_VIEWER ? location.origin : 'http://' + a.text}/api/info`, { signal: ctl.signal }).then((r) => r.json());
    clearTimeout(to);
    if (info.app !== 'resenha') throw new Error('não é sala do Resenha');
    if (info.needsPassword && !password) { $('#home-error').textContent = 'Essa sala tem senha.'; showJoinPass(); $('#btn-join').disabled = false; return; }
    if (S.away && a.text === S.addr?.text) { backToRoom(); return; }
    if (!await awayGuard(info.code)) return;
    S.isHost = false; S.hostKey = null; S.code = null; S.viaCode = null; S.joinedAt = Date.now(); S.forceGuest = false;
    addRecent(a.text, info.name);
    connect(a, password, true);
  } catch (e) {
    $('#home-error').textContent = `Não consegui chegar na sala ${a.text}.\nConfere se o IP e a porta estão certos, se a sala está aberta e se o anfitrião liberou a porta.`;
  } finally { $('#btn-join').disabled = false; }
}

async function joinByCode(codeText, password, { signal, onStatus } = {}) {
  const code = fmtCode(codeText), P = globalThis.RESENHA_PWA, button = $('#btn-join');
  if (code.replace('-', '').length !== 8) return setHomeStatus('O código tem 8 letras/números, tipo K7P4-QX9M.');
  if (button.disabled || pendingRoomOpen?.committing || !checkName() || !await awayGuard(code) || button.disabled || signal?.aborted) return;
  if (!P && !window.Tun) return setHomeStatus('Entrar por código só funciona no app.');
  if (P && !navigator.onLine) return setHomeStatus('Sem internet. Volte à rede para entrar na sala.');

  const manual = !signal;
  const controller = manual ? new AbortController() : null;
  signal ||= controller.signal;
  const close = () => P ? P.close() : Tun.guestClose();
  const cancel = () => { controller.abort(); setHomeStatus(''); $('#join-addr')?.focus?.(); };
  const actions = [{ label: 'Cancelar', fn: cancel }];
  const abort = () => { close(); button.disabled = false; };
  if (manual) { pendingCodeJoin = cancel; clearJoinPreview(); }
  signal.addEventListener('abort', abort, { once: true });
  button.disabled = true;
  const status = onStatus || (text => setHomeStatus(text, { busy: true, actions }));
  status('Procurando a sala…');
  let waiting = false, waitingVisible = false, backoff = 2000;
  try {
    while (!signal.aborted) {
      let addr, info;
      try {
        const options = { signal, quick: manual };
        const update = text => {
          if (signal.aborted || (waiting && !text.startsWith('Sala encontrada'))) return;
          waitingVisible = false;
          status(text);
        };
        if (P) {
          await P.connect(code, update, options);
          const response = await P.http({ path: '/api/info', signal });
          info = JSON.parse(new TextDecoder().decode(response.body));
          addr = PWA_ADDR;
        } else {
          const t = await Tun.guestConnect(code, update, options);
          addr = parseAddr(t.addr);
          const timeout = AbortSignal.any([signal, AbortSignal.timeout(7000)]);
          info = await fetch(`http://${addr.text}/api/info`, { signal: timeout }).then(r => r.json());
        }
        signal.throwIfAborted();
        if (info.app !== 'resenha') throw new Error('Resposta inesperada da sala.');
      } catch (err) {
        if (signal.aborted) return;
        close();
        if (!manual || (err.message !== 'notfound' && !(waiting && err.message === 'nobroker'))) throw err;
        if (!waiting && native?.rooms && !P) {
          const cached = (await native.rooms.list()).find(r => fmtCode(r.code) === code);
          if (signal.aborted) return;
          if (cached) {
            // A mesma eleição do card consulta o anfitrião de novo e valida revisão e senha.
            release();
            return openStoredRoom(cached, { password, fromCode: true });
          }
        }
        waiting = true;
        const note = P ? ' O celular não pode abrir a sala.' : '';
        if (!waitingVisible) {
          waitingVisible = true;
          setHomeStatus(`Ainda não encontrei a sala ${code}. Confere se o código está certo; se estiver, você entra sozinho assim que alguém do grupo abrir.${note}`, { note: true, actions });
        }
        await waitForRoom(backoff, signal);
        backoff = Math.min(backoff * 2, 20000);
        continue;
      }
      if (info.needsPassword && !password) { close(); setHomeStatus('Essa sala tem senha.'); showJoinPass(); return; }
      S.isHost = false; S.hostKey = null; S.viaCode = code; S.code = code; S.joinedAt = Date.now(); S.forceGuest = false;
      if (P) LS.set('pwaLastCode', code); else addRecent(code, info.name);
      connect(addr, password, true);
      return;
    }
  } catch (e) {
    if (signal.aborted) return;
    const msg = {
      notfound: `Não achei a sala ${code}. Confere o código ou pede pra galera abrir a sala.`,
      nobroker: P ? 'Sem internet, ou a rede está bloqueando a busca da sala.' : 'Sem internet, ou algo está bloqueando o app (antivírus/firewall).',
      p2p: P ? 'Achei a sala, mas não consegui ligar o celular ao PC de quem hospeda. Tente outra rede.' : 'Achei a sala, mas não consegui ligar os dois PCs. Tente outra rede ou troque quem abre a sala.',
    }[e.message] || 'Erro: ' + e.message;
    if (!manual) throw new Error(msg);
    setHomeStatus(msg);
  } finally { release(); }

  function release() {
    signal.removeEventListener('abort', abort);
    if (manual && pendingCodeJoin !== cancel) return;
    if (manual) pendingCodeJoin = null;
    if (!signal.aborted) button.disabled = false;
  }
}
let pendingCodeJoin = null;
const PWA_ADDR = { text: 'túnel', host: 'tunel', port: 0 };

function waitForRoom(ms, signal) {
  return new Promise(resolve => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
  });
}
// Conexão caiu no PWA: reconecta pelo túnel; se o anfitrião mudou (4003/4004), procura o código de novo.
function pwaReconnect(code, password, closeCode, wasIn) {
  const P = globalThis.RESENHA_PWA;
  S.rejoinVoice = S.rejoinVoice || wasIn;
  showBanner(closeCode === 4003 || closeCode === 4004 ? 'Trocando de anfitrião...' : 'Reconectando...');
  if (S.reconnectTries++ > 20) { hideBanner(); leaveRoom(); $('#home-error').textContent = 'Perdi a conexão com a sala.'; return; }
  setTimeout(async () => {
    if (S.closing) return;
    try {
      if (!P.alive() || closeCode === 4003 || closeCode === 4004) await P.connect(code, () => {}, { attempts: 2 });
      hideBanner(); connect(PWA_ADDR, password, false);
    } catch { pwaReconnect(code, password, closeCode, wasIn); }
  }, closeCode === 4003 || closeCode === 4004 ? 3000 : 1500);
}
// Tun é declarado como const em tunnel.js (script clássico): fica no escopo global léxico
window.Tun = typeof Tun !== 'undefined' ? Tun : null; // eslint-disable-line no-undef

// ---------------- Conexão com a sala ----------------
function connect(addr, password, first) {
  S.addr = addr; S.password = password; S.closing = false;
  const viaPWA = addr === PWA_ADDR && globalThis.RESENHA_PWA;
  S.base = viaPWA ? viaPWA.base : WEB_VIEWER ? location.origin : `http://${addr.text}`;
  const ws = viaPWA ? viaPWA.socket() : new WebSocket(WEB_VIEWER ? location.origin.replace(/^http/, 'ws') : `ws://${addr.text}`);
  S.ws = ws;
  ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', cid: CID, identitySecret: IDENTITY_SECRET, resume: sessionResume(), joinedAt: S.joinedAt, name: me.name.trim(), color: me.color, avatar: me.avatar, ...profileExtras(), password, hostKey: S.hostKey, canHost: !!native && !WEB_VIEWER }));
  ws.onmessage = (ev) => { let m; try { m = JSON.parse(ev.data); } catch { return; } handle(m); };
  ws.onclose = (ev) => {
    if (S.ws !== ws || S.closing) return;
    rejectPendingCommands('A conexão com a sala caiu. Tente novamente após reconectar.');
    if (ev.code === 4001) { leaveRoom(); $('#home-error').textContent = 'Senha incorreta.'; return; }
    if (ev.code === 4002) { leaveRoom(); $('#home-error').textContent = 'O anfitrião encerrou a sala.'; return; }
    if (!S.myId && first && ev.code !== 4004) { leaveRoom(); $('#home-error').textContent = 'A conexão caiu antes de entrar.'; return; }
    // Sala com código: se o anfitrião cair, outro amigo assume e todo mundo reconecta sozinho
    if (S.code && window.Tun && native) { failover(ev.code); return; }
    // 2.3.3: a conexão com a sala piscou (celular em segundo plano, Wi-Fi). A voz e a live são diretas entre vocês e
    // continuam; só a conexão com a sala reconecta. Antes, aqui a call caía inteira (e o Picture in Picture junto).
    S.softResume = V.joined;
    if (S.code && addr === PWA_ADDR && globalThis.RESENHA_PWA) { S.myId = null; setConnStatus('bad', 'Reconectando...'); pwaReconnect(S.code, password, ev.code, null); return; }
    const wasIn = null;
    S.myId = null;
    setConnStatus('bad', 'Reconectando...');
    if (S.reconnectTries++ > 30) { leaveRoom(); $('#home-error').textContent = 'Perdi a conexão com a sala.'; return; }
    setTimeout(async () => {
      if (S.closing) return;
      S.rejoinVoice = S.rejoinVoice || wasIn;
      let a = addr;
      if (S.viaCode && !Tun.guestAlive()) {
        try { const t = await Tun.guestConnect(S.viaCode, () => {}); a = parseAddr(t.addr); } catch {}
      }
      connect(a, password, false);
    }, 2000);
  };
}
function wsSend(obj) { if (S.ws && S.ws.readyState === 1) { S.ws.send(JSON.stringify(obj)); return true; } return false; }
const commandRequests = new Map();
const commandTrace = [];
const commandController = createCommandController({ S, crypto, setTimeout, clearTimeout, wsSend, requests: commandRequests, trace: commandTrace });
function traceCommand(type, status) { return commandController.traceCommand(type, status); }
function sendCommand(type, payload = {}) { return commandController.sendCommand(type, payload); }
function finishCommand(result) { return commandController.finishCommand(result); }
function rejectPendingCommands(message) { return commandController.rejectPendingCommands(message); }
function djCommand(type, payload = {}) { return sendCommand(type,payload).catch((e) => toast(e.message,'err',7000)); }

// ---------------- Troca automática de anfitrião ----------------
// Todo mundo guarda uma cópia da sala. Se o anfitrião cair, quem entrou primeiro (entre os que sobraram)
// abre a sala com o MESMO código e a cópia; os outros procuram o código e reconectam.
function successionOrder() {
  return [...S.users.values()]
    .filter((u) => u.id !== DJ_ID && u.joinedAt && !u.isHost)
    .sort((a, b) => a.joinedAt - b.joinedAt || (a.id < b.id ? -1 : 1));
}
function snapshot() {
  return {
    ...(S.latestRoomSnapshot || {}), channels: S.channels, history: S.history,
    dj: S.dj && S.dj.active ? { active: true, channelId: S.dj.channelId, textChannel: S.dj.textChannel, queue: S.dj.queue } : null,
  };
}
// Versões diferentes entre anfitrião e convidado já impediram de entrar e deixaram live preta: avisa uma vez por anfitrião.
function warnVersionMismatch(hostVersion) {
  if (!native?.version || !hostVersion) return;
  native.version().then((mine) => {
    const key = hostVersion + '|' + mine;
    if (!mine || mine === hostVersion || S.versionWarned === key) return;
    S.versionWarned = key;
    toast(`O anfitrião está na versão ${hostVersion} e você na ${mine}. Se algo falhar (entrar, ouvir, live), atualizem os dois para a mesma versão.`, 'warn', 9000);
  }).catch(() => {});
}
function showBanner(text, kind = 'warn') {
  let b = $('#conn-banner');
  if (!b) { b = document.createElement('div'); b.id = 'conn-banner'; $('#main').appendChild(b); }
  b.className = kind; b.innerHTML = `<span class="spinner"></span><span>${text}</span>`;
}
function hideBanner() { $('#conn-banner')?.remove(); }

async function failover(closeCode) {
  if (S.failing) return;
  S.failing = true;
  const code = S.code, myId = S.myId, epoch = (S.epoch || 0) + 1;
  const wasHost = S.isHost;
  S.quietUntil = Date.now() + 20000;
  const picked = S.nextHost && Date.now() - S.nextHost.at < 30000 ? S.nextHost.id : null; S.nextHost = null;
  const order = successionOrder().filter((u) => u.id !== (wasHost ? myId : null)).sort((a, b) => (b.id === picked) - (a.id === picked));
  const snap = snapshot();
  const mine = order.findIndex((u) => u.id === myId);
  S.myId = null; S.ws = null; S.token = S.token || '';
  setConnStatus('bad', 'Reconectando...');
  try {
    if (!wasHost && !S.forceGuest) {
      // Fila de sucessão: o 1º assume já; os outros esperam um pouco pra dar chance a quem vem antes.
      // 4004 = o anfitrião passou a sala pra outro que já existe: só procurar.
      const delay = closeCode === 4004 ? 20000 : mine < 0 ? 12000 : mine * 6000;
      showBanner(picked ? (mine === 0 ? 'Você está assumindo a sala...' : 'Passando a sala para o novo anfitrião...') : mine === 0 ? 'O anfitrião caiu. Você está assumindo a sala...' : 'O anfitrião caiu. Trocando de anfitrião...');
      if (delay) {
        // tenta achar o novo anfitrião enquanto espera a vez
        try {
          const t = await Tun.guestConnect(code, () => {}, { attempts: 1, timeoutMs: delay });
          return reconnectTo(parseAddr(t.addr));
        } catch {}
        if (S.closing) return;
      }
      if (S.closing) return;
      await becomeHost(code, epoch, snap);
      return;
    }
    // Eu era o anfitrião (ou fui mandado ser convidado): procuro a sala como convidado
    showBanner('Procurando a sala...');
    const t = await Tun.guestConnect(code, () => {}, { attempts: 4, timeoutMs: 15000 });
    return reconnectTo(parseAddr(t.addr));
  } catch (e) {
    if (S.closing) return;
    // Ninguém respondeu: tenta assumir (se não fui eu que desisti de hospedar)
    if (!S.forceGuest) { try { await becomeHost(code, epoch, snap); return; } catch {} }
    S.failing = false;
    if (S.reconnectTries++ > 8) { leaveRoom(); $('#home-error').textContent = 'Perdi a conexão com a sala.'; return; }
    setTimeout(() => failover(closeCode), 3000);
  } finally { S.failing = false; }
}
function reconnectTo(addr) {
  S.isHost = false; S.hostKey = null; S.viaCode = S.code;
  connect(addr, S.password, false);
}
async function becomeHost(code, epoch, snap) {
  showBanner('Você virou o anfitrião da sala. Os outros estão reconectando...', 'ok');
  const r = await native.startHost({ roomName: S.roomName, port: (S.addr && S.isHost ? S.addr.port : 7777), autoPort: true, password: S.password, code, epoch, restore: snap, rank: [epoch, S.joinedAt || Date.now(), CID] });
  if (!r.ok) throw new Error(r.error);
  S.isHost = true; S.hostKey = r.hostKey; S.viaCode = null;
  toast('Você agora é o anfitrião da sala.', 'ok', 5000);
  connect(parseAddr('127.0.0.1:' + r.port), S.password, false);
}
// Se aparecer outro anfitrião com prioridade maior pro mesmo código, eu passo a sala pra ele
if (window.Tun) Tun.onYield(async () => {
  if (!S.isHost || S.closing) return;
  S.forceGuest = true;
  await native.stopHost(4004);
});
// cópia dos anexos pequenos (até 50 MB) pra eles sobreviverem à troca de anfitrião
function cacheAttachments(msg) {
  if (!native || !LS.get('replicateFiles',false) || !S.code || S.isHost || !msg.attachments) return;
  for (const a of msg.attachments) if (a.size <= 50 * 1024 * 1024) native.cacheFile({ code: S.code, id: a.id, name: a.name, size: a.size, url: fileUrl(a) });
}
function sendProfile(extra = {}) { wsSend({ t: 'profile', name: me.name, color: me.color, avatar: me.avatar, ...profileExtras(), ...extra }); }

// ---------- 2.0 perfil: status, recado, cor do nome e banner (foto ou GIF) ----------
// Text extras ride on the profile; the banner file lives in this browser's IndexedDB and is uploaded
// to whoever hosts (again after a host change), then viewers load it from /banner/<id>.
const BANNER_COLORS = ['#d6402b', '#0369a1', '#047857', '#b45309', '#6a4bb3', '#be185d', '#26282f'];
const NAME_COLORS = ['', '#fbbf24', '#f5b1d4', '#80e1bc', '#a4d9ff', '#fca5a5'];
const MAX_BANNER = 8 * 1024 * 1024;
// Nome com cor e efeito do perfil (2.1.5): aparece na lista da esquerda, na call, no chat e no cartão.
// 3.0: só dois efeitos sutis. Holográfico, Arco-íris, Neon, Fogo e Glitch saíram: quem usava volta para Nenhum.
const NAME_FX = { '': 'Nenhum', ouro: 'Ouro', gelo: 'Gelo' };
const cleanNameFx = (v) => (typeof v === 'string' && v && Object.hasOwn(NAME_FX, v) ? v : ''); // valor antigo (nosso ou de outra pessoa) vira Nenhum
if (me.nameFx && cleanNameFx(me.nameFx) !== me.nameFx) { me.nameFx = ''; LS.set('profile', me); }
const profileExtras = () => ({ status: me.status || '', bio: me.bio || '', nameColor: me.nameColor || '', nameFx: cleanNameFx(me.nameFx), bannerColor: me.bannerColor || '' });
function personInk(color, surface = '') {
  if (!/^#[0-9a-f]{6}$/i.test(color || '')) return '';
  return `data-person-color="${color}"${surface ? ` data-person-surface="${surface}"` : ''} style="color:${window.readableColor(color, surface)}"`;
}
const listName = (u) => `<span ${personInk(u.nameColor || u.color, 'sidebar')}>${esc(u.name)}</span>`;
function nameHTML(u, text = u?.name) {
  const fx = cleanNameFx(u?.nameFx), c = /^#[0-9a-f]{6}$/i.test(u?.nameColor || '') ? u.nameColor : '';
  if (!fx && !c) return esc(text);
  return `<span class="uname${fx ? ' fx-' + fx : ''}"${c ? ` style="--nc:${c}"` : ''} data-text="${esc(text)}">${esc(text)}</span>`;
}
function bannerStore(value) { // undefined = read, null = delete, Blob = save
  return new Promise((resolve) => {
    try {
      const open = indexedDB.open('resenha', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('blobs');
      open.onerror = () => resolve(null);
      open.onsuccess = () => {
        const tx = open.result.transaction('blobs', value === undefined ? 'readonly' : 'readwrite'), st = tx.objectStore('blobs');
        const q = value === undefined ? st.get('banner') : value === null ? st.delete('banner') : st.put(value, 'banner');
        q.onsuccess = () => resolve(value === undefined ? q.result || null : value);
        q.onerror = () => resolve(null);
      };
    } catch { resolve(null); }
  });
}
async function uploadBanner() {
  if (!S.myId || !S.resume || !S.base) return;
  const blob = await bannerStore(); if (!blob) return;
  try {
    const r = await fetch(`${S.base}/banner?t=${S.token}&u=${encodeURIComponent(S.myId)}&k=${encodeURIComponent(S.resume)}`, { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob });
    if (!r.ok && r.status !== 404) { const e = await r.json().catch(() => ({})); toast(e.error || 'Não deu para enviar o banner.', 'err'); } // 404: host on an older version
  } catch {}
}
const bannerURL = (u) => (u?.banner && S.base ? `${S.base}/banner/${encodeURIComponent(u.id)}?t=${S.token}&v=${encodeURIComponent(u.banner)}` : '');
function profileCardHTML(u) {
  const banner = bannerURL(u), ch = u.voiceChannel && chanById(u.voiceChannel);
  return `<div class="pcard"><div class="pcard-banner" style="background-color:${esc(u.bannerColor || u.color || '#26282f')}">${banner ? `<img src="${esc(banner)}" alt="">` : ''}</div>
    <div class="pcard-av">${avatarHTML(u)}</div>
    <div class="pcard-body"><div class="pcard-name">${nameHTML(u)}</div>
      ${u.status ? `<div class="pcard-status">${esc(u.status)}</div>` : ''}
      ${u.bio ? `<div class="pcard-bio">${esc(u.bio)}</div>` : ''}
      ${ch ? `<div class="pcard-meta">${icon('volume', 14)}<span>Na call em ${esc(ch.name)}</span></div>` : ''}</div></div>`;
}
function bindProfileCard(root) { $$('.pcard-banner img', root).forEach((img) => img.onerror = () => img.remove()); }
async function chooseBanner(done) {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/png,image/jpeg,image/gif,image/webp';
  inp.onchange = async () => {
    let f = inp.files[0]; if (!f) return;
    if (!/^image\/(png|jpeg|gif|webp)$/.test(f.type)) return toast('Use foto ou GIF (png, jpg, gif ou webp).', 'err');
    if (f.type !== 'image/gif' && f.size > 1.5 * 1024 * 1024) f = await shrinkBanner(f); // photos: 960 px wide is plenty
    if (f.size > MAX_BANNER) return toast('Banner grande demais: o máximo é 8 MB.', 'err');
    await bannerStore(f); me.hasBanner = true; LS.set('profile', me);
    await uploadBanner(); done && done();
  };
  inp.click();
}
function shrinkBanner(file) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => { const w = Math.min(960, img.width), h = Math.round(img.height * w / img.width), c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(img, 0, 0, w, h); URL.revokeObjectURL(img.src); c.toBlob((b) => resolve(b || file), 'image/jpeg', 0.86); };
    img.onerror = () => resolve(file);
    img.src = URL.createObjectURL(file);
  });
}
async function removeBanner(done) { await bannerStore(null); me.hasBanner = false; LS.set('profile', me); sendProfile({ banner: '' }); done && done(); }

const textChannels = () => S.channels.filter((c) => c.type === 'text');
const voiceChannels = () => S.channels.filter((c) => c.type === 'voice');
const chanById = (id) => S.channels.find((c) => c.id === id);
const isMyMention = name => name.toLowerCase() === me.name.toLowerCase() || name.toLowerCase() === 'todos';
const mentionsMe = m => m.userId !== S.myId && mentionMatches(m.text || '', messageMentionNames(m.mentions)).some(({ name }) => isMyMention(name));
const mayNotify = () => !settings.doNotDisturb && !roomMuted();

function handle(m) {
  switch (m.t) {
    case 'host-transfer': {
      S.nextHost = { id: m.to, at: Date.now() };
      if (m.to === S.myId) toast('Você vai virar o anfitrião da sala.', 'ok', 5000);
      // Quem pediu sai do papel de anfitrião logo depois que todos receberam o aviso.
      if (S.isHost && m.by === S.myId && native) { S.forceGuest = true; setTimeout(() => { if (S.isHost && !S.closing) native.stopHost(4003); }, 500); }
      break;
    }
    case 'welcome': {
      if (!S.isHost) S.forceGuest = false; // voltou como convidado: pode assumir numa próxima troca
      staleRoomWarned=false;
      S.myId = m.id; S.token = m.token; S.turn = m.turn; S.roomName = m.room.name; S.roomIcon = typeof m.room.icon === 'string' ? m.room.icon : undefined; S.roomLook = m.room.look || {}; S.reconnectTries = 0;
      if (typeof m.resume === 'string') { S.resume = m.resume; try { sessionStorage.setItem('resenha.resume', m.resume); } catch {} }
      if (m.code) S.code = fmtCode(m.code);
      if(S.latestRoomSnapshot && fmtCode(S.latestRoomSnapshot.code)!==S.code)S.latestRoomSnapshot=null;
      S.epoch = m.epoch || 0;
      hideBanner();
      S.serverOffset = m.serverTime - Date.now();
      S.users = new Map(m.users.map((u) => [u.id, u]));
      S.channels = m.channels; S.history = m.history || {};
      S.unread.retain(textChannels().map(c => c.id)); updateChatBadge();
      S.dj = m.dj; S.djAvailable = m.djAvailable;
      S.serverVersion = m.version || 'não informada'; S.features = m.features || [];
      warnVersionMismatch(m.version);
      rejectPendingCommands('A sala reconectou. Tente enviar novamente.');
      if (!chanById(S.textChannel)) S.textChannel = textChannels()[0]?.id;
      // ligações de voz com quem sumiu da sala: espera um pouco (na troca de anfitrião a galera volta aos poucos)
      clearTimeout(S.peerSweep);
      S.peerSweep = V.joined && V.peers.size ? setTimeout(() => { for (const id of [...V.peers.keys()]) { const u = S.users.get(id); if (!u || u.voiceChannel !== V.channel) closePeer(id); } renderCall(); }, 20000) : null;
      for (const list of Object.values(S.history)) for (const msg of list) cacheAttachments(msg);
      showMain();
      if (LS.get('musicIntro', false)) { LS.set('musicIntro', false); setTimeout(() => roomUI?.open('music'), 700); } // 2.2: primeira sala depois de atualizar
      renderMessages();
      renderAll();
      refreshStoredRooms();
      rememberRoom();
      uploadBanner();
      syncDJ();
      prewarmVoice();
      if (V.joined) { // reconectou (troca de anfitrião): a voz continuou, só avisa o novo servidor
        if (!chanById(V.channel)) V.channel = voiceChannels()[0]?.id;
        const kept = S.users.get(S.myId)?.voiceChannel === V.channel; // o servidor segurou meu lugar na call?
        wsSend({ t: 'state', voiceChannel: V.channel, muted: micMuted(), deafened: V.deafened, sharing: !!V.screen, screenStreamId: V.screen ? V.screen.id : null });
        if (S.softResume && !kept) { // demorou demais (ou anfitrião antigo): os outros fecharam a voz comigo, então refaço
          for (const uid of [...V.peers.keys()]) resetPeer(uid, false);
          for (const u of usersIn(V.channel)) if (u.id !== S.myId && u.id !== DJ_ID) getPeer(u.id);
        }
        S.softResume = false;
        setConnStatus('good', 'Voz conectada');
      } else if (S.rejoinVoice) { const c = S.rejoinVoice; S.rejoinVoice = null; joinVoice(chanById(c) ? c : voiceChannels()[0]?.id); }
      else if (S.isHost && !S.invitedOnce) { S.invitedOnce = true; const seen = new Set(LS.get('invitedRooms', [])), c = normCode(S.code); if (c && !seen.has(c)) { seen.add(c); LS.set('invitedRooms', [...seen]); openInvite(); } }
      break;
    }
    case 'room-snapshot': {
      if(!m.snapshot||fmtCode(m.snapshot.code)!==fmtCode(S.code))break;
      S.latestRoomSnapshot=m.snapshot;
      if(native?.rooms)native.rooms.save(m.snapshot).then(result=>{refreshStoredRooms();if(result.newerLocal&&!staleRoomWarned){staleRoomWarned=true;toast('Sua cópia local tem revisão mais nova que a sala aberta. Ela foi preservada; mensagens recentes podem faltar aqui.','',9000);}}).catch(e=>{if(!savingRoomFailed){savingRoomFailed=true;toast('Não consegui salvar a cópia local da sala: '+e.message,'err',8000);}});
      break;
    }
    case 'command-result': finishCommand(m); break;
    case 'dm': receiveDM(m.msg); break;
    case 'error': toast(m.msg, 'err', 5000); break;
    case 'user-join': if (m.user.id !== DJ_ID && m.user.id !== S.myId) globalThis.ResenhaA11y?.announce(`${m.user.name} entrou na sala.`); S.users.set(m.user.id, m.user); refreshAuthor(m.user.id); if (m.user.id === DJ_ID && V.joined && m.user.voiceChannel === V.channel) sfx('join'); renderAll(); break;
    case 'user-leave': {
      music?.userLeft(m.id);
      const u = S.users.get(m.id);
      if (u && V.joined && u.voiceChannel === V.channel && Date.now() > (S.quietUntil || 0)) sfx('leave');
      S.users.delete(m.id); closePeer(m.id); S.typing.delete(m.id); renderAll(); renderTyping();
      break;
    }
    case 'user-update': {
      const prev = S.users.get(m.user.id) || {};
      S.users.set(m.user.id, m.user);
      if (prev.nameFx !== m.user.nameFx || prev.nameColor !== m.user.nameColor || prev.avatar !== m.user.avatar) refreshAuthor(m.user.id);
      if (m.user.id !== S.myId && V.joined) {
        const wasHere = prev.voiceChannel === V.channel, isHere = m.user.voiceChannel === V.channel;
        const quiet = Date.now() < (S.quietUntil || 0);
        if (!wasHere && isHere && !quiet) { sfx('join'); if (m.user.id !== DJ_ID) { toast(m.user.name + ' entrou na call', '', 2600); if (mayNotify() && (document.hidden || !document.hasFocus())) native?.notify?.({ title: m.user.name + ' entrou na call', body: (chanById(V.channel)?.name || 'Call') + ' · ' + (S.roomName || 'Resenha') }); } }
        if (wasHere && !isHere) { if (!quiet) sfx('leave'); closePeer(m.user.id); }
        // Som quando um amigo da call começa (sobe) ou encerra (desce) uma live.
        if (wasHere && isHere && !quiet && !prev.sharing && m.user.sharing) { sfx('share'); globalThis.ResenhaA11y?.announce(`${m.user.name} começou a transmitir.`); }
        if (wasHere && isHere && !quiet && !(prev.muted || prev.deafened) && (m.user.muted || m.user.deafened)) globalThis.ResenhaA11y?.announce(`${m.user.name} silenciou o microfone.`);
        if (wasHere && isHere && !quiet && prev.sharing && !m.user.sharing) sfx('shareEnd');
        if (prev.screenStreamId !== m.user.screenStreamId || !m.user.sharing) {
          V.watching.delete(m.user.id); V.relayVia.delete(m.user.id);
          for (const [viewer, out] of [...V.relayOut]) if (out.owner === m.user.id) stopRelayingTo(viewer);
          if (V.focus === 'screen:' + m.user.id) V.focus = null;
        }
      }
      reclassifyStreams(); applyUserVolume(m.user.id);
      renderAll();
      break;
    }
    case 'channels': {
      S.channels = m.channels;
      S.unread.retain(textChannels().map(c => c.id)); updateChatBadge();
      if (!chanById(S.textChannel)) { S.textChannel = textChannels()[0]?.id; renderMessages(); }
      for (const k of Object.keys(S.history)) if (!chanById(k)) delete S.history[k];
      if (V.joined && !chanById(V.channel)) leaveVoice();
      renderAll(); renderChatHeader();
      break;
    }
    case 'chat': {
      const HISTORY_LIMIT = 1000, TRIM_BATCH = 200;
      const msg = m.msg;
      const list = (S.history[msg.channelId] = S.history[msg.channelId] || []);
      list.push(msg); if (list.length > HISTORY_LIMIT) list.splice(0, TRIM_BATCH);
      S.typing.delete(msg.userId); renderTyping();
      cacheAttachments(msg);
      if (msg.channelId === S.textChannel) appendMessage(msg);
      const ment = mentionsMe(msg);
      if (S.unread.receive({ channelId: msg.channelId, mine: msg.userId === S.myId, visible: seesChannel(msg.channelId), mention: ment })) updateUnreadChannel(msg.channelId);
      if (msg.userId !== S.myId) {
        if (ment && mayNotify()) sfx('mention');
        if (mayNotify() && (!document.hasFocus() || document.hidden)) {
          if (!ment) sfx('msg');
          native?.notify?.({ title: ment ? `${msg.name} mencionou você em #${chanById(msg.channelId)?.name || 'chat'}` : `${msg.name} em #${chanById(msg.channelId)?.name || 'chat'}`,
            body: msg.text || '📎 Anexo', target: ment ? { room: roomKey(), channelId: msg.channelId, messageId: msg.id } : undefined });
        }
      }
      break;
    }
    case 'msg-edit': {
      const msg = (S.history[m.channelId] || []).find((x) => x.id === m.id);
      if (msg) { msg.text = m.text; msg.editedAt = m.editedAt; msg.mentions = m.mentions; }
      if (m.channelId === S.textChannel) rerenderMsg(m.id);
      break;
    }
    case 'msg-delete': {
      const list = S.history[m.channelId] || [];
      const i = list.findIndex((x) => x.id === m.id);
      if (i > -1) list.splice(i, 1);
      if (m.channelId === S.textChannel) renderMessages(true);
      break;
    }
    case 'typing': if (m.channelId === S.textChannel) { S.typing.set(m.id, Date.now()); renderTyping(); } break;
    case 'signal': onSignal(m.from, m.data); break;
    case 'room': S.roomName = m.room.name; if (typeof m.room.icon === 'string') S.roomIcon = m.room.icon; if (m.room.look) S.roomLook = m.room.look; renderHeader(); refreshStoredRooms(); rememberRoom(); break;
    case 'pong': {
      const rtt = Date.now() - m.ts; S.lastPing = rtt;
      if (m.serverTime) { const off = m.serverTime + rtt / 2 - Date.now(); S.serverOffset = S.offsetInit ? S.serverOffset * 0.8 + off * 0.2 : off; S.offsetInit = true; }
      updatePing(); break;
    }
    case 'dj': S.dj = m.dj; syncDJ(); renderAll(); renderDJPanel(); break;
    case 'dj-busy': S.djBusy = m.busy; renderDJPanel(); break;
  }
}

function showMain() {
  endBoot();
  if (S.away) return; // você está no Início: a sala só reaparece em "Voltar"
  $('#home').classList.add('hidden');
  $('#main').classList.remove('hidden');
  if (!WEB_VIEWER) window.FirstTips?.arm();
  $('#home-error').textContent = '';
}

async function leaveRoom(endForAll) {
  window.FirstTips?.finish();
  S.closing = true;
  if (dmPanel) dmPanel.close();
  chatSearchModal?.close();
  dmUnread.clear();
  exitAway();
  S.unread.clear(); updateChatBadge();
  teardownVoice();
  hideBanner();
  try { if (S.ws) S.ws.close(); } catch {}
  const wasHost = S.isHost;
  S.ws = null; S.myId = null; S.users.clear(); S.history = {}; S.invitedOnce = false; S.rejoinVoice = null; S.dj = null;
  // 4003: a sala continua com outro anfitrião. 4002: encerra pra todo mundo.
  if (wasHost && native) await native.stopHost(endForAll ? 4002 : 4003);
  if (S.viaCode && window.Tun) Tun.guestClose();
  S.isHost = false; S.viaCode = null; S.code = null;
  syncDJ();
  roomUI?.reset();
  $('#main').classList.add('hidden');
  $('#home').classList.remove('hidden');
  $('#web-nav').classList.add('hidden');
  if(native?.rooms){renderMyRooms(true);refreshJoinPreview();}
  pushTray();
  renderRecent();
}

// ---------------- Render: barra lateral ----------------
const usersIn = (cid) => [...S.users.values()].filter((u) => u.voiceChannel === cid);
const myVoiceUsers = () => (V.joined ? usersIn(V.channel) : []);
function renderHeader() {
  $('#room-name').textContent = S.roomName;
  $('#tb-title').textContent = S.roomName + ' · Resenha';
  document.title = S.roomName + ' · Resenha';
  const chip = $('#btn-code');
  if (chip) chip.textContent = S.code ? fmtCode(S.code) : '';
  rememberRoomCard();
  // Visual da sala (Personalizar sala): cor e ícone no seletor do topo; a capa e a descrição aparecem no menu da sala.
  const look = S.roomLook || {};
  if (look.color) $('#main').style.setProperty('--room-color', look.color); else $('#main').style.removeProperty('--room-color');
  const ri = $('#room-icon');
  if (ri) {
    const img = S.roomIcon || look.cover || '';
    ri.style.setProperty('--ri-color', look.color || serverColor(S.code || S.roomName));
    ri.innerHTML = img ? `<img src="${esc(img)}" alt="">` : esc(initials(S.roomName || 'S'));
    ri.classList.toggle('has-img', !!img);
  }
  // Banner da sala (a capa de Personalizar sala) no topo da barra lateral, como no Discord.
  const side = $('#sidebar');
  if (side) {
    let bn = $('#room-banner');
    if (look.cover) {
      if (!bn) { bn = document.createElement('div'); bn.id = 'room-banner'; bn.setAttribute('aria-hidden', 'true'); side.prepend(bn); }
      bn.style.backgroundImage = `url("${look.cover}")`;
    } else bn?.remove();
    side.classList.toggle('has-banner', !!look.cover);
  }
}
function statusIcons(u) {
  let h = '';
  if (u.sharing) h += !WEB_VIEWER && u.id !== S.myId
    ? `<button type="button" class="live" data-live-watch="${esc(u.id)}" aria-label="AO VIVO: assistir à live de ${esc(u.name)}">${icon('play', 12)}<span>AO VIVO</span></button>`
    : '<span class="live">AO VIVO</span>';
  if (u.id === DJ_ID && S.dj && S.dj.current) h += `<span class="st-note">${icon('music', 14)}</span>`;
  if (u.deafened) h += icon('headphonesOff', 16, 'red');
  else if (u.muted) h += icon('micOff', 16, 'red');
  if (u.id !== S.myId && settings.userMuted[u.name]) h += icon('volume', 16, 'red');
  return h;
}
async function watchChannelLive(uid) {
  const u = S.users.get(uid), channel = u?.voiceChannel;
  if (!u?.sharing || !channel || uid === S.myId) return;
  if (!V.joined || V.channel !== channel) await joinVoice(channel);
  const live = S.users.get(uid);
  if (!V.joined || V.channel !== channel || live?.voiceChannel !== channel || !live.sharing) return;
  if (V.watching.get(uid) === live.screenStreamId && V.watching.has(uid)) {
    V.focus = 'screen:' + uid;
    renderCall();
  } else setWatching(uid, true);
}
function renderChannels() {
  $('#text-channels').innerHTML = textChannels().map((c) => {
    return `<div class="channel nsb-ch ${c.id === S.textChannel ? 'active' : ''} ${S.unread.get(c.id).count ? 'unread' : ''}" draggable="true" data-ch="${esc(c.id)}">${icon('hash', 16)}<span class="cn">${esc(c.name)}</span>${unreadBadgeHTML(c.id)}<button class="ch-edit" data-edit="${esc(c.id)}" title="Editar canal">${icon('settings', 14)}</button></div>`;
  }).join('');
  $('#voice-channels').innerHTML = voiceChannels().map((c) => {
    const us = usersIn(c.id), live = us.some((u) => u.sharing);
    const since = us.filter((u) => u.voiceSince).map((u) => u.voiceSince);
    return `<div class="channel voice nsb-ch ${V.joined && V.channel === c.id ? 'connected' : ''} ${live ? 'is-live' : ''}" draggable="true" data-vch="${esc(c.id)}">${icon('volume', 16)}<span class="cn">${esc(c.name)}</span><span class="timer" data-since="${since.length ? Math.min(...since) : ''}"></span><button class="ch-edit" data-edit="${esc(c.id)}" title="Editar canal">${icon('settings', 14)}</button></div>
      ${us.length ? `<div class="voice-users nsb-who">${us.map((u) => `<div class="vu ${isSpeaking(u.id) ? 'speaking' : ''} ${u.id === DJ_ID ? 'is-dj' : ''}" data-uid="${esc(u.id)}">${avatarHTML(u)}<span class="nm">${listName(u)}${u.isHost ? `<span class="host-ic" title="Anfitrião">${icon('crown', 12)}</span>` : ''}${u.id === DJ_ID ? '<span class="tag bot">BOT</span>' : ''}</span><span class="st">${statusIcons(u)}</span>${voiceQualityHTML(u)}</div>`).join('')}</div>` : ''}`;
  }).join('');
  tickTimers();
}
function renderSidebar() {
  renderHeader();
  renderChannels();
  const others = [...S.users.values()].filter((u) => !u.voiceChannel);
  const texts = textChannels(), here = texts.length === 1 ? `no #${texts[0].name}` : 'na sala';
  $('#online-cat').textContent = 'Na sala';
  $('#online-cat').classList.toggle('hidden', !others.length);
  $('#online-users').innerHTML = others.map((u) =>
    `<div class="ou" data-uid="${esc(u.id)}">${avatarHTML(u)}<span class="nm">${listName(u)}${u.id === S.myId ? ' <span class="you">(você)</span>' : ''}${u.isHost ? `<span class="host-ic" title="Anfitrião">${icon('crown', 12)}</span>` : ''}</span><span class="st-text">${esc(here)}</span></div>`).join('');
  setAvatarEl($('#up-avatar'), me);
  $('#up-name').textContent = me.name;
  if (!V.joined) setConnStatus('idle', 'Online');
  else if (S.ws && S.ws.readyState === 1) setConnStatus(S.lastPing > 250 ? 'warn' : 'good', `Na call · ${chanById(V.channel)?.name || ''}`);
  renderFriends();
}
function tickTimers() {
  $$('#voice-channels .timer').forEach((t) => { const s = +t.dataset.since; t.textContent = s ? fmtDur(serverNow() - s) : ''; });
}
function isSpeaking(id) {
  if (id === S.myId) return V.joined && !micMuted() && (settings.aiNoise && (V.rnReady || V.dfnReady) ? V.vadOpen : V.gateOpen);
  return V.speaking.has(id);
}

// ---------------- Render: call ----------------
const tileCache = new Map();
function installLiveOverlay(tile) {
  let timer;
  const reveal = () => {
    clearTimeout(timer);
    tile.classList.add('controls-visible');
    timer = setTimeout(() => {
      if (tile.querySelector('.tile-tools')?.matches(':hover,:focus-within') || tile.querySelector('.live-meta')?.matches(':hover,:focus-within')) return reveal();
      tile.classList.remove('controls-visible');
    }, 2500);
  };
  tile.addEventListener('pointermove', reveal);
  tile.addEventListener('pointerenter', reveal);
  tile.addEventListener('pointerdown', reveal);
  tile.addEventListener('keydown', reveal);
  tile.addEventListener('focusin', reveal);
  tile.revealControls = reveal;
  tile.disposeOverlay = () => clearTimeout(timer);
  reveal();
}
// Halo "Apple Intelligence": ao passar o mouse, um anel fino sai da borda e some (uma vez por entrada do mouse).
// Capa do álbum: em todos os temas, na cor de cada um. Botão de tocar e botões da call: só no Holofoil.
const AI_HOVER = '.right-music .mu-art, .right-music .mu-play, #call-controls .cc-btn';
function aiHalo(el) {
  const h = document.documentElement;
  if (h.classList.contains('reduce-motion')) return;
  if (!el.matches('.mu-cover')) return; // só a capa do álbum
  if (el._aiAt && performance.now() - el._aiAt < 900) return; el._aiAt = performance.now();
  const r = el.getBoundingClientRect(); if (!r.width) return;
  const o = document.createElement('i'); o.className = 'ai-halo'; o.setAttribute('aria-hidden', 'true');
  o.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;border-radius:${getComputedStyle(el).borderRadius};--s:${(1 + 16 / Math.max(r.width, r.height)).toFixed(3)}`;
  document.body.append(o); o.addEventListener('animationend', () => o.remove(), { once: true }); setTimeout(() => o.remove(), 1500);
}
if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('pointerover', (e) => {
  const el = e.target.closest?.(AI_HOVER); if (!el || el.contains(e.relatedTarget)) return;
  if (el.matches('.mu-art')) { if (!e.target.closest('.mu-vol')) aiHalo(el.querySelector('.mu-cover') || el); } else aiHalo(el);
});
function makeTile(key) {
  const t = document.createElement('div');
  t.className = 'tile'; t.dataset.key = key;
  if (key.startsWith('user:')) t.draggable = !WEB_VIEWER;
  t.innerHTML = `<div class="tile-body"></div><div class="label"></div><div class="tile-tools"></div>`;
  t.onclick = (e) => {
    // Botões dentro do quadro redesenham o quadro: o clique não pode virar "ampliar a pessoa".
    if (!t.contains(e.target) || e.target.closest('.tile-tools, button, a, input') || document.fullscreenElement === t) return;
    if (key === 'user:' + DJ_ID) return openDJPanel();
    if (WEB_VIEWER && key.startsWith('user:')) return;
    if (key.startsWith('screen:') && (key === 'screen:' + S.myId ? !V.previewHidden && V.windowVisible : V.watching.has(key.slice(7)))) { V.focus = V.focus === key ? null : key; renderCall(); }
    // Clicar numa pessoa amplia o avatar dela; os outros vão para a fileira de baixo.
    else if (key.startsWith('user:') && (V.focus === key || $$('#call-stage .tile').length > 1)) { V.focus = V.focus === key ? null : key; renderCall(); }
  };
  t.oncontextmenu = (e) => { const uid = key.split(':')[1]; if (uid !== DJ_ID) userMenu(e, uid); }; // clique direito no quadro abre o card (também o seu)
  if (key.startsWith('screen:')) installLiveOverlay(t);
  tileCache.set(key, t);
  return t;
}
function updateTile(key, u, isScreen) {
  const t = tileCache.get(key) || makeTile(key);
  t.classList.toggle('is-screen', isScreen);
  t.classList.toggle('is-voice', !isScreen);
  t.dataset.tone = String([...u.id].reduce((sum, c) => sum + c.charCodeAt(0), 0) % 4);
  t.classList.toggle('speaking', !isScreen && isSpeaking(u.id));
  if (WEB_VIEWER && !isScreen && u.id !== S.myId) { t.tabIndex = 0; t.setAttribute('role', 'button'); t.setAttribute('aria-label', u.name); }
  const body = t.firstElementChild;
  if (isScreen) {
    const self = u.id === S.myId;
    const watching = self ? !V.previewHidden && V.windowVisible : V.watching.get(u.id) === u.screenStreamId;
    const stream = watching ? (self ? V.screen : getRemoteScreen(u.id)) : null;
    let v = body.querySelector('video');
    if (stream) {
      if (!v) { body.innerHTML = '<video autoplay playsinline muted></video><span class="live">AO VIVO</span>'; v = body.querySelector('video'); }
      if (v.srcObject !== stream) { v.srcObject = stream; v.play().catch(() => {}); }
    } else {
      if (v) { v.pause(); v.srcObject = null; }
      body.innerHTML = `<div class="stream-invite">${icon('screen', 28)}<strong>${self ? 'Você está transmitindo' : esc(u.name) + ' está ao vivo'}</strong><span class="muted small">${self ? 'A prévia está pausada. Seus amigos continuam assistindo.' : watching ? 'Conectando à transmissão…' : 'Assista quando quiser.'}</span>${watching ? '' : `<button type="button" class="btn primary" data-watch aria-label="${self ? 'Mostrar prévia' : `Assistir à live de ${esc(u.name)}`}">${self ? 'Mostrar prévia' : WEB_VIEWER ? 'Assistir' : 'Assistir à live'}</button>`}</div>`;
      const watchButton = $('[data-watch]', body);
      if (watchButton) watchButton.onclick = (e) => { e.stopPropagation(); if (self) { V.previewHidden = false; renderCall(); } else setWatching(u.id, !watching); };
    }
    const tools = t.querySelector('.tile-tools');
    const full = document.fullscreenElement === t;
    // Rebuild only when the controls change, so a volume drag or keyboard focus survives other people's updates.
    const toolsSig = [watching, micMuted(), settings.keyLiveFull, V.deafened, !!stream, !!v?.paused, full, self, WEB_VIEWER && !WEB_VOICE].join();
    if (tools.dataset.sig !== toolsSig) {
    tools.dataset.sig = toolsSig;
    tools.innerHTML = watching ? `<button class="live-call-control ${micMuted() ? 'off' : ''}" title="${micMuted() ? 'Ativar microfone' : 'Mutar microfone'}" aria-label="${micMuted() ? 'Ativar microfone' : 'Mutar microfone'}" aria-pressed="${micMuted()}" data-live-mic ${WEB_VIEWER && !WEB_VOICE ? 'disabled' : ''}>${icon(micMuted() ? 'micOff' : 'mic', 22)}</button><button class="live-call-control ${V.deafened ? 'off' : ''}" title="${V.deafened ? 'Ativar áudio' : 'Desativar áudio (deafen)'}" aria-label="${V.deafened ? 'Ativar áudio' : 'Desativar áudio (deafen)'}" aria-pressed="${V.deafened}" data-live-deafen>${icon(V.deafened ? 'headphonesOff' : 'headphones', 22)}</button>${stream ? `<button class="live-call-control" title="${v?.paused ? 'Retomar vídeo' : 'Pausar vídeo'}" aria-label="${v?.paused ? 'Retomar vídeo' : 'Pausar vídeo'}" data-live-pause>${icon(v?.paused ? 'play' : 'pause', 22)}</button>` : ''}<button title="${self ? 'Ocultar prévia' : 'Parar de assistir'}" aria-label="${self ? 'Ocultar prévia' : 'Parar de assistir'}" data-stop>${icon('x', 18)}<span class="live-exit-label">${self ? 'Ocultar prévia' : 'Parar de assistir'}</span></button>${stream ? `<button title="${esc(shortcutTip(full ? 'Sair da tela cheia' : 'Tela cheia', 'liveFull'))}" aria-label="${full ? 'Sair da tela cheia' : 'Tela cheia'}" data-full>${icon(full ? 'minimize' : 'maximize', 18)}</button>` : ''}` : '';
    $('[data-stop]', tools)?.addEventListener('click', async (e) => {
      e?.stopPropagation();
      if (document.fullscreenElement === t) await document.exitFullscreen().catch(() => {});
      if (self) { V.previewHidden = true; V.focus = null; renderCall(); } else setWatching(u.id, false);
    });
    $('[data-live-mic]', tools)?.addEventListener('click', (e) => { e?.stopPropagation(); setMuted(!(V.muted || V.deafened)); });
    $('[data-live-deafen]', tools)?.addEventListener('click', (e) => { e?.stopPropagation(); setDeafened(!V.deafened); });
    $('[data-live-pause]', tools)?.addEventListener('click', (e) => { e?.stopPropagation(); if (v.paused) v.play().catch(() => {}); else v.pause(); renderCall(); });
    $('[data-full]', tools)?.addEventListener('click', async (e) => {
      e?.stopPropagation();
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else if (WEB_VIEWER && !document.fullscreenEnabled && v?.webkitEnterFullscreen) v.webkitEnterFullscreen();
        else await t.requestFullscreen();
      } catch {
        if (!WEB_VIEWER) return;
        try { if (!v?.webkitEnterFullscreen) throw Error(); v.webkitEnterFullscreen(); }
        catch { toast('Não deu para abrir em tela cheia. Gire o celular para ampliar.'); }
      }
    });
    }
    const via = !self && V.relayVia?.get(u.id); t.querySelector('.label').innerHTML = `<span>${nameHTML(u)}${self ? ' · sua tela' : ''}${via ? ' · via ' + esc(S.users.get(via)?.name || 'repasse') : ''}</span>`;
    t.title = watching ? (V.focus === key ? 'Clique para diminuir' : 'Clique para ampliar') : '';
    if (typeof roomUI !== 'undefined' && roomUI) roomUI.updateLive(t, u, self, watching, myVoiceUsers().filter((x) => x.id !== u.id).slice(0, 6).map((x) => ({ id: x.id, name: x.id === S.myId ? 'Você' : x.name, color: x.color, avatar: x.avatar, muted: x.muted || x.deafened })));
  } else if (u.id === DJ_ID) {
    const cur = S.dj && S.dj.current;
    const sig = 'dj' + (cur ? cur.id : '') + (S.dj && S.dj.loading);
    if (body.dataset.sig !== sig) {
      body.dataset.sig = sig;
      body.innerHTML = `<div class="dj-tile">${avatarHTML(u)}<div class="dj-now">${cur ? esc(cur.title) : S.dj && S.dj.loading ? 'Carregando música...' : 'Fila vazia: clique pra adicionar'}</div></div>`;
    }
    t.querySelector('.label').innerHTML = `<span>${DJ_NAME}</span>`;
  } else {
    const sig = (u.avatar || '') + u.color + u.name;
    if (body.dataset.sig !== sig) { body.dataset.sig = sig; body.innerHTML = avatarHTML(u, 'tile-av'); }
    const self = u.id === S.myId, live = self ? !!V.screen : u.sharing;
    const muted = self ? V.muted || V.deafened : u.muted || u.deafened;
    t.querySelector('.label').innerHTML = (self && muted ? '<span class="mute-tag">mudo</span>' : u.deafened ? icon('headphonesOff', 14) : u.muted ? icon('micOff', 14) : '') + `<span>${nameHTML(u)}</span>${voiceQualityHTML(u)}`;
    const watching = self ? !V.previewHidden : V.watching.has(u.id);
    const tools = t.querySelector('.tile-tools');
    // O selo não é uma ação; sair continua na barra da live.
    const liveSig = [live, watching, self, u.name].join();
    if (tools.dataset.sig !== liveSig) {
      tools.dataset.sig = liveSig;
      tools.innerHTML = !live ? '' : watching ? `<span class="watch-chip watch-seal">${self ? 'Ao vivo' : 'Assistindo'}</span>`
        : self || WEB_VIEWER ? `<button type="button" class="watch-chip" title="${self ? 'Mostrar prévia' : 'Assistir — ' + esc(u.name) + ' ao vivo'}"><span>${self ? 'Mostrar prévia' : 'Assistir'}</span></button>`
        : `<button type="button" class="live-join" data-watch aria-label="Assistir à live de ${esc(u.name)}">${icon('play', 16)}<span>Assistir à live</span></button>`;
      $('button:is(.watch-chip,[data-watch])', tools)?.addEventListener('click', (e) => { e.stopPropagation(); if (self) { V.previewHidden = false; V.focus = null; renderCall(); } else setWatching(u.id, true); });
    }
  }
  return t;
}
// Não confundir com bg-paused: perder o foco não interrompe a live em outro monitor.
function syncWatchingVisibility() {
  const paused = !V.windowVisible || document.hidden;
  if (paused === !!V.watchVideoPaused) return;
  V.watchVideoPaused = paused;
  for (const [owner, streamId] of V.watching) {
    const via = V.relayVia.get(owner);
    if (via) {
      relayHealth.set(owner, { since: Date.now(), bad: 0 });
      sig(via, { relayVideoPaused: paused, owner, streamId });
    } else sig(owner, { watchVideoPaused: paused, streamId });
  }
}
function setWatching(uid, active) {
  const u = S.users.get(uid);
  if (!u) return;
  if (active && u.sharing) { V.watching.set(uid, u.screenStreamId); V.focus = 'screen:' + uid; }
  else V.watching.delete(uid);
  if (!active && V.focus === 'screen:' + uid) V.focus = null;
  if (!active) {
    const via = V.relayVia.get(uid); if (via) sig(via, { relayWatch: false, owner: uid });
    V.relayVia.delete(uid);
    for (const [viewer, out] of [...V.relayOut]) if (out.owner === uid) stopRelayingTo(viewer); // the streamer re-routes them
  }
  sig(uid, watchMsg(u.screenStreamId, !!active, V.directOnly?.has(uid) ? { noRelay: true } : {}));
  applyUserVolume(uid);
  renderCall();
}
// A fileira de pessoas debaixo da live herda a largura da live (que muda com a proporção do vídeo e com a janela).
let focusFrame = null;
let focusRO = null;
const focusObserver = () => focusRO ||= new ResizeObserver(([entry]) => {
  const wrap = entry.target.closest('.focus-wrap');
  if (entry.target === focusFrame && wrap && entry.target.offsetWidth) wrap.style.setProperty('--live-w', entry.target.offsetWidth + 'px');
});
function watchFocusWidth(wrap, el) {
  const live = el?.classList.contains('is-screen') ? el : null;
  if (focusFrame !== live) {
    focusRO?.disconnect(); focusFrame = live;
    if (live) focusObserver().observe(live);
  }
  if (live?.offsetWidth && wrap) wrap.style.setProperty('--live-w', live.offsetWidth + 'px');
  else wrap?.style.removeProperty('--live-w');
}

function detachTile(tile) {
  if (tile === focusFrame) watchFocusWidth(null, null);
  tile.disposeOverlay?.();
  tile.disposeFrame?.();
  const video = tile.querySelector('video');
  if (video) { video.pause(); video.srcObject = null; }
  tile.remove();
}
function getRemoteScreen(uid) {
  const p = V.peers.get(uid); const u = S.users.get(uid);
  if (!u || !u.screenStreamId) return null;
  const via = V.relayVia.get(uid) && V.peers.get(V.relayVia.get(uid)); // received through a relay
  return p?.streams.get(u.screenStreamId) || via?.streams.get(u.screenStreamId) || null;
}
function renderCall() {
  syncSkinSoon(); // a live (trilha chegando ou saindo) também passa por aqui
  const stage = $('#call-stage');
  const vcId = V.joined ? V.channel : voiceChannels()[0]?.id;
  const vc = chanById(vcId);
  const vu = V.joined ? myVoiceUsers() : [];
  const voices = voiceChannels(), nVoice = voices.length;
  const nInCall = [...S.users.values()].filter((u) => u.voiceChannel && u.id !== DJ_ID).length;
  $('#call-title').textContent = V.joined ? (vc ? vc.name : 'Call') : 'Canais de voz';
  $('#call-count').textContent = V.joined ? (vu.length ? `${vu.length} na call` : '')
    : `${nVoice} ${nVoice === 1 ? 'canal' : 'canais'} · ${nInCall ? `${nInCall} ${nInCall === 1 ? 'pessoa' : 'pessoas'} na call` : 'ninguém na call'}`;
  $('#call-controls').classList.toggle('hidden', !V.joined);
  mobileUI?.sync();
  renderPerfNotice();
  const djHere = S.dj && S.dj.active && S.dj.channelId === V.channel;
  $('#btn-dj').classList.toggle('hidden', !V.joined || !S.djAvailable);
  $('#btn-dj').classList.toggle('on', !!djHere);
  $('#btn-dj').innerHTML = `${icon('music', 20)}<span class="sr-only">${djHere ? 'DJ Resenha' : 'Chamar DJ'}</span>`;
  $('#btn-dj').title = djHere ? 'Abrir o DJ Resenha' : 'Chamar o DJ Resenha';
  if (!V.joined) {
    roomUI?.setLive(false);
    for (const tile of tileCache.values()) detachTile(tile); tileCache.clear(); $('#pips').innerHTML = '';
    const blocks = voices.map((c, i) => {
      const us = usersIn(c.id);
      return `<div class="vc-card" data-join="${esc(c.id)}"><div class="vc-name">${icon('volume', 18)} ${esc(c.name)}</div>
        <div class="avatars">${us.slice(0, 6).map((u) => avatarHTML(u)).join('')}</div>
        <div class="muted small">${us.length ? us.map((u) => esc(u.name)).join(', ') : 'Ninguém aqui ainda'}</div>
        <button class="btn vc-join ${i === 0 ? 'main' : ''}">Entrar</button></div>`;
    }).join('');
    stage.innerHTML = `<div class="call-empty"><div class="vc-cards">${blocks}</div></div>`;
    $$('[data-join]', stage).forEach((el) => el.onclick = () => joinVoice(el.dataset.join));
    return;
  }
  // Pessoas (e o DJ) no grid; telas compartilhadas viram miniaturas no canto
  const people = sortByTileOrder(vu).map((u) => ({ key: 'user:' + u.id, u, screen: false }));
  const screens = vu.filter((u) => u.id === S.myId ? V.screen && !V.previewHidden && V.windowVisible : u.sharing && V.watching.has(u.id)).map((u) => ({ key: 'screen:' + u.id, u, screen: true }));
  const keys = new Set([...people, ...screens].map((t) => t.key));
  roomUI?.setLive(!!V.screen || screens.length > 0);
  for (const k of [...tileCache.keys()]) if (!keys.has(k)) { detachTile(tileCache.get(k)); tileCache.delete(k); }
  if (V.focus && !keys.has(V.focus)) V.focus = null;
  const flip = globalThis.resenhaMotion?.capture(stage, (V.focus || '') + '|' + [...keys].join(','));
  const pEls = people.map((x) => updateTile(x.key, x.u, false));
  const sEls = screens.map((x) => updateTile(x.key, x.u, true));
  // Never detach/reparent the fullscreen element during state updates.
  if (document.fullscreenElement && sEls.includes(document.fullscreenElement)) return;
  stage.querySelector('.call-empty')?.remove();
  const pips = $('#pips');
  if (V.focus) {
    let wrap = stage.querySelector('.focus-wrap');
    if (!wrap) { stage.innerHTML = '<div class="focus-wrap"><div class="focus-main"></div><div class="focus-strip"></div></div>'; wrap = stage.firstChild; }
    const main = wrap.firstChild, strip = wrap.lastChild;
    const fEl = tileCache.get(V.focus);
    if (main.firstChild !== fEl) main.replaceChildren(fEl);
    watchFocusWidth(wrap, fEl);
    const stripEls = pEls.filter((e) => e !== fEl);
    stripEls.forEach((e, i) => { if (strip.children[i] !== e) strip.insertBefore(e, strip.children[i] || null); });
    while (strip.children.length > stripEls.length) strip.lastChild.remove();
    const rest = sEls.filter((e) => e !== fEl);
    rest.forEach((e, i) => { if (pips.children[i] !== e) pips.insertBefore(e, pips.children[i] || null); });
    while (pips.children.length > rest.length) pips.lastChild.remove();
  } else {
    watchFocusWidth(null, null);
    let grid = stage.querySelector('.grid');
    if (!grid) { stage.innerHTML = '<div class="grid"></div>'; grid = stage.firstChild; }
    pEls.forEach((e, i) => { if (grid.children[i] !== e) grid.insertBefore(e, grid.children[i] || null); });
    while (grid.children.length > pEls.length) grid.lastChild.remove();
    sEls.forEach((e, i) => { if (pips.children[i] !== e) pips.insertBefore(e, pips.children[i] || null); });
    while (pips.children.length > sEls.length) pips.lastChild.remove();
    layoutGrid();
  }
  flip?.play();

  $('#cc-mute').innerHTML = icon(micMuted() ? 'micOff' : 'mic', 24);
  $('#cc-mute').classList.toggle('off', micMuted());
  $('#cc-mute').setAttribute('aria-pressed', String(micMuted()));
  $('#cc-deafen').innerHTML = icon(V.deafened ? 'headphonesOff' : 'headphones', 24);
  $('#cc-deafen').classList.toggle('off', V.deafened);
  $('#cc-deafen').setAttribute('aria-pressed', String(V.deafened));
  // On the desktop app the button edits a running live (change or stop); the browser can only stop it.
  $('#cc-share').innerHTML = icon(V.screen && !native ? 'screenOff' : 'screen', 24);
  $('#cc-share').classList.toggle('on', !!V.screen);
  applyShortcutTips();
  $('#cc-leave').innerHTML = icon('phoneOff', 18) + '<span>Sair da call</span>';
}
function layoutGrid() {
  const grid = $('#call-stage .grid'); if (!grid || WEB_VIEWER) return;
  const fit = avatarGrid(grid.children.length, grid.clientWidth, grid.clientHeight);
  if (!fit) return;
  grid.style.setProperty('--av', fit.d + 'px');
  grid.style.setProperty('--cell-w', fit.width + 'px');
  grid.style.setProperty('--cell-h', fit.height + 'px');
}
// Maximiza o círculo. Em empate escolhe a grade com menos vazios;
// o flex centraliza a última fileira sem forçar um lugar vazio.
function avatarGrid(n, w, h) {
  if (!n || !w || !h) return null;
  const gap = 8, trim = 56, max = 152; // "menor e mais calmo": sem câmera, o avatar não passa de 152 px
  let best = null;
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const cw = Math.floor((w - gap * (cols - 1)) / cols);
    const ch = Math.floor((h - gap * (rows - 1)) / rows);
    if (cw < 32 || ch < trim + 16) continue;
    const d = Math.floor(Math.min(cw * .8, ch - trim, max));
    const empty = cols * rows - n;
    const score = d - Math.max(0, cols - rows - 2) * 4;
    if (!best || score > best.score || (score === best.score && (empty < best.empty || (empty === best.empty && cols > best.cols)))) {
      best = {cols, d, empty, score, width: Math.min(cw, 328), height: d + trim};
    }
  }
  return best;
}
new ResizeObserver(() => layoutGrid()).observe(document.getElementById('call-stage'));
addEventListener('resenha-theme', () => requestAnimationFrame(layoutGrid));
function renderAll() { markVisibleChatRead(); overlayClient?.sync(); renderSidebar(); renderCall(); renderDM(); renderChatOnline(); pushTray(); $('#web-nav').classList.toggle('hidden', $('#main').classList.contains('hidden')); renderAwayPill(); syncSkinSoon(); }

// ---------------- Temas com sala própria (2.6) ----------------
// Sintonia, Apê, Caderno e Mergulho desenham a sala inteira (app/skins/<tema>.js, registrados em window.ResenhaSkins).
// O client entrega um retrato da sala (skinModel) e as ações (skinActions); o tema nunca mexe em S/V nem no DOM do app.
// A live chega como MediaStream: o tema cria o próprio <video muted> e respeita a proporção real (videoWidth/videoHeight).
function skinUser(u) {
  return { id: u.id, name: u.name, color: u.color || '#5865f2', nameColor: u.nameColor || u.color, avatar: u.avatar || '', me: u.id === S.myId, host: !!u.isHost, bot: u.id === DJ_ID,
    quality: voiceQuality(u), speaking: isSpeaking(u.id), muted: !!(u.muted || u.deafened), deafened: !!u.deafened, sharing: !!u.sharing, voice: u.voiceChannel || null };
}
function skinModel() {
  if ($('#main').classList.contains('hidden')) return null;
  const look = S.roomLook || {}, txt = chanById(S.textChannel);
  const live = [...S.users.values()].filter((u) => u.sharing && (!V.joined || u.voiceChannel === V.channel)).map((u) => {
    const self = u.id === S.myId, watching = self ? !!V.screen : V.watching.get(u.id) === u.screenStreamId;
    return { uid: u.id, name: u.name, me: self, watching, stream: watching ? (self ? V.screen : getRemoteScreen(u.id)) || null : null };
  });
  return {
    room: { name: S.roomName || 'Sala', code: S.code ? fmtCode(S.code) : '', color: look.color || serverColor(S.code || S.roomName), icon: S.roomIcon || look.cover || '', cover: look.cover || '', about: look.about || '', host: S.isHost },
    me: skinUser(S.users.get(S.myId) || { ...me, id: S.myId }),
    voice: voiceChannels().map((c) => ({ id: c.id, name: c.name, here: V.joined && V.channel === c.id, users: usersIn(c.id).map(skinUser) })),
    text: textChannels().map((c) => ({ id: c.id, name: c.name, active: c.id === S.textChannel, unread: S.unread.get(c.id).count, mentioned: !!S.unread.get(c.id).mentions })),
    lobby: [...S.users.values()].filter((u) => !u.voiceChannel).map(skinUser),
    call: { joined: V.joined, channel: V.channel, muted: micMuted(), deafened: V.deafened, sharing: !!V.screen, dj: !!(S.dj && S.dj.active && S.dj.channelId === V.channel), djAvailable: !!S.djAvailable, canShare: !WEB_VIEWER },
    live,
    chat: { channel: txt ? { id: txt.id, name: txt.name } : null,
      messages: curMessages().slice(-60).map((m) => ({ id: m.id, uid: m.bot ? DJ_ID : m.userId, name: m.name, color: m.color, nameColor: S.users.get(m.userId)?.nameColor || m.color, text: m.text || '', ts: m.ts, me: m.userId === S.myId, bot: !!m.bot, system: !!m.system, files: (m.attachments || []).length })) },
    reduceMotion: gameMode.active || document.documentElement.classList.contains('reduce-motion'),
  };
}
const skinActions = {
  joinVoice: (id) => joinVoice(id), leaveVoice: () => leaveVoice(),
  toggleMute: () => setMuted(!(V.muted || V.deafened)), toggleDeafen: () => setDeafened(!V.deafened),
  toggleShare: () => toggleShare(), openDJ: () => openDJPanel(), voiceHelp: () => openVoiceHelp(),
  watch: (uid, on = true) => { if (on && !V.joined && !WEB_VIEWER) return watchChannelLive(uid); setWatching(uid, on); renderAll(); },
  selectText: (id) => selectTextChannel(id),
  send: (text) => { text = String(text || '').trim(); if (!text) return false; input.value = text; sendMessage(); return true; },
  invite: () => openInvite(), roomMenu: (anchor) => roomMenu(anchor) /* botão com data-room-menu */, settings: (tab) => openSettings(tab), profile: () => openSettings('perfil'),
  home: () => goHome(), userMenu: (e, uid) => userMenu?.(e, uid), fullscreen: (el) => el?.requestFullscreen?.(),
};
let skinSpeakSig = '', skinReady = false, skinQueued = false; // skinReady: só depois que o módulo inteiro rodou (curMessages, input… já existem)
function syncSkin() {
  const skins = window.ResenhaSkins; if (!skinReady || !skins) return;
  const theme = document.documentElement.dataset.tk || settings.theme;
  // No celular os temas preservam o mesmo mapa de navegação e os controles de voz/live.
  if (WEB_VIEWER) return;
  if (!skins.active && !skins.has(theme)) return; // tema sem sala própria: nem monta o retrato
  skins.sync(theme, skinModel(), skinActions); skinSpeakSig = '';
}
// Várias mudanças seguidas (trilha da live chegando, gente entrando) viram um retrato só, no fim da tarefa atual.
function syncSkinSoon() { if (skinQueued) return; skinQueued = true; queueMicrotask(() => { skinQueued = false; syncSkin(); }); }
// Fala muda várias vezes por segundo: o tema recebe só o conjunto de quem fala, sem refazer o retrato inteiro.
function syncSkinSpeaking() {
  if (!window.ResenhaSkins?.active) return;
  const ids = [...S.users.keys()].filter((id) => isSpeaking(id)), sig = ids.join(',');
  if (sig !== skinSpeakSig) { skinSpeakSig = sig; window.ResenhaSkins.speaking(new Set(ids)); }
}
addEventListener('resenha-theme', () => syncSkin());
addEventListener('resenha-reduce-motion', () => syncSkinSoon());
// Atualiza as cores sem reconstruir mensagens nem interromper o foco.
addEventListener('resenha-theme', () => {
  for (const el of $$('[data-person-color]')) el.style.color = window.readableColor(el.dataset.personColor, el.dataset.personSurface);
});
function pushTray() {
  if (native) native.voiceState({ inVoice: V.joined, muted: micMuted(), deafened: V.deafened,
    roomWithPeople: !!S.myId && [...S.users.values()].some(u => u.id !== S.myId && u.id !== DJ_ID) });
}

function refreshSpeaking() {
  overlayClient?.syncSpeaking();
  if (document.documentElement.classList.contains('bg-paused')) return;
  $$('#voice-channels .vu').forEach((el) => el.classList.toggle('speaking', isSpeaking(el.dataset.uid)));
  for (const [k, t] of tileCache) if (k.startsWith('user:')) t.classList.toggle('speaking', isSpeaking(k.slice(5)));
  $$('.live-person').forEach((el) => el.classList.toggle('speaking', isSpeaking(el.dataset.uid)));
  syncSkinSpeaking();
}

// ---------------- Voz: cadeia de áudio ----------------
// mic -> ganho -> RNNoise (IA: tira ruído e corta quando não é voz) -> filtro de voz (tom) -> portão/mute -> envio
// Voz e live: STUN e, como reserva, o repasse da Cloudflare (app/turn.js). O WebRTC prefere sempre o caminho direto;
// o repasse só carrega o áudio de quem não consegue ligar direto com aquela pessoa, sem nova tentativa visível.
function iceServers() {
  const list = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }, { urls: 'stun:stun.cloudflare.com:3478' }];
  if (S.turn && !S.isHost && !S.viaCode) {
    list.unshift({ urls: `stun:${S.addr.hf}:${S.turn.port}` });
    list.push({ urls: `turn:${S.addr.hf}:${S.turn.port}?transport=udp`, username: S.turn.username, credential: S.turn.credential });
  }
  return [...list, ...(window.ResenhaTurn?.servers() || [])];
}

let rnBinary = null;
// Uma preparação só: entrar na voz enquanto o pré-carregamento ainda monta o áudio espera a mesma promessa.
async function ensureAudio() {
  if (!V.ctx) V.audioInit = initAudioGraph();
  if (await V.audioInit === 'web') return;
  if (V.ctx.state === 'suspended') await V.ctx.resume();
  V.master.gain.value = V.deafened ? 0 : 1;
  if (V.micGain) V.micGain.gain.value = settings.micGain / 100;
}
// 2.5: o DeepFilterNet3 (WASM de 14,6 MB e modelo de 8 MB) carregava na hora de entrar na voz e travava a tela
// por ~0,5 s em metade das vezes (medido num Ryzen 5 1600). Agora carrega uns segundos depois de entrar na sala,
// com o app parado, e o áudio fica pausado até a pessoa entrar na voz.
let voiceWarm = false;
function prewarmVoice() {
  if (voiceWarm || WEB_VIEWER || V.ctx) return;
  voiceWarm = true;
  setTimeout(() => (window.requestIdleCallback || setTimeout)(async () => {
    if (V.ctx || V.joined) return;
    const attempt = V.voiceAttempt, busy = () => V.joined || V.testing || V.voiceAttempt !== attempt;
    try {
      await ensureAudio();
      if (busy()) return;
      await V.ctx.suspend();
      if (busy()) await V.ctx.resume(); // entrou na voz (ou no teste de microfone) no meio da pausa
    } catch (e) { console.warn('pré-carregar voz', e); }
  }), 3000);
}
async function initAudioGraph() {
  {
    V.ctx = new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 });
    V.master = V.ctx.createGain(); V.master.connect(V.ctx.destination);
    V.dest = V.ctx.createMediaStreamDestination();
    if (WEB_VIEWER) {
      V.micGain = V.ctx.createGain(); V.analyser = V.ctx.createAnalyser(); V.analyser.fftSize=512;
      V.gate = V.ctx.createGain(); V.gate.gain.value=0;
      V.pre = V.ctx.createGain(); // entrada depois do filtro de ruído (no celular não há efeitos de voz)
      V.micGain.connect(V.analyser); V.pre.connect(V.gate); V.gate.connect(V.dest);
      // No navegador a call toca por um <audio> de verdade: assim o celular entende que há mídia tocando e não
      // congela a página ao minimizar (som saindo só pelo WebAudio não conta como mídia para o sistema).
      V.master.disconnect(); V.sink = V.ctx.createMediaStreamDestination(); V.master.connect(V.sink);
      V.outEl = new Audio(); V.outEl.srcObject = V.sink.stream; V.outEl.play().catch(() => {});
      // Tocar e acordar o áudio ainda dentro do toque (o iPhone exige); o filtro carrega depois.
      const resuming = V.ctx.resume();
      // 2.4: mesmo filtro de ruído com IA do PC (RNNoise). Ele só deixa passar voz: louça, torneira e TV ficam de fora.
      if (WEB_VOICE && RnnoiseWorkletNode) {
        try {
          rnBinary = rnBinary || await fetch('vendor/ns/rnnoise_simd.wasm').then((r) => { if (!r.ok) throw Error(r.status); return r.arrayBuffer(); }).catch(() => fetch('vendor/ns/rnnoise.wasm').then((r) => r.arrayBuffer()));
          await V.ctx.audioWorklet.addModule('vendor/ns/rnnoiseWorklet.js');
          V.rn = new RnnoiseWorkletNode(V.ctx, { wasmBinary: rnBinary, maxChannels: 1 });
          V.rn.port.onmessage = (e) => { const d = e.data; if (!d || typeof d !== 'object') return; V.vadLevel = d.vad; if (d.open !== V.vadOpen) { V.vadOpen = d.open; refreshSpeaking(); } };
          V.rnReady = true;
        } catch (e) { console.warn('rnnoise', e); V.rn = null; V.rnReady = false; }
      }
      applyNoiseMode();
      V.master.gain.value=V.deafened?0:1; await resuming; applyOutputDevice(); return 'web';
    }
    V.micGain = V.ctx.createGain();
    V.pre = V.ctx.createGain(); // entrada do filtro de voz
    V.analyser = V.ctx.createAnalyser(); V.analyser.fftSize = 512; V.analyser.smoothingTimeConstant = 0.2;
    V.gate = V.ctx.createGain(); V.gate.gain.value = 0;
    V.post = V.ctx.createGain();
    V.micGain.connect(V.analyser);
    try {
      await V.ctx.audioWorklet.addModule('worklets/voice-fx.js');
      V.fx = new AudioWorkletNode(V.ctx, 'resenha-pitch');
      V.pre.connect(V.fx).connect(V.post);
    } catch (e) { console.warn('fx', e); V.pre.connect(V.post); }
    V.post.connect(V.gate); V.gate.connect(V.dest);
    try {
      rnBinary = rnBinary || await fetch('vendor/ns/rnnoise_simd.wasm').then((r) => r.arrayBuffer()).catch(() => fetch('vendor/ns/rnnoise.wasm').then((r) => r.arrayBuffer()));
      await V.ctx.audioWorklet.addModule('vendor/ns/rnnoiseWorklet.js');
      V.rn = new RnnoiseWorkletNode(V.ctx, { wasmBinary: rnBinary, maxChannels: 1 });
      V.rn.port.onmessage = (e) => {
        const d = e.data; if (!d || typeof d !== 'object') return;
        V.vadLevel = d.vad;
        if (d.open !== V.vadOpen) { V.vadOpen = d.open; refreshSpeaking(); }
      };
      V.rnReady = true;
    } catch (e) { console.warn('rnnoise', e); V.rn = null; }
    applyNoiseMode();
    loadDeepFilterNet(); // Só carrega se a pessoa escolheu qualidade máxima.
    applyVoiceFx();
    applyOutputDevice();
  }
}
// 2.4: no PC, o DeepFilterNet3 (melhor em louça, TV, ventilador e conversa ao fundo no teste comparativo).
// O RNNoise fica de reserva: entra se o DeepFilterNet3 não carregar ou se o PC não der conta.
function wantsDeepFilterNet() { return !WEB_VIEWER && settings.aiNoise && settings.noiseMode === 'dfn'; }
async function loadDeepFilterNet() {
  if (!wantsDeepFilterNet() || !V.ctx || V.dfn || V.dfnLoading || V.dfnOff) return;
  V.dfnLoading = true;
  let w;
  try {
    const { createDeepFilterNetAudioWorklet } = await import('./vendor/dfn3/deepfilternet.js');
    if (!wantsDeepFilterNet()) return;
    w = await createDeepFilterNetAudioWorklet(V.ctx, { pauseGateLookaheadFrames: 1, onOverload: () => { if (V.dfn === w?.node) dropDeepFilterNet(true); } });
    await w.ready;
    if (!wantsDeepFilterNet()) { w.dispose(); return; }
    V.dfn = w.node; V.dfnDispose = w.dispose;
    V.nsAn = V.ctx.createAnalyser(); V.nsAn.fftSize = 512; // nível depois do filtro: diz quando você fala
    V.dfnReady = true;
    applyNoiseMode();
  } catch (e) { w?.dispose(); console.warn('deepfilternet', e); V.dfnOff = true; }
  finally { V.dfnLoading = false; }
}
function dropDeepFilterNet(overload) {
  if (V.dfnOff) return;
  V.dfnOff = true; V.dfnReady = false;
  try { V.micGain?.disconnect(V.dfn); } catch {}
  try { V.dfnDispose?.(); } catch {}
  V.dfn = null; V.nsAn = null;
  applyNoiseMode();
  if (overload) toast('Seu PC está ocupado: o filtro de ruído passou para o modo leve.', '', 6000);
}
function applyNoiseMode() {
  if (!V.micGain) return;
  for (const n of [V.pre, V.rn, V.dfn]) if (n) try { V.micGain.disconnect(n); } catch {}
  try { V.rn?.disconnect(); } catch {}
  try { V.dfn?.disconnect(); } catch {}
  const active = !!V.src && !!(V.joined ? !micMuted() : V.testing);
  if (V.raw) for (const track of V.raw.getAudioTracks()) track.enabled = active;
  if (active !== V.micActive) {
    V.micActive = active;
    V.gateOpen = V.vadOpen = false;
    V.gateHold = V.dfnHold = 0;
    const now = V.ctx.currentTime;
    V.micReadyAt = active ? now + 0.1 : 0;
    V.gate?.gain.cancelScheduledValues(now);
    V.gate?.gain.setValueAtTime(0, now);
  }
  if (!active) return;
  if (wantsDeepFilterNet() && V.dfnReady && V.dfn) {
    V.micGain.connect(V.dfn); V.dfn.connect(V.pre);
    if (V.nsAn) V.dfn.connect(V.nsAn);
  } else if (settings.aiNoise && V.rn) {
    V.micGain.connect(V.rn); V.rn.connect(V.pre);
    V.rn.port.postMessage({ gate: true, thr: 1 - settings.vadSens / 100 * 0.9, holdMs: 350 });
  } else V.micGain.connect(V.pre);
}
function currentFx() {
  const f = FX[settings.voiceFx] || FX.normal;
  return { semis: f.semis == null ? settings.pitchSemis : f.semis, robot: f.robot };
}
function applyVoiceFx() {
  if (!V.fx) return;
  const f = currentFx();
  V.fx.parameters.get('pitch').setValueAtTime(clamp(semisToRatio(f.semis), 0.5, 2), V.ctx.currentTime);
  V.fx.parameters.get('robot').setValueAtTime(f.robot, V.ctx.currentTime);
  const active = Math.abs(f.semis) > 0.001 || f.robot > 0;
  if (V.fxActive !== active) {
    V.pre.disconnect(); V.fx.disconnect();
    if (active) V.pre.connect(V.fx).connect(V.post); else V.pre.connect(V.post);
    V.fxActive = active;
  }
}
function micConstraints(device = settings.inputDevice) {
  const c = { echoCancellation: WEB_VIEWER ? true : settings.echoCancellation, noiseSuppression: true, autoGainControl: WEB_VIEWER ? true : settings.autoGain, channelCount: 1, sampleRate: 48000 };
  if (device && device !== 'default') c.deviceId = { exact: device };
  return c;
}
async function openMic(attempt = V.voiceAttempt) {
  const c = micConstraints();
  let raw, issue = null;
  try { raw = await navigator.mediaDevices.getUserMedia({ audio: c }); }
  catch (e) {
    issue = micCaptureIssue(e);
    if (attempt === V.voiceAttempt) V.micIssue = issue;
    if (!c.deviceId || issue !== 'missing') throw e;
    delete c.deviceId;
    raw = await navigator.mediaDevices.getUserMedia({ audio: c });
    if (attempt === V.voiceAttempt) toast('Microfone escolhido não encontrado, usando o padrão.');
  }
  // A newer join or a teardown happened while the device was opening: release this capture.
  if (attempt !== V.voiceAttempt) { raw.getTracks().forEach((t) => t.stop()); return; }
  if (V.src) try { V.src.disconnect(); } catch {}
  if (V.raw) V.raw.getTracks().forEach((t) => t.stop());
  V.raw = raw; V.micIssue = issue;
  V.src = V.ctx.createMediaStreamSource(raw);
  V.src.connect(V.micGain);
  applyNoiseMode();
}
function applyOutputDevice() {
  const id = settings.outputDevice === 'default' ? '' : settings.outputDevice;
  for (const c of [V.ctx, sfxCtx, V.outEl]) if (c && c.setSinkId) c.setSinkId(id).catch(() => c.setSinkId('').catch(() => {}));
}

// É um teste local: não usa a trilha da call nem o filtro de voz.
function openMicCheck({ first = false, done } = {}) {
  let stream, ctx, source, loop, monitor, generation = 0, proceed = false;
  const desc = first ? 'Confira se sua voz entra antes de falar com a galera, ou pule se já estiver tudo certo.' : 'Confira se o aparelho está recebendo sua voz; o som do teste não é enviado à call.';
  const stop = () => {
    generation++;
    clearInterval(loop); loop = null;
    stream?.getTracks().forEach(track => track.stop()); stream = null;
    if (ctx) ctx.close().catch(() => {});
    ctx = source = monitor = null;
  };
  const m = openModal(`<header><div><h2 id="mic-check-title">Teste de microfone</h2><p>${desc}</p></div><button class="icon-btn" data-close aria-label="Fechar teste de microfone">${icon('x')}</button></header>
    <div class="body mic-check-body">
      <div class="field"><label for="mic-test-input">Microfone</label><select id="mic-test-input"><option value="default">Padrão do aparelho</option></select></div>
      <div class="mic-check-meter"><label for="mic-test-level" class="small">Nível da sua voz</label><meter id="mic-test-level" min="0" max="1" value="0"></meter><p class="small muted" role="status" id="mic-test-status">Clique em Começar teste e fale normalmente.</p></div>
      <label class="check"><input id="mic-test-hear" type="checkbox" disabled> Ouvir a mim mesmo (use fone)</label>
    </div><footer>${first ? '<button class="btn" id="mic-test-skip">Pular e entrar</button>' : '<button class="btn" data-close>Pronto</button>'}<button class="btn primary" id="mic-test-start">Começar teste</button></footer>`,
    { cls: 'mic-check', label: 'mic-check-title', onClose: () => { stop(); navigator.mediaDevices?.removeEventListener('devicechange', refreshInputs); done?.(proceed); } });
  const input = $('#mic-test-input', m.el), meter = $('#mic-test-level', m.el), result = $('#mic-test-status', m.el);
  const start = $('#mic-test-start', m.el), hear = $('#mic-test-hear', m.el), skip = $('#mic-test-skip', m.el);
  const status = (text) => { if (result.textContent !== text) result.textContent = text; };
  const refreshInputs = async () => {
    const devices = await listDevices('audioinput', false);
    if (m.el.inert || !m.el.isConnected) return;
    const current = settings.inputDevice || 'default';
    const options = [new Option('Padrão do aparelho', 'default'), ...devices.map((dev, i) => new Option(dev.label || `Microfone ${i + 1}`, dev.deviceId))];
    if (!options.some(option => option.value === current)) options.push(new Option('Microfone selecionado (indisponível)', current));
    input.replaceChildren(...options); input.value = current;
    if (stream && micTrackIssue(stream.getAudioTracks()[0]) === 'missing') status(micHint('missing'));
  };
  navigator.mediaDevices?.addEventListener('devicechange', refreshInputs);
  refreshInputs();
  const run = async () => {
    stop();
    const revision = generation;
    const device = settings.inputDevice;
    hear.checked = false; hear.disabled = true; meter.value = 0;
    if (skip) { skip.classList.remove('primary'); start.classList.add('primary'); skip.textContent = 'Pular e entrar'; }
    start.textContent = 'Abrindo…'; start.disabled = true;
    status('Abrindo o microfone…');
    try {
      ctx = new AudioContext();
      const resume = ctx.resume().then(() => true, () => false);
      const pending = navigator.mediaDevices.getUserMedia({ audio: { ...micConstraints(device), autoGainControl: false, noiseSuppression: false } });
      const raw = await pending;
      if (revision !== generation) { raw.getTracks().forEach(track => track.stop()); return; }
      stream = raw;
      const ready = await resume;
      if (revision !== generation) return;
      if (!ready) throw new Error('Áudio indisponível');
      const out = settings.outputDevice;
      if (out && out !== 'default') ctx.setSinkId?.(out).catch(() => {});
      source = ctx.createMediaStreamSource(raw);
      const analyser = ctx.createAnalyser(); analyser.fftSize = 512; source.connect(analyser);
      const track = raw.getAudioTracks()[0];
      let loudAt = performance.now(), heard = false;
      const tick = () => {
        const now = performance.now(), db = level(analyser), issue = micTrackIssue(track);
        meter.value = issue ? 0 : clamp((db + 65) / 55, 0, 1);
        if (issue) { status(micHint(issue)); return; }
        const low = micLevelIssue(db);
        if (!low) { loudAt = now; heard = true; status('Seu microfone está captando som.'); if (skip && !skip.classList.contains('primary')) { skip.textContent = 'Entrar na call'; skip.classList.add('primary'); start.classList.remove('primary'); } }
        else if (now - loudAt > 1800) status(micHint(low));
        else if (!heard) status('Fale normalmente para ver o nível subir.');
      };
      hear.disabled = false; refreshInputs(); tick(); loop = setInterval(tick, 100);
    } catch (error) {
      if (revision !== generation) return;
      stop(); status(micHint(micCaptureIssue(error)));
      refreshInputs();
    } finally {
      if (!m.el.inert && generation <= revision + 1) { start.textContent = 'Testar de novo'; start.disabled = false; }
    }
  };
  start.onclick = run;
  input.onchange = async () => {
    settings.inputDevice = input.value; saveSettings();
    const selected = $('#st-in'); if (selected && [...selected.options].some(opt => opt.value === input.value)) selected.value = input.value;
    if (V.joined) openMic().catch(error => toast(micHint(micCaptureIssue(error)), 'err'));
    if (ctx || start.disabled || start.textContent !== 'Começar teste') run();
  };
  hear.onchange = () => {
    if (hear.checked && ctx && source) { monitor = ctx.createGain(); monitor.gain.value = .35; source.connect(monitor).connect(ctx.destination); }
    else if (monitor) { source.disconnect(monitor); monitor.disconnect(); monitor = null; }
  };
  if (skip) skip.onclick = () => { proceed = true; m.close(); };
}

function restartVoiceIce(p) {
  if (!p?.pc.restartIce || p.pc.signalingState === 'closed' || performance.now() - (p.lastVoiceRestart ?? -Infinity) < 8000) return false;
  try { p.pc.restartIce(); p.lastVoiceRestart = performance.now(); return true; } catch { return false; }
}

async function openVoiceHelp() {
  if (!V.joined || $('.overlay:not([inert]) > .voice-help')) return;
  const attempt = V.voiceAttempt;
  const m = openModal(`<header><h2 id="voice-help-title">Não estão me ouvindo?</h2><button class="icon-btn" data-close aria-label="Fechar diagnóstico">${icon('x')}</button></header>
    <div class="body"><p role="status" id="voice-help-result">Fale normalmente por um instante…</p></div><footer><button class="btn primary" data-close>Entendi</button></footer>`, { cls: 'voice-help', label: 'voice-help-title' });
  const active = () => V.joined && attempt === V.voiceAttempt && m.el.isConnected && !m.el.inert;
  const track = V.raw?.getAudioTracks()[0];
  let mic = V.micIssue || micTrackIssue(track);
  if (!micMuted() && !mic && settings.micGain > 0 && V.ctx.state === 'running') {
    const analyser = V.ctx.createAnalyser(); analyser.fftSize = 512;
    const source = V.src;
    let peak = -Infinity;
    source.connect(analyser);
    try {
      for (let i = 0; i < 15 && active() && V.raw?.getAudioTracks()[0] === track && !micTrackIssue(track); i++) {
        await new Promise(resolve => setTimeout(resolve, 100));
        peak = Math.max(peak, level(analyser));
        if (!micLevelIssue(peak)) break;
      }
      mic = V.micIssue || micTrackIssue(track) || (peak === -Infinity ? null : micLevelIssue(peak));
    } finally { try { source.disconnect(analyser); } catch {} }
  }
  if (!active()) return;
  const peers = myVoiceUsers().filter(u => u.id !== S.myId && u.id !== DJ_ID).map(u => {
    const peer = V.peers.get(u.id);
    return { id: u.id, name: u.name, muted: u.muted, deafened: u.deafened, connection: peer?.pc.connectionState, stats: peer?.voiceStats };
  });
  const result = diagnoseVoice({ appMuted: V.muted || V.deafened, ptt: heldMicBlocked(), mic, gain: settings.micGain, peers });
  const retry = peers.find(p => p.id === result.retryPeer);
  const restarted = retry && restartVoiceIce(V.peers.get(retry.id));
  $('#voice-help-result', m.el).textContent = restarted ? `A conexão com ${retry.name} caiu: aguarde enquanto tento reconectar.` : result.text;
}

async function joinVoice(channelId) {
  channelId = channelId || voiceChannels()[0]?.id;
  if (!channelId) return;
  if (V.firstMicPrompt || (V.joined && V.channel === channelId)) return;
  if (V.joined) leaveVoice(true);
  const attempt = V.voiceAttempt = (V.voiceAttempt || 0) + 1;
  if ((!WEB_VIEWER || WEB_VOICE) && S.ws && !LS.get('micCheckSeen', false)) {
    LS.set('micCheckSeen', true);
    V.firstMicPrompt = true;
    let proceed;
    try { proceed = await new Promise(done => openMicCheck({ first: true, done })); }
    finally { V.firstMicPrompt = false; }
    if (!proceed || S.closing || attempt !== V.voiceAttempt) return;
  }
  try {
    await ensureAudio();
    if (!WEB_VIEWER || WEB_VOICE) await openMic(attempt);
    else V.muted = true;
  } catch (e) {
    if (attempt === V.voiceAttempt) toast(micHint(micCaptureIssue(e)), 'err', 6500);
    return;
  }
  // The person left the room or picked another channel while the microphone was starting.
  if (attempt !== V.voiceAttempt || S.closing) return;
  V.joined = true; V.channel = channelId; watchDevices();
  syncVoiceTimers();
  if (V.deafened) V.muted = true;
  updatePttTrack();
  wsSend({ t: 'state', voiceChannel: channelId, muted: micMuted(), deafened: V.deafened });
  sfx('join');
  globalThis.ResenhaA11y?.announce(`Você entrou em ${chanById(channelId)?.name || 'um canal de voz'}.`);
  for (const u of usersIn(channelId)) if (u.id !== S.myId && u.id !== DJ_ID) getPeer(u.id);
  setConnStatus('good', 'Voz conectada');
  syncDJ();
  renderAll();
  perfStart();
}
function leaveVoice(silentSwitch) {
  if (!V.joined) return;
  if (!silentSwitch) sfx('leave');
  teardownVoice();
  wsSend({ t: 'state', voiceChannel: null, sharing: false, screenStreamId: null });
  syncDJ();
  renderAll();
}
function teardownVoice() {
  if (perf.startedAt) perfStop();
  clearTimeout(S.peerSweep); S.peerSweep = null;
  clearTimeout(pttTimer); pttPressed = false; updatePttTrack();
  djPanel?.close();
  V.voiceAttempt = (V.voiceAttempt || 0) + 1; // cancels a joinVoice() still waiting for the microphone
  stopShare(true);
  for (const id of [...V.peers.keys()]) closePeer(id);
  if (V.raw) V.raw.getTracks().forEach((t) => t.stop());
  if (V.src) try { V.src.disconnect(); } catch {}
  V.raw = null; V.src = null; V.joined = false; V.channel = null; V.speaking.clear(); V.focus = null; V.gateOpen = false; V.vadOpen = false;
  applyNoiseMode();
  syncVoiceTimers();
  for (const tile of tileCache.values()) detachTile(tile); tileCache.clear();
  stopDJAudio();
}

function setMuted(m, silent) {
  if (WEB_VIEWER && !WEB_VOICE) return;
  if (V.deafened && !m) { setDeafened(false); return; }
  if (m !== V.muted) globalThis.ResenhaA11y?.announce(m ? 'Microfone silenciado.' : 'Microfone ativado.');
  V.muted = m; LS.set('muted', m); updatePttTrack();
  if (!silent) sfx(m ? 'mute' : 'unmute');
  wsSend({ t: 'state', muted: micMuted(), deafened: V.deafened });
  renderAll();
}
function setDeafened(d) {
  if (d) { V.mutedBeforeDeafen = V.muted; V.muted = true; }
  else { V.muted = V.mutedBeforeDeafen; }
  if (d !== V.deafened) globalThis.ResenhaA11y?.announce(d ? 'Áudio e microfone silenciados.' : V.muted ? 'Áudio ativado. Microfone silenciado.' : 'Áudio e microfone ativados.');
  V.deafened = d; updatePttTrack();
  LS.set('deafened', d); LS.set('muted', V.muted);
  if (V.master) V.master.gain.value = d ? 0 : 1;
  if (V.screenMaster) V.screenMaster.gain.value = d ? 0 : 1;
  sfx(d ? 'mute' : 'unmute');
  wsSend({ t: 'state', muted: micMuted(), deafened: V.deafened });
  renderAll();
}

// Laço: portão de voz (40 ms, precisa ser rápido) e contorno de quem fala (120 ms, gasta menos CPU).
const MIC_TICK = WEB_VIEWER ? 80 : 40, SPEAK_TICK = WEB_VIEWER ? 160 : 120;
let noiseFloor = -60;
const lvlBuf = new Float32Array(512);
const level = (an) => { an.getFloatTimeDomainData(lvlBuf); let s = 0; for (let i = 0; i < lvlBuf.length; i++) s += lvlBuf[i] * lvlBuf[i]; return 20 * Math.log10(Math.sqrt(s / lvlBuf.length) + 1e-9); };
function tickMic() {
  if (!V.analyser || !V.src) return;
  if (!V.micActive) return;
  const now = performance.now();
  const db = level(V.analyser); V.selfLevel = db;
  let open;
  if (wantsDeepFilterNet() && V.dfnReady && V.nsAn) { // DeepFilterNet3 já corta o ruído: a fala é o que sobra acima do limite
    if (level(V.nsAn) > -60 + settings.vadSens * 0.25) V.dfnHold = now + 300;
    const sp = now < (V.dfnHold || 0); if (sp !== V.vadOpen) { V.vadOpen = sp; refreshSpeaking(); }
    open = true;
  } else if (settings.aiNoise && V.rnReady) open = true; // RNNoise já corta quando não é voz
  else {
    let thr = settings.threshold;
    if (settings.autoSens) { noiseFloor = db < noiseFloor ? db : noiseFloor + 0.02; noiseFloor = clamp(noiseFloor, -80, -35); thr = Math.max(noiseFloor + 12, -60); V.autoThr = thr; }
    if (db > thr) V.gateHold = now + 300;
    open = now < V.gateHold;
    if (open !== V.gateOpen) { V.gateOpen = open; refreshSpeaking(); }
  }
  const send = (WEB_VIEWER || open) && !micMuted() && V.joined && V.ctx.currentTime >= V.micReadyAt;
  if (V.gate.gain.value > 0.5 !== send) V.gate.gain.setTargetAtTime(send ? 1 : 0, V.ctx.currentTime, send ? 0.005 : 0.03);
}
function tickSpeaking() {
  if (!V.windowVisible || document.hidden) return;
  const now = performance.now();
  let changed = false;
  for (const [id, p] of V.peers) {
    if (!p.analyser) continue;
    const on = level(p.analyser) > -58 && !settings.userMuted[S.users.get(id)?.name];
    if (on) p.speakUntil = now + 250;
    const sp = now < (p.speakUntil || 0);
    if (sp !== V.speaking.has(id)) { if (sp) V.speaking.add(id); else V.speaking.delete(id); changed = true; }
  }
  if (V.djAnalyser) {
    const sp = level(V.djAnalyser) > -50 && !settings.userMuted[DJ_NAME];
    if (sp !== V.speaking.has(DJ_ID)) { if (sp) V.speaking.add(DJ_ID); else V.speaking.delete(DJ_ID); changed = true; }
  }
  if (changed) refreshSpeaking();
}
function voiceQuality(u) {
  return V.joined && u.voiceChannel === V.channel ? V.peers.get(u.id)?.voiceQuality : null;
}
function voiceQualityHTML(u) {
  if (!V.joined || u.voiceChannel !== V.channel || u.id === S.myId || u.id === DJ_ID) return '';
  const badge = document.createElement('span');
  badge.className = 'voice-quality'; badge.dataset.voiceQuality = u.id;
  patchVoiceQuality(badge, voiceQuality(u));
  return badge.outerHTML;
}
let qualityTimer, qualityRunning = false;
function qualityActive() { return V.joined && V.windowVisible && !document.hidden && document.hasFocus(); }
function syncVoiceQuality() {
  if (!qualityActive()) {
    clearTimeout(qualityTimer); qualityTimer = null;
    // Não misturar os contadores de pacotes com o intervalo que não foi observado.
    for (const peer of V.peers.values()) peer.voiceStats = null;
  } else if (!qualityTimer && !qualityRunning) qualityTimer = setTimeout(sampleVoiceQuality, 2000);
}
async function sampleVoiceQuality() {
  qualityTimer = null;
  if (!qualityActive()) return;
  qualityRunning = true;
  const attempt = V.voiceAttempt;
  try {
    const updated = new Map();
    await Promise.all([...V.peers].map(async ([id, p]) => {
      if (S.users.get(id)?.voiceChannel !== V.channel) return;
      const raw = await p.pc.getStats().catch(() => null);
      if (!qualityActive() || V.voiceAttempt !== attempt || V.peers.get(id) !== p) return;
      if (raw) p.voiceStats = readVoiceStats(raw, p.voiceStats, p.voiceTransceiver?.mid);
      const quality = classifyVoice(p.pc.connectionState, p.voiceStats);
      if (p.voiceQuality?.label === quality?.label) return;
      p.voiceQuality = quality;
      updated.set(id, quality);
    }));
    if (updated.size && qualityActive() && V.voiceAttempt === attempt) {
      for (const el of $$('[data-voice-quality]')) if (updated.has(el.dataset.voiceQuality)) patchVoiceQuality(el, updated.get(el.dataset.voiceQuality));
      syncSkinSoon();
    }
  } finally { qualityRunning = false; syncVoiceQuality(); }
}
function syncVoiceTimers() {
  syncVoiceQuality();
  if (V.joined || V.testing) V.micTimer ??= setInterval(tickMic, MIC_TICK);
  else { clearInterval(V.micTimer); V.micTimer = null; }
  if (V.joined) {
    V.speakTimer ??= setInterval(tickSpeaking, SPEAK_TICK);
    V.peerTimer ??= setInterval(() => { try { checkStuckPeers(); } catch (e) { console.warn('peer watchdog', e); } }, 4000);
    V.relayTimer ??= setInterval(() => { if (V.relayVia.size) checkRelayQuality(); }, 2000);
  } else {
    for (const key of ['speakTimer', 'peerTimer', 'relayTimer']) { clearInterval(V[key]); V[key] = null; }
  }
  window.resenhaAmbient?.setInCall(V.joined);
}
setInterval(() => {
  if (V.joined && V.windowVisible && !document.hidden) tickTimers();
  wsSend({ t: 'ping', ts: Date.now() });
  let ch = false; for (const [id, t] of S.typing) if (Date.now() - t > 6000) { S.typing.delete(id); ch = true; }
  if (ch) renderTyping();
  if (V.joined && V.windowVisible && !document.hidden) updateDJProgress();
}, 1000);

// Estado da voz na linha "você" da barra lateral: ícone de sinal (cor pelo ping) + onde você está.
function setConnStatus(kind, text) {
  const sub = $('#up-sub'); if (!sub) return;
  sub.className = kind; $('#vp-title').textContent = text;
  $('#vp-signal').innerHTML = kind === 'idle' ? '' : icon('signal', 12);
}
function updatePing() {
  if (!V.joined) return;
  $('#up-sub').title = Number.isFinite(S.lastPing) ? `Latência até o anfitrião: ${S.lastPing} ms` : '';
  if (S.ws && S.ws.readyState === 1) setConnStatus(S.lastPing > 250 ? 'warn' : 'good', `Na call · ${chanById(V.channel)?.name || ''}`);
}

// ---------- WebRTC (malha) ----------
function sig(to, data) { wsSend({ t: 'signal', to, data }); }
function getPeer(uid) {
  let p = V.peers.get(uid);
  if (p) return p;
  const pc = new RTCPeerConnection({ iceServers: iceServers(), bundlePolicy: 'max-bundle', iceTransportPolicy: LS.get('forceRelay', false) && (!S.isHost || window.ResenhaTurn?.servers().length) ? 'relay' : 'all' });
  p = { uid, pc, polite: S.myId > uid, makingOffer: false, ignoreOffer: false, streams: new Map(), queue: Promise.resolve(), audio: null, since: Date.now(), okAt: 0 };
  V.peers.set(uid, p);
  pc.onnegotiationneeded = async () => {
    try { p.makingOffer = true; await pc.setLocalDescription(); sig(uid, { desc: pc.localDescription }); }
    catch (e) { console.warn('negotiation', e); }
    finally { p.makingOffer = false; }
  };
  pc.onsignalingstatechange = () => { if (pc.signalingState === 'stable') tunePeerSenders(p); };
  pc.onicecandidate = ({ candidate }) => { if (candidate) sig(uid, { cand: candidate }); };
  pc.oniceconnectionstatechange = () => {
    clearTimeout(p.iceRetry); p.iceRetry = null;
    if (pc.iceConnectionState === 'failed') restartVoiceIce(p);
    if (pc.iceConnectionState === 'disconnected') p.iceRetry = setTimeout(() => { if (pc.iceConnectionState === 'disconnected') restartVoiceIce(p); }, 3000);
  };
  pc.ontrack = (ev) => {
    const stream = ev.streams[0] || new MediaStream([ev.track]);
    p.streams.set(stream.id, stream);
    const u = S.users.get(uid);
    // A relayed live arrives on the relay's connection but belongs to its owner (same stream id).
    const owner = u && u.screenStreamId === stream.id ? u : [...S.users.values()].find((x) => x.screenStreamId === stream.id && x.id !== uid);
    const isScreen = !!owner;
    if (ev.track.kind === 'audio') attachRemoteAudio(owner && owner.id !== uid ? V.peers.get(owner.id) || p : p, stream, isScreen);
    ev.track.onunmute = () => renderCall();
    stream.onremovetrack = () => { if (!stream.getTracks().length) { p.streams.delete(stream.id); renderCall(); } };
    renderCall();
  };
  const voiceTrack = (!WEB_VIEWER || WEB_VOICE) && V.dest.stream.getAudioTracks()[0];
  if (voiceTrack) { const sender = pc.addTrack(voiceTrack, V.dest.stream); tuneSender(sender, { maxBitrate: 96000 }); }
  else pc.addTransceiver('audio', { direction: 'recvonly' });
  p.voiceTransceiver = pc.getTransceivers?.()[0];
  const watching = V.watching.get(uid);
  if (watching) sig(uid, watchMsg(watching));
  return p;
}
// 2.3.3: às vezes duas pessoas ficavam sem se ouvir até sair e entrar da call. Um caso: as duas entram juntas, a oferta
// de uma chega enquanto a outra ainda abre o microfone e se perde, e cada uma fica esperando a resposta da outra.
// Se a conexão não fica pronta em 15 s (ou cai e não volta), quem tem o id menor recomeça do zero, como sair e entrar.
const PEER_STUCK_MS = 15000, PEER_RESET_GAP_MS = 20000;
function resetPeer(uid, notify) {
  const watching = V.watching.get(uid);
  closePeer(uid);
  if (watching) V.watching.set(uid, watching); // quem assistia a live dessa pessoa volta a pedir na conexão nova
  if (notify) { sig(uid, { reset: true }); getPeer(uid).resetAt = Date.now(); }
  renderCall();
}
function checkStuckPeers(now = Date.now()) {
  if (!V.joined) return;
  for (const [uid, p] of [...V.peers]) {
    if (p.pc.connectionState === 'connected') { p.okAt = now; continue; }
    const u = S.users.get(uid);
    if (!u || u.voiceChannel !== V.channel || !(S.myId < uid)) continue;
    if (now - Math.max(p.okAt || 0, p.since || 0) > PEER_STUCK_MS && now - (p.resetAt || 0) > PEER_RESET_GAP_MS) resetPeer(uid, true);
  }
}
function closePeer(uid) {
  const p = V.peers.get(uid); if (!p) return;
  clearTimeout(p.iceRetry);
  V.peers.delete(uid); V.speaking.delete(uid);
  try { p.pc.close(); } catch {}
  for (const a of [p.audio, p.screenAudio]) if (a) { try { a.src.disconnect(); a.gain.disconnect(); } catch {} a.el.srcObject = null; }
  V.screenSenders.delete(uid);
  V.watching.delete(uid);
  V.relayed.delete(uid); V.relayOut.delete(uid);
  if (V.relayId === uid) dropRelay();
  for (const [owner, via] of [...V.relayVia]) if (via === uid || owner === uid) { // my relay left: ask the streamer again
    V.relayVia.delete(owner);
    const sid = V.watching.get(owner); if (sid && owner !== uid) sig(owner, watchMsg(sid));
  }
}
function onSignal(from, data) {
  if (data && data.listen) return music?.onListen(from, data.listen); // Ouvir junto (música), não é voz
  if (!V.joined) return;
  const u = S.users.get(from); if (!u || u.voiceChannel !== V.channel) return;
  if (data && data.reset) { if (V.peers.has(from)) resetPeer(from, false); return; } // o outro lado recomeçou a conexão
  const p = getPeer(from);
  p.queue = p.queue.then(async () => {
    const pc = p.pc;
    try {
      if ('watch' in data) {
        p.wantsScreen = !!data.watch && !!V.screen && data.streamId === V.screen.id;
        if (p.wantsScreen) routeViewer(p, data);
        else { removeScreenFrom(p); V.relayed.delete(p.uid); if (V.relayId === p.uid) dropRelay(); }
      } else if (typeof data.watchVideoPaused === 'boolean') {
        if (p.wantsScreen && V.screen?.id === data.streamId) setViewerVideoPaused(p, data.watchVideoPaused);
      } else if (onRelaySignal(from, p, data)) {
        // handled: relay routing between streamer, relay and viewers
      } else if (data.desc) {
        const collision = data.desc.type === 'offer' && (p.makingOffer || pc.signalingState !== 'stable');
        p.ignoreOffer = !p.polite && collision;
        if (p.ignoreOffer) return;
        await setScreenRemoteDescription(p, data.desc, { stream: V.screen, senders: V.screenSenders.get(p.uid), quality: V.screenQ, enabled: !WEB_VIEWER && V.screenStartupEnabled !== false });
        if (data.desc.type === 'offer') { await pc.setLocalDescription(); sig(from, { desc: pc.localDescription }); }
      } else if (data.cand) {
        try { await pc.addIceCandidate(data.cand); } catch (e) { if (!p.ignoreOffer) console.warn('ice', e); }
      }
    } catch (e) { console.warn('signal', e); }
  });
}
async function tuneSender(sender, enc) {
  try {
    const prm = sender.getParameters();
    if (!prm.encodings || !prm.encodings.length) return; // Retry once SDP negotiation is stable.
    const { degradationPreference, ...encoding } = enc;
    Object.assign(prm.encodings[0], encoding);
    if (degradationPreference) prm.degradationPreference = degradationPreference;
    await sender.setParameters(prm);
  } catch (e) { console.warn('Qualidade do envio:', e.message); }
}
function tunePeerSenders(p) {
  for (const sender of p.pc.getSenders()) {
    if (!sender.track) continue;
    const screen = (V.screenSenders.get(p.uid) || []).includes(sender);
    const relay = V.relayOut.get(p.uid);
    const forwarded = relay?.senders.includes(sender);
    if (screen && sender.track.kind === 'video') tuneSender(sender, liveVideoEncoding(p, sender.track));
    else if (forwarded && sender.track.kind === 'video') tuneSender(sender, { active: !relay.videoPaused, maxBitrate: 4500000, degradationPreference: 'maintain-framerate' });
    else tuneSender(sender, { maxBitrate: screen || forwarded ? 128000 : 96000 });
  }
}
function attachRemoteAudio(p, stream, isScreen) {
  const key = isScreen ? 'screenAudio' : 'audio';
  if (p[key] && p[key].stream === stream) return;
  if (p[key]) { try { p[key].src.disconnect(); p[key].gain.disconnect(); } catch {} p[key].el.pause(); p[key].el.srcObject = null; }
  const el = new Audio(); el.srcObject = stream; el.muted = true; el.play().catch(() => {});
  const src = V.ctx.createMediaStreamSource(stream);
  const gain = V.ctx.createGain();
  src.connect(gain);
  if (isScreen) {
    if (!V.screenMaster) { V.screenMaster = V.ctx.createGain(); V.screenMaster.connect(V.sink || V.ctx.destination); V.screenMaster.gain.value = V.deafened ? 0 : 1; }
    gain.connect(V.screenMaster);
  } else {
    const an = V.ctx.createAnalyser(); an.fftSize = 512; src.connect(an); p.analyser = an;
    gain.connect(V.master);
  }
  p[key] = { stream, el, src, gain };
  applyUserVolume(p.uid);
}
function volumeGain(percent) {
  const value = clamp(Number(percent) || 0, 0, 200) / 100;
  return value <= 1 ? value * value : value; // Perceptual control below unity; max boost remains +6 dB.
}
function setUserGain(param, gain) {
  if (V.ctx && param.setTargetAtTime) { param.cancelScheduledValues(V.ctx.currentTime); param.setTargetAtTime(gain,V.ctx.currentTime,0.015); }
  else param.value = gain;
}
function volFor(name) { return settings.userMuted[name] ? 0 : volumeGain(settings.userVolumes[name] ?? 100); }
function applyUserVolume(uid) {
  if (uid === DJ_ID) { if (V.djGain) setUserGain(V.djGain.gain,volFor(DJ_NAME) * 0.6); return; }
  const p = V.peers.get(uid); const u = S.users.get(uid);
  if (!p || !u) return;
  if (p.audio) setUserGain(p.audio.gain.gain,volFor(u.name));
  if (p.screenAudio) setUserGain(p.screenAudio.gain.gain,!V.watching.has(uid) || settings.userMuted[u.name] ? 0 : volumeGain(settings.streamVolumes[u.name] ?? 100));
}
function reclassifyStreams() {
  for (const [uid, p] of V.peers) {
    const u = S.users.get(uid); if (!u) continue;
    for (const [sid, st] of p.streams) {
      if (!st.getAudioTracks().length) continue;
      if (u.screenStreamId === sid && (!p.screenAudio || p.screenAudio.stream !== st)) {
        if (p.audio && p.audio.stream === st) { try { p.audio.src.disconnect(); p.audio.gain.disconnect(); } catch {} p.audio.el.pause(); p.audio.el.srcObject = null; p.audio = null; }
        attachRemoteAudio(p, st, true);
      }
    }
  }
}

// ---------- Compartilhar tela ----------
const QUALITY = {
  '720p60': { w: 1280, h: 720, fps: 60, br: 3500000 },
  '720p30': { w: 1280, h: 720, fps: 30, br: 2500000 },
  '1080p30': { w: 1920, h: 1080, fps: 30, br: 4500000 },
  '1080p60': { w: 1920, h: 1080, fps: 60, br: 7000000 },
  '1440p60': { w: 2560, h: 1440, fps: 60, br: 10000000 },
};
function stripUnisolatedAudio(stream, nativeIsolated = false) {
  let removed = false;
  for (const track of stream.getAudioTracks()) {
    const restriction = track.getSettings().restrictOwnAudio;
    // A missing experimental setting is not a negative result. Only accept it
    // after the native handler confirms this exact request used isolated loopback.
    if (track.readyState === 'ended' || !(restriction === true || nativeIsolated && restriction === undefined)) {
      stream.removeTrack(track); track.stop(); removed = true;
    }
  }
  return removed;
}
async function captureNativeScreen(sourceId, Q, audio) {
  let nativeIsolated = false;
  const capture = async (withAudio) => {
    nativeIsolated = false;
    const selected = await native.selectScreen({ id: sourceId, audio: withAudio });
    const result = await navigator.mediaDevices.getDisplayMedia({
      video: { width: { ideal: Q.w, max: Q.w }, height: { ideal: Q.h, max: Q.h }, frameRate: { ideal: Q.fps, max: Q.fps } },
      audio: withAudio ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false, restrictOwnAudio: true } : false,
    });
    if (withAudio && selected?.captureToken && native.captureInfo) {
      try { const receipt = await native.captureInfo(selected.captureToken); nativeIsolated = receipt.isolatedAudioConfirmed === true && receipt.sourceId === sourceId; } catch {}
    }
    return result;
  };
  let stream;
  try { stream = await capture(audio); }
  catch (error) {
    // Do not retry permission denial or cancellation. Never fall back to full loopback.
    if (!audio || !['NotReadableError', 'NotSupportedError', 'AbortError'].includes(error.name)) throw error;
    await native.captureStatus({ active: false, stage: 'isolated-audio-failed', audioError: error.name, audioDetail: error.message });
    stream = await capture(false);
  }
  const markers = stream.getAudioTracks().map(t => t.getSettings().restrictOwnAudio);
  const removed = stripUnisolatedAudio(stream, nativeIsolated);
  if (audio) await native.captureStatus({active:false,stage:'isolated-audio-validation',audio:stream.getAudioTracks().length>0,audioDetail:JSON.stringify({nativeConfirmed:nativeIsolated,restrictions:markers.map(x=>x===undefined?'missing':x),kept:stream.getAudioTracks().length})});
  if (audio && (removed || !stream.getAudioTracks().length)) {
    toast('Não foi possível iniciar o som separado da call neste PC. A live segue com vídeo, sem som.', '', 8000);
  }
  return stream;
}
function chooseShareSource(sources, tab, saved, { fallback = true, active = false } = {}) {
  const available = sources.filter((s) => s.screen === (tab === 'screen'));
  if (saved) {
    const same = available.find((s) => s.id === saved.id && (s.screen || active || s.name === saved.name));
    if (same) return same;
    const byTitle = available.filter((s) => s.name === saved.name && s.screen === saved.screen);
    if (byTitle.length === 1) return byTitle[0];
  }
  return available[0] ?? (fallback ? sources[0] ?? null : null);
}
async function toggleShare() {
  // While live on the desktop app, the button opens the same picker to change the live instead of ending it.
  if (V.screen && !native) return stopShare();
  if (!V.joined) return toast('Entre na call primeiro.');
  if (!native) {
    try { const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: { restrictOwnAudio: true } }); if (stripUnisolatedAudio(stream)) toast('Som desativado: não foi possível excluir o áudio da call.'); startShareWithStream(stream, '1080p30'); } catch {}
    return;
  }
  const activeStream = V.screen, attempt = V.voiceAttempt;
  const live = !!activeStream;
  const captureInfo = await native.captureInfo();
  if (!V.joined || V.voiceAttempt !== attempt) return;
  // A janela abre na hora; as miniaturas das telas (que o Windows demora para gerar) chegam logo depois.
  const sourcesReady = native.screenSources();
  let sources = null, sel = null, tabChanged = false;
  const lastSource = live ? { id: V.screenSourceId } : LS.get('shareSource', null);
  const windowSource = live ? String(lastSource.id).startsWith('window:') : lastSource?.screen === false;
  let tab = windowSource ? 'window' : 'screen';
  const savedQuality = live ? V.screenQName : LS.get('shareQuality', '720p30');
  const quality = captureInfo.compatibility || !Object.hasOwn(QUALITY, savedQuality) ? '720p30' : savedQuality;
  const audioOn = live ? (V.screenAudioRequested ?? activeStream.getAudioTracks().length > 0) : LS.get('shareAudioV2', false);
  const m = openModal(`
    <header><div><h2>${live ? 'Alterar transmissão' : 'Compartilhar tela'}</h2><p>${live ? 'A live continua no ar enquanto você troca' : 'Escolha o que a galera vai ver'}</p></div><button class="icon-btn" data-close>${icon('x')}</button></header>
    <div class="body">
      <div class="tabs"><button type="button" class="tab ${tab === 'screen' ? 'active' : ''}" data-tab="screen">Telas</button><button type="button" class="tab ${tab === 'window' ? 'active' : ''}" data-tab="window">Janelas / jogos</button></div>
      <div class="sources"></div>
      <div class="opts">
        <div class="field"><label>Qualidade</label><select id="sh-q">${Object.keys(QUALITY).filter((k) => !captureInfo.compatibility || k === '720p30').map((k) => `<option ${k === quality ? 'selected' : ''} value="${k}">${k.replace('p', 'p ').replace(/(\d+)$/, '$1 fps')}</option>`).join('')}</select></div>
        <label class="check"><input type="checkbox" id="sh-audio" ${captureInfo.audioSupported && audioOn ? 'checked' : ''} ${!captureInfo.audioSupported ? 'disabled' : ''}> Transmitir som do PC</label>
      </div>
      <p class="muted small" style="margin:10px 0 0">${captureInfo.compatibility ? 'Modo de compatibilidade ativo: 720p a 30 fps, sem som do PC.' : captureInfo.audioSupported ? 'O som do PC é opcional. Se não for possível excluir o áudio da call, a transmissão segue apenas com vídeo.' : 'Som do PC requer Windows 10 versão 2004 ou posterior, ou macOS 14.2 ou posterior.'}</p>
      ${live ? '<p class="live-encoder" id="sh-enc">Verificando como a live está sendo codificada…</p>' : ''}
      <p class="capture-help muted small">Problema para transmitir? <button type="button" class="link-btn" id="sh-log">Ver diagnóstico</button>${captureInfo.compatibility ? ' · <button type="button" class="link-btn" id="sh-compat">Voltar ao modo normal</button>' : ''}</p>
    </div>
    <footer>${live ? '<button class="btn danger" id="sh-stop">Parar transmissão</button><span class="grow"></span>' : ''}<button class="btn" data-close>Cancelar</button><button class="btn primary" id="sh-go">${live ? 'Aplicar' : 'Transmitir'}</button></footer>`, { wide: true });
  const go = $('#sh-go', m.el);
  const syncTabs = () => $$('.tab', m.el).forEach((x) => x.classList.toggle('active', x.dataset.tab === tab));
  const renderSrc = () => {
    if (!sources) { $('.sources', m.el).innerHTML = '<div class="src loading"><div class="th"></div><div class="nm">&nbsp;</div></div>'.repeat(tab === 'screen' ? 2 : 4); return; }
    const list = sources.filter((s) => (tab === 'screen') === s.screen);
    if (!list.includes(sel)) sel = list[0] ?? null;
    $('.sources', m.el).innerHTML = list.map((s) => `<button type="button" class="src ${s === sel ? 'sel' : ''}" data-id="${esc(s.id)}" aria-pressed="${s === sel}"><span class="th" style="${s.thumb ? `background-image:url(${s.thumb})` : ''}"></span><span class="nm">${s.icon ? `<img src="${s.icon}" alt="">` : ''}<span>${esc(s.name)}</span></span></button>`).join('') || '<div class="muted">Nada encontrado</div>';
    const buttons = $$('.src', m.el);
    buttons.forEach((el) => {
      el.onclick = () => {
        sel = list.find((s) => s.id === el.dataset.id);
        buttons.forEach((b) => { b.classList.toggle('sel', b === el); b.setAttribute('aria-pressed', String(b === el)); });
      };
      el.ondblclick = () => go.click();
    });
  };
  $$('.tab', m.el).forEach((t) => t.onclick = () => { tab = t.dataset.tab; tabChanged = true; syncTabs(); renderSrc(); });
  renderSrc();
  sourcesReady.then((list) => {
    if (!m.el.isConnected) return;
    sources = list;
    sel = chooseShareSource(sources, tab, lastSource, { fallback: !tabChanged, active: live });
    if (sel) { tab = sel.screen ? 'screen' : 'window'; syncTabs(); }
    renderSrc();
  }).catch(() => { if (m.el.isConnected) $('.sources', m.el).innerHTML = '<p class="muted small">Não consegui listar as telas. Feche e tente de novo.</p>'; });
  $('#sh-log', m.el).onclick = () => native.captureDiagnostics();
  m.el.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    const src = e.target.closest('.src[data-id]');
    if (!src && e.target !== go && e.target.closest('button, select, a')) return;
    e.preventDefault();
    if (src) src.click();
    go.click();
  });
  go.focus();
  // Compatibility mode now only comes from the emergency launcher (--compatibility); this is the way back.
  const compat = $('#sh-compat', m.el);
  if (compat) compat.onclick = async () => {
    if (await confirmModal('Reiniciar o Resenha', 'O app vai reiniciar para aplicar o modo de captura. Você precisará entrar na sala novamente.', 'Reiniciar', false)) native.setCaptureCompatibility(false);
  };
  const stop = $('#sh-stop', m.el);
  if (stop) stop.onclick = () => { m.close(); stopShare(); };
  if (live) liveEncoderInfo().then((e) => {
    const el = $('#sh-enc', m.el); if (!el) return;
    const viewers = e.copies + V.relayed.size;
    if (!e.copies) { el.textContent = 'Ninguém assistindo agora: o vídeo só é codificado quando alguém entra na live.'; return; }
    const where = e.impl ? (e.gpu ? 'pela placa de vídeo' : 'pelo processador') : 'ainda medindo';
    const limit = { cpu: ' · limitada pelo processador', bandwidth: ' · limitada pela internet', other: ' · limitada' }[e.limit] || '';
    el.textContent = `${viewers} assistindo · codificando ${e.copies === 1 ? '1 vez' : e.copies + ' vezes'} ${where}${e.fps ? ` · ${e.fps} fps` : ''}${limit}${e.impl ? ` (${e.impl})` : ''}`;
    el.classList.toggle('warn', e.limit === 'cpu' || (e.impl && !e.gpu));
  });
  go.onclick = async () => {
    if (!sel || !m.el.isConnected || go.disabled || !V.joined || V.voiceAttempt !== attempt) return;
    go.disabled = true;
    const selected = sel, q = $('#sh-q', m.el).value, audio = $('#sh-audio', m.el).checked;
    m.close();
    if (live && V.screen && sel.id === V.screenSourceId && q === V.screenQName && audio === (activeStream.getAudioTracks().length > 0)) return;
    const Q = QUALITY[q];
    let captured = null;
    try {
      const stream = captured = await captureNativeScreen(selected.id, Q, audio);
      if (!V.joined || V.voiceAttempt !== attempt || V.screen !== activeStream) { stream.getTracks().forEach((t) => t.stop()); return; }
      if (live) { swapShareStream(stream, q); toast('Transmissão atualizada.'); }
      else startShareWithStream(stream, q, !captureInfo.compatibility);
      V.screenSourceId = selected.id; V.screenAudioRequested = audio;
      LS.set('shareSource', { id: selected.id, name: selected.name, screen: !!selected.screen });
      if (!captureInfo.compatibility) LS.set('shareQuality', q);
      if (captureInfo.audioSupported) LS.set('shareAudioV2', audio);
    } catch (e) {
      captured?.getTracks().forEach((t) => t.stop());
      if (live && V.screen) { toast('Não deu pra trocar: ' + e.message + '. A live segue como estava.', 'err'); return; }
      native.captureStatus({ active: false, stage: 'error', audioError: e.name, audioDetail: e.message }); toast('Não deu pra compartilhar: ' + e.message, 'err');
    }
  };
}
// Changes source, quality or sound of a running live without ending it: viewers keep the same stream.
// Video is swapped in place; sound that appears or goes away is added or removed per viewer (renegotiates).
function swapShareStream(next, q) {
  const cur = V.screen, Q = QUALITY[q] || QUALITY['720p30'];
  clearLiveEncoderProbe();
  V.screenEncoderCap = null;
  const nv = next.getVideoTracks()[0], na = next.getAudioTracks()[0];
  const soundChanged = !!na !== cur.getAudioTracks().length > 0;
  for (const [uid, senders] of V.screenSenders) {
    const p = V.peers.get(uid); if (!p) continue;
    const kept = [];
    for (const s of senders) {
      if (s.track?.kind === 'video') {
        s.replaceTrack(nv || null).then(() => { if (s.track === nv && nv) tuneSender(s, liveVideoEncoding(p, nv)); }).catch(() => {});
        kept.push(s);
      }
      else if (s.track?.kind === 'audio' && na) { s.replaceTrack(na).catch(() => {}); kept.push(s); }
      else try { p.pc.removeTrack(s); } catch {}
    }
    if (na && !kept.some((s) => s.track?.kind === 'audio' || s.track === na)) { const s = p.pc.addTrack(na, cur); tuneSender(s, { maxBitrate: 128000 }); kept.push(s); }
    V.screenSenders.set(uid, kept);
  }
  // Keep the same MediaStream object (and id) so the local tile and viewers stay attached.
  for (const t of cur.getTracks()) { t.onended = null; cur.removeTrack(t); t.stop(); }
  for (const t of next.getTracks()) cur.addTrack(t);
  if (nv) { nv.contentHint = 'motion'; nv.onended = () => stopShare(); }
  V.screenQ = Q; V.screenQName = q;
  scheduleLiveEncoderProbe();
  // The relay forwards the tracks it receives; when sound appears or goes, relayed viewers ask again so the
  // relay picks up the new set (the video track itself is swapped in place and keeps flowing).
  if (soundChanged) {
    clearTimeout(V.relayAudioTimer);
    V.relayAudioTimer = setTimeout(() => { V.relayAudioTimer = null; dropRelay(true); }, 1500);
  }
  native?.captureStatus({ active: true, stage: 'streaming', quality: q, audio: !!na });
  renderAll();
}
function startShareWithStream(stream, q, startupEnabled = true) {
  const Q = QUALITY[q] || QUALITY['720p60'];
  V.screen = stream; V.screenQ = Q; V.screenQName = QUALITY[q] ? q : '720p60'; V.previewHidden = true;
  V.screenStartupEnabled = startupEnabled;
  V.screenEncoderCap = null;
  native?.captureStatus({ active: true, stage: 'streaming', quality: q, audio: stream.getAudioTracks().length > 0 });
  const vt = stream.getVideoTracks()[0];
  if (vt) { vt.contentHint = 'motion'; vt.onended = () => stopShare(); }
  wsSend({ t: 'state', sharing: true, screenStreamId: stream.id });
  // Tracks are sent only after a viewer explicitly subscribes.
  globalThis.ResenhaA11y?.announce('Você começou a transmitir.');
  sfx('share');
  renderAll();
}

// ---------- Teste do som da live ----------
// Runs the real capture path (same native selection, same isolation rules) with a tiny video,
// measures the audio for a few seconds and explains the first step that failed.
function liveAudioVerdict(r) {
  if (r.compatibility) return { step: 'compat', text: 'O modo de compatibilidade está ligado e ele desativa o som da live. Em "Compartilhar tela", clique em "Voltar ao modo normal" e teste de novo.' };
  if (!r.audioSupported) return { step: 'windows', text: r.platform === 'win32' ? `Este Windows (build ${r.build || '?'}) não permite capturar só o som do PC. É preciso o Windows 10 versão 2004 (build 19041) ou mais novo.` : 'Este sistema não permite capturar o som do PC pelo Resenha.' };
  if (r.error) return { step: 'capture', text: `O Windows recusou capturar o som (${r.error}). Feche programas que usam o áudio em modo exclusivo (apps de headset, equalizadores), confira a saída de som padrão do Windows e teste de novo.` };
  if (!r.track) return { step: 'track', text: 'O Windows entregou só o vídeo, sem faixa de som. Confira a saída de som padrão do Windows e teste de novo.' };
  if (!r.isolated) return { step: 'isolation', text: 'O Windows entregou o som, mas não confirmou que separou o áudio da call. Para não ecoar a call na live, o Resenha descarta esse som. Mande este relatório para quem cuida do Resenha.' };
  if (!(r.peakDb > -60)) return { step: 'silent', text: 'O som foi capturado, mas veio mudo. Deixe um vídeo ou música tocando durante o teste e confira em Configurações do Windows › Som se a saída padrão é onde você está ouvindo.' };
  return { step: 'ok', text: 'O som da live funciona neste PC.' + (r.rememberedAudio ? '' : ' Ao transmitir, marque "Transmitir som do PC".') + ' Se mesmo assim ninguém ouvir, peça para quem assiste conferir o "Som da live" e o volume da pessoa.' };
}
async function measureAudioLevel(track, ms) {
  const ctx = new AudioContext(), src = ctx.createMediaStreamSource(new MediaStream([track])), an = ctx.createAnalyser();
  an.fftSize = 2048; src.connect(an);
  const buf = new Float32Array(an.fftSize); let peak = -120, sum = 0, n = 0;
  const until = Date.now() + ms;
  while (Date.now() < until) {
    await sleep(100); an.getFloatTimeDomainData(buf);
    let s = 0; for (const v of buf) s += v * v;
    const rms = Math.sqrt(s / buf.length); peak = Math.max(peak, 20 * Math.log10(rms + 1e-9)); sum += rms * rms; n++;
  }
  try { src.disconnect(); await ctx.close(); } catch {}
  // Average energy, not an average of dB values (silent frames would dominate).
  return { peakDb: Math.round(peak), avgDb: Math.max(-120, Math.round(10 * Math.log10((n ? sum / n : 0) + 1e-12))) };
}
async function runLiveAudioTest(sourceId) {
  const sys = (await native.captureSystem?.().catch(() => null)) || {};
  const info = await native.captureInfo();
  const r = { at: new Date().toISOString(), app: await native.version(), platform: sys.platform, release: sys.release, build: Number(String(sys.release || '').split('.')[2]) || 0, electron: sys.electron,
    compatibility: !!info.compatibility, audioSupported: !!info.audioSupported, rememberedAudio: !!LS.get('shareAudioV2', false), source: sourceId ? sourceId.split(':')[0] : 'nenhuma' };
  if (r.compatibility || !r.audioSupported || !sourceId) { if (!sourceId) r.error = 'NoScreen'; return { ...r, verdict: liveAudioVerdict(r) }; }
  let stream = null;
  try {
    const selected = await native.selectScreen({ id: sourceId, audio: true });
    stream = await navigator.mediaDevices.getDisplayMedia({ video: { width: { ideal: 320, max: 640 }, height: { ideal: 180, max: 360 }, frameRate: { ideal: 5, max: 5 } },
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false, restrictOwnAudio: true } });
    let nativeIsolated = false;
    if (selected?.captureToken) { try { const receipt = await native.captureInfo(selected.captureToken); nativeIsolated = receipt.isolatedAudioConfirmed === true && receipt.sourceId === sourceId; } catch {} }
    const track = stream.getAudioTracks()[0];
    r.track = !!track; r.nativeConfirmed = nativeIsolated;
    if (track) {
      const settings = track.getSettings(); r.restrictOwnAudio = settings.restrictOwnAudio === undefined ? 'ausente' : settings.restrictOwnAudio;
      r.trackState = track.readyState; r.sampleRate = settings.sampleRate; r.channels = settings.channelCount;
      r.isolated = track.readyState !== 'ended' && (settings.restrictOwnAudio === true || nativeIsolated && settings.restrictOwnAudio === undefined);
      Object.assign(r, await measureAudioLevel(track, 4000));
    }
  } catch (e) { r.error = e.name || 'Error'; r.errorDetail = String(e.message || '').slice(0, 160); }
  finally {
    stream?.getTracks().forEach((t) => t.stop());
    await native.captureStatus({ active: false, stage: 'audio-test', audio: !!r.track, audioError: r.error, audioDetail: JSON.stringify({ restrict: r.restrictOwnAudio, native: r.nativeConfirmed, peak: r.peakDb, build: r.build }) }).catch(() => {});
  }
  return { ...r, verdict: liveAudioVerdict(r) };
}
function liveAudioReportText(r) {
  const yes = (v) => v ? 'sim' : 'não';
  return [`Teste do som da live · Resenha ${r.app}`, `Data: ${r.at}`, `Sistema: ${r.platform || '?'} ${r.release || ''} (build ${r.build || '?'}) · Electron ${r.electron || '?'}`,
    `Modo de compatibilidade: ${yes(r.compatibility)} · Som do PC suportado: ${yes(r.audioSupported)} · Caixa "Transmitir som" marcada: ${yes(r.rememberedAudio)}`,
    `Captura: ${r.error ? 'erro ' + r.error + (r.errorDetail ? ' (' + r.errorDetail + ')' : '') : 'ok'} · Faixa de som: ${yes(r.track)} (${r.trackState || '-'})`,
    `Separação da call: restrictOwnAudio=${r.restrictOwnAudio ?? '-'} · confirmação nativa=${yes(r.nativeConfirmed)} · aceito=${yes(r.isolated)}`,
    `Nível: pico ${r.peakDb ?? '-'} dB · média ${r.avgDb ?? '-'} dB · ${r.sampleRate || '-'} Hz · ${r.channels || '-'} canal(is)`,
    `Resultado: ${r.verdict.text}`].join('\n');
}
function openLiveAudioTest(sourceId) {
  if (!native) return;
  if (V.screen) return toast('Pare a sua transmissão antes de testar o som.', '', 5000);
  const m = openModal(`<header><div><h2>Testar som da live</h2><p>Confere, neste PC, cada etapa que o som da transmissão precisa passar.</p></div><button class="icon-btn" data-close aria-label="Fechar">${icon('x')}</button></header>
    <div class="body"><ol class="audio-test-steps"><li>Deixe um vídeo ou uma música tocando no PC.</li><li>Clique em <b>Iniciar teste</b>. Leva uns 5 segundos e não transmite nada para ninguém.</li></ol><div id="at-result" aria-live="polite"></div></div>
    <footer><button class="btn" id="at-copy" disabled>Copiar relatório</button><button class="btn primary" id="at-go">Iniciar teste</button></footer>`);
  let report = null;
  $('#at-go', m.el).onclick = async (e) => {
    const go = e.currentTarget; go.disabled = true; go.textContent = 'Testando…';
    $('#at-result', m.el).innerHTML = '<p class="muted">Capturando e medindo o som…</p>';
    report = await runLiveAudioTest(sourceId).catch((err) => ({ app: '?', at: new Date().toISOString(), error: err.name || 'Error', errorDetail: err.message, verdict: { step: 'capture', text: 'O teste não conseguiu rodar: ' + err.message } }));
    const steps = [
      ['Modo de compatibilidade desligado', !report.compatibility],
      ['Windows permite capturar o som', !!report.audioSupported],
      ['Windows aceitou capturar', report.audioSupported && !report.compatibility && !report.error],
      ['Faixa de som recebida', !!report.track],
      ['Som separado da call', !!report.isolated],
      ['Som chegando', report.peakDb > -60],
    ];
    const firstFail = steps.findIndex(([, ok]) => !ok);
    $('#at-result', m.el).innerHTML = `<ul class="audio-test-list">${steps.map(([label, ok], i) => `<li class="${ok ? 'ok' : i === firstFail ? 'fail' : 'skip'}">${icon(ok ? 'check' : i === firstFail ? 'x' : 'more', 16)}<span>${esc(label)}</span></li>`).join('')}</ul>
      <div class="audio-test-verdict ${report.verdict.step === 'ok' ? 'ok' : 'fail'}">${esc(report.verdict.text)}</div>`;
    $('#at-copy', m.el).disabled = false; go.disabled = false; go.textContent = 'Testar de novo';
  };
  $('#at-copy', m.el).onclick = () => report && copy(liveAudioReportText(report));
}
// ---------- Live: H.264 on the GPU and a relay so the streamer encodes once ----------
// H.264 is what Windows and macOS encode on the graphics card; VP8 (WebRTC's default) usually runs on the CPU.
function preferH264(pc, sender) {
  try {
    const tr = pc.getTransceivers().find((t) => t.sender === sender), codecs = RTCRtpSender.getCapabilities?.('video')?.codecs;
    if (!tr?.setCodecPreferences || !codecs) return;
    const h264 = codecs.filter((c) => /h264/i.test(c.mimeType)).sort((a, b) => /packetization-mode=1/.test(b.sdpFmtpLine || '') - /packetization-mode=1/.test(a.sdpFmtpLine || ''));
    if (h264.length) tr.setCodecPreferences([...h264, ...codecs.filter((c) => !/h264/i.test(c.mimeType))]);
  } catch {}
}
// Each viewer used to get its own encoder on the streamer's PC. Now the first desktop-app viewer receives the
// live directly and becomes the relay; later 2.0.1+ viewers receive it from the relay, which re-encodes on its
// own machine. Older viewers and the browser still get it directly.
function canRelay() { return typeof native !== 'undefined' && !!native; }
// relayV: versão do repasse. Quem transmite só escolhe como repasse quem tem a versão atual (2.3.3+);
// um repasse de versão antiga deixava a live preta para quem chegava depois.
const RELAY_VERSION = 2;
function watchMsg(streamId, active = true, extra = {}) { return { watch: active, streamId, acceptsRelay: true, canRelay: canRelay(), relayV: RELAY_VERSION, videoPaused: !!V.watchVideoPaused, ...extra }; }
function setViewerVideoPaused(p, paused) {
  p.screenVideoPaused = paused;
  // Quem está em segundo plano não deve congelar a imagem de quem recebe por repasse.
  if (paused && V.relayId === p.uid) dropRelay();
  for (const s of V.screenSenders.get(p.uid) || []) if (s.track?.kind === 'video') tuneSender(s, { active: !paused });
  if (!paused && V.screenSenders.has(p.uid)) scheduleLiveEncoderProbe();
}
function routeViewer(p, data) {
  setViewerVideoPaused(p, data.videoPaused === true);
  const relay = V.relayId && V.relayId !== p.uid && V.screenSenders.has(V.relayId) && V.peers.get(V.relayId);
  if (relay && data.acceptsRelay && !data.noRelay) {
    removeScreenFrom(p); V.relayed.add(p.uid);
    sig(p.uid, { relayVia: relay.uid, streamId: V.screen.id });
    return;
  }
  V.relayed.delete(p.uid); addScreenTo(p);
  if (!V.relayId && !p.screenVideoPaused && data.canRelay && Number(data.relayV) >= RELAY_VERSION) V.relayId = p.uid;
}
function dropRelay(keepRelay = false) { // relayed viewers ask again and get a new route
  if (!keepRelay) V.relayId = null;
  const waiting = [...V.relayed]; V.relayed.clear();
  for (const uid of waiting) sig(uid, { relayLost: true, streamId: V.screen?.id || null });
}
function stopRelayingTo(uid) {
  const out = V.relayOut.get(uid), p = V.peers.get(uid);
  if (out && p) for (const s of out.senders) try { p.pc.removeTrack(s); } catch {}
  V.relayOut.delete(uid);
}
function relayTo(p, owner, streamId, videoPaused = false) { // runs on the relay: forward the live it is watching to one more viewer
  stopRelayingTo(p.uid);
  const stream = V.peers.get(owner)?.streams.get(streamId);
  if (!canRelay() || !stream?.getVideoTracks().length) return sig(p.uid, { relayFail: true, owner });
  const senders = stream.getTracks().map((t) => p.pc.addTrack(t, stream)); // same stream id, so the viewer's UI finds it
  for (const s of senders) {
    if (s.track.kind === 'video') { preferH264(p.pc, s); tuneSender(s, { active: !videoPaused, maxBitrate: 4500000, degradationPreference: 'maintain-framerate' }); }
    else tuneSender(s, { maxBitrate: 128000 });
  }
  V.relayOut.set(p.uid, { owner, streamId, senders, videoPaused });
}
function onRelaySignal(from, p, data) {
  if ('relayWatch' in data) { if (data.relayWatch) relayTo(p, data.owner, data.streamId, data.videoPaused === true); else stopRelayingTo(from); return true; }
  if (typeof data.relayVideoPaused === 'boolean') {
    const out = V.relayOut.get(from);
    if (out?.owner === data.owner && out?.streamId === data.streamId && out) {
      out.videoPaused = data.relayVideoPaused;
      for (const s of out.senders) if (s.track?.kind === 'video') tuneSender(s, { active: !out.videoPaused });
    }
    return true;
  }
  if ('relayVia' in data) { // from the streamer: watch through this relay
    if (V.watching.get(from) !== data.streamId || !V.peers.has(data.relayVia)) return sig(from, watchMsg(data.streamId, true, { noRelay: true })), true;
    V.relayVia.set(from, data.relayVia); relayHealth.set(from, { since: Date.now(), bad: 0 }); sig(data.relayVia, { relayWatch: true, owner: from, streamId: data.streamId, videoPaused: !!V.watchVideoPaused });
    return true;
  }
  if ('relayLost' in data) { // from the streamer: the relay went away, ask again
    const via = V.relayVia.get(from); if (via) sig(via, { relayWatch: false, owner: from });
    V.relayVia.delete(from);
    if (V.watching.get(from) && V.watching.get(from) === data.streamId) sig(from, watchMsg(data.streamId, true, V.directOnly?.has(from) ? { noRelay: true } : {}));
    return true;
  }
  if ('relayFail' in data) { // from the relay: it cannot forward, go direct
    V.relayVia.delete(data.owner);
    const sid = V.watching.get(data.owner); if (sid) sig(data.owner, watchMsg(sid, true, { noRelay: true }));
    return true;
  }
  return false;
}
// 2.1.3: a live que chega por repasse depende do upload e do PC de quem repassa. Se ela chegar ruim
// por ~8 s seguidos, pede direto para quem transmite.
// 2.4.2: tela parada (navegador, slides) manda poucos quadros e pouca taxa de propósito, e isso não é repasse
// ruim. Antes contava, todo mundo saía do repasse e quem transmitia ficava com uma cópia por espectador.
// Agora ruim é imagem rebaixada (o repasse baixa a resolução quando falta banda ou CPU) ou quadros parados.

const relayHealth = new Map(), RELAY_DEAD_MS = 10000;
function goDirect(owner) {
  const via = V.relayVia.get(owner); relayHealth.delete(owner); V.directOnly.add(owner);
  if (via) sig(via, { relayWatch: false, owner });
  V.relayVia.delete(owner);
  const sid = V.watching.get(owner); if (sid) sig(owner, watchMsg(sid, true, { noRelay: true }));
  toast('A live de ' + (S.users.get(owner)?.name || 'quem transmite') + ' chegava fraca pelo repasse. Agora vem direto.', '', 4000);
}
async function checkRelayQuality() {
  if (V.watchVideoPaused) return;
  for (const [owner, via] of [...V.relayVia]) {
    const p = V.peers.get(via), sid = V.watching.get(owner), track = sid && p?.streams?.get(sid)?.getVideoTracks()[0];
    // Repasse que não entrega nada (tela preta) em 10 s: pede direto para quem transmite.
    const waited = Date.now() - (relayHealth.get(owner)?.since ?? Date.now());
    if (!track) { if (waited > RELAY_DEAD_MS) goDirect(owner); continue; }
    let r = null; try { (await p.pc.getStats(track)).forEach((x) => { if (x.type === 'inbound-rtp' && x.kind === 'video') r = x; }); } catch {}
    if (!r) { if (waited > RELAY_DEAD_MS) goDirect(owner); continue; }
    if (V.watchVideoPaused || V.relayVia.get(owner) !== via) continue;
    const now = Date.now(), h = relayHealth.get(owner) || { since: now, bad: 0 };
    const kbps = h.at ? (r.bytesReceived - h.bytes) * 8 / Math.max(1, now - h.at) : null;
    const frames = Number(r.framesDecoded), stalled = Number.isFinite(frames) && Number.isFinite(h.frames) ? frames <= h.frames : !r.framesPerSecond;
    h.bytes = r.bytesReceived; h.frames = frames; h.at = now; relayHealth.set(owner, h);
    if (kbps === null || now - h.since < 8000) continue; // deixa a conexão estabilizar
    const low = (r.frameHeight > 0 && r.frameHeight < 600) || (stalled && kbps < 50);
    h.bad = low ? h.bad + 1 : 0;
    if (h.bad >= 4) goDirect(owner);
  }
}

function videoEncoderHardware(stat) {
  const impl = String(stat.encoderImplementation || '');
  if (stat.powerEfficientEncoder === true || /MediaFoundation|VideoToolbox|NVENC|AMF|QSV|Accelerator|External|VAAPI|V4L2/i.test(impl)) return true;
  if (/OpenH264|libvpx|libaom|software|x264/i.test(impl) || (stat.powerEfficientEncoder === false && stat.framesEncoded > 0)) return false;
  return null;
}
function liveVideoEncoding(p, track) {
  const opts = { active: !p.screenVideoPaused, maxBitrate: V.screenQ.br, maxFramerate: V.screenQ.fps, degradationPreference: 'maintain-framerate' };
  const cap = V.screenEncoderCap;
  if (cap) {
    const { width, height } = track.getSettings();
    opts.scaleResolutionDownBy = Math.max(1, (width || cap.w) / V.screenQ.w, (height || cap.h) / V.screenQ.h);
  } else opts.scaleResolutionDownBy = 1;
  return opts;
}
function clearLiveEncoderProbe() {
  clearTimeout(V.screenEncoderProbe?.timer);
  V.screenEncoderProbe = null;
}
async function capSoftwareLive(probe) {
  if (V.screenEncoderProbe !== probe || V.screenEncoderCap) return;
  const { track, quality } = probe, q = QUALITY['720p30'];
  V.screenEncoderCap = quality;
  V.screenQName = '720p30'; V.screenQ = q;
  try { await track.applyConstraints({ width: { max: q.w }, height: { max: q.h }, frameRate: { max: q.fps } }); } catch {} // Alguns modos de captura só aceitam redução no envio.
  if (V.screenEncoderProbe !== probe) return;
  for (const p of V.peers.values()) if (V.screenSenders?.has(p.uid)) tunePeerSenders(p);
  native?.captureStatus({ active: true, stage: 'streaming', quality: '720p30', audio: probe.stream.getAudioTracks().length > 0 });
  toast('Seu PC não tem codificador de vídeo; a live ficou em 720p para não pesar no jogo');
}
function scheduleLiveEncoderProbe() {
  const stream = V.screen, quality = V.screenQ;
  const track = stream?.getVideoTracks()[0], target = QUALITY['720p30'];
  if (!track || !V.screenSenders.size || V.screenEncoderProbe || V.screenEncoderCap || (quality.w <= target.w && quality.h <= target.h && quality.fps <= target.fps)) return;
  const probe = V.screenEncoderProbe = { stream, track, quality, timer: null, attempts: 0 };
  const check = async () => {
    if (V.screenEncoderProbe !== probe) return;
    const stat = await liveEncoderInfo();
    if (V.screenEncoderProbe !== probe) return;
    if (stat.gpu === false) { await capSoftwareLive(probe); return; }
    if (++probe.attempts < 8 && (stat.gpu !== true || stat.pending)) probe.timer = setTimeout(check, 2000);
    else clearLiveEncoderProbe();
  };
  probe.timer = setTimeout(check, 3000);
}
// Mostrado em "Alterar transmissão" e usado para reduzir a carga de um codificador por software.
async function liveEncoderInfo() {
  const copies = V.screenSenders.size;
  let first = null, pending = false;
  for (const senders of V.screenSenders.values()) for (const s of senders) {
    if (s.track?.kind !== 'video') continue;
    try {
      let found = false;
      for (const r of (await s.getStats()).values()) if (r.type === 'outbound-rtp' && r.kind === 'video' && r.framesEncoded > 0) {
        const gpu = videoEncoderHardware(r);
        if (gpu === null) continue;
        found = true;
        const info = { copies, gpu, impl: String(r.encoderImplementation || ''), limit: r.qualityLimitationReason || 'none', fps: Math.round(r.framesPerSecond || 0) };
        if (!gpu) return info; // Basta uma cópia por software para o jogo sentir o custo.
        first ??= info;
      }
      pending ||= !found;
    } catch { pending = true; }
  }
  return { copies, ...first, pending };
}

function addScreenTo(p) {
  if (!V.screen || !p.wantsScreen || V.screenSenders.has(p.uid)) return;
  const senders = V.screen.getTracks().map((t) => p.pc.addTrack(t, V.screen));
  V.screenSenders.set(p.uid, senders);
  p.screenStartupSender = null;
  for (const s of senders) {
    if (s.track.kind === 'video') { preferH264(p.pc, s); tuneSender(s, liveVideoEncoding(p, s.track)); }
    else tuneSender(s, { maxBitrate: 128000 });
  }
  scheduleLiveEncoderProbe();
}
function removeScreenFrom(p) {
  for (const sender of V.screenSenders.get(p.uid) || []) {
    try { p.pc.removeTrack(sender); } catch {}
  }
  V.screenSenders.delete(p.uid);
}
function stopShare(silent) {
  clearTimeout(V.relayAudioTimer); V.relayAudioTimer = null;
  clearLiveEncoderProbe();
  V.screenEncoderCap = null;
  if (!V.screen) return;
  V.screen.getTracks().forEach((t) => t.stop());
  for (const [uid, senders] of V.screenSenders) { const p = V.peers.get(uid); if (p) for (const s of senders) try { p.pc.removeTrack(s); } catch {} }
  V.screenSenders.clear();
  for (const p of V.peers.values()) p.wantsScreen = false;
  V.relayId = null; V.relayed.clear();
  V.screen = null;
  native?.captureStatus({ active: false, stage: 'stopped' });
  if (!silent) { wsSend({ t: 'state', sharing: false, screenStreamId: null }); sfx('leave'); }
  if (V.focus === 'screen:' + S.myId) V.focus = null;
  renderAll();
}

// ---------- Privado e favoritos (na mesma sala) ----------
const friends = LS.get('friends', {});
const dmUnread = new Set();
const dmDrafts = new Map();
let dmPanel = null, dmPeer = null;
const dmStorageKey = () => 'dm.' + (S.code || S.addr?.text || 'sala');
const dmRooms = new Map();
const dmStore = createDMStorage({ LS, dmRooms, dmStorageKey });
function dmHistory() { return dmStore.dmHistory(); }
function rememberContact(u) { return dmStore.rememberContact(u); }
function toggleFriend(u) {
  if (friends[u.id]) delete friends[u.id];
  else friends[u.id] = { id: u.id, name: u.name, color: u.color, avatar: u.avatar };
  LS.set('friends', friends); renderFriends();
}
// Aba DMs: contatos antigos, favoritos e quem está na sala, com a última mensagem, a hora e se há algo novo.
function dmContacts() {
  const entries = new Map([...Object.values(LS.get(dmStorageKey() + '.contacts', {})), ...Object.values(friends)].map((u) => [u.id, u]));
  for (const u of S.users.values()) if (u.id !== S.myId && u.id !== DJ_ID) entries.set(u.id, u);
  const hist = dmHistory();
  return [...entries.values()].map((u) => { const l = (hist[u.id] || []).slice(-1)[0]; return { id: u.id, name: u.name, color: u.color, avatar: u.avatar, online: S.users.has(u.id), fav: !!friends[u.id], unread: dmUnread.has(u.id), last: l ? { text: l.text, ts: l.ts, mine: l.from === S.myId } : null }; })
    .sort((a, b) => (b.unread - a.unread) || ((b.last?.ts || 0) - (a.last?.ts || 0)) || (b.online - a.online) || String(a.name).localeCompare(b.name));
}
function renderFriends() { roomUI?.updateUnread(dmUnread); updateChatBadge(); }
function seesChannel(id) {
  return id === S.textChannel && !document.hidden && document.hasFocus() && V.windowVisible && roomUI?.isChatVisible() &&
    (!WEB_VIEWER || $('#main').dataset.mobilePane === 'chat') && (!window.ResenhaSkins?.active || $('#main').hasAttribute('data-shared-chat'));
}
function unreadBadgeHTML(id) {
  const { count, mentions } = S.unread.get(id);
  return count ? `<span class="channel-badge${mentions ? ' has-mention' : ''}" aria-label="${count} ${count === 1 ? 'mensagem não lida' : 'mensagens não lidas'}${mentions ? `, ${mentions} ${mentions === 1 ? 'menção' : 'menções'}` : ''}">${mentions ? '@ ' : ''}${badgeText(count)}</span>` : '';
}
function updateUnreadChannel(id) {
  const row = $(`#text-channels [data-ch="${CSS.escape(id)}"]`);
  if (row) {
    $('.channel-badge', row)?.remove();
    $('.cn', row).insertAdjacentHTML('afterend', unreadBadgeHTML(id));
    row.classList.toggle('unread', !!S.unread.get(id).count);
  }
  updateChatBadge(); syncSkinSoon();
}
function readChannel(id) { if (S.unread.read(id)) updateUnreadChannel(id); }
function markVisibleChatRead() { if (seesChannel(S.textChannel)) readChannel(S.textChannel); }
window.addEventListener('focus', markVisibleChatRead);
document.addEventListener('visibilitychange', markVisibleChatRead);

let sentUnreadTotal = 0;
function updateChatBadge() {
  if (sentUnreadTotal !== S.unread.total) { sentUnreadTotal = S.unread.total; native?.chatBadge?.(sentUnreadTotal); }
  const n = S.unread.total + dmUnread.size;
  for (const [b, label] of [[$('#btn-chat-toggle'), 'Mostrar ou esconder a conversa'], [$('#web-nav [data-mobile-pane=chat]'), 'Chat']]) {
    if (!b) continue;
    let el = $('.chat-badge', b);
    b.setAttribute('aria-label', n ? `${label}, ${n} ${n === 1 ? 'não lida' : 'não lidas'}` : label);
    if (!n) { el?.remove(); continue; }
    if (!el) { el = document.createElement('span'); el.className = 'chat-badge'; el.setAttribute('aria-hidden', 'true'); b.append(el); }
    el.textContent = badgeText(n);
  }
}
function receiveDM(msg) {
  const HISTORY_LIMIT = 300;
  if (!msg || (msg.from !== S.myId && msg.to !== S.myId)) return;
  const uid = msg.from === S.myId ? msg.to : msg.from, history = dmHistory();
  const contact = S.users.get(uid); if (contact) rememberContact(contact);
  const messages = history[uid] || (history[uid] = []);
  if (messages.some((m) => m.id === msg.id)) return;
  messages.push(msg); if (messages.length > HISTORY_LIMIT) messages.shift();
  if (!LS.set(dmStorageKey(), history)) traceCommand('dm-storage','quota-or-unavailable');
  const visible = dmPanel && dmPeer === uid && (!roomUI || roomUI.isDMVisible());
  if (dmPanel && dmPeer === uid) renderDM();
  if (!visible && msg.from !== S.myId) dmUnread.add(uid);
  renderFriends();
}
function openDM(uid) {
  const u = S.users.get(uid) || friends[uid] || LS.get(dmStorageKey()+'.contacts',{})[uid]; if (!u) return;
  rememberContact(u);
  if (dmPanel && dmPeer === uid) { roomUI?.open('dm'); dmUnread.delete(uid); renderDM(); renderFriends(); $('#dm-input', dmPanel.el).focus(); return; }
  if (dmPanel) dmPanel.close();
  dmPeer = uid; dmUnread.delete(uid);
  dmPanel = openModal(`<header><div><h2>${esc(u.name)}</h2><p>Conversa privada · mensagens salvas neste dispositivo</p></div><button class="icon-btn" data-close>${icon('x')}</button></header><div class="body"><p class="muted small">Disponível enquanto vocês estiverem na mesma sala. A mensagem passa pelo anfitrião.</p><button class="btn" id="dm-favorite">${friends[uid] ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}</button><div class="dm-messages" id="dm-messages"></div><form class="dm-compose" id="dm-compose"><textarea id="dm-input" aria-label="Mensagem privada" placeholder="Escreva uma mensagem" rows="2" maxlength="4000"></textarea><button class="btn primary" type="submit">Enviar</button></form><p id="dm-status" class="muted small"></p></div>`, { cls: 'dm-panel', onClose: () => { if (dmPanel) dmDrafts.set(uid, $('#dm-input', dmPanel.el)?.value || ''); dmPanel = null; dmPeer = null; } });
  $('#dm-input', dmPanel.el).value = dmDrafts.get(uid) || '';
  $('#dm-input', dmPanel.el).addEventListener('input', e => dmDrafts.set(uid, e.target.value));
  $('#dm-favorite', dmPanel.el).onclick = () => { toggleFriend(u); $('#dm-favorite', dmPanel.el).textContent = friends[uid] ? 'Remover dos favoritos' : 'Adicionar aos favoritos'; };
  const send = (e) => {
    e.preventDefault(); const input = $('#dm-input', dmPanel.el), text = input.value.trim();
    if (!text) return;
    if (!S.users.has(uid) || !S.ws || S.ws.readyState !== 1) return toast('Seu amigo precisa estar na mesma sala.', 'err');
        const button = $('#dm-compose button', dmPanel.el);
    button.disabled = true; $('#dm-status', dmPanel.el).textContent = 'Enviando…';
    sendCommand('dm', { to: uid, text }).then(() => {
      if (dmDrafts.get(uid)?.trim() === text) dmDrafts.set(uid, '');
      if (dmPanel && dmPeer === uid) { const current = $('#dm-input', dmPanel.el); if (current.value.trim() === text) current.value = ''; renderDM(); }
    }).catch((e) => { if (dmPanel && dmPeer === uid) $('#dm-status', dmPanel.el).textContent = e.message; toast(e.message, 'err', 7000); })
      .finally(() => { button.disabled = false; });
  };
  $('#dm-compose', dmPanel.el).onsubmit = send;
  $('#dm-input', dmPanel.el).onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) send(e); };
  renderDM(); renderFriends(); $('#dm-input', dmPanel.el).focus();
}
function renderDM() {
  if (!dmPanel) return;
  const box = $('#dm-messages', dmPanel.el);
  box.innerHTML = (dmHistory()[dmPeer] || []).map((m) => `<div class="dm-bubble ${m.from === S.myId ? 'mine' : ''}"><small>${esc(m.name)} · ${fmtTime(m.ts)}</small>${esc(m.text)}</div>`).join('') || '<div class="muted small">Comece a conversa.</div>';
  box.scrollTop = box.scrollHeight;
  $('#dm-status', dmPanel.el).textContent = S.users.has(dmPeer) ? 'Online nesta sala' : 'Fora da sala — você pode consultar o histórico.';
}

// ---------- Menu de volume do usuário (clique direito) ----------
function userMenu(e, uid) {
  const u = S.users.get(uid); if (!u) return;
  if (uid === S.myId) return showMenu(e, `${profileCardHTML(u)}<div class="ctx-item" id="cedit"><span>Editar perfil</span>${icon('settings', 16)}</div>`, (menu) => {
    bindProfileCard(menu);
    $('#cedit', menu).onclick = () => { hideMenu(); openSettings('perfil'); };
  });
  const isDJ = uid === DJ_ID;
  const vol = settings.userVolumes[u.name] ?? 100, svol = settings.streamVolumes[u.name] ?? 100;
  showMenu(e, `${isDJ ? `<div class="ctx-head">${avatarHTML(u)}<span>${esc(u.name)}</span></div>` : profileCardHTML(u)}
    <div class="ctx-label"><span>${isDJ ? 'Volume do DJ' : 'Volume do usuário'}</span><span id="cv-v">${vol}%</span></div>
    <div class="ctx-row"><input type="range" min="0" max="200" step="1" value="${vol}" id="cv" aria-label="Volume da pessoa"></div>
    ${u.sharing ? `<div class="ctx-label"><span>Volume da transmissão</span><span id="cs-v">${svol}%</span></div><div class="ctx-row"><input type="range" min="0" max="200" value="${svol}" id="cs" aria-label="Volume da transmissão"></div>` : ''}
    <label class="ctx-item check"><span>Silenciar pra mim</span><input type="checkbox" id="cm" ${settings.userMuted[u.name] ? 'checked' : ''}></label>
    <div class="ctx-item" id="cr"><span>Voltar volume pra 100%</span></div>
    ${!isDJ ? `${S.isHost && S.code && u.canHost && uid !== S.myId ? `<div class="ctx-item" id="chost"><span>Tornar anfitrião</span>${icon('crown', 16)}</div>` : ''}<div class="ctx-item" id="cdm"><span>Mensagem privada</span>${icon('chat', 16)}</div><div class="ctx-item" id="cfriend"><span>${friends[uid] ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}</span></div><div class="ctx-item" id="cmention"><span>Mencionar</span>${icon('at', 16)}</div>` : `<div class="ctx-item" id="cdj"><span>Abrir painel do DJ</span>${icon('music', 16)}</div>`}`, (menu) => {
    if (!isDJ) bindProfileCard(menu);
    $('#cv', menu).oninput = (ev) => { settings.userVolumes[u.name] = +ev.target.value; $('#cv-v', menu).textContent = ev.target.value + '%'; applyUserVolume(uid); saveSettings(); };
    if ($('#cs', menu)) $('#cs', menu).oninput = (ev) => { settings.streamVolumes[u.name] = +ev.target.value; $('#cs-v', menu).textContent = ev.target.value + '%'; applyUserVolume(uid); saveSettings(); };
    $('#cm', menu).onchange = (ev) => { if (ev.target.checked) settings.userMuted[u.name] = true; else delete settings.userMuted[u.name]; applyUserVolume(uid); saveSettings(); renderAll(); };
    $('#cr', menu).onclick = () => { settings.userVolumes[u.name] = 100; $('#cv', menu).value = 100; $('#cv-v', menu).textContent = '100%'; applyUserVolume(uid); saveSettings(); };
    if ($('#cdm', menu)) $('#cdm', menu).onclick = () => { hideMenu(); openDM(uid); };
    if ($('#cfriend', menu)) $('#cfriend', menu).onclick = () => { toggleFriend(u); hideMenu(); };
    if ($('#cmention', menu)) $('#cmention', menu).onclick = () => { hideMenu(); insertMention(u.name); };
    if ($('#cdj', menu)) $('#cdj', menu).onclick = () => { hideMenu(); openDJPanel(); };
    if ($('#chost', menu)) $('#chost', menu).onclick = () => { hideMenu(); transferHost(uid); };
  });
}
// Transferir anfitrião (clique direito > "Tornar anfitrião"): a pessoa passa a hospedar e você continua na sala como convidado.
async function transferHost(uid) {
  const u = S.users.get(uid); if (!u || !S.isHost || !native) return;
  const ok = await confirmModal('Tornar ' + u.name + ' anfitrião?', 'A sala passa a rodar no PC de ' + esc(u.name) + ' e todo mundo reconecta sozinho em alguns segundos. Você continua na sala como convidado. Canais, conversa e DJ vão junto; os arquivos já enviados ficam no seu PC.', 'Transferir', false);
  if (ok && S.isHost) { wsSend({ t: 'transfer-host', to: uid }); toast('Passando a sala para ' + u.name + '…', '', 4000); }
}

// ---------- Escolher microfone / saída (clique direito nos botões) ----------
async function listDevices(kind, askPermission = true) {
  if (WEB_VIEWER && !navigator.mediaDevices?.enumerateDevices) return [];
  let devs = [];
  try { devs = await navigator.mediaDevices.enumerateDevices(); } catch {}
  if (askPermission && !devs.some((d) => d.label)) { try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach((t) => t.stop()); devs = await navigator.mediaDevices.enumerateDevices(); } catch {} }
  return devs.filter((d) => d.kind === kind && d.deviceId !== 'default' && d.deviceId !== 'communications');
}
async function deviceMenu(e, kind) {
  e.preventDefault();
  const pos = { clientX: e.clientX, clientY: e.clientY, origin: e.currentTarget, preventDefault() {}, stopPropagation() {} };
  const devs = await listDevices(kind);
  const cur = kind === 'audioinput' ? settings.inputDevice : settings.outputDevice;
  const item = (id, label) => `<div class="ctx-item dev ${id === cur ? 'sel' : ''}" data-dev="${esc(id)}"><span>${esc(label)}</span>${id === cur ? icon('check', 16) : ''}</div>`;
  const extra = kind === 'audioinput'
    ? `<div class="ctx-sep"></div><div class="ctx-label"><span>Volume do microfone</span><span id="dm-v">${settings.micGain}%</span></div><div class="ctx-row"><input type="range" min="0" max="200" value="${settings.micGain}" id="dm-g" aria-label="Volume do microfone"></div>`
    : '';
  showMenu(pos, `<div class="ctx-title">${kind === 'audioinput' ? 'Microfone' : 'Saída de áudio'}</div>
    ${item('default', 'Padrão do Windows')}${devs.map((d) => item(d.deviceId, d.label || 'Dispositivo')).join('')}${extra}
    <div class="ctx-sep"></div><div class="ctx-item" id="dm-set"><span>Configurações de voz</span>${icon('settings', 16)}</div>`, (menu) => {
    $$('.dev', menu).forEach((el) => el.onclick = async () => {
      hideMenu();
      if (kind === 'audioinput') { settings.inputDevice = el.dataset.dev; saveSettings(); if (V.src) { try { await openMic(); toast('Microfone trocado', 'ok', 1500); } catch (err) { toast('Microfone: ' + err.message, 'err'); } } }
      else { settings.outputDevice = el.dataset.dev; saveSettings(); applyOutputDevice(); toast('Saída trocada', 'ok', 1500); }
    });
    const g = $('#dm-g', menu);
    if (g) g.oninput = (ev) => { settings.micGain = +ev.target.value; $('#dm-v', menu).textContent = ev.target.value + '%'; if (V.micGain) V.micGain.gain.value = settings.micGain / 100; saveSettings(); };
    $('#dm-set', menu).onclick = () => { hideMenu(); openSettings(); };
  });
}

document.addEventListener('mousedown', (e) => {
  if (!e.target.closest('#ctx-menu')) hideMenu();
  if (!e.target.closest('#room-menu, #room-header, [data-room-menu]') && !$('#room-menu').classList.contains('hidden')) closeRoomMenu();
  if (!e.target.closest('#mention-pop, #input')) hideMentionPop();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { hideMenu(); $('.lightbox')?.remove(); } });
// Atalhos da sala (mostrados nos menus): Ctrl+I convida, Ctrl+, abre as Configurações.
document.addEventListener('keydown', (e) => {
  if ((!e.ctrlKey && !e.metaKey) || e.altKey || e.shiftKey || $('#main').classList.contains('hidden')) return;
  if (e.key.toLowerCase() === 'f' && (chatSearchModal || !$('#modal-root > .overlay:not([inert])'))) { e.preventDefault(); openChatSearch(); return; }
  if (!e.ctrlKey || $('#modal-root').children.length) return;
  if (e.key === 'i' || e.key === 'I') { e.preventDefault(); openInvite(); }
  else if (e.key === ',') { e.preventDefault(); openSettings(); }
});

// ---------------- Canais ----------------
async function createChannel(type) {
  const r = await promptModal(type === 'text' ? 'Criar canal de texto' : 'Criar canal de voz', { placeholder: type === 'text' ? 'novo-canal' : 'Jogando', ok: 'Criar' });
  if (r && r.value) wsSend({ t: 'ch-create', type, name: r.value });
}
function channelMenu(e, id) {
  const c = chanById(id); if (!c) return;
  showMenu(e, `<div class="ctx-title">${c.type === 'text' ? '#' : ''}${esc(c.name)}</div>
    <div class="ctx-item" data-a="rename"><span>Editar nome</span>${icon('edit', 16)}</div>
    ${c.type === 'text' ? `<div class="ctx-item" data-a="read"><span>Marcar como lido</span>${icon('check', 16)}</div>` : `<div class="ctx-item" data-a="join"><span>Entrar</span>${icon('volume', 16)}</div>`}
    <div class="ctx-sep"></div><div class="ctx-item danger" data-a="del"><span>Excluir canal</span>${icon('trash', 16)}</div>`, (menu) => {
    $$('[data-a]', menu).forEach((el) => el.onclick = async () => {
      hideMenu();
      const a = el.dataset.a;
      if (a === 'rename') { const r = await promptModal('Editar canal', { value: c.name }); if (r && r.value && r.value !== c.name) wsSend({ t: 'ch-rename', id, name: r.value }); }
      if (a === 'read') readChannel(id);
      if (a === 'join') joinVoice(id);
      if (a === 'del' && await confirmModal('Excluir canal', `Excluir <b>${esc(c.name)}</b>?${c.type === 'text' ? ' As mensagens dele somem pra todo mundo.' : ''}`, 'Excluir')) wsSend({ t: 'ch-delete', id });
    });
  });
}
function selectTextChannel(id, focusInput = true) {
  if (chanById(id)?.type !== 'text') return;
  if (S.textChannel !== id) {
    S.textChannel = id; S.typing.clear();
    cancelReply(); S.editing = null; hideMentionPop();
    renderChannels(); renderMessages(); renderTyping();
  }
  if (WEB_VIEWER) setMobilePane('chat'); else roomUI?.open('chat');
  if (window.ResenhaSkins?.active) readChannel(id);
  if (focusInput) $('#input').focus();
}
// Topo do chat (2.1.5): pilha de avatares de quem está na sala, como no design de referência.
function renderChatOnline() {
  const box = $('#chat-online'); if (!box) return;
  const people = [...S.users.values()].filter((u) => u.id !== DJ_ID), shown = people.slice(0, 4), more = people.length - shown.length;
  box.innerHTML = people.length ? `<span class="co-stack">${shown.map((u) => avatarHTML(u)).join('')}${more > 0 ? `<i class="co-more">+${more}</i>` : ''}</span><span class="co-label">${people.length} na sala</span>` : '';
  box.title = people.map((u) => u.name).join(', ');
}
function renderChatHeader() {
  renderChatOnline();
  const c = chanById(S.textChannel);
  $('#chat-title').textContent = c ? c.name : '';
  $('#input').placeholder = c ? `Conversar em #${c.name}` : '';
  $('#drop-ch').textContent = c ? '#' + c.name : '';
}

// ---------------- Chat ----------------
let chatSearchModal;
const searchChat = createChatSearch();
function openChatSearch() {
  if (!S.myId) return;
  if (chatSearchModal) { $('#chat-search-input', chatSearchModal.el).focus(); return; }
  hideMentionPop();
  closeRoomMenu();
  let timer;
  const modal = chatSearchModal = openModal(`<header><h2 id="chat-search-title">Buscar na sala</h2><button type="button" class="icon-btn" data-close aria-label="Fechar busca">${icon('x', 18)}</button></header>
    <div class="body chat-search-body"><div class="field"><label for="chat-search-input">Palavra ou trecho da mensagem</label>
    <input type="search" id="chat-search-input" maxlength="120" autocomplete="off" placeholder="Ex.: café com pão"></div>
    <p class="muted small chat-search-status" role="status">A busca usa as mensagens disponíveis neste aparelho.</p>
    <ul class="chat-search-results" aria-label="Resultados da busca"></ul></div>`,
    { cls: 'chat-search-dialog', label: 'chat-search-title', onClose: () => { clearTimeout(timer); chatSearchModal = null; } });
  const field = $('#chat-search-input', modal.el), resultsEl = $('.chat-search-results', modal.el), status = $('.chat-search-status', modal.el);
  let results = [];
  const render = () => {
    clearTimeout(timer);
    const query = field.value.trim();
    const found = searchChat(S.history, query);
    results = found.results;
    status.textContent = !query ? 'A busca usa as mensagens disponíveis neste aparelho.' : !found.total ? 'Nenhuma mensagem encontrada.' :
      found.total > results.length ? `Mostrando ${results.length} de ${found.total} resultados. Refine a busca para ver outros.` :
      found.total === 1 ? '1 mensagem encontrada' : `${found.total} mensagens encontradas`;
    resultsEl.innerHTML = results.map(({ msg, channelId, excerpt }, i) => `<li><button type="button" data-result="${i}">
      <span class="search-result-meta"><b>${esc(msg.name)}</b><span>#${esc(chanById(channelId)?.name || channelId)} · ${esc(fmtTime(msg.ts))}</span></span>
      <span class="search-result-excerpt">${esc(excerpt)}</span></button></li>`).join('');
    resultsEl.scrollTop = 0;
  };
  field.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(render, 90); });
  field.addEventListener('keydown', e => {
    if (e.isComposing) return;
    if (e.key === 'Enter') { e.preventDefault(); render(); }
    if (e.key === 'ArrowDown') { e.preventDefault(); $('button', resultsEl)?.focus(); }
  });
  resultsEl.addEventListener('click', e => {
    const result = results[e.target.closest('[data-result]')?.dataset.result];
    if (!result) return;
    modal.close(); jumpToMessage(result.channelId, result.msg.id);
  });
  field.focus();
}
function linkify(text, mentions) {
  text = text.replace(/\u0000/g, '');
  const blocks = [];
  const protect = html => `\u0000${blocks.push(html) - 1}\u0000`;
  let h = '', offset = 0;
  for (const { name, start, end } of mentionMatches(text, messageMentionNames(mentions))) {
    h += esc(text.slice(offset, start)) + protect(`<span class="mention ${isMyMention(name) ? 'me' : ''}">${esc(text.slice(start, end))}</span>`);
    offset = end;
  }
  h += esc(text.slice(offset));
  h = h.replace(/```(?:\w+\n)?([\s\S]*?)```/g, (_, c) => protect(`<pre>${c.replace(/^\n/, '')}</pre>`));
  h = h.replace(/`([^`\n]+)`/g, (_, c) => protect(`<code>${c}</code>`));
  h = h.replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'\"])/g, (_, u) => protect(`<a href="#" data-href="${u}">${u}</a>`));
  h = h.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
  return h.replace(/\u0000(\d+)\u0000/g, (_, i) => blocks[i]);
}
const fileUrl = (a, dl) => `${S.base}${a.url}?t=${S.token}${dl ? '&dl=1' : ''}`;
function attHTML(a) {
  if (!a || typeof a !== 'object' || !a.id || !a.url) return ''; // anexo inválido vindo da sala não pode travar o chat
  if(a.unavailable)return `<div class="att-file unavailable">${icon('file',30)}<div class="fi"><div class="fn" title="${esc(a.name)}">${esc(a.name)}</div><p class="muted small">Arquivo não disponível neste anfitrião. Peça para enviar novamente.</p></div></div>`;
  const url = fileUrl(a);
  const t = a.type || '';
  if (/^image\/(png|jpeg|gif|webp|bmp|avif|x-icon)$/i.test(t)) return `<img class="att-img" src="${url}" data-full="${url}" data-name="${esc(a.name)}" data-dl="${fileUrl(a, 1)}" loading="lazy" alt="${esc(a.name)}">`;
  if (t.startsWith('video/')) return `<video class="att-video" src="${url}" controls preload="metadata"></video>`;
  const audio = t.startsWith('audio/') ? `<audio controls preload="none" src="${url}"></audio>` : '';
  const dl = fileUrl(a, 1);
  return `<div class="att-file">${icon('file', 30)}<div class="fi"><button type="button" class="fn att-dl" data-dl="${dl}" title="${esc(a.name)} · clique para baixar">${esc(a.name)}</button><div class="fs">${fmtSize(a.size)}</div>${audio}</div><button type="button" class="icon-btn att-dl" data-dl="${dl}" aria-label="Baixar ${esc(a.name)}" title="Baixar">${icon('download', 20)}</button></div>`;
}
const curMessages = () => S.history[S.textChannel] || [];
function msgHTML(m, prev) {
  const grouped = !m.replyTo && prev && prev.userId === m.userId && prev.name === m.name && m.ts - prev.ts < 7 * 60000;
  const u = S.users.get(m.userId) || m;
  const mine = m.userId === S.myId;
  const canDel = mine || S.isHost;
  const tools = WEB_VIEWER ? `<button class="msg-web-menu" data-mt="more" aria-label="Opções da mensagem" aria-haspopup="menu">${icon('more', 18)}</button>` : `<div class="msg-tools">
    <button data-mt="reply" title="Responder">${icon('reply', 18)}</button>
    ${!m.bot && !mine ? `<button data-mt="mention" title="Mencionar">${icon('at', 18)}</button>` : ''}
    ${mine ? `<button data-mt="edit" title="Editar">${icon('edit', 18)}</button>` : ''}
    ${canDel ? `<button data-mt="delete" class="danger" title="Excluir">${icon('trash', 18)}</button>` : ''}</div>`;
  const edited = m.editedAt ? '<span class="edited" title="' + esc(fmtTime(m.editedAt)) + '">(editado)</span>' : '';
  const body = `${m.text ? `<div class="text">${linkify(m.text, m.mentions)}${edited}</div>` : ''}${m.attachments && m.attachments.length ? `<div class="atts">${m.attachments.map(attHTML).join('')}</div>` : ''}`;
  const cls = `msg ${mine ? 'mine' : ''} ${mentionsMe(m) ? 'mentioned' : ''} ${m.bot ? 'bot' : ''}`;
  const reply = m.replyTo ? `<div class="reply-ref" data-jump="${esc(m.replyTo.id)}">${icon('reply', 14)}<b ${personInk(m.replyTo.color)}>@${esc(m.replyTo.name)}</b><span>${esc(m.replyTo.text)}</span></div>` : '';
  if (grouped) return `<div class="${cls}" data-id="${esc(m.id)}"><span class="hover-time">${new Date(m.ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>${body}${tools}</div>`;
  return `<div class="${cls} head" data-id="${esc(m.id)}">${reply}${avatarHTML({ id: m.bot ? DJ_ID : m.userId, bot: m.bot, name: m.name, color: m.color, avatar: u.avatar })}<div class="meta"><span class="author" ${personInk(u.nameColor || m.color)}>${esc(m.name)}</span>${m.bot ? '<span class="tag bot">BOT</span>' : ''}<span class="time">${fmtTime(m.ts)}</span></div>${body}${tools}</div>`;
}
function renderMessages(keepScroll) {
  renderChatHeader();
  const box = $('#messages');
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
  const prevTop = box.scrollTop;
  const c = chanById(S.textChannel);
  const list = curMessages();
  let h = `<div class="welcome"><div class="big-hash">${icon('hash', 40)}</div><h1>Bem-vindo(a) a #${esc(c ? c.name : '')}!</h1><div class="muted">Início do canal #${esc(c ? c.name : '')}.</div></div>`;
  list.forEach((m, i) => { h += msgHTML(m, list[i - 1]); });
  const log = $('#msg-list');
  if (globalThis.ResenhaA11y) globalThis.ResenhaA11y.replaceLog(log, () => { log.innerHTML = h; }); else log.innerHTML = h;
  if (!keepScroll || atBottom) scrollBottom(true); else box.scrollTop = prevTop;
  syncSkinSoon();
}
// Redesenha só as mensagens desse autor (efeito/cor/avatar mudou), sem mexer na rolagem.
function refreshAuthor(uid) {
  const list = curMessages(); if (!list.some((m) => m.userId === uid)) return;
  list.forEach((m, i) => { if (m.userId === uid && !m.bot) { const el = $(`#msg-list .msg.head[data-id="${CSS.escape(m.id)}"]`); if (el) el.outerHTML = msgHTML(m, list[i - 1]); } });
}
function rerenderMsg(id) {
  const list = curMessages();
  const i = list.findIndex((m) => m.id === id);
  const el = $(`#msg-list .msg[data-id="${CSS.escape(id)}"]`);
  if (i < 0 || !el) return;
  el.outerHTML = msgHTML(list[i], list[i - 1]);
}
function appendMessage(m) {
  const box = $('#messages');
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
  const list = curMessages();
  $('#msg-list').insertAdjacentHTML('beforeend', msgHTML(m, list[list.length - 2]));
  if (atBottom || m.userId === S.myId) scrollBottom(true);
  syncSkinSoon();
}
function scrollBottom(force) {
  const box = $('#messages');
  box.scrollTop = box.scrollHeight;
  if (force) $$('img, video', $('#msg-list')).forEach((el) => { if (!el.dataset.sb) { el.dataset.sb = 1; el.addEventListener(el.tagName === 'IMG' ? 'load' : 'loadedmetadata', () => { if (box.scrollHeight - box.scrollTop - box.clientHeight < 500) box.scrollTop = box.scrollHeight; }, { once: true }); } });
}
function findMsg(id) { return curMessages().find((m) => m.id === id); }
function msgAction(action, id) {
  const m = findMsg(id); if (!m) return;
  if (action === 'reply') startReply(m);
  if (action === 'mention') insertMention(m.name);
  if (action === 'edit') startEdit(m);
  if (action === 'delete') deleteMsg(m);
  if (action === 'copy') copy(m.text || '');
}
async function deleteMsg(m) {
  if (await confirmModal('Excluir mensagem', 'Tem certeza? Ela some pra todo mundo.', 'Excluir')) wsSend({ t: 'delete', id: m.id });
}
function startReply(m) {
  S.replyTo = m;
  $('#reply-bar').innerHTML = `<span>Respondendo a <b ${personInk(m.color)}>${esc(m.name)}</b></span><button class="icon-btn small" id="reply-x" aria-label="Cancelar resposta">${icon('x', 16)}</button>`;
  $('#reply-bar').classList.remove('hidden');
  $('#reply-x').onclick = cancelReply;
  $('#input').focus();
}
function cancelReply() { S.replyTo = null; $('#reply-bar').classList.add('hidden'); }
function startEdit(m) {
  const el = $(`#msg-list .msg[data-id="${CSS.escape(m.id)}"]`); if (!el) return;
  S.editing = m.id;
  const textEl = el.querySelector('.text');
  const box = document.createElement('div'); box.className = 'edit-box';
  box.innerHTML = `<textarea rows="1">${esc(m.text || '')}</textarea><div class="muted small">Esc para <a data-e="cancel">cancelar</a> · Enter para <a data-e="save">salvar</a></div>`;
  if (textEl) textEl.replaceWith(box); else el.querySelector('.atts')?.before(box);
  const ta = box.querySelector('textarea');
  const size = () => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; };
  size(); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
  const finish = (save) => {
    const v = ta.value.trim();
    S.editing = null;
    if (save && v !== (m.text || '')) wsSend({ t: 'edit', id: m.id, text: v, mentions: extractMentions(v) });
    rerenderMsg(m.id);
  };
  ta.oninput = size;
  ta.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); finish(true); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
  };
  box.onclick = (e) => { const a = e.target.closest('[data-e]'); if (a) finish(a.dataset.e === 'save'); };
}
function msgMenu(e, id) {
  const m = findMsg(id); if (!m) return;
  const mine = m.userId === S.myId;
  showMenu(e, `<div class="ctx-item" data-a="reply"><span>Responder</span>${icon('reply', 16)}</div>
    ${!m.bot && !mine ? `<div class="ctx-item" data-a="mention"><span>Mencionar ${esc(m.name)}</span>${icon('at', 16)}</div>` : ''}
    ${mine ? `<div class="ctx-item" data-a="edit"><span>Editar mensagem</span>${icon('edit', 16)}</div>` : ''}
    ${m.text ? `<div class="ctx-item" data-a="copy"><span>Copiar texto</span>${icon('copy', 16)}</div>` : ''}
    ${mine || S.isHost ? `<div class="ctx-sep"></div><div class="ctx-item danger" data-a="delete"><span>Excluir mensagem</span>${icon('trash', 16)}</div>` : ''}`, (menu) => {
    $$('[data-a]', menu).forEach((el) => el.onclick = () => { hideMenu(); msgAction(el.dataset.a, id); });
  });
}
let messageHighlight;
function jumpToMessage(channelId, messageId) {
  if (chanById(channelId)?.type !== 'text') { toast('Esse canal não está mais disponível.'); return false; }
  if (S.away) backToRoom();
  if (window.ResenhaSkins?.active) $('#main').setAttribute('data-shared-chat', '');
  selectTextChannel(channelId, false);
  const el = $(`#msg-list .msg[data-id="${CSS.escape(messageId)}"]`);
  if (!el) { toast('Essa mensagem não está mais no histórico local.'); return false; }
  if (messageHighlight) { clearTimeout(messageHighlight.timer); messageHighlight.el.classList.remove('chat-jump'); }
  el.tabIndex = -1; el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'center', behavior: 'instant' });
  el.classList.add('chat-jump');
  messageHighlight = { el, timer: setTimeout(() => { el.classList.remove('chat-jump'); messageHighlight = null; }, 2400) };
  return true;
}
native?.onChatJump?.(({ room, channelId, messageId }) => {
  if (S.myId && room && room === roomKey()) jumpToMessage(channelId, messageId);
});
$('#msg-list').addEventListener('click', (e) => {
  const mt = e.target.closest('[data-mt]');
  if (mt) {
    const id = mt.closest('.msg').dataset.id;
    if (mt.dataset.mt === 'more') msgMenu(e, id); else msgAction(mt.dataset.mt, id);
    return;
  }
  const jump = e.target.closest('[data-jump]');
  if (jump) { jumpToMessage(S.textChannel, jump.dataset.jump); return; }
  const a = e.target.closest('a[data-href]');
  if (a) { e.preventDefault(); if (native) native.openExternal(a.dataset.href); else window.open(a.dataset.href); return; }
  const dl = e.target.closest('.att-dl');
  if (dl) { if (native) native.download(dl.dataset.dl); else window.open(dl.dataset.dl); return; }
  const img = e.target.closest('.att-img');
  if (img) {
    const lb = document.createElement('div'); lb.className = 'lightbox';
    lb.innerHTML = `<img src="${img.dataset.full}" alt="${esc(img.dataset.name)}"><button type="button" class="lightbox-download">Baixar ${esc(img.dataset.name)}</button>`;
    lb.onclick = (ev) => { if (ev.target.closest('.lightbox-download')) { if (native) native.download(img.dataset.dl); else window.open(img.dataset.dl); } lb.remove(); };
    document.body.appendChild(lb);
    return;
  }
  const au = e.target.closest('.msg .avatar, .msg .author');
  if (au) { const m = findMsg(au.closest('.msg').dataset.id); if (m && m.bot) return openDJPanel(); if (m && S.users.has(m.userId)) userMenu(e, m.userId); }
});
$('#msg-list').addEventListener('error', (e) => {
  // anexo que falhou durante a troca de anfitrião: tenta de novo com o endereço atual
  const el = e.target; if (!el.matches || !el.matches('.att-img, .att-video')) return;
  const n = +(el.dataset.retry || 0); if (n >= 4) return;
  el.dataset.retry = n + 1;
  setTimeout(() => { const u = new URL(el.src); const cur = new URL(S.base || u.origin); u.host = cur.host; u.searchParams.set('t', S.token); u.searchParams.set('r', n + 1); el.src = u.toString(); }, 1500 * (n + 1));
}, true);
$('#msg-list').addEventListener('contextmenu', (e) => {
  const el = e.target.closest('.msg'); if (!el || e.target.closest('.edit-box')) return;
  if (e.target.closest('a, img, video, audio')) return;
  msgMenu(e, el.dataset.id);
});

function renderTyping() {
  const names = [...S.typing.keys()].map((id) => S.users.get(id)?.name).filter(Boolean);
  $('#typing').innerHTML = !names.length ? '' : names.length === 1 ? `<b>${esc(names[0])}</b> está digitando...` : names.length < 4 ? `<b>${names.map(esc).join(', ')}</b> estão digitando...` : 'Várias pessoas estão digitando...';
}

// ---------- Menções (@) ----------
const input = $('#input');
let mentionState = null; // { start, items, sel }
function mentionCandidates() {
  const users = new Map();
  for (const u of S.users.values()) if (u.id !== DJ_ID && u.name) users.set(u.name, u);
  users.set('todos', null);
  return users;
}
function messageMentionNames(mentions) {
  return [...mentionCandidates().keys(), ...(Array.isArray(mentions) ? mentions : [])];
}
function updateMentionPop() {
  if (input.selectionStart !== input.selectionEnd) return hideMentionPop();
  const context = mentionContext(input.value, input.selectionStart);
  if (!context) return hideMentionPop();
  const people = mentionCandidates();
  const items = mentionSuggestions([...people.keys()], context.query);
  if (!items.length) return hideMentionPop();
  const sel = mentionState?.query === context.query ? Math.min(mentionState.sel, items.length - 1) : 0;
  mentionState = { ...context, items, sel };
  const pop = $('#mention-pop');
  pop.innerHTML = `<div class="mp-title" aria-hidden="true">Membros</div>` + items.map((name, i) => {
    const u = people.get(name);
    return `<button type="button" id="mention-option-${i}" role="option" tabindex="-1" aria-selected="${i === sel}" class="mp-item ${i === sel ? 'sel' : ''}" data-i="${i}">${u ? avatarHTML(u) : `<div class="avatar at-all">${icon('at', 16)}</div>`}<span>${esc(name)}</span>${u ? '' : '<span class="muted small">avisa todo mundo</span>'}</button>`;
  }).join('');
  pop.classList.remove('hidden');
  input.setAttribute('aria-activedescendant', 'mention-option-' + sel);
  $$('.mp-item', pop).forEach(el => {
    el.onmousedown = e => e.preventDefault(); // clique sem perder o cursor; toque dispara click também
    el.onclick = () => pickMention(+el.dataset.i);
  });
}
function hideMentionPop() {
  mentionState = null; $('#mention-pop').classList.add('hidden'); input.removeAttribute('aria-activedescendant');
}
function pickMention(i) {
  const name = mentionState?.items[i]; if (!name) return;
  const after = input.value.slice(input.selectionEnd);
  input.value = input.value.slice(0, mentionState.start) + '@' + name + ' ' + after;
  const p = mentionState.start + name.length + 2;
  input.focus(); input.setSelectionRange(p, p);
  hideMentionPop(); autosize();
}
function insertMention(name) {
  const v = input.value;
  input.value = (v && !/\s$/.test(v) ? v + ' ' : v) + '@' + name + ' ';
  autosize(); input.focus(); input.setSelectionRange(input.value.length, input.value.length);
}
function extractMentions(text) {
  return [...new Set(mentionMatches(text, messageMentionNames()).map(m => m.name))];
}

// ---------- Composer ----------
const pending = [];
let sending = false, lastTyping = 0;
function autosize() { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, innerHeight * 0.4) + 'px'; }
input.addEventListener('input', () => {
  autosize();
  updateMentionPop();
  if (input.value && Date.now() - lastTyping > 3000) { lastTyping = Date.now(); wsSend({ t: 'typing', channelId: S.textChannel }); }
});
input.addEventListener('click', updateMentionPop);
input.addEventListener('keydown', (e) => {
  if (e.isComposing) return;
  if (mentionState) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); mentionState.sel = (mentionState.sel + (e.key === 'ArrowDown' ? 1 : -1) + mentionState.items.length) % mentionState.items.length; updateMentionPop(); $(`#mention-option-${mentionState?.sel}`)?.scrollIntoView({ block: 'nearest' }); return; }
    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pickMention(mentionState.sel); return; }
    if (e.key === 'Escape') { e.preventDefault(); hideMentionPop(); return; }
  }
  if (e.key === 'Escape' && S.replyTo) { cancelReply(); return; }
  if (e.key === 'ArrowUp' && !input.value) { // seta pra cima edita a última mensagem, igual Discord
    const last = [...curMessages()].reverse().find((m) => m.userId === S.myId && m.text);
    if (last) { e.preventDefault(); startEdit(last); }
    return;
  }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendMessage(); }
});
input.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files || [])];
  if (files.length) { e.preventDefault(); files.forEach(addPending); }
});
$('#btn-attach').onclick = () => $('#file-input').click();
$('#file-input').onchange = () => { [...$('#file-input').files].forEach(addPending); $('#file-input').value = ''; input.focus(); };
function addPending(file) {
  if (pending.length >= 10) return toast('Máximo de 10 arquivos por mensagem.');
  if (file.size > 2 * 1024 ** 3) return toast(`${file.name} passa de 2 GB.`, 'err');
  const item = { file, url: null };
  if (file.type.startsWith('image/') || file.type.startsWith('video/')) item.url = URL.createObjectURL(file);
  const el = document.createElement('div'); el.className = 'pf';
  const thumb = file.type.startsWith('image/') ? `<div class="thumb" style="background-image:url(${item.url})"></div>` : file.type.startsWith('video/') ? `<div class="thumb"><video src="${item.url}" muted style="max-width:100%;max-height:100%"></video></div>` : `<div class="thumb">${icon('file', 36)}</div>`;
  el.innerHTML = `${thumb}<div class="nm" title="${esc(file.name)}">${esc(file.name)}</div><div class="muted">${fmtSize(file.size)}</div><div class="bar"><div></div></div><button class="rm" title="Remover">${icon('x', 16)}</button>`;
  el.querySelector('.rm').onclick = () => { if (sending) return; pending.splice(pending.indexOf(item), 1); el.remove(); if (item.url) URL.revokeObjectURL(item.url); };
  item.el = el;
  pending.push(item);
  $('#pending-files').appendChild(el);
}
function upload(item) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', `${S.base}/upload?t=${S.token}&name=${encodeURIComponent(item.file.name)}`);
    x.setRequestHeader('Content-Type', item.file.type || 'application/octet-stream');
    x.upload.onprogress = (e) => { if (e.lengthComputable) item.el.querySelector('.bar div').style.width = (e.loaded / e.total * 100) + '%'; };
    x.onload = () => { try { const r = JSON.parse(x.responseText); if (x.status === 200) resolve(r); else reject(new Error(r.error)); } catch (e) { reject(e); } };
    x.onerror = () => reject(new Error('falha de rede'));
    x.send(item.file);
  });
}
async function sendMessage() {
  if (sending) return;
  const text = input.value.trim();
  if (!text && !pending.length) return;
  if (!S.ws || S.ws.readyState !== 1) return toast('Sem conexão com a sala.', 'err');
  sending = true;
  const atts = [];
  try {
    for (const item of pending) atts.push(await upload(item));
  } catch (e) { sending = false; return toast('Falha no envio: ' + e.message, 'err'); }
  try {
    const payload = { channelId: S.textChannel, text, attachments: atts.map((a) => ({ id: a.id })), replyTo: S.replyTo ? S.replyTo.id : null, mentions: extractMentions(text) };
    if(!WEB_VIEWER && !(S.features||[]).includes('chat-ack')) { if(!wsSend({t:'chat',...payload})) throw new Error('Sem conexão com a sala.'); }
    else await sendCommand('chat', payload);
  } catch(e) { sending=false; toast(e.message,'err',7000); return; }
  pending.forEach((p) => p.url && URL.revokeObjectURL(p.url));
  pending.length = 0; $('#pending-files').innerHTML = '';
  if(input.value.trim()===text) input.value = ''; autosize(); cancelReply(); hideMentionPop();
  sending = false;
}
let dragDepth = 0;
const chatEl = $('#chat');
chatEl.addEventListener('dragenter', (e) => { if (e.dataTransfer.types.includes('Files')) { dragDepth++; $('#drop-overlay').classList.remove('hidden'); } });
chatEl.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('#drop-overlay').classList.add('hidden'); } });
chatEl.addEventListener('dragover', (e) => e.preventDefault());
chatEl.addEventListener('drop', (e) => { e.preventDefault(); dragDepth = 0; $('#drop-overlay').classList.add('hidden'); [...e.dataTransfer.files].forEach(addPending); input.focus(); });
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => e.preventDefault());

// ---------------- DJ Resenha ----------------
function djHere() { return !!(S.dj && S.dj.active && V.joined && S.dj.channelId === V.channel); }
function ensureDJNodes() {
  if (V.djAudio || !V.ctx) return;
  const a = new Audio(); a.crossOrigin = 'anonymous'; a.preload = 'auto';
  V.djAudio = a;
  const src = V.ctx.createMediaElementSource(a);
  V.djGain = V.ctx.createGain();
  V.djAnalyser = V.ctx.createAnalyser(); V.djAnalyser.fftSize = 512;
  src.connect(V.djGain); V.djGain.connect(V.master); V.djGain.connect(V.djAnalyser);
  applyUserVolume(DJ_ID);
  a.onended = () => { if (S.dj && S.dj.current && !S.dj.current.duration) wsSend({ t: 'dj-ended', id: S.dj.current.id }); };
}
function stopDJAudio() {
  if (V.djAudio) { V.djAudio.pause(); V.djAudio.removeAttribute('src'); V.djAudio.load(); }
  V.djTrack = null; V.speaking.delete(DJ_ID);
}
function syncDJ() {
  const cur = S.dj && S.dj.current;
  if (!djHere() || !cur) { stopDJAudio(); return; }
  ensureDJNodes();
  const a = V.djAudio;
  const url = `${S.base}${cur.url}?t=${S.token}`;
  const pos = () => ((cur.pausedAt || serverNow()) - cur.startedAt) / 1000;
  if (V.djTrack !== cur.id) {
    V.djTrack = cur.id;
    a.src = url;
    const start = () => {
      const p = pos();
      if (p < 0) { a.currentTime = 0; setTimeout(() => { if (V.djTrack === cur.id && !cur.pausedAt) a.play().catch(() => {}); }, -p * 1000); return; }
      a.currentTime = p;
      if (!cur.pausedAt) a.play().catch(() => {});
    };
    if (a.readyState >= 1) start(); else a.addEventListener('loadedmetadata', start, { once: true });
    return;
  }
  if (cur.pausedAt) { a.pause(); return; }
  const p = pos();
  if (a.readyState >= 1 && p >= 0 && Math.abs(a.currentTime - p) > 1.5) a.currentTime = p;
  if (a.paused && p >= 0) a.play().catch(() => {});
}
function summonDJ() {
  if (!V.joined) return toast('Entre numa call primeiro.');
  wsSend({ t: 'dj-summon', textChannel: S.textChannel });
  setTimeout(openDJPanel, 300);
}
let djPanel = null;
function openDJPanel() {
  if (!V.joined || S.away) return;
  if (!S.dj || !S.dj.active) return summonDJ();
  if (djPanel) return;
  djPanel = openModal(`<header><div><h2>${icon('music', 20)} DJ Resenha</h2><p>Cole um link do YouTube ou Spotify (música, playlist ou álbum), ou o nome da música.</p></div><button class="icon-btn" data-close>${icon('x')}</button></header>
    <div class="body"><div class="dj-add"><input id="dj-in" placeholder="https://youtube.com/... ou https://open.spotify.com/... ou nome da música" autocomplete="off"><button class="btn primary" id="dj-go">Adicionar</button></div><div id="dj-body"></div></div>`, { wide: true, cls: 'dj-modal', onClose: () => { djPanel = null; } });
  const go = () => { const v = $('#dj-in', djPanel.el).value.trim(); if (!v) return; wsSend({ t: 'dj-add', input: v }); $('#dj-in', djPanel.el).value = ''; };
  $('#dj-go', djPanel.el).onclick = go;
  $('#dj-in', djPanel.el).onkeydown = (e) => { if (e.key === 'Enter') go(); };
  if (!WEB_VIEWER) $('#dj-in', djPanel.el).focus();
  renderDJPanel();
}
function renderDJPanel() {
  if (!djPanel) return;
  const d = S.dj;
  if (!d || !d.active) { djPanel.close(); return; }
  const here = djHere();
  const cur = d.current;
  const inCh = V.joined && V.channel === d.channelId;

  const q = d.queue;
  $('#dj-body', djPanel.el).innerHTML = `
    ${!here ? `<div class="dj-warn">O DJ está em <b>${esc(chanById(d.channelId)?.name || '')}</b>. ${V.joined ? `<a data-dj="move">Trazer pra minha call</a>` : 'Entre na call pra ouvir.'}</div>` : ''}
    <div class="dj-now-card">
      <div class="dj-disc ${cur && !cur.pausedAt ? 'spin' : ''}">${icon('music', 26)}</div>
      <div class="dj-info">
        <div class="dj-t">${cur ? esc(cur.title) : d.loading ? 'Carregando música...' : 'Nada tocando'}</div>
        <div class="muted small">${cur ? `Adicionada por ${esc(cur.addedBy || '?')}` : q.length ? '' : 'Adicione uma música aí em cima'}</div>
        <div class="dj-prog"><div class="dj-bar"><div id="dj-fill"></div></div><span id="dj-time" class="small muted"></span></div>
      </div>
    </div>
    <div class="dj-actions">
      <button class="btn" data-dj="pause" ${!cur || !inCh ? 'disabled' : ''}>${icon(cur && cur.pausedAt ? 'play' : 'pause', 16)} ${cur && cur.pausedAt ? 'Continuar' : 'Pausar'}</button>
      <button class="btn" data-dj="skip" ${(!cur && !d.loading) || !inCh ? 'disabled' : ''}>${icon('skip', 16)} Pular música</button>
      <button class="btn" data-dj="kick" ${!inCh ? 'disabled' : ''}>${icon('logout', 16)} Remover DJ</button>
    </div>
    <div class="dj-vol"><span class="small muted">Volume do DJ pra você</span><input type="range" min="0" max="200" value="${settings.userVolumes[DJ_NAME] ?? 100}" id="dj-vol"><span class="small" id="dj-vol-v">${settings.userVolumes[DJ_NAME] ?? 100}%</span></div>
    <div class="section-title">Fila (${q.length})</div>
    <div class="dj-queue">${q.length ? q.map((it, i) => `<div class="dj-item"><span class="n">${i + 1}</span><div class="dj-it"><div>${esc(it.title)}</div><div class="muted small">${it.duration ? fmtDur(it.duration * 1000) + ' · ' : ''}${esc(it.addedBy || '')}${it.source === 'spotify' ? ' · Spotify' : ''}</div></div>${inCh ? `<button class="icon-btn small" data-rm="${esc(it.id)}" title="Tirar da fila">${icon('x', 14)}</button>` : ''}</div>`).join('') : '<div class="muted small">Fila vazia</div>'}</div>
    ${(d.failed || []).length ? `<div class="section-title">Não encontradas (${d.failed.length})</div><div class="dj-queue">${d.failed.map((it) => `<div class="dj-item"><div class="dj-it"><div>${esc(it.title)}</div><div class="muted small">${esc(it.error)}</div></div><button class="btn" data-retry="${esc(it.id)}" ${!inCh ? 'disabled' : ''}>Tentar novamente</button></div>`).join('')}</div>` : ''}
    ${S.djBusy ? '<div class="muted small dj-busy">Buscando música...</div>' : ''}`;
  $$('[data-dj]', djPanel.el).forEach((b) => b.onclick = () => {
    const a = b.dataset.dj;
    if (a === 'pause') djCommand('dj-pause');
    if (a === 'skip') djCommand('dj-skip');
    if (a === 'kick') djCommand('dj-kick');
    if (a === 'move') wsSend({ t: 'dj-summon', textChannel: S.textChannel });
  });
  $$('[data-retry]', djPanel.el).forEach((b) => b.onclick = () => djCommand('dj-retry', { id: b.dataset.retry }));
  $$('[data-rm]', djPanel.el).forEach((b) => b.onclick = () => djCommand('dj-remove', { id: b.dataset.rm }));
  $('#dj-vol', djPanel.el).oninput = (e) => { settings.userVolumes[DJ_NAME] = +e.target.value; $('#dj-vol-v', djPanel.el).textContent = e.target.value + '%'; applyUserVolume(DJ_ID); saveSettings(); };
  updateDJProgress();
}
function updateDJProgress() {
  if (!djPanel || !S.dj || !S.dj.current) return;
  const c = S.dj.current;
  const el = serverNow() - c.startedAt, t = Math.max(0, ((c.pausedAt || serverNow()) - c.startedAt) / 1000);
  const f = $('#dj-fill', djPanel.el), tm = $('#dj-time', djPanel.el);
  if (f) f.style.width = c.duration ? clamp(t / c.duration * 100, 0, 100) + '%' : '0';
  if (tm) tm.textContent = el < 0 ? 'começando...' : fmtDur(t * 1000) + (c.duration ? ' / ' + fmtDur(c.duration * 1000) : '');
}

// ---------------- Desempenho anônimo (ligado por padrão; Configurações > Voz) ----------------
// Uma leitura a cada 30 s durante a call e um resumo de ~2 KB no fim, em segundo plano. Se falhar, descarta.
const PERF_URL = 'https://resenha-signal.resenha-signal.workers.dev/perf';
const perf = { timer: null, generation: 0, samples: [], startedAt: 0, sys: null, lt: null, obs: null };
// 2.5: travadinhas na tela durante a call (tarefas de mais de 50 ms): o CPU médio baixo esconde isso.
function perfWatchJank(on) {
  try { perf.obs?.disconnect(); } catch {}
  perf.obs = null;
  if (!on || typeof PerformanceObserver !== 'function') return;
  perf.lt ??= { n: 0, totalMs: 0, maxMs: 0, over200: 0 };
  try {
    perf.obs = new PerformanceObserver((list) => { for (const e of list.getEntries()) { const d = Math.round(e.duration); perf.lt.n++; perf.lt.totalMs += d; if (d > perf.lt.maxMs) perf.lt.maxMs = d; if (d > 200) perf.lt.over200++; } });
    perf.obs.observe({ type: 'longtask' });
  } catch { perf.obs = null; }
}
const perfOn = () => !WEB_VIEWER && !!native?.performanceSample && settings.perfTelemetry !== false;
function perfInstall() {
  let id = LS.get('perfId', '');
  if (!/^[0-9a-f]{32}$/.test(id)) { id = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join(''); LS.set('perfId', id); }
  return id;
}
async function perfTick() {
  if (!V.joined || gameMode.active || !perf.timer) return;
  const generation = perf.generation;
  try {
    const n = await native.performanceSample();
    if (perf.generation !== generation) return;
    perf.sys = n.system;
    const media = await window.readMediaStats(V.peers);
    if (perf.generation !== generation) return;
    perf.samples.push(window.ResenhaPerf.sample(n, media, { peers: V.peers.size, sharing: !!V.screen, quality: V.screen ? V.screenQName || null : null, viewers: V.screenSenders.size, watching: V.watching.size, host: !!S.isHost, viaRelay: V.relayVia.size, directOnly: V.directOnly.size, relaying: V.relayOut.size }));
    if (perf.samples.length > 240) perf.samples.splice(1, 1); // call de mais de 2 h: fica com as leituras mais recentes
  } catch {}
}
// Continua fora do fluxo e some ao entrar na call.
function renderPerfNotice() {
  const note = $('#perf-note');
  if (V.joined || !perfOn() || window.ResenhaSkins?.has(settings.theme)) { note?.remove(); return; }
  if (note || S.away || $('#main').classList.contains('hidden') || LS.get('perfNotice', false)) return;
  const el = document.createElement('aside'); el.id = 'perf-note';
  el.innerHTML = '<span>Enviamos dados anônimos de desempenho. Desative em Configurações › Voz.</span><button type="button" class="btn">Entendi</button>';
  $('button', el).onclick = () => el.remove();
  $('#call').append(el);
  LS.set('perfNotice', true);
}
function perfStart() {
  perfStop(false);
  if (!perfOn()) return;
  perf.startedAt = Date.now(); perfSyncCollection();
}
function perfPause() {
  clearInterval(perf.timer); perf.timer = null; perf.generation++; perfWatchJank(false);
}
function perfSyncCollection() {
  if (gameMode.active) { if (perf.timer) perfPause(); return; }
  if (!V.joined || !perf.startedAt || !perfOn() || perf.timer) return;
  perf.timer = setInterval(perfTick, 30000); perfTick(); perfWatchJank(true);
}
function perfStop(send = true) {
  perfPause();
  const startedAt = perf.startedAt; perf.startedAt = 0;
  const samples = perf.samples, jank = perf.lt; perf.samples = []; perf.lt = null;
  if (!send || !perfOn() || samples.length < 3) return;
  const meta = {
    install: perfInstall(), durationMin: Math.round((Date.now() - startedAt) / 60000),
    noise: settings.aiNoise ? (wantsDeepFilterNet() && V.dfnReady ? 'dfn' : V.rnReady ? 'rnnoise' : 'carregando') : 'desligado',
    theme: String(settings.theme || '').slice(0, 30), glass: document.documentElement.classList.contains('glass'), translucent: settings.translucent !== false,
    reduceMotion: document.documentElement.classList.contains('reduce-motion'), overlay: !!overlayClient?.cfg?.enabled, longTasks: jank, ...window.ResenhaPerf.system(perf.sys),
  };
  const report = window.ResenhaPerf.summarize(samples, meta);
  if (report) try { navigator.sendBeacon(PERF_URL, new Blob([JSON.stringify(report)], { type: 'text/plain' })); } catch {}
}

// ---------------- Diagnóstico local de desempenho ----------------
function openPerformance() {
  let timer=null,busy=false,generation=0;
  const report={schema:1,scenario:'call',serverVersion:S.serverVersion || null,features:S.features || [],system:null,samples:[],commands:[]};
  const m=openModal(`<header><div><h2>Desempenho</h2><p>Meça durante a call e durante a transmissão.</p></div><button class="icon-btn" data-close>${icon('x')}</button></header><div class="body"><div class="field"><label>Cenário</label><select id="perf-scenario"><option value="call">Só chamada</option><option value="720p30">Live 720p30</option><option value="720p60">Live 720p60</option><option value="1080p60">Live 1080p60</option><option value="custom">Outro</option></select></div><p class="muted small">Não altera a qualidade da transmissão. Escolha o cenário que você está medindo.</p><div class="perf-summary" id="perf-summary">Coleta parada</div><p class="muted small">Anfitrião: ${esc(S.serverVersion || 'versão não informada')} · ${V.screenSenders.size} espectadores recebendo sua tela</p><div class="row"><button class="btn primary" id="perf-start">Coletar por 60 segundos</button><button class="btn" id="perf-export">Exportar relatório</button></div><p class="muted small">O relatório contém hardware, consumo dos processos, estatísticas de vídeo e status dos comandos. Mensagens, áudio e endereços de rede ficam de fora.</p></div>`,{onClose:()=>{generation++;clearInterval(timer);}});
  const summary=$('#perf-summary',m.el);
  const sample=async()=>{
    if(busy)return;busy=true;const run=generation;
    try{
      const nativeSample=native ? await native.performanceSample() : {system:{platform:'web',userAgent:navigator.userAgent},processes:[]};
      const media=await window.readMediaStats(V.peers);
      if(run!==generation || !document.body.contains(m.el))return;
      report.system=nativeSample.system;
      report.samples.push({at:Date.now(),processes:nativeSample.processes,media,sharing:!!V.screen,quality:V.screenQ || null,viewers:V.screenSenders.size,watched:V.watching.size});
      const memory=nativeSample.processes.reduce((total,p)=>total+(p.workingSetKB || 0),0)/1024;
      summary.textContent=`${report.samples.length}/60 amostras · RAM somada dos processos: ${memory ? Math.round(memory)+' MB' : 'indisponível no navegador'} · ${media.filter(s=>s.type==='outbound-rtp').length} envios de vídeo`;
      if(report.samples.length>=60){clearInterval(timer);timer=null;$('#perf-start',m.el).disabled=false;}
    }catch(e){summary.textContent=e.message;}finally{busy=false;}
  };
  $('#perf-start',m.el).onclick=()=>{if(timer)return;report.samples=[];report.scenario=$('#perf-scenario',m.el).value;$('#perf-start',m.el).disabled=true;sample();timer=setInterval(sample,1000);};
  $('#perf-export',m.el).onclick=async()=>{
    if(!report.samples.length)await sample();report.commands=[...commandTrace];
    if(native)return native.savePerformance(report);
    const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download='resenha-desempenho.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
}

// ---------------- Convite ----------------
async function openInvite() {
  const code = S.code;
  const m = openModal(`<header><div><h2>Convidar pessoas para ${esc(S.roomName)}</h2><p>Mande o código ou o link. Quem receber abre o Resenha, cola o código em Código da sala e entra.</p></div><button class="icon-btn" data-close aria-label="Fechar convite">${icon('x')}</button></header>
    <div class="body">${code ? `<div class="code-box"><div class="muted small">Código da sala</div><div class="code">${esc(code)}</div><button class="btn primary invite-primary" id="inv-copy">${icon('copy', 16)} Copiar código</button></div><div id="inv-pwa"></div>` : '<p>Esta sala não tem código. Peça um convite a quem abriu a sala.</p>'}</div>`, { cls: 'invite-dialog' });
  if (!code) return;
  $('#inv-copy', m.el).onclick = () => copy(code);
  if (!native?.pwaInvite) return;
  try {
    const p = await native.pwaInvite(code);
    if (!p?.url || !m.el.isConnected || m.el.inert) return;
    const box = $('#inv-pwa', m.el);
    box.innerHTML = `<div class="invite-phone">${p.qr ? `<img width="104" height="104" src="${esc(p.qr)}" alt="QR code para entrar pelo celular">` : ''}<div><b>Pelo celular</b><p class="muted small">Escaneie o código ou mande o link.</p><button class="btn" id="inv-link">Copiar link</button></div></div>`;
    $('#inv-link', m.el).onclick = () => copy(p.url);
  } catch { /* O código continua disponível se o link não puder ser gerado. */ }
}

// ---------------- Configurações ----------------
// A prévia muda o tema efetivo, sem tocar na preferência salva.
function themeCardHTML(k, attr = 'data-theme') {
  const t = THEMES[k], on = settings.theme === k;
  const sample = t.c || (t.vars ? ['bg-main', 'text-hi', 'link'].map((name) => t.vars[name]) : RESENHA_PALETTES.pipoca.c);
  const thumb = attr === 'data-web-theme' ? `<span class="web-theme-sample" aria-hidden="true" style="--sample-bg:${sample[0]};--sample-fg:${sample[1]};--sample-accent:${sample[2]}"></span>`
    : `<img class="settings-theme-thumb" src="skins/thumb-${k}.webp" alt="" width="288" height="150">`;
  return `<button type="button" class="theme-card tc-${k} ${on ? 'sel' : ''}" ${attr}="${k}" aria-pressed="${on}"${attr === 'data-web-theme' ? '' : ` title="${esc(t.hint)}"`}>${thumb}<span class="tc-name">${esc(t.name)}</span></button>`;
}
function paletteRowHTML() {
  const swatch = (k, name, inside, title = name) => `<button type="button" class="settings-palette" data-palette="${k}" aria-label="${esc(name)}" aria-pressed="${settings.themeColor === k}" title="${esc(title)}">${inside}</button>`;
  return swatch('auto', 'Automático', `<span class="settings-auto" aria-hidden="true">${icon('sun', 13)}${icon('moon', 10)}</span>`, 'Automático · segue o Windows')
    + Object.entries(RESENHA_PALETTES).map(([k, p]) => swatch(k, p.name, `<span class="settings-swatch" style="--p60:${p.c[0]};--p30:${p.c[1]};--p10:${p.c[2]}"></span>`)).join('');
}
function appearanceHTML(attr = 'data-theme') {
  const group = (name, keys, note = '') => `<div class="section-title">${name}</div>${note ? `<p class="muted small web-theme-note">${note}</p>` : ''}<div class="theme-grid settings-theme-grid">${keys.map((k) => themeCardHTML(k, attr)).join('')}</div>`;
  const light = VISIBLE_THEMES.filter((k) => !THEMES[k].skin), full = VISIBLE_THEMES.filter((k) => THEMES[k].skin);
  // No celular a sala não troca de arranjo: esses temas entram só como variantes de cor, e a tela diz isso.
  const themes = WEB_VIEWER ? group('Temas', light) + group('Variantes de cor', full, 'No celular, estes temas mudam só as cores. A sala inteira (arranjo, desenhos e movimento) aparece no app do PC.') : group('Só visual', light) + group('Sala inteira', full);
  return `${themes}
    <div class="pal-block" ${settings.theme === 'resenha' ? '' : 'hidden'}><div class="section-title" id="st-palette-title">Cores do Resenha</div><p class="muted small pal-note">As cores se ajustam para o texto ficar legível</p><div class="settings-palettes" role="group" aria-labelledby="st-palette-title">${paletteRowHTML()}</div></div>`;
}
let appearanceTransition, appearanceRevision = 0;
function displayAppearance(theme, color) {
  const root = document.documentElement, revision = ++appearanceRevision;
  appearanceTransition?.skipTransition();
  const change = () => { if (revision === appearanceRevision) applyTheme(theme, color); };
  if (root.classList.contains('reduce-motion') || !document.startViewTransition || document.hidden) { change(); return; }
  root.classList.add('settings-crossfade');
  const transition = appearanceTransition = document.startViewTransition(change);
  transition.finished.finally(() => {
    if (appearanceTransition === transition) { appearanceTransition = null; root.classList.remove('settings-crossfade'); }
  }).catch(() => {});
}
function bindAppearance(el, attr = 'data-theme') {
  const themes = $$(`[${attr}]`, el), palettes = $$('[data-palette]', el), block = $('.pal-block', el);
  let preview = null, hoverTimer, hovered, undoTimer;
  const refresh = () => {
    for (const x of themes) { const on = x.getAttribute(attr) === settings.theme; x.classList.toggle('sel', on); x.setAttribute('aria-pressed', String(on)); }
    for (const x of palettes) x.setAttribute('aria-pressed', String(x.dataset.palette === settings.themeColor));
    if (block) block.hidden = settings.theme !== 'resenha';
  };
  const stopHover = () => { clearTimeout(hoverTimer); hovered = null; };
  const cancel = () => {
    stopHover();
    if (!preview) return;
    preview = null; displayAppearance(settings.theme, settings.themeColor);
  };
  const assign = (theme, color) => {
    const alreadyShowing = preview?.theme === theme && preview?.color === color;
    stopHover(); preview = null; settings.theme = theme; settings.themeColor = color;
    saveSettings(); if (!alreadyShowing) displayAppearance(theme, color); refresh();
  };
  const choice = (b) => ({ theme: b.getAttribute(attr) || 'resenha', color: b.dataset.palette || settings.themeColor });
  const updatePreview = (e) => {
    if (e.pointerType !== 'mouse' || el.inert || !el.classList.contains('with-appearance')) return;
    // View Transitions retarget synthetic enter/leave while snapshotting; real motion keeps the preview stable.
    const b = e.target.closest?.(`[${attr}], [data-palette]`);
    if (!b || !el.contains(b)) { cancel(); return; }
    const next = choice(b);
    if (next.theme === settings.theme && next.color === settings.themeColor) { cancel(); return; }
    if (hovered === b) return;
    stopHover(); hovered = b;
    // Dá ao clique direto prioridade sobre a captura da prévia.
    hoverTimer = setTimeout(() => { preview = next; displayAppearance(next.theme, next.color); }, 70);
  };
  const outside = (e) => {
    if (e.clientX < 0 || e.clientY < 0 || e.clientX >= innerWidth || e.clientY >= innerHeight) cancel();
  };
  el.addEventListener('pointermove', updatePreview);
  el.addEventListener('pointerout', outside);
  el.addEventListener('pointerdown', () => { stopHover(); appearanceTransition?.skipTransition(); });
  for (const b of [...themes, ...palettes]) {
    b.onclick = () => {
      const { theme, color } = choice(b), before = { theme: settings.theme, color: settings.themeColor };
      if (theme === before.theme && color === before.color) return;
      assign(theme, color);
      const area = $('.settings-undo', el);
      const message = b.dataset.palette ? `Paleta ${b.getAttribute('aria-label')} aplicada` : WEB_VIEWER && THEMES[theme].skin ? `Cores de ${THEMES[theme].name} aplicadas` : `Tema ${THEMES[theme].name} aplicado`;
      const status = $('.web-appearance-status', el);
      if (status) { status.textContent = message; return; }
      if (!area) { toast(message, 'ok'); return; }
      const undo = $('button', area);
      $('span', area).textContent = message + ' · ';
      area.hidden = false;
      const dismiss = () => { if (document.activeElement === undo) $('[data-close]', el).focus(); area.hidden = true; };
      undo.onclick = () => { assign(before.theme, before.color); dismiss(); };
      clearTimeout(undoTimer); undoTimer = setTimeout(dismiss, 6500);
    };
  }
  return () => { cancel(); if (el.inert) clearTimeout(undoTimer); };
}
function openViewerSettings() {
  const install = window.ResenhaInstall && !window.ResenhaInstall.standalone();
  const m = openModal(`<header><div><h2>Configurações</h2><p>Perfil e aparência neste aparelho</p></div><button class="icon-btn" data-close>${icon('x')}</button></header><div class="body"><div class="web-profile-fields"><div class="field"><label for="web-name">Seu nome</label><input id="web-name" maxlength="32" value="${esc(me.name)}"></div><div class="field"><label for="web-color">Cor</label><input id="web-color" type="color" value="${esc(me.color)}"></div></div><div class="field"><label for="web-motion">Reduzir animações</label><select id="web-motion"><option value="auto">Seguir o aparelho</option><option value="yes">Sempre</option><option value="no">Nunca</option></select></div>${WEB_VOICE ? '<button type="button" class="btn" id="web-mic-test">Testar microfone</button>' : ''}${appearanceHTML('data-web-theme')}${install ? '<button class="btn" id="web-install">Instalar na tela inicial</button>' : ''}</div><footer><p class="web-appearance-status" role="status" aria-atomic="true"></p><button class="btn primary" data-close>Pronto</button></footer>`, {cls:'web-settings'});
  $('#web-name', m.el).onchange = (e) => { const name = e.target.value.trim(); if (name) { me.name = name; LS.set('profile',me); $('#home-name').value = name; sendProfile(); renderAll(); } };
  $('#web-color', m.el).oninput = (e) => { me.color=e.target.value; LS.set('profile',me); sendProfile(); renderAll(); };
  const motion = $('#web-motion', m.el);
  motion.value = settings.reduceMotion === 'auto' ? 'auto' : settings.reduceMotion ? 'yes' : 'no';
  motion.onchange = () => { settings.reduceMotion = motion.value === 'auto' ? 'auto' : motion.value === 'yes'; saveSettings(); applyReduceMotion(); };
  if (WEB_VOICE) $('#web-mic-test', m.el).onclick = () => openMicCheck();
  if (install) $('#web-install', m.el).onclick = () => mobileUI?.openInstall();
  bindAppearance(m.el, 'data-web-theme');
}
async function openSettings(tab = 'voz') {
  if (WEB_VIEWER) return openViewerSettings();
  const opener = document.activeElement;
  if ($('.overlay:not([inert]) > .settings-dialog')) return;
  clearTimeout(pttTimer); setPttPressed(false);
  const inDevs = await listDevices('audioinput', false);
  const outDevs = await listDevices('audiooutput', false);
  const opt = (list, cur) => `<option value="default">Padrão do Windows</option>` + list.map((d) => `<option value="${esc(d.deviceId)}" ${d.deviceId === cur ? 'selected' : ''}>${esc(d.label || 'Dispositivo')}</option>`).join('');
  const fxBtns = Object.entries(FX).map(([k, f]) => `<button class="fx-btn ${settings.voiceFx === k ? 'sel' : ''}" data-fx="${k}">${esc(f.name)}${f.semis ? `<span>${f.semis > 0 ? '+' : ''}${f.semis}</span>` : ''}</button>`).join('');
  if ($('.overlay:not([inert]) > .settings-dialog')) return;
  const tabButton = ([id, name]) => `<button type="button" class="tab" data-t="${id}" id="st-tab-${id}" role="tab" aria-controls="st-panel-${id}" tabindex="-1">${name}</button>`;
  const tabs = [['voz', 'Voz'], ['filtros', 'Filtros de voz'], ['aparencia', 'Aparência'], ['perfil', 'Perfil'], ...(native ? [['atalhos', 'Atalhos'], ['janela', 'Janela']] : []), ...(overlayClient?.supported ? [['desempenho', 'Desempenho']] : [])];
  let cancelAppearance, cancelShortcutRecording;
  const closeSettingsMic = () => { if (!V.joined && V.src) { V.raw.getTracks().forEach((t) => t.stop()); V.src.disconnect(); V.src = null; V.raw = null; } };
  const stopFilterMonitor = () => { if (!V.testing) return; V.testing = false; setMonitor(false); closeSettingsMic(); applyNoiseMode(); syncVoiceTimers(); };
  const m = openModal(`<header><h2 id="st-title">Configurações</h2><button class="icon-btn" data-close aria-label="Fechar configurações">${icon('x')}</button></header>
    <div class="tabs" role="tablist" aria-label="Seções de configurações">${tabs.map(tabButton).join('')}${overlayClient ? overlayClient.tabHTML() : ''}</div>
    <div class="body">
      <div class="tp" data-p="aparencia">
        ${appearanceHTML()}
        <details class="settings-more"><summary>Mais opções</summary>
        <div class="section-title">Ícone do app</div>
        <div class="icon-grid">${globalThis.PIPOCA ? Object.entries(PIPOCA.VARIANTS).map(([k, v]) => `<button class="icon-card ${settings.appIcon === k ? 'sel' : ''}" data-app-icon="${k}"><img src="${PIPOCA.dataURL(k, 64)}" alt=""><span>${esc(v.name)}</span></button>`).join('') : ''}</div>
        <div class="section-title">Layout</div>
        <div class="settings-grid">
          <div class="field"><label>Tamanho da interface <span id="st-fs-v">${settings.fontScale}%</span></label><input type="range" id="st-fs" min="85" max="125" step="5" value="${settings.fontScale}"></div>
          <div class="field"><label>Densidade</label><label class="check"><input type="checkbox" id="st-compact" ${settings.compact ? 'checked' : ''}> Modo compacto (mais coisa na tela)</label></div>
          ${native?.setWindowMaterial ? `<div class="field"><label>Janela</label><label class="check"><input type="checkbox" id="st-glass" ${settings.translucent !== false ? 'checked' : ''}> Janela translúcida (vidro do Windows 11 sobre o papel de parede)</label></div>` : ''}
          <div class="field"><label>Música</label><label class="check"><input type="checkbox" id="st-music" ${settings.music ? 'checked' : ''}> Player de música do Spotify (desligado, ele nem aparece)</label></div>
          <div class="field"><label for="st-motion">Reduzir animações</label><select id="st-motion">${[['auto','Seguir o Windows'], ['true','Ligado'], ['false','Desligado']].map(([v, name]) => `<option value="${v}" ${String(settings.reduceMotion) === v ? 'selected' : ''}>${name}</option>`).join('')}</select></div>
          <div class="field"><label class="check"><input type="checkbox" id="st-bg-motion" ${settings.keepAnimatingInBackground ? 'checked' : ''}> Continuar animando com o Resenha em segundo plano</label></div>
        </div>
        <p class="muted small" style="margin:4px 0 10px">Dá para <b>segurar e arrastar</b> os canais da lista, os quadrados da call e a miniatura da tela. As bordas entre os painéis mudam a largura.</p>
        <button class="btn" id="st-reset-layout">Voltar layout ao padrão</button></details>
      </div>
      <div class="tp" data-p="perfil">
        <div class="home-profile" style="margin:0">
          <div class="avatar" id="st-av" aria-hidden="true"></div>
          <div class="field grow"><label>Nome</label><input id="st-name" maxlength="32" value="${esc(me.name)}"></div>
          <div class="field"><label>Cor</label><input type="color" id="st-color" value="${esc(me.color)}"></div>
        </div>
        <div class="profile-editor">
          <div class="profile-fields">
            <div class="row profile-image-actions"><button class="btn" id="st-photo" aria-label="Escolher foto de perfil">Foto</button><button class="btn" id="st-banner" aria-label="Escolher banner">Banner</button></div>
            <div class="field"><label>Banner</label>
              <div class="swatches" id="st-bcolors">${BANNER_COLORS.map((c) => `<button class="swatch ${me.bannerColor === c ? 'sel' : ''}" data-c="${c}" style="background:${c}" aria-label="Cor do banner ${c}"></button>`).join('')}</div>
              <button class="btn" id="st-banner-x">Remover banner</button>
              <p class="muted small" style="margin:6px 0 0">Até 8 MB. GIFs ficam animados.</p></div>
            <div class="field"><label>Cor do nome</label>
              <div class="swatches" id="st-ncolors">${NAME_COLORS.map((c) => `<button class="swatch ${(me.nameColor || '') === c ? 'sel' : ''} ${c ? '' : 'none'}" data-c="${c}" style="background:${c || 'transparent'}" aria-label="${c ? 'Cor do nome ' + c : 'Cor padrão'}">${c ? '' : 'Aa'}</button>`).join('')}</div></div>
            <div class="field"><label>Efeito do nome</label>
              <div class="nfx-grid" id="st-nfx">${Object.entries(NAME_FX).map(([k, n]) => `<button class="nfx ${(me.nameFx || '') === k ? 'sel' : ''}" data-nfx="${k}" aria-pressed="${(me.nameFx || '') === k}"><span class="uname${k ? ' fx-' + k : ''}" style="--nc:${me.nameColor || 'var(--text-hi)'}" data-text="${esc(n)}">${esc(n)}</span></button>`).join('')}</div>
              <p class="muted small" style="margin:6px 0 0">Aparece na lista de voz, na call, no chat e no seu cartão.</p></div>
            <div class="field"><label for="st-status">Status</label><input id="st-status" maxlength="40" placeholder="🎮 jogando LoL" value="${esc(me.status || '')}"></div>
            <div class="field"><label for="st-bio">Recado</label><textarea id="st-bio" maxlength="140" rows="3" placeholder="Algo que a galera deve saber">${esc(me.bio || '')}</textarea></div>
          </div>
          <div class="profile-preview"><span class="muted small">Como a galera vê</span><div id="st-card"></div></div>
        </div>
      </div>
      <div class="tp" data-p="voz">
        <div class="settings-grid">
          <div class="field"><label>Microfone</label><select id="st-in">${opt(inDevs, settings.inputDevice)}</select></div>
          <div class="field"><label>Saída (fone/caixa)</label><select id="st-out">${opt(outDevs, settings.outputDevice)}</select></div>
          <div class="field"><label>Volume do microfone <span id="st-mg-v">${settings.micGain}%</span></label><input type="range" id="st-mg" min="0" max="200" value="${settings.micGain}"></div>
          <div class="field"><label for="st-mic-test">Confira a entrada</label><button type="button" class="btn" id="st-mic-test">${icon('mic', 16)} Testar microfone</button></div>
        </div>
        <div class="ns-box">
          <label class="check big"><input type="checkbox" id="st-ai" ${settings.aiNoise ? 'checked' : ''}> <span><b>Supressão de ruído com IA</b><br><span class="muted small">Tira teclado, ventilador, cachorro e barulho de fundo. Quando você não está falando, não sai som nenhum.</span></span></label>
          ${WEB_VIEWER ? '' : `<div class="field" id="st-noise-mode-box"><label for="st-noise-mode">Filtro de ruído</label><select id="st-noise-mode"><option value="rnnoise" ${settings.noiseMode === 'rnnoise' ? 'selected' : ''}>Leve (recomendado)</option><option value="dfn" ${settings.noiseMode === 'dfn' ? 'selected' : ''}>Qualidade máxima (usa mais CPU)</option></select></div>`}
          <div class="field" id="st-vad-box"><label>Exigência pra reconhecer voz <span id="st-vad-v">${settings.vadSens}%</span></label><input type="range" id="st-vad" min="10" max="95" value="${settings.vadSens}"><div class="small muted">Mais alto = só passa voz bem clara. Mais baixo = passa até sussurro.</div></div>
          <div id="st-sens-box">
            <label class="check"><input type="checkbox" id="st-auto" ${settings.autoSens ? 'checked' : ''}> Sensibilidade automática</label>
            <input type="range" id="st-thr" min="-80" max="-10" value="${settings.threshold}" ${settings.autoSens ? 'disabled' : ''}>
          </div>
        </div>
        <div class="settings-switches">
          <label class="check"><input type="checkbox" id="st-ec" ${settings.echoCancellation ? 'checked' : ''}> Cancelamento de eco</label>
          <label class="check"><input type="checkbox" id="st-ag" ${settings.autoGain ? 'checked' : ''}> Ganho automático</label>
          <label class="check"><input type="checkbox" id="st-snd" ${settings.sounds ? 'checked' : ''}> Sons de entrar/sair</label>
          ${native?.performanceSample ? `<label class="check"><input type="checkbox" id="st-perf" aria-describedby="st-perf-note" ${settings.perfTelemetry !== false ? 'checked' : ''}> Enviar dados anônimos de desempenho</label><p class="muted small settings-switch-note" id="st-perf-note">CPU, memória e qualidade da call. Sem nome, sala, IP ou mensagens. Ajuda a deixar o Resenha mais leve.</p>` : ''}
        </div>
      </div>
      <div class="tp" data-p="filtros">
        <p class="muted small" style="margin-top:0">Muda sua voz pra todo mundo da call. Use o botão de teste pra se ouvir (use fone).</p>
        <div class="fx-grid">${fxBtns}</div>
        <div class="field" id="st-semis-box"><label>Tom personalizado <span id="st-semis-v">${settings.pitchSemis > 0 ? '+' : ''}${settings.pitchSemis}</span> semitons</label><input type="range" id="st-semis" min="-12" max="12" step="1" value="${settings.pitchSemis}"></div>
        <button class="btn" id="st-monitor">${icon('headphones', 16)} Testar: ouvir minha voz</button>
      </div>
      ${native ? `<div class="tp" data-p="janela">
        <label class="check"><input type="checkbox" id="st-quit-on-close" aria-describedby="st-quit-on-close-note" disabled> Sair de verdade ao fechar</label>
        <p class="muted small" id="st-quit-on-close-note">Por padrão, em uma sala em uso, fechar a janela mantém o Resenha aberto na bandeja. Para sair sem mudar essa opção, use o menu da bandeja.</p>
      </div>` : ''}
      <div class="tp" data-p="atalhos">
        <p class="muted small">Escolha uma combinação para usar mesmo com o jogo aberto. Esc limpa a tecla.</p>
        <div class="settings-shortcuts">${Object.entries(SHORTCUTS).map(([a, [k, title]]) => `<div class="settings-key-row"><label for="st-key-${a}">${title}</label><button type="button" class="kbd" id="st-key-${a}" data-key="${a}">${esc(settings[k] || 'Nenhum')}</button></div>`).join('')}</div>
        <p class="settings-key-note muted small" id="st-key-note" role="status"></p>
        <div class="field"><label for="st-ptt-release">Atraso ao soltar <output id="st-ptt-ms">${pttDelay()} ms</output></label><input id="st-ptt-release" type="range" min="0" max="500" step="10" value="${pttDelay()}"></div>
        <p class="muted small">No Windows, escolha uma tecla só para falar. Com o atalho definido, mantenha o microfone ligado e segure a tecla para transmitir.</p>
      </div>
      ${overlayClient?.supported ? `<div class="tp hidden" data-p="desempenho"><div class="settings-grid">
        <div class="field"><label class="check"><input type="checkbox" id="st-game-mode" aria-describedby="st-game-note" ${settings.gameModeEnabled === true ? 'checked' : ''}> Modo jogo automático</label>
          <p class="muted small" id="st-game-note">Desligado por padrão. Ligado, quando um jogo está em primeiro plano o Resenha pausa os efeitos visuais e dá prioridade ao jogo; voz, live e DJ continuam. Só então ele acompanha a janela em foco.</p>
          <p class="muted small" id="st-game-status" role="status" ${gameMode.active ? '' : 'hidden'}>Modo jogo ativo</p></div>
      </div></div>` : ''}
      ${overlayClient ? overlayClient.panelHTML() : ''}
    </div>
    <div class="settings-undo" hidden><span role="status"></span><button type="button">Desfazer</button></div>
    <footer><span class="muted small" style="margin-right:auto" id="st-ver"></span>${native ? '<button class="btn" id="st-updates">Atualizações</button>' : ''}<button class="btn primary" data-close>Pronto</button></footer>`, { label: 'st-title', cls: 'settings-dialog', opener, onClose: () => { cancelAppearance?.(); cancelShortcutRecording?.(); stopFilterMonitor(); } });
  const el = m.el;
  overlayClient?.bindPanel(el);
  const tabEls = $$('[role="tab"]', el), panels = $$('[data-p]', el);
  for (const panel of panels) {
    panel.id = 'st-panel-' + panel.dataset.p; panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', 'st-tab-' + panel.dataset.p);
  }
  const showTab = (t) => {
    if (t !== 'aparencia') cancelAppearance?.();
    if (t !== 'filtros' && V.testing) { stopFilterMonitor(); $('#st-monitor', el).innerHTML = `${icon('headphones', 16)} Testar: ouvir minha voz`; }
    el.classList.toggle('with-appearance', t === 'aparencia');
    for (const x of tabEls) {
      const on = x.dataset.t === t;
      x.classList.toggle('active', on); x.tabIndex = on ? 0 : -1; x.setAttribute('aria-selected', String(on));
    }
    for (const x of panels) { x.hidden = x.dataset.p !== t; x.classList.toggle('hidden', x.hidden); }
    $('.body', el).scrollTop = 0;
  };
  tabEls.forEach((x) => x.onclick = () => showTab(x.dataset.t));
  $('[role="tablist"]', el).onkeydown = (e) => {
    const i = tabEls.indexOf(e.target), count = tabEls.length;
    if (i < 0) return;
    const next = { ArrowLeft: (i + count - 1) % count, ArrowRight: (i + 1) % count, Home: 0, End: count - 1 }[e.key];
    if (next == null) return;
    e.preventDefault(); e.stopPropagation(); showTab(tabEls[next].dataset.t); tabEls[next].focus();
  };
  $$('label.check input[type="checkbox"]', el).forEach((input) => input.setAttribute('role', 'switch'));
  showTab(tabEls.some((x) => x.dataset.t === tab) ? tab : 'voz');
  if(native){native.version().then(v=>$('#st-ver',el).textContent='Resenha v'+v);$('#st-updates',el).onclick=openUpdateSettings;}
  setAvatarEl($('#st-av', el), me);
  $('#st-photo', el).onclick = () => pickAvatar(() => { setAvatarEl($('#st-av', el), me); renderAll(); previewCard(); });
  $('#st-name', el).onchange = () => { const v = $('#st-name', el).value.trim(); if (v) { me.name = v; LS.set('profile', me); $('#home-name').value = v; sendProfile(); renderAll(); } };
  $('#st-color', el).oninput = () => { me.color = $('#st-color', el).value; LS.set('profile', me); sendProfile(); setAvatarEl($('#st-av', el), me); renderSidebar(); previewCard(); };
  // Profile card preview: the server copy once connected (it knows the banner), otherwise a local one.
  let localBanner = '';
  const previewCard = async () => {
    const live = S.users.get(S.myId);
    const u = { id: 'me', ...live, ...profileExtras(), name: me.name || 'Você', color: me.color, avatar: me.avatar };
    $('#st-card', el).innerHTML = profileCardHTML({ ...u, banner: live?.banner || '' });
    const blob = !live?.banner && await bannerStore();
    if (blob) { if (localBanner) URL.revokeObjectURL(localBanner); localBanner = URL.createObjectURL(blob); $('#st-card .pcard-banner', el).innerHTML = `<img src="${localBanner}" alt="">`; }
    bindProfileCard($('#st-card', el));
  };
  previewCard();
  const saveExtras = () => { LS.set('profile', me); sendProfile(); previewCard(); };
  $$('#st-bcolors .swatch', el).forEach((b) => b.onclick = () => { me.bannerColor = b.dataset.c; $$('#st-bcolors .swatch', el).forEach((x) => x.classList.toggle('sel', x === b)); saveExtras(); });
  $$('#st-ncolors .swatch', el).forEach((b) => b.onclick = () => { me.nameColor = b.dataset.c; $$('#st-ncolors .swatch', el).forEach((x) => x.classList.toggle('sel', x === b)); $$('#st-nfx .uname', el).forEach((x) => x.style.setProperty('--nc', me.nameColor || 'var(--text-hi)')); saveExtras(); });
  $$('#st-nfx .nfx', el).forEach((b) => b.onclick = () => { me.nameFx = b.dataset.nfx; $$('#st-nfx .nfx', el).forEach((x) => { x.classList.toggle('sel', x === b); x.setAttribute('aria-pressed', String(x === b)); }); saveExtras(); });
  $('#st-status', el).oninput = () => { me.status = $('#st-status', el).value; LS.set('profile', me); previewCard(); };
  $('#st-bio', el).oninput = () => { me.bio = $('#st-bio', el).value; LS.set('profile', me); previewCard(); };
  $('#st-status', el).onchange = $('#st-bio', el).onchange = () => sendProfile();
  $('#st-banner', el).onclick = () => chooseBanner(() => setTimeout(previewCard, 800));
  $('#st-banner-x', el).onclick = () => removeBanner(() => setTimeout(previewCard, 300));
  const remic = async () => { saveSettings(); if (V.src) { try { await openMic(); } catch (e) { toast('Microfone: ' + e.message, 'err'); } } };
  $('#st-mic-test', el).onclick = () => openMicCheck();
  $('#st-in', el).onchange = (e) => { settings.inputDevice = e.target.value; remic(); };
  $('#st-out', el).onchange = (e) => { settings.outputDevice = e.target.value; saveSettings(); applyOutputDevice(); };
  $('#st-mg', el).oninput = (e) => { settings.micGain = +e.target.value; $('#st-mg-v', el).textContent = e.target.value + '%'; if (V.micGain) V.micGain.gain.value = settings.micGain / 100; saveSettings(); };
  const nsUI = () => { $('#st-noise-mode-box', el)?.classList.toggle('hidden', !settings.aiNoise); $('#st-vad-box', el).classList.toggle('hidden', !settings.aiNoise); $('#st-sens-box', el).classList.toggle('hidden', settings.aiNoise); };
  nsUI();
  $('#st-ai', el).onchange = (e) => { settings.aiNoise = e.target.checked; saveSettings(); applyNoiseMode(); loadDeepFilterNet(); nsUI(); };
  const noiseSelect = $('#st-noise-mode', el);
  if (noiseSelect) noiseSelect.onchange = () => { settings.noiseMode = noiseModeFromSettings({ noiseMode: noiseSelect.value }); saveSettings(); applyNoiseMode(); loadDeepFilterNet(); };
  $('#st-vad', el).oninput = (e) => { settings.vadSens = +e.target.value; $('#st-vad-v', el).textContent = e.target.value + '%'; saveSettings(); applyNoiseMode(); };
  $('#st-auto', el).onchange = (e) => { settings.autoSens = e.target.checked; $('#st-thr', el).disabled = e.target.checked; saveSettings(); };
  $('#st-thr', el).oninput = (e) => { settings.threshold = +e.target.value; saveSettings(); };
  for (const [id, k] of [['st-ec', 'echoCancellation'], ['st-ag', 'autoGain']]) $('#' + id, el).onchange = (e) => { settings[k] = e.target.checked; remic(); };
  $('#st-snd', el).onchange = (e) => { settings.sounds = e.target.checked; saveSettings(); };
  $$('[data-app-icon]', el).forEach((b) => b.onclick = async () => {
    settings.appIcon = b.dataset.appIcon; saveSettings(); PIPOCA.applyLogo(settings.appIcon);
    $$('[data-app-icon]', el).forEach((x) => x.classList.toggle('sel', x === b));
    if (native?.setAppIcon) { const r = await native.setAppIcon(settings.appIcon, await PIPOCA.rasterize(settings.appIcon)); toast(r?.ok ? 'Ícone trocado. A barra de tarefas pode levar alguns segundos para atualizar.' : 'Não consegui trocar o ícone da janela.', r?.ok ? 'ok' : '', 3500); }
  });
  if ($('#st-music', el)) $('#st-music', el).onchange = (e) => music?.setEnabled(e.target.checked);
  const quitOption = $('#st-quit-on-close', el);
  if (quitOption && native?.quitOnClose) {
    native.quitOnClose().then(value => { quitOption.checked = value; quitOption.disabled = false; }).catch(() => {});
    quitOption.onchange = async () => {
      quitOption.disabled = true;
      try { quitOption.checked = await native.quitOnClose(quitOption.checked); }
      catch { quitOption.checked = !quitOption.checked; toast('Não consegui salvar a opção de fechar a janela.', 'err'); }
      finally { quitOption.disabled = false; }
    };
  }
  if ($('#st-glass', el)) $('#st-glass', el).onchange = (e) => { settings.translucent = e.target.checked; saveSettings(); applyWindowMaterial(); };
  if ($('#st-perf', el)) $('#st-perf', el).onchange = (e) => { settings.perfTelemetry = e.target.checked; saveSettings(); if (!e.target.checked) perfStop(false); else if (V.joined) perfStart(); };
  $('#st-motion', el).onchange = (e) => { const v = e.target.value; settings.reduceMotion = v === 'auto' ? v : v === 'true'; saveSettings(); applyReduceMotion(); syncSkinSoon(); };
  if ($('#st-game-mode', el)) $('#st-game-mode', el).onchange = (e) => {
    settings.gameModeEnabled = e.target.checked; saveSettings(); overlayClient?.syncPreferences();
  };
  $('#st-bg-motion', el).onchange = (e) => { settings.keepAnimatingInBackground = e.target.checked; saveSettings(); syncBgPaused(); };
  cancelAppearance = bindAppearance(el);
  $('#st-fs', el).onchange = (e) => { settings.fontScale = +e.target.value; saveSettings(); applyLayout(); };
  $('#st-fs', el).oninput = (e) => { $('#st-fs-v', el).textContent = e.target.value + '%'; };
  $('#st-compact', el).onchange = (e) => { settings.compact = e.target.checked; saveSettings(); applyLayout(); };
  $('#st-reset-layout', el).onclick = () => { resetLayout(); toast('Layout padrão restaurado', 'ok', 1500); };
  // Filtros
  const fxUI = () => { $$('.fx-btn', el).forEach((b) => b.classList.toggle('sel', b.dataset.fx === settings.voiceFx)); $('#st-semis-box', el).classList.toggle('hidden', settings.voiceFx !== 'custom'); };
  fxUI();
  $$('.fx-btn', el).forEach((b) => b.onclick = () => { settings.voiceFx = b.dataset.fx; saveSettings(); applyVoiceFx(); fxUI(); });
  $('#st-semis', el).oninput = (e) => { settings.pitchSemis = +e.target.value; $('#st-semis-v', el).textContent = (settings.pitchSemis > 0 ? '+' : '') + settings.pitchSemis; saveSettings(); applyVoiceFx(); };
  $('#st-monitor', el).onclick = async (e) => {
    const btn = e.currentTarget;
    if (V.monitor) stopFilterMonitor();
    else {
      btn.disabled = true;
      const attempt = V.voiceAttempt;
      try {
        await ensureAudio();
        if (el.inert || $('#st-panel-filtros', el).hidden) return;
        if (!V.src) await openMic(attempt);
        if (attempt !== V.voiceAttempt || el.inert || $('#st-panel-filtros', el).hidden) { closeSettingsMic(); return; }
        V.testing = true; applyNoiseMode(); syncVoiceTimers(); setMonitor(true);
      } catch (error) { toast(micHint(micCaptureIssue(error)), 'err'); }
      finally { btn.disabled = false; }
    }
    btn.innerHTML = `${icon('headphones', 16)} ${V.monitor ? 'Parar teste' : 'Testar: ouvir minha voz'}`;
  };
  cancelShortcutRecording = bindShortcuts(el);

}
function setMonitor(on) {
  if (!V.ctx) return;
  if (on && !V.monitor) { V.monitor = V.ctx.createGain(); V.monitor.gain.value = 1; V.post.connect(V.monitor); V.monitor.connect(V.ctx.destination); }
  if (!on && V.monitor) { try { V.post.disconnect(V.monitor); V.monitor.disconnect(); } catch {} V.monitor = null; }
}
const pttDelay = () => clamp(Math.round(Number(settings.pttRelease) || 0), 0, 500);
function updatePttTrack() {
  const track = V.dest?.stream.getAudioTracks()[0];
  if (track) track.enabled = !micMuted(); // trava a própria trilha enviada; nunca altera o mute escolhido.
  if (V.micGain && V.micActive !== (!!V.src && !!(V.joined ? !micMuted() : V.testing))) applyNoiseMode();
}
function setPttPressed(on) {
  if (pttPressed === on) return;
  pttPressed = on; updatePttTrack();
  if (V.joined) { wsSend({ t: 'state', muted: micMuted(), deafened: V.deafened }); renderAll(); }
}
function shortcutTip(label, ...actions) {
  const keys = actions.map((a) => settings[SHORTCUTS[a][0]]).filter(Boolean);
  return keys.length ? `${label} · ${keys.join(' / ')}` : label;
}
function applyShortcutTips() {
  $('#cc-mute').title = shortcutTip('Mutar/desmutar microfone', 'mute', 'ptt');
  $('#cc-deafen').title = shortcutTip('Mutar/ativar som e microfone', 'deafen');
  $('#cc-share').title = shortcutTip(!V.screen ? 'Compartilhar tela' : native ? 'Alterar ou parar a transmissão' : 'Parar de compartilhar', 'share');
  $('#cc-leave').title = shortcutTip('Sair da call', 'leave');
  $('#btn-chat-toggle').title = shortcutTip('Mostrar ou esconder a conversa', 'chat');
}
function accelerator(e) {
  const parts = [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Command'].filter(Boolean);
  const special = { ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', Backquote: '`', Quote: "'", Comma: ',', Period: '.', Minus: '-', Equal: '=', Semicolon: ';', Slash: '/', BracketLeft: '[', BracketRight: ']', Backslash: '\\' };
  const physical = /^(?:Key|Digit)([A-Z0-9])$/.exec(e.code);
  const num = /^Numpad([0-9])$/.exec(e.code);
  const k = num ? `num${num[1]}` : physical?.[1] || special[e.code] || e.code;
  return k ? [...parts, k].join('+') : null;
}
function shortcutMap() { return Object.fromEntries(Object.entries(SHORTCUTS).map(([a, [k]]) => [a, settings[k]])); }
async function registerShortcuts() {
  if (!native) return;
  const r = await native.setShortcuts(shortcutMap());
  for (const [a, ok] of Object.entries(r || {})) if (!ok) toast(`Atalho indisponível: ${SHORTCUTS[a][1]} (${settings[SHORTCUTS[a][0]]})`, 'err');
  applyShortcutTips();
}
function bindShortcuts(el) {
  if (!native) return;
  const note = $('#st-key-note', el);
  let pending = false, armed;
  const restore = () => native.setShortcuts(shortcutMap()).catch(() => { note.textContent = 'Não foi possível restaurar os atalhos.'; });
  for (const btn of $$('[data-key]', el)) {
    const a = btn.dataset.key, [k, title] = SHORTCUTS[a];
    const reset = () => { btn.onkeydown = null; btn.classList.remove('rec'); btn.textContent = settings[k] || 'Nenhum'; };
    btn.disabled = a === 'ptt' && !document.documentElement.classList.contains('os-win32');
    btn.onblur = () => { if (armed === btn) { armed = null; reset(); restore(); } };
    btn.onclick = () => {
      if (pending || armed) return;
      armed = btn;
      // Devolve as teclas ao app durante a gravação, inclusive as já usadas em outro atalho.
      native.setShortcuts({}).catch(() => { if (armed === btn) { armed = null; reset(); note.textContent = 'Não foi possível iniciar a gravação.'; } });
      note.textContent = ''; btn.classList.add('rec'); btn.textContent = 'Aperte as teclas…';
      btn.onkeydown = async (e) => {
        if (e.key === 'Tab') return;
        e.preventDefault(); e.stopPropagation();
        if (e.repeat || ['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
        armed = null; reset();
        const key = e.key === 'Escape' ? '' : accelerator(e);
        if (key == null || key === settings[k]) { restore(); return; }
        if (a === 'ptt' && key.includes('+')) { restore(); note.textContent = 'Para falar, escolha uma tecla sem modificadores.'; return; }
        const duplicate = Object.entries(SHORTCUTS).find(([action, [field]]) => action !== a && key && String(settings[field]).toLowerCase() === key.toLowerCase());
        if (duplicate) { restore(); note.textContent = `${key} já está em uso: ${duplicate[1][1]}.`; return; }
        pending = true;
        try {
          const r = await native.setShortcuts({ ...shortcutMap(), [a]: key });
          if (key && !r?.[a]) {
            await native.setShortcuts(shortcutMap());
            note.textContent = `${key} não está disponível para ${title.toLowerCase()}. Tente outra tecla.`; return;
          }
          if (a === 'ptt') { clearTimeout(pttTimer); pttPressed = false; }
          settings[k] = key; saveSettings(); reset(); updatePttTrack();
          if (V.joined) { wsSend({ t: 'state', muted: micMuted(), deafened: V.deafened }); renderAll(); } else applyShortcutTips();
        } catch { restore(); note.textContent = 'Não foi possível registrar o atalho. Tente novamente.'; }
        finally { pending = false; }
      };
    };
  }
  $('#st-ptt-release', el).oninput = (e) => { settings.pttRelease = +e.target.value; saveSettings(); $('#st-ptt-ms', el).textContent = `${pttDelay()} ms`; };
  return () => { if (armed) { armed = null; restore(); } };
}
function shortcutBlocked() { return !!$('#modal-root > .overlay:not([inert])'); }
async function toggleLiveFullscreen() {
  if (shortcutBlocked()) return;
  if (document.fullscreenElement) return document.exitFullscreen().catch(() => {});
  if (window.ResenhaSkins?.active) { window.ResenhaSkins.shortcut('liveFull'); return; }
  const live = $('.focus-main [data-full]') || $('#call [data-full]');
  live?.click();
}
if (native) native.onShortcut((a) => {
  if (a.startsWith('ptt-')) {
    clearTimeout(pttTimer);
    if (a === 'ptt-down') { if (V.joined && settings.keyPtt && !shortcutBlocked()) setPttPressed(true); }
    else if (a === 'ptt-up' && pttPressed && pttDelay()) pttTimer = setTimeout(() => setPttPressed(false), pttDelay());
    else setPttPressed(false);
    return;
  }
  if (shortcutBlocked()) return;
  if (a === 'mute') setMuted(!(V.muted || V.deafened));
  if (a === 'deafen') setDeafened(!V.deafened);
  if (a === 'leave') leaveVoice();
  if (a === 'share' && V.joined) { if (V.screen) stopShare(); else toggleShare(); }
  if (a === 'chat' && !$('#main').classList.contains('hidden')) {
    if (window.ResenhaSkins?.active) window.ResenhaSkins.shortcut('chat');
    else $('#btn-chat-toggle').click();
  }
});

// ---------------- Menu da sala ----------------
// Silenciar sala: sem som e sem aviso de mensagens desta sala (vale só neste PC).
const roomKey = () => normCode(S.code) || S.addr?.text || '';
const roomMuted = () => !!settings.mutedRooms?.[roomKey()];
function toggleRoomMute() { const k = roomKey(); if (!k) return; settings.mutedRooms = { ...(settings.mutedRooms || {}) }; if (settings.mutedRooms[k]) delete settings.mutedRooms[k]; else settings.mutedRooms[k] = true; saveSettings(); toast(roomMuted() ? 'Sala silenciada: sem sons e avisos de mensagens.' : 'Sons e avisos da sala de volta.', 'ok', 2600); }
const roomPeople = () => [...S.users.values()].filter((u) => u.id !== DJ_ID);
// Pessoas na sala: todos podem ver; o anfitrião também passa o posto daqui.
function openMembers(transfer = false) {
  const people = roomPeople().sort((a, b) => (!!b.isHost - !!a.isHost) || (!!b.voiceChannel - !!a.voiceChannel) || String(a.name).localeCompare(String(b.name)));
  const row = (u) => { const ch = u.voiceChannel && chanById(u.voiceChannel); const st = u.sharing ? '<span class="mb-live">ao vivo</span>' : ch ? 'na call ' + esc(ch.name) : 'na sala';
    const act = u.id === S.myId ? '<span class="muted small">você</span>' : transfer ? (u.canHost ? `<button class="btn small-btn" data-host="${esc(u.id)}">Tornar anfitrião</button>` : '<span class="muted small">só no app de PC</span>') : `<button class="btn small-btn" data-dm="${esc(u.id)}">Mensagem</button>`;
    return `<div class="mb-row">${avatarHTML(u)}<div class="mb-info"><b>${nameHTML(u)}${u.isHost ? ' <span class="tag">HOST</span>' : ''}</b><span>${st}</span></div>${act}</div>`; };
  const m = openModal(`<header><div><h2>${transfer ? 'Transferir anfitrião' : 'Pessoas na sala'}</h2><p>${transfer ? 'Escolha quem passa a hospedar. Todo mundo reconecta sozinho.' : people.length + (people.length === 1 ? ' pessoa conectada' : ' pessoas conectadas')}</p></div><button class="icon-btn" data-close>${icon('x')}</button></header><div class="body members-list">${people.map(row).join('')}</div>`);
  $$('[data-host]', m.el).forEach((b) => b.onclick = () => { m.close(); transferHost(b.dataset.host); });
  $$('[data-dm]', m.el).forEach((b) => b.onclick = () => { m.close(); openDM(b.dataset.dm); });
}
// Menu da sala (2.6): abre do seletor no topo da barra lateral. Ícone à esquerda, atalho à direita, grupos separados
// por filete e a ação destrutiva por último. "Suas salas" substitui a antiga fileira de bolinhas.
async function roomMenu(anchor) { // anchor: botão de onde o menu nasce (os temas com sala própria passam o deles)
  const menu = $('#room-menu'), btn = $('#room-header');
  if (!menu.classList.contains('hidden')) return closeRoomMenu();
  const look = S.roomLook || {}, people = roomPeople(), host = people.find((u) => u.isHost), live = people.filter((u) => u.sharing && u.id !== S.myId);
  const fav = native?.rooms && S.code ? favoriteCode() === normCode(S.code) : null, muted = roomMuted();
  if (native?.rooms) { try { storedRooms = await native.rooms.list(); } catch {} }
  const cur = normCode(S.code), others = visibleRooms(storedRooms || []).filter((r) => normCode(r.code) !== cur).slice(0, 6);
  const it = (a, label, ic, extra = '', cls = '', data = '') => `<div class="n-it ${cls}" role="menuitem" tabindex="-1" data-a="${a}" ${data}>${icon(ic, 16)}<span class="n-lb">${label}</span>${extra}</div>`;
  const kbd = (k) => `<span class="n-kbd">${k}</span>`;
  const roomAv = (name, color, img, size) => `<span class="n-av sq" style="--c:${esc(color)};--s:${size}px">${img ? `<img src="${esc(img)}" alt="">` : esc(initials(name || 'S'))}</span>`;
  menu.innerHTML = `${look.cover ? `<div class="n-cover" style="background-image:url('${esc(look.cover)}')" aria-hidden="true"></div>` : ''}<div class="n-head">${roomAv(S.roomName, look.color || serverColor(S.code || S.roomName), S.roomIcon || look.cover, 34)}<div><b>${esc(S.roomName || 'Sala')}</b><span>${people.length} ${people.length === 1 ? 'pessoa' : 'pessoas'}${host ? ' · ' + (host.id === S.myId ? 'você é o anfitrião' : 'anfitrião ' + esc(host.name)) : ''}</span>${look.about ? `<span class="n-about">${esc(look.about)}</span>` : ''}</div></div>
    ${it('invite', 'Convidar pessoas', 'userPlus', kbd('Ctrl I'))}
    ${it('copy', S.code ? 'Copiar código' : 'Copiar endereço', 'copy', S.code ? `<span class="n-code">${esc(fmtCode(S.code))}</span>` : '')}
    ${live.length ? `<hr><div class="n-label">Ao vivo agora</div>${live.map((u) => it('watch', esc(u.name), 'screen', `<span class="n-live">${V.watching?.has(u.id) ? 'assistindo' : 'assistir'}</span>`, '', `data-uid="${esc(u.id)}"`)).join('')}` : ''}
    <hr>${it('search', 'Buscar na sala', 'search', kbd('Ctrl F'))}${it('members', 'Pessoas na sala', 'users', kbd(String(people.length)))}${it('newtext', 'Novo canal de texto', 'hash')}${it('newvoice', 'Novo canal de voz', 'volume')}
    ${S.isHost ? it('look', 'Personalizar sala', 'image') + it('icon', S.roomIcon ? 'Trocar ícone da sala' : 'Pôr ícone na sala', 'upload') + (S.roomIcon ? it('noicon', 'Tirar ícone da sala', 'trash') : '') + (S.code && people.some((u) => u.id !== S.myId && u.canHost) ? it('transfer', 'Transferir anfitrião', 'crown') : '') : ''}
    ${it('dnd', settings.doNotDisturb ? 'Desligar Não perturbe' : 'Ligar Não perturbe', settings.doNotDisturb ? 'bellOff' : 'bell', '', settings.doNotDisturb ? 'is-on' : '')}
    ${it('mute', muted ? 'Ativar avisos da sala' : 'Silenciar a sala', muted ? 'bell' : 'bellOff')}${fav !== null ? it('fav', fav ? 'Não abrir ao iniciar' : 'Abrir esta sala ao iniciar', 'star', '', fav ? 'is-on' : '') : ''}
    ${native?.rooms ? `<hr><div class="n-label">Suas salas</div>${others.map((r) => `<div class="n-it" role="menuitem" tabindex="-1" data-a="room" data-code="${esc(normCode(r.code))}">${roomAv(r.name, r.look?.color || serverColor(r.code), r.icon, 20)}<span class="n-lb">${esc(r.name)}</span>${normCode(r.code) === favoriteCode() ? icon('star', 12, 'n-fav') : ''}</div>`).join('')}${it('home', 'Entrar ou criar sala', 'plus')}` : ''}
    <hr>${it('leave', 'Sair da sala', 'logout', '', 'danger')}`;
  if (menu.parentElement !== document.body) document.body.append(menu); // fora da barra lateral, que corta o que transborda
  roomMenuBack = mobileUI?.track(closeRoomMenu);
  const r = (anchor?.isConnected ? anchor : btn).getBoundingClientRect();
  const sidebar = $('#sidebar');
  const side = !anchor?.isConnected && sidebar?.offsetParent ? sidebar.getBoundingClientRect() : null;
  const compact = $('#main').dataset.sidebarCompact === 'true';
  const w = side && !compact ? side.width : Math.min(272, innerWidth - 16);
  menu.style.width = w + 'px';
  menu.style.left = Math.max(6, Math.min(side?.left ?? r.left, innerWidth - w - 6)) + 'px';
  menu.style.top = (r.bottom + 6) + 'px';
  menu.style.maxHeight = Math.max(200, innerHeight - r.bottom - 20) + 'px';
  menu.classList.remove('hidden'); btn.classList.add('open'); btn.setAttribute('aria-expanded', 'true');
  globalThis.resenhaMotion?.popIn(menu);
  const items = $$('.n-it', menu); items[0]?.focus();
  menu.onkeydown = (e) => {
    const i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus(); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); document.activeElement?.click(); }
    else if (e.key === 'Tab') window.ResenhaA11y.cycle(menu, e, e.shiftKey ? -1 : 1, items);
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeRoomMenu(); window.ResenhaA11y.restore(anchor || btn); }
  };
  items.forEach((el) => el.onmouseenter = () => el.focus());
  items.forEach((el) => el.onclick = async () => {
    closeRoomMenu();
    const a = el.dataset.a;
    if (a === 'search') { openChatSearch(); return; }
    if (a === 'dnd') { settings.doNotDisturb = !settings.doNotDisturb; saveSettings(); toast(settings.doNotDisturb ? 'Não perturbe ligado em todas as salas.' : 'Não perturbe desligado.'); return; }
    if (a === 'invite') openInvite();
    if (a === 'fav') toggleFavorite();
    if (a === 'mute') toggleRoomMute();
    if (a === 'look') openRoomLook();
    if (a === 'members') openMembers();
    if (a === 'transfer') openMembers(true);
    if (a === 'icon') pickServerIcon();
    if (a === 'noicon') wsSend({ t: 'room', name: S.roomName, icon: '' });
    if (a === 'watch') { setWatching(el.dataset.uid, true); if (WEB_VIEWER) setMobilePane('call'); }
    if (a === 'newtext') createChannel('text');
    if (a === 'newvoice') createChannel('voice');
    if (a === 'room') switchServer(el.dataset.code);
    if (a === 'home') goHome('#join-addr');
    if (a === 'copy') {
      if (S.code) return copy(fmtCode(S.code));
      if (!S.isHost) return copy(S.addr.text);
      const n = await native.hostNetwork();
      copy(n.publicV4 && !n.cgnat ? `${n.publicV4}:${n.port}` : `${n.lan[0]}:${n.port}`);
    }
    if (a === 'leave') return leaveRoomAsked();
  });
}
function closeRoomMenu() {
  roomMenuBack?.(); roomMenuBack = null;
  $('#room-menu').classList.add('hidden');
  const btn = $('#room-header'); btn.classList.remove('open'); btn.setAttribute('aria-expanded', 'false');
}
// ---------------- Atualização ----------------
let updateInfo=null,updateDismissedVersion=null;
function hideUpdateBar(){ updateDismissedVersion=updateInfo?.version||null; const bar=$('#update-bar'); if(bar.classList.contains('hidden'))return; bar.classList.add('up-leave'); setTimeout(()=>{if(!bar.classList.contains('up-leave'))return;bar.classList.add('hidden');bar.classList.remove('up-leave');},document.documentElement?.classList?.contains('glass')?260:0); document.body.classList.remove('has-update'); }
function showUpdateState(state){
 if(!native||!state)return;
 if(state.phase==='idle'&&!state.pending){updateInfo=null;hideUpdateBar();return;}
 const info=state.info||state.pending||updateInfo;if(!info)return;updateInfo=info;if(updateDismissedVersion===info.version&&state.phase!=='error')return;
 const bar=$('#update-bar'),glass=!!document.documentElement?.classList?.contains('glass'),wasHidden=bar.classList.contains('hidden');bar.classList.remove('hidden');if(!glass)document.body.classList.add('has-update');
 const labels={downloading:'Baixando em segundo plano: '+(state.percent||0)+'%',verifying:'Conferindo SHA-256…',extracting:'Preparando atualização…',ready:'Pronta para instalar. “Depois” instala ao sair do app ou na próxima abertura.'};
 const busyPhase=['downloading','verifying','extracting'].includes(state.phase),pct=state.phase==='downloading'?(state.percent||0):100;
 bar.classList.toggle('is-error',state.phase==='error');
 bar.innerHTML=(glass?`<div class="up-ico">${icon(state.phase==='error'?'refresh':'download',20)}</div><div class="up-text"><b>Resenha ${esc(info.version)} chegou</b><span>${esc(state.error||labels[state.phase]||'Uma versão nova está disponível.')}</span></div>${busyPhase?`<div class="up-progress" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${state.phase==='downloading'?pct:100}%" class="${state.phase==='downloading'?'':'indeterminate'}"></i></div>`:''}<div class="up-actions">`:`<span>Nova versão ${esc(info.version)} disponível. ${esc(state.error||labels[state.phase]||'')}</span>`)+`<button class="btn small-btn" id="up-notes">Novidades</button>${['downloading','verifying','extracting'].includes(state.phase)?'':`<button class="btn primary small-btn" id="up-go">${info.manual||state.phase==='error'?'Baixar pelo site':state.phase==='ready'?'Reiniciar e atualizar':'Preparar atualização'}</button>`}<button class="btn small-btn" id="up-later">Depois</button>`+(glass?'</div>':'');
 bar.classList.remove('up-leave');if(glass&&wasHidden){bar.classList.remove('up-enter');void bar.offsetWidth;bar.classList.add('up-enter');}
 $('#up-later').onclick=hideUpdateBar;
 $('#up-notes').onclick=()=>openModal(`<header><h2>Novidades da ${esc(info.version)}</h2><button class="icon-btn" data-close>${icon('x')}</button></header><div class="body"><div class="notes" style="max-height:40vh;overflow:auto;white-space:pre-wrap">${esc(info.notes||'Sem notas publicadas.')}</div></div>`);
 const go=$('#up-go');if(go)go.onclick=async()=>{
  if(info.manual||state.phase==='error'){await native.openExternal(info.page);toast('Baixe o ZIP completo, encerre pela bandeja e extraia em uma pasta nova. Seus dados ficam preservados.');return;}
  go.disabled=true;const result=state.phase==='ready'?await native.restartUpdate():await native.installUpdate();
  if(!result.ok){go.disabled=false;if(result.cancelled){hideUpdateBar();return;}if(result.deferred)toast(result.error);else showUpdateState({phase:'error',info,error:result.error});}
 };
}
async function checkUpdates(manual=false){
 if(!native)return;if(manual)updateDismissedVersion=null;
 const r=await native.checkUpdate(manual);if(r?.update){updateInfo=r;showUpdateState({phase:'available',info:r});const status=await native.updateStatus();showUpdateState(status);}
 else if(manual)toast(r?.reason||'Nenhuma atualização disponível.');
}
async function openUpdateSettings(){
 const status=await native.updateStatus();
 const m=openModal(`<header><h2>Atualizações</h2><button class="icon-btn" data-close>${icon('x')}</button></header><div class="body"><p>Resenha v${esc(status.version)}</p><div class="field"><label>Canal de atualizações</label><select id="update-channel"><option value="stable">Estável</option><option value="preview">Previews</option></select></div><p class="muted small">Trocar de canal não instala versões mais antigas. Downloads completos no Windows; no Mac, download pelo site.</p><button class="btn primary" id="update-check">Verificar atualizações agora</button><p class="muted small">Depois instala ao sair pela bandeja ou na próxima abertura. Fechar só a janela pode manter o app aberto.</p></div>`);
 $('#update-channel',m.el).value=status.channel;$('#update-channel',m.el).onchange=async e=>{await native.updateChannel(e.target.value);await checkUpdates(true);};
 $('#update-check',m.el).onclick=async e=>{e.target.disabled=true;await checkUpdates(true);e.target.disabled=false;};
}
if(native?.onUpdateProgress)native.onUpdateProgress(showUpdateState);

// ---------------- Layout: mover painéis, redimensionar, ordem dos quadrados ----------------
const PANE_NAMES = { sidebar: 'Canais', call: 'Call', chat: 'Chat' };
function applyLayout() {
  const main = $('#main');
  // 1.6: fixed order (channels, call, conversation); only the side widths stay adjustable.
  const order = Object.keys(PANE_NAMES);
  settings.layout = order;
  $$('.splitter', main).forEach((s) => s.remove());
  order.forEach((p, i) => {
    const el = $('#' + p);
    main.appendChild(el);
    el.classList.toggle('first-pane', i === 0);
    if (i < order.length - 1) {
      const sp = document.createElement('div'); sp.className = 'splitter'; sp.dataset.left = p; sp.dataset.right = order[i + 1];
      main.appendChild(sp);
    }
  });
  const r = document.documentElement.style;
  r.setProperty('--chat-w', settings.chatWidth + 'px');
  r.setProperty('--side-w', settings.sidebarWidth + 'px');
  if (native && native.setZoom) native.setZoom(settings.fontScale / 100);
  document.body.classList.toggle('compact', !!settings.compact);
  $('#pips').dataset.corner = settings.pipCorner;
  bindSplitters();
  layoutGrid();
}
function bindSplitters() {
  $$('.splitter').forEach((sp) => {
    const adjacent = [sp.dataset.left, sp.dataset.right].find(p => p !== 'call') || 'chat';
    const syncSize = () => {
      sp.setAttribute('aria-valuemin', adjacent === 'chat' ? '300' : '200');
      sp.setAttribute('aria-valuemax', String(adjacent === 'chat' ? Math.max(300, Math.round(innerWidth * .6)) : 420));
      sp.setAttribute('aria-valuenow', String(Math.round(adjacent === 'chat' ? settings.chatWidth : settings.sidebarWidth)));
    };
    syncSize();
    sp.tabIndex = 0; sp.setAttribute('role','separator'); sp.setAttribute('aria-orientation','vertical'); sp.setAttribute('aria-label',adjacent === 'chat' ? 'Largura do painel de conversa' : 'Largura dos canais');
    sp.onkeydown = e => {
      const step = e.shiftKey ? 40 : 16, sign = adjacent === sp.dataset.left ? 1 : -1;
      if (!['ArrowLeft','ArrowRight','Home'].includes(e.key)) return; e.preventDefault();
      const current = adjacent === 'chat' ? settings.chatWidth : settings.sidebarWidth;
      const width = e.key === 'Home' ? (adjacent === 'chat' ? 360 : 264) : current + (e.key === 'ArrowRight' ? step : -step) * sign;
      if (adjacent === 'chat') settings.chatWidth = clamp(width,300,innerWidth*0.6); else settings.sidebarWidth = clamp(width,200,420);
      document.documentElement.style.setProperty('--chat-w',settings.chatWidth+'px');document.documentElement.style.setProperty('--side-w',settings.sidebarWidth+'px');saveSettings();syncSize();layoutGrid();
    };
    sp.onmousedown = (e) => {
      e.preventDefault(); sp.classList.add('drag'); document.body.classList.add('resizing');
      const L = sp.dataset.left, Rr = sp.dataset.right;
      // redimensiona o painel de tamanho fixo (canais/chat) que está encostado nesse divisor
      const target = [L, Rr].find((p) => p !== 'call') || 'chat';
      const startX = e.clientX, startW = target === 'chat' ? settings.chatWidth : settings.sidebarWidth;
      const sign = target === L ? 1 : -1;
      const move = (ev) => {
        const w = startW + (ev.clientX - startX) * sign;
        if (target === 'chat') settings.chatWidth = clamp(w, 300, innerWidth * 0.6);
        else settings.sidebarWidth = clamp(w, 200, 420);
        document.documentElement.style.setProperty('--chat-w', settings.chatWidth + 'px');
        document.documentElement.style.setProperty('--side-w', settings.sidebarWidth + 'px');
        syncSize(); layoutGrid();
      };
      const up = () => { sp.classList.remove('drag'); document.body.classList.remove('resizing'); saveSettings(); removeEventListener('mousemove', move); removeEventListener('mouseup', up); };
      addEventListener('mousemove', move); addEventListener('mouseup', up);
    };
    sp.ondblclick = () => { settings.chatWidth = 360; settings.sidebarWidth = 264; saveSettings(); applyLayout(); };
  });
}
function initLayout() {
  applyLayout();
  // Reordenar canais segurando e arrastando (vale pra todo mundo da sala)
  let dragCh = null;
  for (const box of [$('#text-channels'), $('#voice-channels')]) {
    box.addEventListener('dragstart', (e) => {
      const ch = e.target.closest('[data-ch], [data-vch]'); if (!ch) return;
      dragCh = ch.dataset.ch || ch.dataset.vch; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/resenha-ch', dragCh); ch.classList.add('ch-dragging');
    });
    box.addEventListener('dragend', () => { dragCh = null; $$('.ch-dragging, .ch-over-top, .ch-over-bottom').forEach((x) => x.classList.remove('ch-dragging', 'ch-over-top', 'ch-over-bottom')); });
    box.addEventListener('dragover', (e) => {
      const ch = e.target.closest('[data-ch], [data-vch]'); if (!dragCh || !ch) return;
      const id = ch.dataset.ch || ch.dataset.vch; if (id === dragCh || chanById(id)?.type !== chanById(dragCh)?.type) return;
      e.preventDefault();
      const r = ch.getBoundingClientRect(); const top = e.clientY < r.top + r.height / 2;
      $$('.ch-over-top, .ch-over-bottom').forEach((x) => x !== ch && x.classList.remove('ch-over-top', 'ch-over-bottom'));
      ch.classList.toggle('ch-over-top', top); ch.classList.toggle('ch-over-bottom', !top);
    });
    box.addEventListener('drop', (e) => {
      const ch = e.target.closest('[data-ch], [data-vch]'); if (!dragCh || !ch) return;
      const id = ch.dataset.ch || ch.dataset.vch; if (id === dragCh) return;
      e.preventDefault();
      const top = ch.classList.contains('ch-over-top');
      const ids = S.channels.map((c) => c.id).filter((x) => x !== dragCh);
      ids.splice(ids.indexOf(id) + (top ? 0 : 1), 0, dragCh);
      wsSend({ t: 'ch-order', ids });
    });
  }
  // Reordenar quadrados da call arrastando
  $('#call-stage').addEventListener('dragstart', (e) => {
    const t = e.target.closest('.grid > .tile, .focus-strip > .tile'); if (!t) return;
    e.dataTransfer.setData('text/resenha-tile', t.dataset.key); e.dataTransfer.effectAllowed = 'move'; t.classList.add('tile-dragging');
  });
  $('#call-stage').addEventListener('dragend', () => $$('.tile-dragging, .tile-over').forEach((x) => x.classList.remove('tile-dragging', 'tile-over')));
  $('#call-stage').addEventListener('dragover', (e) => { const t = e.target.closest('.tile'); if (t && e.dataTransfer.types.includes('text/resenha-tile')) { e.preventDefault(); $$('.tile-over').forEach((x) => x !== t && x.classList.remove('tile-over')); t.classList.add('tile-over'); } });
  $('#call-stage').addEventListener('drop', (e) => {
    const key = e.dataTransfer.getData('text/resenha-tile'); const t = e.target.closest('.tile');
    if (!key || !t || t.dataset.key === key) return;
    e.preventDefault();
    const keys = [...t.parentElement.children].map((x) => x.dataset.key);
    const order = keys.filter((k) => k !== key); order.splice(order.indexOf(t.dataset.key) + (keys.indexOf(key) < keys.indexOf(t.dataset.key) ? 1 : 0), 0, key);
    const uid = (k) => k.split(':')[1];
    const known = settings.tileOrder.filter((u) => !order.map(uid).includes(u));
    settings.tileOrder = [...order.map(uid), ...known].slice(0, 60); saveSettings();
    renderCall();
  });
  // Mover a miniatura da tela compartilhada pra qualquer canto
  const pips = $('#pips');
  pips.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || e.target.closest('.tile-tools')) return;
    const t = e.target.closest('.tile'); if (!t) return;
    const sx = e.clientX, sy = e.clientY, r0 = pips.getBoundingClientRect(), box = $('#call').getBoundingClientRect();
    let moved = false;
    const move = (ev) => {
      const dx = ev.clientX - sx, dy = ev.clientY - sy;
      if (!moved && Math.hypot(dx, dy) < 6) return;
      moved = true; pips.classList.add('moving');
      pips.style.left = clamp(r0.left - box.left + dx, 0, box.width - r0.width) + 'px';
      pips.style.top = clamp(r0.top - box.top + dy, 0, box.height - r0.height) + 'px';
      pips.style.right = pips.style.bottom = 'auto';
    };
    const up = (ev) => {
      removeEventListener('mousemove', move); removeEventListener('mouseup', up);
      if (!moved) return;
      pips.classList.remove('moving');
      const cx = ev.clientX - box.left, cy = ev.clientY - box.top;
      settings.pipCorner = (cy < box.height / 2 ? 't' : 'b') + (cx < box.width / 2 ? 'l' : 'r');
      pips.removeAttribute('style'); pips.dataset.corner = settings.pipCorner; saveSettings();
      pips.addEventListener('click', (ce) => ce.stopPropagation(), { capture: true, once: true });
    };
    addEventListener('mousemove', move); addEventListener('mouseup', up);
  });
}
function sortByTileOrder(list) {
  const pos = (u) => { const i = settings.tileOrder.indexOf(u.id); return i < 0 ? 1e6 + (u.joinedAt || 0) : i; };
  return [...list].sort((a, b) => pos(a) - pos(b));
}
function resetLayout() {
  Object.assign(settings, { layout: ['sidebar', 'call', 'chat'], chatWidth: 360, sidebarWidth: 264, tileOrder: [], pipCorner: 'br' });
  saveSettings(); applyLayout(); renderCall();
}

// ---------------- Ligações de UI ----------------
function bind() {
  // Own window buttons on Windows/Linux (macOS keeps its native ones).
  document.querySelectorAll('#win-controls [data-win]').forEach(b => b.onclick = () => window.resenhaNative?.windowControl?.(b.dataset.win));
  window.resenhaNative?.onWindowMaximized?.(max => {
    document.documentElement.classList.toggle('win-max', max);
    const b = $('#win-controls [data-win="maximize"]'); if (b) b.title = b.ariaLabel = max ? 'Restaurar' : 'Maximizar';
  });
  addEventListener('blur', () => document.documentElement.classList.add('win-blur'));
  addEventListener('focus', () => document.documentElement.classList.remove('win-blur'));
  $('#btn-invite .nsb-ic').innerHTML = icon('userPlus', 16);
  $('#side-home').innerHTML = icon('home', 17);
  $('#room-header .nsb-chev').innerHTML = icon('chevronDown', 14);
  $('#btn-attach').innerHTML = icon('plus', 22);
  $('#btn-send').innerHTML = icon('send', 18);
  $('#btn-send').onclick = () => sendMessage();
  $('#btn-code').onclick = (e) => { e.stopPropagation(); if (S.code) copy(fmtCode(S.code)); };
  $('#btn-chat-search').innerHTML = icon('search', 18);
  $('#btn-chat-search').onclick = openChatSearch;
  $('#btn-chat-toggle').innerHTML = icon('chat', 18);
  $('#btn-chat-toggle').onclick = () => { if ($('#main').dataset.rightOpen === 'true') roomUI?.close(); else roomUI?.open('chat'); };
  $('#btn-settings').innerHTML = icon('settings', 17);
  $$('.cat-add').forEach((b) => { b.innerHTML = icon('plusSmall', 16); b.onclick = () => createChannel(b.dataset.add); });
  $$('.ico-hash').forEach((e) => (e.outerHTML = icon('hash', 20)));
  $$('.ico-vol').forEach((e) => (e.outerHTML = icon('volume', 20)));
  $('#btn-invite').onclick = (e) => { e.stopPropagation(); openInvite(); };
  $('#room-header').onclick = roomMenu;
  // Cada ação mora num lugar só (HIG): microfone, áudio, tela, DJ e sair ficam no dock da call.
  $('#cc-mute').onclick = () => setMuted(!(V.muted || V.deafened));
  $('#cc-deafen').onclick = () => setDeafened(!V.deafened);
  $('#cc-mute').oncontextmenu = (e) => deviceMenu(e, 'audioinput');
  $('#cc-deafen').oncontextmenu = (e) => deviceMenu(e, 'audiooutput');
  $('#btn-settings').onclick = () => openSettings();
  $('#up-user').onclick = () => openSettings('perfil');
  $('#up-user').onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openSettings('perfil'); } };
  $('#cc-leave').onclick = () => leaveVoice();
  $('#cc-share').onclick = toggleShare;
  $('#cc-voice-help').innerHTML = icon('info', 22);
  $('#cc-voice-help').onclick = openVoiceHelp;
  $('#btn-dj').onclick = openDJPanel;
  $('#side-home').onclick = () => goHome();
  // Canais
  $('#text-channels').onclick = (e) => {
    const ed = e.target.closest('[data-edit]'); if (ed) { e.stopPropagation(); return channelMenu(e, ed.dataset.edit); }
    const ch = e.target.closest('[data-ch]'); if (ch) selectTextChannel(ch.dataset.ch);
  };
  $('#voice-channels').onclick = (e) => {
    const watch = e.target.closest('[data-live-watch]'); if (watch) return watchChannelLive(watch.dataset.liveWatch);
    const ed = e.target.closest('[data-edit]'); if (ed) { e.stopPropagation(); return channelMenu(e, ed.dataset.edit); }
    const u = e.target.closest('[data-uid]'); if (u) { if (u.dataset.uid === DJ_ID) return openDJPanel(); return userMenu(e, u.dataset.uid); }
    const ch = e.target.closest('[data-vch]'); if (ch) joinVoice(ch.dataset.vch);
  };
  const chCtx = (e) => {
    const u = e.target.closest('[data-uid]'); if (u) return userMenu(e, u.dataset.uid);
    const ch = e.target.closest('[data-ch], [data-vch]'); if (ch) channelMenu(e, ch.dataset.ch || ch.dataset.vch);
  };
  $('#text-channels').oncontextmenu = chCtx; $('#voice-channels').oncontextmenu = chCtx;
  $('#online-users').oncontextmenu = (e) => { const el = e.target.closest('[data-uid]'); if (el) userMenu(e, el.dataset.uid); };
  $('#online-users').onclick = (e) => { const el = e.target.closest('[data-uid]'); if (el) userMenu(e, el.dataset.uid); };
  initLayout();
}
// 2.5: vigiar troca de microfone só a partir da 1ª entrada na voz. Registrado na abertura, o Chromium deixava
// o serviço de captura de vídeo (~84 MB) aberto o tempo todo, mesmo sem call.
let watchingDevices = false;
function watchDevices() {
  if (watchingDevices) return;
  watchingDevices = true;
  navigator.mediaDevices?.addEventListener?.('devicechange', () => { if (V.joined && settings.inputDevice === 'default') openMic().catch(() => {}); });
}

window.__resenha = { icon, openModal, toggleLiveFullscreen, showUpdateState, openWhatsNew, openSettings, WEB_VOICE, ensureAudio, openMic, volumeGain, saveSettings, userMenu, toast, connect, parseAddr, setWatching, openDM, toggleFriend, getPeer, onSignal, renderCall, failover, successionOrder, applyLayout, resetLayout, joinByCode, S, V, settings, joinVoice, leaveVoice, setMuted, setDeafened, sendMessage, hostRoom, joinRoom, toggleShare, startShareWithStream, applyUserVolume, applyVoiceFx, applyNoiseMode, selectTextChannel, openDJPanel, summonDJ, startEdit, msgAction, deviceMenu, wsSend, openSettings, openLiveAudioTest, runLiveAudioTest };
// 2.6: seis temas. Quem usava um tema antigo vai para o mais parecido; no Resenha, a paleta também vem dele.
{ const now = window.savedTheme(settings.theme, settings.themeColor);
  if (now.theme !== settings.theme || now.color !== settings.themeColor) { settings.theme = now.theme; settings.themeColor = now.color; saveSettings(); } }
applyTheme(settings.theme,settings.themeColor);
skinReady = true; syncSkin();
// Janela translúcida: o vidro do sistema aparece atrás do fundo do tema (Windows 11 22H2+).
async function applyWindowMaterial() {
  if (!native?.setWindowMaterial) return;
  try { const r = await native.setWindowMaterial(settings.translucent !== false); document.documentElement.classList.toggle('acrylic', !!r?.on); } catch {}
}
applyWindowMaterial();
// "O que há de novo": aparece uma vez, na primeira abertura de uma versão com novidades, só para quem já usava o app.
const WHATS_NEW = {
  '2.2.0': {
    hero: 'spotify',
    items: [
      ['music', 'Spotify dentro do Resenha', 'Conecte uma vez e toque com a sua conta Premium, sem abrir o app do Spotify. Busca, suas playlists, fila que dá pra arrastar e a música segue sozinha quando a fila acaba. (Windows)'],
      ['userPlus', 'Ouvir junto', 'Chame quem está na sala pra ouvir a mesma música, cada um na própria conta. Sair não tira ninguém da call.'],
      ['image', 'Temas com personalidade', 'Líquido (preto e translúcido), Holofoil (cristal com reflexo de arco-íris), Vision e Vision · noite com física, Cosmos, Neon, Brasa, Bento e Cinema: cada um com material, movimento e arranjo próprios.'],
      ['screen', 'A call se arruma sozinha', 'No Bento e no Cinema, quem está falando ganha o destaque.'],
      ['sparkles', 'Detalhes redesenhados', 'Interruptores em gota, abas com um traço só, campos sem brilho neon e volumes em pílula, com rodinha do mouse.'],
      ['music', 'Ícone do Spotify em cada tema', 'A aba de música troca o desenho do ícone conforme o tema: cromado, iridescente, pintado, globo de discoteca.'],
    ],
  },
  '2.1.6': {
    items: [
      ['screen', 'Janela arredondada', 'No Windows, os cantos da janela acompanham os painéis. Maximizada, fica reta.'],
      ['hash', 'Menu da sala e chat mais limpos', 'Menu sem misturar com os canais, seletor e campo de mensagem com um contorno só.'],
      ['edit', 'Efeito do nome no chat', 'Quando alguém troca o efeito, o chat atualiza na hora.'],
      ['image', 'Ícone da sala', 'O ícone da sala aparece ao lado do nome dela.'],
    ],
  },
  '2.1.5': {
    items: [
      ['sparkles', 'Identidade nova', 'Grafite fosco, vidro esfumaçado e um laranja só nos detalhes.'],
      ['image', 'Temas caprichados', 'Âmbar, Noturno, Ametista, Fúcsia, Horizonte e Titânio: cada um com fundo, movimento e cores próprios.'],
      ['screen', 'Janela de vidro', 'No Windows 11 com transparência ligada, o papel de parede aparece desfocado atrás do Resenha.'],
      ['hash', 'Menu da sala e chat novos', 'Menu para todos (silenciar, quem está ao vivo) e chat em bolhas.'],
      ['edit', 'Nome com efeito', 'Escolha um efeito discreto em Configurações > Perfil.'],
      ['download', 'Atualização mais leve', 'A atualização não deixa mais arquivos para trás.'],
    ],
  },
};
const WN_STYLE = '3'; // 1 Cromado · 2 Bolha Aqua · 3 Adesivo holográfico
function openWhatsNew(version) {
  const info = WHATS_NEW[version]; if (!info) return;
  const pipoca = 'icon.png';
  // Destaque da 2.2: Resenha + Spotify. Marca do Spotify nas cores oficiais e aviso de que não há afiliação.
  const hero = info.hero === 'spotify' ? `<section class="wn-hero" aria-label="Resenha × Spotify">
      <div class="wn-sparks" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
      <span class="wn-kicker" aria-hidden="true">Resenha × Spotify</span>
      <div class="wn-duo"><span class="wn-logo wn-resenha">${pipoca ? `<img src="${esc(pipoca)}" alt="Resenha">` : 'R'}</span><span class="wn-plus" aria-hidden="true">×</span>
        <span class="wn-logo wn-spotify"><svg viewBox="0 0 24 24" width="46" height="46" aria-label="Spotify"><circle cx="12" cy="12" r="11" fill="#1ed760"/><g fill="none" stroke="#000" stroke-linecap="round" stroke-width="1.8"><path d="M6.4 9.3c3.6-1.1 7.9-.85 11.3 1.2"/><path d="M7 12.4c3-.88 6.6-.64 9.4 1.05"/><path d="M7.6 15.3c2.4-.65 5-.45 7.1.83"/></g></svg></span></div>
      <h3>Agora tem Spotify no Resenha</h3><p>Sua música, na sua call: com a sua conta, sem abrir outro app.</p>
      <div class="wn-chips"><span>${icon('music', 14)}Sua conta Premium</span><span>${icon('music', 14)}Suas playlists</span><span>${icon('userPlus', 14)}Ouvir junto</span></div>
      </section>` : '';
  const m = openModal(`<header><div><span class="wn-tag">Novidades</span><h2>O que há de novo na ${esc(version)}</h2><p>Dá uma olhada e experimenta um tema novo.</p></div><button class="icon-btn" data-close>${icon('x')}</button></header>
    <div class="body whats-new">${hero}
      <ul class="wn-list">${info.items.map(([ic, t, d]) => `<li><span class="wn-ic">${icon(ic, 18)}</span><div><b>${esc(t)}</b><span>${esc(d)}</span></div></li>`).join('')}</ul>
      <div class="section-title">Experimente os temas</div>
      <div class="theme-grid wn-themes">${VISIBLE_THEMES.map((k) => themeCardHTML(k)).join('')}</div>
    </div>
    <footer><button class="btn" id="wn-more">Mais opções de aparência</button><span class="grow"></span>${info.hero === 'spotify' && native?.spotify ? '<button class="btn wn-spotify-btn" id="wn-spotify">Ir para a música</button>' : ''}<button class="btn primary" data-close>Bora!</button></footer>${info.hero === 'spotify' ? '<p class="wn-legal">O Resenha não é afiliado, patrocinado ou endossado pelo Spotify. Spotify é marca registrada da Spotify AB.</p>' : ''}`,
    { wide: true, cls: 'whats-new-modal wn-y2k', onClose: info.hero === 'spotify' && native?.spotify ? showMusicIntro : undefined });
  $('.whats-new-modal', m.el)?.setAttribute('data-wn', WN_STYLE); // estilo Y2K do destaque (glass.css)
  $('#wn-spotify', m.el)?.addEventListener('click', () => { music?.setEnabled(true); m.close(); });
  bindAppearance(m.el);
  $('#wn-more', m.el).onclick = () => { m.close(); openSettings('aparencia'); };
}
// Mostra a aba de música agora, se já estiver numa sala; senão, na próxima vez que entrar numa.
function showMusicIntro() { if (S.myId && $('#main') && !$('#main').classList.contains('hidden')) { LS.set('musicIntro', false); roomUI?.open('music'); } }
async function maybeWhatsNew() {
  if (!native?.version) return;
  let v = ''; try { v = await native.version(); } catch { return; }
  const seen = LS.get('whatsNewSeen', null); LS.set('whatsNewSeen', v);
  if (seen === v) return;
  // 2.2: na primeira abertura o Spotify já vem ligado e a aba de música aparece (quando o app suporta).
  const spotifyIntro = native?.spotify && /^2\.2\./.test(v) && !/^2\.2\./.test(seen || '');
  // 2.2.x: quem chega de antes da 2.2 vê as novidades da 2.2 (correções 2.2.1+ não têm tela própria)
  const wn = WHATS_NEW[v] ? v : (/^2\.2\./.test(v) && !/^2\.2\./.test(seen || '') ? '2.2.0' : null);
  if (spotifyIntro) { LS.set('musicIntro', true); setTimeout(() => { music.setEnabled(true); if (!wn || (!seen && !me.name)) showMusicIntro(); }, 600); }
  if (!wn) return;
  if (!seen && !me.name) return; // instalação nova: começa sem pop-up
  setTimeout(() => openWhatsNew(wn), 900);
}
maybeWhatsNew();
native?.onCaptureFailure?.((message) => { stopShare(); toast(message, 'err', 10000); });
// Só a aparência desacelera ao perder o foco. Voz e live não dependem deste estado.
const gameMode = { active: false };
function applyGameMode(active) {
  if (gameMode.active === active) return;
  gameMode.active = active;
  document.documentElement.classList.toggle('game-mode', active);
  const status = $('#st-game-status'); if (status) status.hidden = !active;
  syncBgPaused(); syncSkinSoon(); perfSyncCollection();
}
let bgBlurTimer = null;
function syncBgPaused() {
  const classes = document.documentElement.classList;
  const wasPaused = classes.contains('bg-paused');
  const paused = gameMode.active || !V.windowVisible || document.hidden || (!!V.windowIdle && !settings.keepAnimatingInBackground);
  classes.toggle('bg-paused', paused);
  window.resenhaAmbient?.setPaused(paused);
  if (wasPaused && !paused) refreshSpeaking();
}
function setBackgroundFocus(focused) {
  clearTimeout(bgBlurTimer);
  bgBlurTimer = null;
  if (focused) { V.windowIdle = false; syncBgPaused(); }
  else if (!V.windowIdle) bgBlurTimer = setTimeout(() => { bgBlurTimer = null; V.windowIdle = true; syncBgPaused(); }, 5000);
}
window.addEventListener('blur', () => setBackgroundFocus(false));
window.addEventListener('focus', () => setBackgroundFocus(true));
setBackgroundFocus(document.hasFocus());
for (const event of ['focus', 'blur']) addEventListener(event, syncVoiceQuality);
native?.onWindowVisible?.((visible) => { V.windowVisible = visible; if (visible) markVisibleChatRead(); syncVoiceQuality(); if (!visible && V.focus === 'screen:' + S.myId) V.focus = null; syncBgPaused(); syncWatchingVisibility(); renderCall(); });
document.addEventListener('visibilitychange', () => { if (!native) { V.windowVisible = !document.hidden; renderCall(); } syncBgPaused(); syncWatchingVisibility(); syncVoiceQuality(); });
// Modo compatibilidade (sem GPU): animações reduzidas, como em "Reduzir animações".
native?.captureInfo?.().then((info) => { if (info?.compatibility) document.documentElement.classList.add('reduce-motion'); }).catch(() => {});
bind();
roomUI = createRoomUI({icon,openDM,contacts:dmContacts,avatar:avatarHTML,time:fmtTime,responsive:!WEB_VIEWER,onPanel:(view)=>{if(view==='chat')markVisibleChatRead();},onClose:()=>$('#main').removeAttribute('data-shared-chat'),onDMVisible:()=>{if(dmPeer){dmUnread.delete(dmPeer);renderFriends();}},onResize:layoutGrid,liveVolume:u=>settings.streamVolumes[u.name]??100,setLiveVolume:(u,value)=>{settings.streamVolumes[u.name]=value;applyUserVolume(u.id);saveSettings();}});
// Volumes em pílula (item 8): mantém --p (preenchimento) em dia e deixa a rodinha do mouse ajustar.
const PILL = '#call .live-volume input[type=range], #ctx-menu .ctx-row input[type=range], .dj-vol input[type=range]';
const pillFill = (el) => el.style.setProperty('--p', ((el.value - el.min) / ((el.max - el.min) || 1) * 100) + '%');
document.addEventListener('input', (e) => { if (e.target.matches?.(PILL)) pillFill(e.target); }, true);
// Só olha onde esses controles nascem (menu do usuário e janelas soltas), não a tela inteira: o vigia anterior travava a animação.
const pillInit = () => document.querySelectorAll(PILL).forEach((el) => { if (!el.dataset.pill) { el.dataset.pill = '1'; pillFill(el); } });
const pillWatch = new MutationObserver(pillInit); pillWatch.observe(document.body, { childList: true }); if ($('#ctx-menu')) pillWatch.observe($('#ctx-menu'), { childList: true, subtree: true });
document.addEventListener('pointerover', (e) => { if (e.target.matches?.(PILL) && !e.target.dataset.pill) pillInit(); }, true);
document.addEventListener('wheel', (e) => {
  const el = e.target.closest?.('.live-volume, #ctx-menu .ctx-row, .dj-vol')?.querySelector('input[type=range]'); if (!el) return;
  e.preventDefault(); const step = (el.max - el.min) / 20; el.value = Math.max(+el.min, Math.min(+el.max, +el.value - Math.sign(e.deltaY) * step));
  el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
}, { passive: false });
const music = createMusic({ settings, saveSettings, icon, toast, roomUI, native, esc,
  room: { users: () => [...S.users.values()].filter((u) => u.id !== DJ_ID), me: () => S.myId, now: serverNow, send: (to, data) => sig(to, { listen: data }) } }); window.__resenha.music = music;
overlayClient = createOverlayClient({ native, settings, saveSettings, S, V, DJ_ID, isSpeaking, setMuted, setDeafened, applyUserVolume, renderAll, music, initials, openModal, openSettings, icon, esc, $, $$, toast, applyGameMode }); // ilha por cima do jogo (opcional)
// Wide windows show the conversation next to the call; narrower ones open it on demand.
if (innerWidth >= 1180) roomUI.open('chat');
initHome();
overlayClient.start();
function setMobilePane(pane) {
  $('#main').dataset.mobilePane = pane;
  if (pane === 'chat') roomUI?.open('chat');
  for (const b of $$('[data-mobile-pane]', $('#web-nav'))) {
    const active = b.dataset.mobilePane === pane;
    b.classList.toggle('active', active);
    if (active) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
}
if (!WEB_VIEWER) {
  $('#main').dataset.mobilePane = 'call';
  for (const b of $$('[data-mobile-pane]', $('#web-nav'))) b.onclick = () => { setMobilePane(b.dataset.mobilePane); layoutGrid(); };
}
if (WEB_VIEWER) {
  document.body.classList.add('web-viewer');
  document.documentElement.classList.add('web-shell');
  $('#btn-host').closest('.card').classList.add('hidden');
  $('#btn-create-toggle').hidden = true;
  $('#cc-share').classList.add('hidden');
  $('#cc-mute').disabled = !WEB_VOICE;
  $('#cc-leave').setAttribute('aria-label', 'Sair da call');
  setMobilePane('call');
  $('[data-mobile-pane=call]', $('#web-nav')).textContent = 'Call';
  for (const b of $$('[data-mobile-pane]', $('#web-nav'))) b.onclick = () => setMobilePane(b.dataset.mobilePane);
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-edit]')) return;
    if (e.target.closest('#text-channels [data-ch]')) setMobilePane('chat');
    if (e.target.closest('#voice-channels [data-vch]')) setMobilePane('call');
  });
  const pwa = globalThis.RESENHA_PWA;
  const field = $('#join-addr');
  const button = $('#btn-join');
  if (pwa) {
    field.labels[0].textContent = 'Código ou link da sala';
    field.autocapitalize = 'characters';
    field.setAttribute('enterkeyhint', 'go');
    $('#join-hint').textContent = 'A sala precisa estar aberta no PC de alguém da galera.';
    $('.home-brand p').textContent = 'Entre para conversar, falar e assistir à live da galera.';
  } else {
    field.value = location.host;
    field.closest('.field').hidden = true;
    $('#join-hint').textContent = 'Você está no endereço da sala. Escolha seu nome e entre.';
    button.onclick = () => joinRoom(location.host, $('#join-pass').value);
    $('.home-brand p').textContent = 'Acompanhe a resenha da galera.';
  }
  import('./mobile.js').then(m => {
    mobileUI = m.initMobile(window.__resenha);
    if (!pwa) return;
    if (!field.value) field.value = m.inviteCode(location.href) || LS.get('pwaLastCode', '');
    const enter = () => {
      const code = m.inviteCode(field.value);
      if (code) { field.value = code; joinByCode(code, $('#join-pass').value); }
      else $('#home-error').textContent = 'Cole o link do convite ou um código como K7P4-QX9M.';
    };
    if (window.ResenhaEntry) window.ResenhaEntry.ready(enter);
    else { button.onclick = enter; button.disabled = false; }
  }).catch(error => {
    console.warn('Não deu para carregar o cliente móvel', error);
    if (pwa) window.ResenhaEntry?.fail();
  });
}
registerShortcuts();
document.addEventListener('fullscreenchange', () => { renderCall(); document.fullscreenElement?.revealControls?.(); });
setTimeout(checkUpdates, 2500);
setInterval(checkUpdates, 30 * 60 * 1000);
window.addEventListener('beforeunload', () => { try { if (perf.startedAt) perfStop(); } catch {} try { if (S.ws) S.ws.close(); } catch {} });

// Acknowledge only after the client has initialized and remained alive for five seconds.
if(native?.updateReady)setTimeout(()=>native.updateReady(),5000);

