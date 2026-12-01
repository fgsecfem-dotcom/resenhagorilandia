// Quantidades do WebRTC vêm em segundos; a interface e os limites usam ms.
export function readVoiceStats(report, previous, voiceMid) {
  const rows = [...report.values()];
  const transport = rows.find(r => r.type === 'transport' && r.selectedCandidatePairId);
  const pair = transport ? report.get(transport.selectedCandidatePairId)
    : rows.find(r => r.type === 'candidate-pair' && r.state === 'succeeded' && r.nominated);
  const local = report.get(pair?.localCandidateId)?.candidateType;
  const remote = report.get(pair?.remoteCandidateId)?.candidateType;
  const media = rows.find(r => r.type === 'inbound-rtp' && (r.kind || r.mediaType) === 'audio' && (voiceMid == null || r.mid === voiceMid));
  const received = media?.packetsReceived - previous?.received;
  const lost = media?.packetsLost - previous?.lost;
  const ms = value => Number.isFinite(value) && value >= 0 ? value * 1000 : null;
  return {
    route: local === 'relay' || remote === 'relay' ? 'relay' : local && remote ? 'direct' : null,
    rtt: ms(pair?.currentRoundTripTime), jitter: ms(media?.jitter),
    loss: previous?.mediaId === media?.id && received >= 0 && lost >= 0 && received + lost >= 20 ? lost / (received + lost) : null,
    mediaId: media?.id, received: media?.packetsReceived, lost: media?.packetsLost,
  };
}

export function classifyVoice(connection, stats) {
  const down = ['disconnected', 'failed', 'closed'].includes(connection);
  if (!down && (connection !== 'connected' || !stats)) return null;
  const ms = down || !Number.isFinite(stats.rtt) ? null : Math.round(stats.rtt);
  const state = down || stats.rtt >= 250 || stats.jitter >= 40 || stats.loss >= .08 ? 'bad' : stats.route;
  if (!state) return null;
  const label = { direct: 'Conexão direta', relay: 'Pelo repasse', bad: 'Conexão ruim' }[state];
  return { state, ms, label: label + (ms == null ? '' : ` · ${ms} ms`) };
}

export function patchVoiceQuality(el, quality) {
  el.hidden = !quality;
  if (!quality) return;
  el.dataset.state = quality.state;
  el.title = quality.label;
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', quality.label);
  el.textContent = quality.ms == null ? { direct: 'Direta', relay: 'Repasse', bad: 'Ruim' }[quality.state] : `${quality.ms} ms`;
}

export function micCaptureIssue(error) {
  if (['NotAllowedError', 'PermissionDeniedError', 'SecurityError'].includes(error?.name)) return 'blocked';
  if (['NotFoundError', 'OverconstrainedError', 'DevicesNotFoundError'].includes(error?.name)) return 'missing';
  return 'unavailable';
}

export function micTrackIssue(track) {
  if (!track || track.readyState === 'ended') return 'missing';
  if (track.muted) return 'muted';
  return track.enabled ? null : 'silent';
}

export function micLevelIssue(peakDb) {
  return peakDb <= -110 ? 'silent' : peakDb <= -65 ? 'low' : null;
}

export function micHint(issue) {
  return {
    blocked: 'Seu microfone está bloqueado: libere o acesso nas permissões deste aparelho e tente de novo.',
    missing: 'O microfone selecionado não está disponível: escolha outro microfone.',
    muted: 'O microfone está sem áudio: confira o botão de mudo do aparelho.',
    silent: 'O dispositivo não está mandando som do microfone: confira o botão de mudo ou escolha outro dispositivo.',
    low: 'Quase não entrou som: fale mais perto do microfone.',
    unavailable: 'Não consegui abrir o microfone: feche outro app que possa estar usando o dispositivo ou escolha outro.',
  }[issue];
}

export function diagnoseVoice({ appMuted, ptt, mic, gain, peers = [] }) {
  if (appMuted) return { text: 'Seu microfone está mudo no Resenha: ligue-o no botão da call.' };
  if (ptt) return { text: 'Seu microfone só liga enquanto você segura a tecla de falar.' };
  if (micHint(mic)) return { text: micHint(mic) };
  if (gain === 0) return { text: 'O volume do microfone está no zero: aumente em Configurações › Voz.' };
  const down = peers.find(p => ['disconnected', 'failed', 'closed'].includes(p.connection));
  if (down) return {
    text: `A conexão com ${down.name} caiu: tente sair e entrar na call.`,
    ...(down.connection !== 'closed' && { retryPeer: down.id }),
  };
  const pending = peers.find(p => p.connection !== 'connected');
  if (pending) return { text: `A conexão com ${pending.name} ainda está abrindo: espere alguns segundos e teste novamente.` };
  const poor = peers.find(p => classifyVoice(p.connection, p.stats)?.state === 'bad');
  if (poor) return { text: `A conexão com ${poor.name} está ruim: pause downloads ou tente outra rede.` };
  if (peers.length === 1 && peers[0].deafened) return { text: `${peers[0].name} está com o áudio desligado: peça para ligar o som da call.` };
  if (peers.length === 1 && peers[0].muted) return { text: `${peers[0].name} está com o microfone desligado: peça para ligar o microfone.` };
  const relay = peers.find(p => p.stats?.route === 'relay');
  if (relay) return { text: `O áudio com ${relay.name} está passando pelo repasse: peça para confirmar se te ouve.` };
  return { text: peers.length ? 'Seu microfone e a conexão parecem funcionar: peça para a outra pessoa conferir o volume da call.' : 'Seu microfone funciona: espere outra pessoa entrar na call para testar a conexão.' };
}
