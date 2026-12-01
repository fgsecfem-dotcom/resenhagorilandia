const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const lower = s => s.toLowerCase();
export const normalizeChat = (s) => lower(s.normalize('NFD').replace(/\p{M}/gu, ''));
let previousKey, previousPattern, previousNames;

export function mentionMatches(text, names) {
  const clean = [...new Set(names.filter(n => typeof n === 'string' && n && n.length <= 32))];
  if (!text.includes('@') || !clean.length) return [];
  const key = JSON.stringify(clean);
  if (key !== previousKey) {
    previousKey = key;
    previousNames = new Map(clean.map(n => [lower(n), n]));
    const alternatives = clean.sort((a, b) => b.length - a.length).map(escapeRegex).join('|');
    previousPattern = new RegExp('```[\\s\\S]*?```|`[^`\\n]+`|https?://[^\\s<]+|(?<![\\p{L}\\p{M}\\p{N}_@])@(' + alternatives + ')(?![\\p{L}\\p{M}\\p{N}_])', 'giu');
  }
  return Array.from(text.matchAll(previousPattern)).filter(m => m[1]).map(m => ({
    name: previousNames.get(lower(m[1])) || m[1], start: m.index, end: m.index + m[0].length,
  }));
}

export function mentionContext(text, cursor) {
  const match = /(?<![\p{L}\p{M}\p{N}_@])@([^\n@;,:!?<>]{0,32})$/u.exec(text.slice(0, cursor));
  if (!match || /(?:https?:\/\/\S*|`[^`\n]*)$/u.test(text.slice(0, match.index))) return null;
  return { start: match.index, query: match[1] };
}

export function mentionSuggestions(names, query) {
  const q = normalizeChat(query);
  const prefix = [], inside = [];
  for (const name of names) {
    const n = normalizeChat(name);
    if (n.startsWith(q)) prefix.push(name);
    else if (n.includes(q)) inside.push(name);
  }
  return [...prefix, ...inside].slice(0, 8);
}
