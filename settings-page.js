// As seções fornecem só o conteúdo: menu, título e cartões são os mesmos no PC e no PWA.
export const settingsCard = (...rows) => `<div class="settings-card">${rows.join('')}</div>`;

export function settingsRow(title, control, { id, rowId, description, descriptionId, wide, child } = {}) {
  return `<div class="settings-row${wide ? ' settings-row-wide' : ''}${child ? ' settings-row-child' : ''}"${rowId ? ` id="${rowId}"` : ''}>
    <div class="settings-copy">${id ? `<label for="${id}">${title}</label>` : `<div class="settings-row-title">${title}</div>`}
      ${description ? `<div class="settings-description"${descriptionId ? ` id="${descriptionId}"` : ''}>${description}</div>` : ''}</div>
    <div class="settings-control">${control}</div></div>`;
}

export function settingsSwitch(title, id, checked, { disabled, ...row } = {}) {
  return settingsRow(title, `<span class="settings-switch"><input type="checkbox" role="switch" id="${id}"${checked ? ' checked' : ''}${disabled ? ' disabled' : ''}${row.descriptionId ? ` aria-describedby="${row.descriptionId}"` : ''}><span aria-hidden="true"></span></span>`, { ...row, id });
}

export function settingsRange(title, id, min, max, value, { step = 1, unit = '', signed, valueId = `${id}-v`, ...row } = {}) {
  return settingsRow(title, `<div class="settings-range"><input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${value}"><output id="${valueId}" for="${id}">${signed && value > 0 ? '+' : ''}${value}${unit}</output></div>`, { ...row, id });
}

export function settingsPage({ openModal, icon, sections, initial, mobile = false, footer = '', notice = '', opener, onNavigate, onClose }) {
  const dialog = openModal(`<header><button type="button" class="icon-btn" data-settings-back hidden aria-label="Voltar às configurações">${icon('chevronLeft')}</button>
      <h2 id="st-title" tabindex="-1">Configurações</h2><button type="button" class="icon-btn" data-close aria-label="Fechar configurações">${icon('x')}</button></header>
    <nav class="settings-nav" aria-label="Seções de configurações">
      ${mobile ? '' : `<div class="settings-nav-title">${icon('settings', 17)} Configurações</div>`}
      <div class="settings-nav-items"${mobile ? '' : ' role="tablist" aria-label="Seções" aria-orientation="vertical"'}>
        ${sections.map(({ id, name, glyph, description }) => `<button type="button" data-t="${id}" id="st-tab-${id}" aria-controls="st-panel-${id}"${mobile ? '' : ' role="tab" tabindex="-1"'}>
          ${icon(glyph, 18)}<span><b>${name}</b>${description ? `<small>${description}</small>` : ''}</span>${mobile ? icon('chevronRight', 16) : ''}</button>`).join('')}
      </div></nav>
    <div class="body" hidden>${sections.map(({ id, content }) => `<section class="tp" data-p="${id}" id="st-panel-${id}" role="${mobile ? 'region' : 'tabpanel'}" aria-labelledby="${mobile ? 'st-title' : `st-tab-${id}`}" hidden>${content}</section>`).join('')}</div>
    ${notice}<footer>${footer}<button class="btn primary" data-close>Pronto</button></footer>`, {
    label: 'st-title', cls: `settings-dialog${mobile ? ' web-settings' : ''}`, opener, onClose,
  });
  const modal = dialog.el.firstElementChild;
  const find = (s) => modal.querySelector(s);
  const nav = find('.settings-nav'), body = find('.body'), title = find('#st-title'), back = find('[data-settings-back]');
  const buttons = [...nav.querySelectorAll('[data-t]')], panels = [...body.children];
  const show = (section, focusTitle = false) => {
    modal.dataset.section = section?.id || '';
    title.textContent = section?.name || 'Configurações';
    nav.hidden = mobile && !!section;
    body.hidden = !section;
    back.hidden = !mobile || !section;
    buttons.forEach((button, i) => {
      const active = sections[i] === section;
      if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
      if (!mobile) { button.tabIndex = active ? 0 : -1; button.setAttribute('aria-selected', String(active)); }
      panels[i].hidden = !active;
    });
    body.scrollTop = 0;
    if (focusTitle) title.focus({ preventScroll: true });
  };
  const navigate = (section) => {
    if (section.id === modal.dataset.section) return;
    onNavigate?.(section.id);
    show(section, mobile);
  };
  buttons.forEach((button, i) => { button.onclick = () => navigate(sections[i]); });
  nav.onkeydown = (e) => {
    const i = buttons.indexOf(e.target), count = buttons.length;
    if (i < 0) return;
    const next = { ArrowUp: (i + count - 1) % count, ArrowDown: (i + 1) % count,
      ArrowLeft: (i + count - 1) % count, ArrowRight: (i + 1) % count, Home: 0, End: count - 1 }[e.key];
    if (next == null) return;
    e.preventDefault(); e.stopPropagation();
    if (!mobile) navigate(sections[next]);
    buttons[next].focus();
  };
  back.onclick = () => {
    const previous = buttons.find((button) => button.dataset.t === modal.dataset.section);
    show(null);
    previous?.focus();
  };
  show(sections.find(({ id }) => id === initial) || (mobile ? null : sections[0]));
  return dialog;
}
