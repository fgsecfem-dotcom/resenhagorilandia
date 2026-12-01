import { normalizeChat } from './chat-mentions.js';
const LIMIT = 40;
const compare = (a, b) => b.score - a.score || b.msg.ts - a.msg.ts;

function excerpt(text, words) {
  const plain = text.replace(/\s+/g, ' ').trim();
  if (plain.length <= 142) return plain;
  // Só os resultados exibidos precisam de um recorte próximo ao termo.
  const normalized = normalizeChat(plain);
  const hit = Math.max(0, normalized.indexOf(words[0]));
  const start = Math.max(0, Math.min(hit - 30, plain.length - 142));
  const end = Math.min(start + 142, plain.length);
  return `${start ? '…' : ''}${plain.slice(start, end)}${end < plain.length ? '…' : ''}`;
}

export function createChatSearch() {
  // As mensagens excluídas ou de uma sala já fechada não são retidas pelo índice.
  const index = new WeakMap();
  return (history, rawQuery) => {
    const query = normalizeChat(rawQuery).trim().replace(/\s+/g, ' ');
    if (!query) return { total: 0, results: [] };
    const words = query.split(' ');
    let total = 0;
    const best = [];
    for (const [channelId, messages] of Object.entries(history)) for (const msg of messages) {
      if (!msg.text) continue;
      let entry = index.get(msg);
      if (entry?.text !== msg.text) {
        entry = { text: msg.text, normalized: normalizeChat(msg.text).trim().replace(/\s+/g, ' ') };
        index.set(msg, entry);
      }
      const content = entry.normalized;
      const pos = content.indexOf(query);
      const score = content === query ? 4 : pos === 0 ? 3 : pos > 0 ? 2 : words.every(word => content.includes(word)) ? 1 : 0;
      if (!score) continue;
      total++;
      const result = { msg, channelId, score };
      if (best.length === LIMIT && compare(result, best.at(-1)) >= 0) continue;
      let lo = 0, hi = best.length;
      while (lo < hi) { const mid = (lo + hi) >>> 1; if (compare(result, best[mid]) < 0) hi = mid; else lo = mid + 1; }
      best.splice(lo, 0, result);
      if (best.length > LIMIT) best.pop();
    }
    return { total, results: best.map(r => ({ ...r, excerpt: excerpt(r.msg.text, words) })) };
  };
}
