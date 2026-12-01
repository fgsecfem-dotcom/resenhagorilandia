const { applyProfileExtras } = require('./profile-extras');
const { validEmoji, setReaction } = require('./reactions');

const DM_LIMIT = 300;
const DM_ROOM_LIMIT = 3000;
function createTextCommands({ clients, send, broadcast, cleanText, clean, validAvatar, rid, textIds, ownFile, history, findMsg, saveSoon, dmMessages, saveDMs }) {
  const privatePeer = (dm, id) => dm && (dm.from === id ? dm.to : dm.to === id ? dm.from : null);
  const dmPacket = (id, peer, change) => ({ t: 'reaction', id, dm: true, peer, ...change });
  return function handleTextCommand({ id, u, m, ws }) {
      switch (m.t) {
        case 'dm': {
          const target = clients.get(m.to), text = cleanText(m.text, 4000);
          if (!target || target.ws.readyState !== 1 || m.to === id || !text) { send(ws, { t: 'command-result', requestId: m.requestId, ok: false, error: 'Essa pessoa não está disponível para conversar.' }); break; }
          const msg = { id: rid(), requestId: m.requestId || null, from: id, to: m.to, name: u.name, text, ts: Date.now() };
          // Só o endereço da DM: o anfitrião não guarda seu texto nem o replica no snapshot.
          dmMessages.set(msg.id, { from: id, to: m.to, reactions: [] });
          if (dmMessages.size > DM_ROOM_LIMIT) dmMessages.delete(dmMessages.keys().next().value);
          saveDMs();
          send(target.ws, { t: 'dm', msg }); send(ws, { t: 'dm', msg });
          if (m.requestId) send(ws, { t: 'command-result', requestId: m.requestId, ok: true });
          break;
        }
        case 'reaction': {
          if (!validEmoji(m.emoji) || typeof m.active !== 'boolean' || typeof m.id !== 'string' || !/^[a-f0-9]{16}$/.test(m.id)) return;
          const dm = m.dm === true ? dmMessages.get(m.id) : null;
          const peer = privatePeer(dm, id);
          const found = m.dm === true ? null : findMsg(m.id);
          const msg = peer ? dm : found?.msg;
          const reply = (ok, error) => { if (m.requestId) send(ws, { t: 'command-result', requestId: m.requestId, ok, error }); };
          if (!msg) { reply(false, 'Já não dá para reagir a essa mensagem.'); return; }
          const change = setReaction(msg, m.emoji, m.active, u);
          if (!change) {
            const already = (msg.reactions || []).some(r => r.emoji === m.emoji && r.userId === id);
            reply(already === m.active, 'Essa mensagem já tem muitas reações.');
            return;
          }
          if (peer) {
            saveDMs();
            send(ws, dmPacket(m.id, peer, change));
            send(clients.get(peer)?.ws, dmPacket(m.id, id, change));
          } else {
            saveSoon();
            broadcast({ t: 'reaction', id: m.id, channelId: found.cid, ...change });
          }
          reply(true);
          return;
        }
        case 'dm-reactions': {
          if (!Array.isArray(m.ids)) return;
          for (const mid of new Set(m.ids.slice(0, DM_LIMIT))) {
            const dm = dmMessages.get(mid), peer = privatePeer(dm, id);
            if (peer) send(ws, dmPacket(mid, peer, { reactions: dm.reactions }));
          }
          return;
        }
        case 'profile': {
          if (m.name) u.name = clean(m.name, 32) || u.name;
          if (/^#[0-9a-f]{6}$/i.test(m.color || '')) u.color = m.color;
          if ('avatar' in m) u.avatar = validAvatar(m.avatar);
          applyProfileExtras(u, m);
          broadcast({ t: 'user-update', user: u });
          break;
        }
        case 'chat': {
          const cid = textIds().includes(m.channelId) ? m.channelId : textIds()[0];
          const text = cleanText(m.text, 4000);
          const atts = (Array.isArray(m.attachments) ? m.attachments : []).slice(0, 10).map((a) => ownFile(a && a.id)).filter(Boolean);
          for (const a of atts) delete a.pendingSince; // usado numa mensagem: não é mais envio solto
          if (!text && !atts.length) { if(m.requestId) send(ws,{t:'command-result',requestId:m.requestId,ok:false,error:'Mensagem vazia.'}); return; }
          let replyTo = null;
          if (m.replyTo) { const f = findMsg(String(m.replyTo)); if (f) replyTo = { id: f.msg.id, name: f.msg.name, color: f.msg.color, text: (f.msg.text || (f.msg.attachments.length ? '📎 Anexo' : '')).slice(0, 140) }; }
          const mentions = (Array.isArray(m.mentions) ? m.mentions : []).slice(0, 20).map((x) => clean(x, 32)).filter(Boolean);
          const msg = { id: rid(8), channelId: cid, userId: id, name: u.name, color: u.color, text, attachments: atts, ts: Date.now(), replyTo, mentions };
          (history[cid] = history[cid] || []).push(msg);
          saveSoon();
          broadcast({ t: 'chat', msg });
          if(m.requestId) send(ws,{t:'command-result',requestId:m.requestId,ok:true});
          break;
        }
        case 'edit': {
          const f = findMsg(String(m.id)); if (!f || f.msg.userId !== id) return;
          const text = cleanText(m.text, 4000);
          if (!text && !f.msg.attachments.length) return;
          f.msg.text = text; f.msg.editedAt = Date.now();
          if (Array.isArray(m.mentions)) f.msg.mentions = m.mentions.slice(0, 20).map((x) => clean(x, 32)).filter(Boolean);
          saveSoon();
          broadcast({ t: 'msg-edit', id: f.msg.id, channelId: f.cid, text, editedAt: f.msg.editedAt, mentions: f.msg.mentions });
          break;
        }
        case 'delete': {
          const f = findMsg(String(m.id)); if (!f || (f.msg.userId !== id && !u.isHost)) return;
          f.list.splice(f.i, 1); saveSoon();
          broadcast({ t: 'msg-delete', id: f.msg.id, channelId: f.cid });
          break;
        }
      }
  };
}
module.exports = { createTextCommands };
