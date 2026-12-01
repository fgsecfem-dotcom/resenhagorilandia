const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const voice = import('data:text/javascript;base64,' + readFileSync(require.resolve('../app/voice-check.js')).toString('base64'));

test('o mute no Resenha tem prioridade sobre silêncio e falha do par', async () => {
  const { diagnoseVoice } = await voice;
  const result = diagnoseVoice({ appMuted: true, mic: 'silent', peers: [{ id: 'bia', name: 'Bia', connection: 'failed' }] });
  assert.equal(result.text, 'Seu microfone está mudo no Resenha: ligue-o no botão da call.');
  assert.equal(result.retryPeer, undefined);
});

test('permissão negada, dispositivo ausente e mudo de hardware têm orientações diferentes', async () => {
  const { micCaptureIssue, micTrackIssue, micHint } = await voice;
  assert.equal(micCaptureIssue({ name: 'NotAllowedError' }), 'blocked');
  assert.equal(micCaptureIssue({ name: 'OverconstrainedError' }), 'missing');
  assert.equal(micTrackIssue({ readyState: 'ended', muted: true }), 'missing');
  assert.equal(micTrackIssue({ readyState: 'live', enabled: true, muted: true }), 'muted');
  assert.match(micHint('blocked'), /libere/);
  assert.match(micHint('missing'), /outro microfone/);
  assert.match(micHint('muted'), /botão de mudo/);
});

test('silêncio digital não é apenas uma entrada baixa', async () => {
  const { micTrackIssue, micLevelIssue, diagnoseVoice } = await voice;
  assert.equal(micTrackIssue({ readyState: 'live', enabled: false }), 'silent');
  assert.equal(micLevelIssue(-160), 'silent');
  assert.equal(micLevelIssue(-70), 'low');
  assert.equal(micLevelIssue(-30), null);
  assert.match(diagnoseVoice({ mic: 'silent' }).text, /não está mandando som/);
});

test('par falho indica qual conexão refazer sem prometer repasse', async () => {
  const { diagnoseVoice } = await voice;
  const peers = [{ id: 'bia', name: 'Bia', connection: 'failed' }];
  assert.deepEqual(diagnoseVoice({ peers }), { text: 'A conexão com Bia caiu: tente sair e entrar na call.', retryPeer: 'bia' });
  const closed = diagnoseVoice({ peers: [{ ...peers[0], connection: 'closed' }] });
  assert.equal(closed.retryPeer, undefined);
});

test('repasse conectado, par mutado e perda de rede não são a mesma causa', async () => {
  const { diagnoseVoice } = await voice;
  const peer = { id: 'bia', name: 'Bia', connection: 'connected', stats: { route: 'relay' } };
  assert.match(diagnoseVoice({ peers: [peer] }).text, /pelo repasse/);
  assert.match(diagnoseVoice({ peers: [{ ...peer, muted: true }] }).text, /microfone desligado/);
  assert.match(diagnoseVoice({ peers: [{ ...peer, stats: { route: 'relay', loss: .3 } }] }).text, /conexão com Bia está ruim/);
});
