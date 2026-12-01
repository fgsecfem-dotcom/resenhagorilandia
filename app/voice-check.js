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
