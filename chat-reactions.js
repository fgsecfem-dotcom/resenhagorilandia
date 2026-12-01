const quick = [['👍', 'Gostei'], ['😂', 'Rindo'], ['❤️', 'Coração'], ['😮', 'Surpresa'], ['😢', 'Triste'], ['🔥', 'Fogo']];
const extra = [['😀', 'Sorriso'], ['🤣', 'Rolando de rir'], ['😍', 'Apaixonado'], ['🤔', 'Pensando'], ['🙃', 'De cabeça para baixo'], ['😭', 'Chorando'], ['👏', 'Palmas'], ['🙌', 'Mãos para cima'], ['🙏', 'Obrigado'], ['🎉', 'Festa'], ['💯', 'Cem por cento'], ['👀', 'Olhando'], ['🤝', 'Aperto de mãos'], ['💜', 'Coração roxo'], ['✨', 'Brilho'], ['✅', 'Certo'], ['🚀', 'Foguete'], ['😎', 'Óculos escuros'], ['🤯', 'Cabeça explodindo'], ['👎', 'Não gostei'], ['🍿', 'Pipoca']];
const esc = value => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const options = entries => entries.map(([emoji, label]) => `<button type="button" class="reaction-option" data-emoji="${emoji}" title="${label}" aria-label="${label}">${emoji}</button>`).join('');

export function reactionPills(input, me) {
  const groups = new Map();
  for (const entry of Array.isArray(input) ? input : []) {
    if (typeof entry?.emoji !== 'string' || typeof entry.name !== 'string') continue;
    if (!groups.has(entry.emoji)) groups.set(entry.emoji, new Map());
    groups.get(entry.emoji).set(entry.userId, entry.name);
  }
  return [...groups].map(([emoji, people]) => {
    const mine = people.has(me), n = people.size, names = esc([...people.values()].join(', ')), glyph = esc(emoji);
    return `<button type="button" class="reaction-pill" data-emoji="${glyph}" aria-pressed="${mine}" aria-label="${glyph} ${n} ${n === 1 ? 'pessoa' : 'pessoas'}${mine ? ', inclusive você' : ''}" title="${names}" aria-description="Reagiram: ${names}"><span aria-hidden="true">${glyph}</span><span aria-hidden="true">${n}</span></button>`;
  }).join('');
}

export function reactionNotice(msg, added, me) {
  if (added && (msg.userId || msg.from) === me && added.userId !== me) return `${added.name} reagiu à sua mensagem com ${added.emoji}`;
  return null;
}

export function updateReactionPills(row, msg, me) {
  const pills = row?.querySelector('.reaction-pills');
  if (!pills) return;
  const html = reactionPills(msg.reactions, me);
  if (pills.innerHTML === html) return;
  const active = pills.contains(document.activeElement) && document.activeElement;
  pills.innerHTML = html;
  if (active) ([...pills.children].find(b => b.dataset.emoji === active.dataset.emoji) || row).focus({ preventScroll: true });
}

