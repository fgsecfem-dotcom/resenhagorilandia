// Câmera na call. O vídeo só vai para quem pede: cada pessoa pede a câmera das outras quando vê o aviso no estado
// da sala (cameraStreamId) e suspende o pedido com a janela escondida. Versões antigas nunca pedem, então nunca recebem.
const FULL = { scale: 1, maxBitrate: 1200000 }, LIGHT = { scale: 2, maxBitrate: 450000 };

export function cameraHint(error) {
  if (['NotAllowedError', 'PermissionDeniedError', 'SecurityError'].includes(error?.name)) return 'Sua câmera está bloqueada: libere o acesso nas permissões deste aparelho e tente de novo.';
  if (['NotFoundError', 'OverconstrainedError', 'DevicesNotFoundError'].includes(error?.name)) return 'Não encontrei nenhuma câmera neste aparelho.';
  return 'Não consegui abrir a câmera: feche outro app que possa estar usando ela e tente de novo.';
}

// Quadros 16:9 do maior tamanho que couber; `d` é o avatar de quem está sem câmera.
export function cameraGrid(n, w, h, gap = 8) {
  if (!n || !w || !h) return null;
  let best = null;
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const width = Math.floor(Math.min((w - gap * (cols - 1)) / cols, (h - gap * (rows - 1)) / rows * 16 / 9));
    if (width > 0 && (!best || width > best.width)) best = { cols, width, height: Math.floor(width * 9 / 16) };
  }
  return best && { ...best, d: Math.max(24, Math.min(152, best.height - 56)) };
}

export function createCamera({ V, S, settings, sig, send, render, toast, tuneSender, preferH264, askSystem, media = globalThis.navigator?.mediaDevices, isHidden = () => document.hidden }) {
  let opening = null, light = false;
  const isWatching = () => V.windowVisible && !isHidden();
  const sending = () => [...V.peers.values()].filter((p) => p.cameraSender);

  // 720p para até duas pessoas; com mais gente ou com a live ligada cai para 360p, para não pesar no computador.
  function encoding(p) {
    const q = light ? LIGHT : FULL;
    return { active: !!p.wantsCamera, maxBitrate: q.maxBitrate, maxFramerate: 24, scaleResolutionDownBy: q.scale, degradationPreference: 'balanced' };
  }
  function tuneAll() { for (const p of sending()) tuneSender(p.cameraSender, encoding(p)); }
  function updateQuality() {
    const next = !!V.screen || sending().filter((p) => p.wantsCamera).length > 2;
    if (next !== light) { light = next; tuneAll(); }
  }

  async function open() {
    const video = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24, max: 30 } };
    if (settings.cameraDevice && settings.cameraDevice !== 'default') video.deviceId = { exact: settings.cameraDevice };
    else video.facingMode = 'user';
    try { return await media.getUserMedia({ video }); }
    catch (e) {
      if (!video.deviceId || !['NotFoundError', 'OverconstrainedError'].includes(e.name)) throw e;
      delete video.deviceId;
      const stream = await media.getUserMedia({ video });
      toast('Câmera escolhida não encontrada, usando a padrão.');
      return stream;
    }
  }
  async function start() {
    if (!V.joined || V.camera || opening) return;
    if (!(S.features || []).includes('camera')) return toast('A câmera ainda não funciona nesta sala: quem abriu está numa versão antiga do Resenha.', 'err', 6000);
    const turn = opening = {};
    let stream;
    try {
      if (askSystem && await askSystem() === false) throw Object.assign(new Error('bloqueada'), { name: 'NotAllowedError' });
      if (opening !== turn) return;
      stream = await open();
    } catch (e) {
      if (opening === turn) { opening = null; toast(cameraHint(e), 'err', 6500); }
      return;
    }
    // Saiu da call ou desistiu enquanto a câmera abria: não deixa a luz acesa.
    if (opening !== turn) { stream.getTracks().forEach((t) => t.stop()); return; }
    opening = null; V.camera = stream;
    stream.getVideoTracks()[0].onended = () => { if (V.camera === stream) { stop(); toast('A câmera foi desconectada.', 'err'); } };
    announce(); render();
  }
  function stop(silent) {
    opening = null;
    if (!V.camera) return;
    V.camera.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    V.camera = null;
    for (const p of sending()) { try { p.pc.removeTrack(p.cameraSender); } catch {} p.cameraSender = null; p.wantsCamera = false; }
    if (!silent) { announce(); render(); }
  }
  function announce() { send({ t: 'state', cameraStreamId: V.camera ? V.camera.id : null }); }

  // Pede (ou suspende) a câmera de quem está na call. Pode rodar quantas vezes for preciso: só avisa quando muda.
  function sync() {
    if (!V.joined) return;
    updateQuality();
    for (const [uid, p] of V.peers) {
      const id = S.users.get(uid)?.cameraStreamId || null, want = isWatching() ? id : null;
      if ((p.cameraAsked || null) === want) continue;
      // Pedir durante a primeira negociação cruza as ofertas e trava a ligação inteira, voz junto: espera conectar.
      if (p.pc.connectionState !== 'connected') continue;
      if (id) sig(uid, { camera: !!want, streamId: id });
      p.cameraAsked = want;
    }
  }
  function onSignal(p, data) {
    if (typeof data.camera !== 'boolean') return false;
    if (!V.camera || data.streamId !== V.camera.id) return true; // pedido de uma câmera que já foi desligada
    p.wantsCamera = data.camera;
    if (p.wantsCamera && !p.cameraSender) {
      p.cameraSender = p.pc.addTrack(V.camera.getVideoTracks()[0], V.camera);
      preferH264(p.pc, p.cameraSender);
    }
    if (p.cameraSender) tuneSender(p.cameraSender, encoding(p));
    updateQuality();
    return true;
  }
  // O que dá para mostrar agora. A câmera dos outros só aparece quando o primeiro quadro chega, para não piscar preto.
  function streamOf(u) {
    if (u.id === S.myId) return V.camera || null;
    if (!u.cameraStreamId || u.voiceChannel !== V.channel || !isWatching()) return null;
    const stream = V.peers.get(u.id)?.streams.get(u.cameraStreamId);
    return stream?.getVideoTracks().some((t) => !t.muted && t.readyState === 'live') ? stream : null;
  }
  return { start, stop, toggle: () => V.camera || opening ? stop() : start(), restart: () => { if (V.camera) { stop(); return start(); } }, sync, onSignal, encoding, streamOf };
}
