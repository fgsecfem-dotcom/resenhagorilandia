const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const voice = import('data:text/javascript;base64,' + readFileSync(require.resolve('../app/voice-check.js')).toString('base64'));

const report = ({ relay = false, rtt = .023, received = 300, lost = 10, jitter = .01 } = {}) => new Map([
  ['transport', { type: 'transport', selectedCandidatePairId: 'selected' }],
  ['other', { type: 'candidate-pair', state: 'succeeded', nominated: true, currentRoundTripTime: .4 }],
  ['selected', { type: 'candidate-pair', state: 'succeeded', currentRoundTripTime: rtt, localCandidateId: 'local', remoteCandidateId: 'remote' }],
  ['local', { type: 'local-candidate', candidateType: 'host' }],
  ['remote', { type: 'remote-candidate', candidateType: relay ? 'relay' : 'srflx' }],
  ['voice', { type: 'inbound-rtp', kind: 'audio', packetsReceived: received, packetsLost: lost, jitter }],
  ['video', { type: 'inbound-rtp', kind: 'video', packetsReceived: 1, packetsLost: 20, jitter: 1 }],
]);

test('o transporte selecionado indica conexão direta e RTT em ms', async () => {
  const { readVoiceStats, classifyVoice } = await voice;
  assert.deepEqual(classifyVoice('connected', readVoiceStats(report())), { state: 'direct', ms: 23, label: 'Conexão direta · 23 ms' });
});

test('repasse pode estar no candidato remoto', async () => {
  const { readVoiceStats, classifyVoice } = await voice;
  assert.equal(classifyVoice('connected', readVoiceStats(report({ relay: true, rtt: .08 }))).label, 'Pelo repasse · 80 ms');
});

test('RTT alto, variação alta ou perda recente classificam como ruim', async () => {
  const { readVoiceStats, classifyVoice } = await voice;
  const before = readVoiceStats(report());
  for (const current of [report({ rtt: .3 }), report({ jitter: .05 }), report({ received: 360, lost: 20 })]) {
    assert.equal(classifyVoice('connected', readVoiceStats(current, before)).state, 'bad');
  }
  assert.equal(classifyVoice('connected', readVoiceStats(report({ received: 360, lost: 10 }), before)).state, 'direct');
  assert.equal(classifyVoice('connected', readVoiceStats(report({ received: 2, lost: 0 }), before)).state, 'direct');
});

test('conexão pendente não inventa ping; a que caiu pode ficar ruim sem RTT', async () => {
  const { classifyVoice } = await voice;
  assert.equal(classifyVoice('connecting', null), null);
  assert.equal(classifyVoice('connected', null), null);
  for (const state of ['disconnected', 'failed', 'closed']) {
    assert.deepEqual(classifyVoice(state, null), { state: 'bad', ms: null, label: 'Conexão ruim' });
  }
});