export function bindReactionBar(send) {
  const selector = '.msg[data-id], .dm-bubble[data-id]';
  const bar = document.createElement('div');
  bar.className = 'reaction-tools';
  bar.setAttribute('popover', 'manual');
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-live', 'off');
  bar.setAttribute('aria-label', 'Reagir à mensagem');
  bar.innerHTML = `<div class="reaction-quick">${options(quick)}<button type="button" class="reaction-more" aria-label="Mais emojis" aria-expanded="false">+</button></div><div class="reaction-picker" role="group" aria-label="Mais emojis" hidden>${options(extra)}</div><div class="reaction-people" role="status" hidden></div>`;
  const more = bar.querySelector('.reaction-more'), picker = bar.querySelector('.reaction-picker');
  const people = bar.querySelector('.reaction-people');
  let row, hold, linger, x, y, pointer, longPressed, suppressClick;
  const cancelHold = () => { clearTimeout(hold); hold = null; };
  const place = () => {
    if (!row?.isConnected) { close(); return; }
    const r = row.getBoundingClientRect(), { width, height } = bar.getBoundingClientRect();
    const view = document.documentElement;
    bar.style.left = `${Math.max(4, Math.min(r.right - width, view.clientWidth - width - 4))}px`;
    const bottom = Math.min(view.clientHeight, row.closest('#messages, .dm-messages')?.getBoundingClientRect().bottom ?? view.clientHeight);
    bar.style.top = `${Math.max(4, r.bottom + height <= bottom - 4 ? r.bottom : r.top - height)}px`;
  };
  const setPicker = open => { picker.hidden = !open; more.setAttribute('aria-expanded', String(open)); };
  function close(restore = false) {
    clearTimeout(linger);
    if (!row) return;
    if (restore && bar.contains(document.activeElement)) row.focus({ preventScroll: true });
    row = null;
    if (bar.matches(':popover-open')) bar.hidePopover();
    bar.remove();
    setPicker(false);
    people.hidden = true;
  }
  function open(target, focus = false) {
    clearTimeout(linger);
    if (row !== target || !bar.matches(':popover-open')) {
      close();
      row = target;
      row.append(bar);
      bar.showPopover();
      place();
    }
    if (focus) bar.querySelector('button').focus({ preventScroll: true });
  }
  const rowAt = e => e.target.closest?.(selector);
  document.addEventListener('pointerover', e => { if (e.pointerType === 'mouse' && rowAt(e)) open(rowAt(e)); });
  document.addEventListener('pointerout', e => {
    if (e.pointerType === 'mouse' && row && rowAt(e) === row && !row.contains(e.relatedTarget) && !bar.contains(document.activeElement) && picker.hidden) {
      linger = setTimeout(close, 130);
    }
  });
  document.addEventListener('pointerdown', e => {
    cancelHold(); longPressed = suppressClick = null;
    if (row && !row.contains(e.target)) close();
    const target = rowAt(e), pill = e.target.closest?.('.reaction-pill');
    if (!target || e.pointerType === 'mouse' || (!pill && e.target.closest('button,a,input,textarea,video,audio'))) return;
    x = e.clientX; y = e.clientY; pointer = e.pointerId;
    hold = setTimeout(() => {
      if (!target.isConnected) return;
      longPressed = target;
      open(target);
      if (pill) {
        suppressClick = pill;
        people.textContent = `Reagiram: ${pill.title}`;
        people.hidden = false;
        place();
      }
    }, 450);
  });
  document.addEventListener('pointermove', e => { if (e.pointerId === pointer && Math.hypot(e.clientX - x, e.clientY - y) > 9) cancelHold(); });
  for (const event of ['pointerup', 'pointercancel']) document.addEventListener(event, cancelHold);
  document.addEventListener('contextmenu', e => {
    const target = rowAt(e);
    if (!target || (e.pointerType === 'mouse' && longPressed !== target)) return;
    if (e.target.closest('.reaction-pill')) { e.preventDefault(); return; }
    if (e.target.closest('button,a,input,textarea,video,audio')) return;
    e.preventDefault(); cancelHold(); open(target);
  }, true);
  document.addEventListener('focusin', e => {
    const target = rowAt(e);
    if (e.target === target && target) open(target);
    else if (row && !row.contains(e.target)) close();
  });
  document.addEventListener('keydown', e => {
    if (row && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (rowAt(e) === e.target && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(e.target, true); }
  }, true);
  document.addEventListener('scroll', () => { if (row) place(); }, true);
  window.addEventListener('resize', () => { if (row) place(); });
  document.addEventListener('click', e => {
    const button = e.target.closest?.('.reaction-option, .reaction-pill, .reaction-more');
    if (!button || button === suppressClick) return;
    if (button === more) {
      setPicker(picker.hidden); place();
      if (!picker.hidden) picker.querySelector('button').focus({ preventScroll: true });
      return;
    }
    send(rowAt(e), button.dataset.emoji);
    if (button.classList.contains('reaction-option')) close(true);
  });
  return open;
}
