// A ordem é o esquema do Analytics Engine (double1, double2, …). Só acrescente ao fim.
export const USAGE_EVENTS = Object.freeze({
  abriu: 'Abriu o app', call: 'Entrou em call', live: 'Assistiu live', transmitiu: 'Transmitiu',
  ilha: 'Abriu a ilha', modo_jogo: 'Modo jogo entrou', busca: 'Buscou no chat', reagiu: 'Reagiu',
  convite: 'Abriu por convite', celular: 'Entrou pelo celular',
  tema_resenha: 'Tema Resenha', tema_vidro: 'Tema Vidro', tema_sintonia: 'Tema Sintonia',
  tema_ape: 'Tema Apê', tema_caderno: 'Tema Caderno', tema_mergulho: 'Tema Mergulho',
});
export const USAGE_MAX = 10000;
export const UTC_DAY = 864e5;
export const usageDay = (ms) => new Date(ms).toISOString().slice(0, 10);

const KEY = 'resenha.uso.diario';
const sendUsage = (batch) => fetch('https://resenha-turn.resenhagorilandia.workers.dev/uso', {
  method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
  headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(batch),
});

export function createUsage({ enabled, storage, locks, now = Date.now, send = sendUsage }) {
  // Sem trava por origem, não arriscamos uma remessa duplicada por duas abas do PWA.
  const update = (event, discard = false) => locks?.request(KEY, () => {
    let old;
    try { old = JSON.parse(storage.getItem(KEY)); } catch {}
    const ms = now(), today = usageDay(ms);
    const sentOn = typeof old?.sentOn === 'string' ? old.sentOn : '';
    if (discard || !enabled()) {
      if (old?.day) storage.setItem(KEY, JSON.stringify({ sentOn }));
      return;
    }
    const same = old?.day === today;
    const counts = same ? (old.counts || {}) : {};
    if (event) counts[event] = Math.min(USAGE_MAX, (Number(counts[event]) || 0) + 1);
    const ready = sentOn < today && typeof old?.day === 'string' && old.day < today &&
      old.day >= usageDay(ms - 30 * UTC_DAY) && Object.keys(old.counts || {}).length > 0;
    if (same && !event) return;
    storage.setItem(KEY, JSON.stringify({ day: today, counts, sentOn: ready ? today : sentOn }));
    // Reserva antes do envio, inclusive se falhar: no máximo uma tentativa por dia UTC.
    if (ready) void Promise.resolve(send({ day: old.day, counts: old.counts })).catch(() => {});
  }).catch(() => {});
  return {
    record: event => Object.hasOwn(USAGE_EVENTS, event) ? update(event) : undefined,
    flush: () => update(),
    discard: () => update(null, true),
  };
}
