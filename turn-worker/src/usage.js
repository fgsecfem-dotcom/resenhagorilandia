import { USAGE_EVENTS, USAGE_MAX, UTC_DAY, usageDay } from '../../app/usage.mjs';

const events = Object.keys(USAGE_EVENTS);
const dataset = 'resenha_uso_v1';
const cors = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
const response = (status, headers = cors) => new Response(null, { status, headers });
const maxBody = 1024;

async function readBatch(req) {
  if (Number(req.headers.get('content-length')) > maxBody) return { error: 413 };
  const reader = req.body?.getReader();
  if (!reader) return { error: 400 };
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '', size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return { batch: JSON.parse(text + decoder.decode()) };
      size += value.byteLength;
      if (size > maxBody) { void reader.cancel().catch(() => {}); return { error: 413 }; }
      text += decoder.decode(value, { stream: true });
    }
  } catch { return { error: 400 }; }
}

const object = (value) => value && typeof value === 'object' && !Array.isArray(value);
const recentDays = (now) => Array.from({ length: 30 }, (_, i) => usageDay(now - (i + 1) * UTC_DAY));

export async function ingestUsage(req, env) {
  if (req.method === 'OPTIONS') return response(204, { ...cors, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'content-type' });
  if (req.method !== 'POST') return response(405, { ...cors, Allow: 'POST, OPTIONS' });
  if (!env.USAGE) return response(503);
  // Chave coletiva por ponto de presença; não leia nem use o IP para a telemetria.
  if (env.USAGE_LIMIT && !(await env.USAGE_LIMIT.limit({ key: 'uso' })).success) return response(429);
  const { batch, error } = await readBatch(req);
  if (error) return response(error);
  if (!object(batch) || Object.keys(batch).length !== 2 || !recentDays(Date.now()).includes(batch.day) || !object(batch.counts)) return response(400);
  const entries = Object.entries(batch.counts);
  if (!entries.length || entries.some(([key, n]) => !Object.hasOwn(USAGE_EVENTS, key) || !Number.isInteger(n) || n < 1 || n > USAGE_MAX)) return response(400);
  env.USAGE.writeDataPoint({ indexes: [batch.day], doubles: events.map(k => Object.hasOwn(batch.counts, k) ? batch.counts[k] : 0) });
  return response(204);
}

async function authorized(req, secret) {
  if (!secret) return false;
  const header = req.headers.get('authorization') || '';
  if (header.length > 1024) return false;
  let value;
  if (header.startsWith('Bearer ')) value = header.slice(7);
  else if (header.startsWith('Basic ')) {
    let login;
    try { login = atob(header.slice(6)); } catch { return false; }
    if (login.startsWith('resenha:')) value = login.slice(8);
  }
  if (!value) return false;
  const hash = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [a, b] = await Promise.all([hash(value), hash(secret)]);
  return a.reduce((diff, byte, i) => diff | (byte ^ b[i]), 0) === 0;
}

const privateHeaders = {
  'Cache-Control': 'no-store', 'Content-Type': 'text/html; charset=utf-8', 'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
};

export async function usagePanel(req, env, fetchImpl = fetch) {
  if (req.method !== 'GET') return response(405, { ...privateHeaders, Allow: 'GET' });
  if (!await authorized(req, env.USO_PAINEL_SENHA)) return response(401, { ...privateHeaders, 'WWW-Authenticate': 'Basic realm="Resenha Uso"' });
  const days = recentDays(Date.now()), slots = events.map((_, i) => i + 1);
  const sql = `SELECT index1 AS dia, ${slots.map(i => `SUM(_sample_interval * double${i}) AS n${i}`).join(', ')}
FROM ${dataset} WHERE timestamp >= NOW() - INTERVAL '31' DAY
AND index1 >= '${days.at(-1)}' AND index1 <= '${days[0]}'
GROUP BY index1 ORDER BY index1 DESC LIMIT 30 FORMAT JSON`;
  try {
    const r = await fetchImpl(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.CF_ACCOUNT_ID)}/analytics_engine/sql`, {
      method: 'POST', headers: { Authorization: 'Bearer ' + env.ANALYTICS_TOKEN, 'Content-Type': 'text/plain' }, body: sql,
    });
    if (!r.ok) throw new Error('Analytics Engine indisponível');
    const { data } = await r.json(), values = new Map(data.map(row => [row.dia, row]));
    const rows = days.map(day => `<tr><th scope="row">${day}</th>${slots.map(i => `<td>${Number(values.get(day)?.['n' + i]) || 0}</td>`).join('')}</tr>`).join('');
    return new Response(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Uso do Resenha</title>
<style>body{font:1rem system-ui;margin:1.5rem}main{overflow:auto}table{border-collapse:collapse}th,td{padding:.5rem;border:1px solid #bbb;text-align:right;white-space:nowrap}caption{text-align:left;margin-bottom:.5rem}</style>
<main><h1>Uso do Resenha</h1><table><caption>Últimos 30 dias completos (UTC) · contagens estimadas quando houver amostragem</caption><thead><tr><th scope="col">Dia</th>${Object.values(USAGE_EVENTS).map(label => `<th scope="col">${label}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></main></html>`, { headers: privateHeaders });
  } catch {
    return new Response('Contagens indisponíveis. Confira o acesso ao Analytics Engine e se o conjunto já recebeu dados.', { status: 503, headers: privateHeaders });
  }
}
