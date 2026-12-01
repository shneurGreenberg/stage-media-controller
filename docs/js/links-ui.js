/**
 * Shared links panel (used on the stage/PC and on the phone controller).
 * Renders: big "+ הוסף קישור" button, add/edit form, grouped list with play / edit / move / delete.
 */
import { hostOf, normalizeUrl } from './links.js';
import { attachThumb } from './link-thumbs.js';
import { svgIcon } from './icons.js';

export function createLinksPanel(root, { getLinks, isLive, onPlay, onOp, canEdit = () => true, onBlocked }) {
  root.classList.add('lk-root');
  let editingId = null; // null = closed, '' = adding, otherwise item id
  let formOpen = false;
  let lastSig = '';
  let pendingRemove = null; // item id awaiting inline confirmation
  let pendingReset = false;
  let confirmTimer = null;

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  function guard() {
    if (canEdit()) return true;
    onBlocked?.();
    return false;
  }

  function armConfirm() {
    clearTimeout(confirmTimer);
    confirmTimer = setTimeout(() => {
      pendingRemove = null;
      pendingReset = false;
      render(true);
    }, 7000);
  }

  function openForm(id) {
    if (!guard()) return;
    editingId = id;
    formOpen = true;
    render(true);
    const input = root.querySelector('.lk-input-url');
    input?.focus();
    root.querySelector('.lk-form')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function closeForm() {
    formOpen = false;
    editingId = null;
    render(true);
  }

  function buildForm() {
    const links = getLinks();
    const item = editingId ? links.find((l) => l.id === editingId) : null;
    const form = el('form', 'lk-form');
    form.setAttribute('autocomplete', 'off');
    form.appendChild(el('div', 'lk-form-title', item ? 'עריכת קישור' : 'הוספת קישור חדש'));

    const url = el('input', 'lk-input lk-input-url');
    url.type = 'text';
    url.inputMode = 'url';
    url.placeholder = 'הדבק כאן קישור (YouTube, mp4, אתר)';
    url.setAttribute('autocapitalize', 'off');
    url.spellcheck = false;
    url.dir = 'ltr';
    url.value = item?.url || '';
    const title = el('input', 'lk-input');
    title.type = 'text';
    title.placeholder = 'שם (לא חובה)';
    title.dir = 'auto';
    title.value = item?.title || '';
    form.append(url, title);

    const row = el('div', 'lk-form-row');
    const lbl = el('label', 'lk-check');
    const chk = el('input');
    chk.type = 'checkbox';
    chk.checked = item?.mode === 'window';
    lbl.append(chk, document.createTextNode(' לפתוח בחלון נפרד'));
    const actions = el('div', 'lk-form-actions');
    const cancel = el('button', 'lk-btn lk-btn-ghost', 'ביטול');
    cancel.type = 'button';
    cancel.addEventListener('click', closeForm);
    const save = el('button', 'lk-btn lk-btn-primary', item ? 'שמור' : 'הוסף לרשימה');
    save.type = 'submit';
    actions.append(cancel, save);
    row.append(lbl, actions);
    form.appendChild(row);

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const normalized = normalizeUrl(url.value);
      if (!normalized) {
        url.classList.add('lk-invalid');
        url.focus();
        return;
      }
      const fields = {
        url: normalized,
        title: title.value.trim() || hostOf(normalized),
        mode: chk.checked ? 'window' : undefined,
      };
      if (item) onOp({ op: 'update', id: item.id, fields });
      else onOp({ op: 'add', item: fields });
      closeForm();
    });
    return form;
  }

  function render(force = false) {
    // Skip identical re-renders so a form that is being typed in is never wiped by state syncs.
    const links0 = getLinks();
    const sig = JSON.stringify([links0, links0.map((l) => Boolean(isLive?.(l))), formOpen, editingId, pendingRemove, pendingReset]);
    if (!force && sig === lastSig) return;
    lastSig = sig;
    root.textContent = '';

    const head = el('div', 'lk-head');
    const add = el('button', 'lk-add-btn');
    add.type = 'button';
    add.append(el('span', 'lk-add-plus', '+'), el('span', null, 'הוסף קישור'));
    add.addEventListener('click', () => (formOpen && editingId === '' ? closeForm() : openForm('')));
    head.appendChild(add);
    root.appendChild(head);

    if (formOpen) root.appendChild(buildForm());

    const links = getLinks();
    const list = el('div', 'lk-list');
    let lastGroup = null;
    links.forEach((item, index) => {
      if (item.group && item.group !== lastGroup) {
        list.appendChild(el('div', 'lk-group', item.group));
      }
      lastGroup = item.group || lastGroup;

      const live = Boolean(isLive?.(item));
      const row = el('div', `lk-row${live ? ' is-live' : ''}`);

      const main = el('button', 'lk-main');
      main.type = 'button';
      main.addEventListener('click', () => onPlay(item));
      const text = el('span', 'lk-text');
      const t = el('span', 'lk-title', item.title || item.url);
      t.dir = 'auto';
      const sub = el('span', 'lk-sub', hostOf(item.url));
      if (item.mode === 'window') sub.appendChild(el('span', 'lk-badge', 'חלון נפרד'));
      if (live) sub.appendChild(el('span', 'lk-live', 'LIVE'));
      text.append(t, sub);
      const thumb = el('span', 'lk-thumb');
      attachThumb(thumb, item);
      main.append(thumb, text);

      if (pendingRemove === item.id) {
        row.classList.add('is-confirming');
        const q = el('div', 'lk-confirm');
        const qt = el('span', 'lk-confirm-text', `להסיר מהרשימה: ${item.title || item.url}?`);
        qt.dir = 'auto';
        q.appendChild(qt);
        const yes = el('button', 'lk-btn lk-btn-danger', 'הסר');
        yes.type = 'button';
        yes.addEventListener('click', () => {
          clearTimeout(confirmTimer);
          pendingRemove = null;
          onOp({ op: 'remove', id: item.id });
          render(true);
        });
        const no = el('button', 'lk-btn lk-btn-ghost', 'ביטול');
        no.type = 'button';
        no.addEventListener('click', () => {
          clearTimeout(confirmTimer);
          pendingRemove = null;
          render(true);
        });
        const qb = el('div', 'lk-confirm-btns');
        qb.append(yes, no);
        q.appendChild(qb);
        row.append(q);
        list.appendChild(row);
        return;
      }

      const tools = el('div', 'lk-tools');
      const mk = (iconName, aria, fn, cls = '') => {
        const b = el('button', `lk-tool ${cls}`.trim());
        b.type = 'button';
        b.innerHTML = svgIcon(iconName, 14);
        b.setAttribute('aria-label', aria);
        b.title = aria;
        b.addEventListener('click', fn);
        return b;
      };
      const up = mk('chevronUp', 'הזז למעלה', () => guard() && onOp({ op: 'move', id: item.id, delta: -1 }));
      up.disabled = index === 0;
      const down = mk('chevronDown', 'הזז למטה', () => guard() && onOp({ op: 'move', id: item.id, delta: 1 }));
      down.disabled = index === links.length - 1;
      tools.append(
        mk('rename', 'ערוך', () => openForm(item.id)),
        up,
        down,
        mk('close', 'הסר', () => {
          if (!guard()) return;
          pendingRemove = item.id;
          armConfirm();
          render(true);
        }, 'lk-del'),
      );
      row.append(main, tools);
      list.appendChild(row);
    });
    if (!links.length) list.appendChild(el('div', 'lk-empty', 'הרשימה ריקה. לחצו על "+ הוסף קישור".'));
    root.appendChild(list);

    const foot = el('div', 'lk-foot');
    if (links.length > 0) {
      if (pendingReset) {
        foot.classList.add('is-confirming');
        foot.appendChild(el('span', 'lk-confirm-text', 'למחוק את כל הקישורים מהרשימה?'));
        const yes = el('button', 'lk-btn lk-btn-danger', 'נקה הכל');
        yes.type = 'button';
        yes.addEventListener('click', () => {
          clearTimeout(confirmTimer);
          pendingReset = false;
          onOp({ op: 'clear-all' });
          render(true);
        });
        const no = el('button', 'lk-btn lk-btn-ghost', 'ביטול');
        no.type = 'button';
        no.addEventListener('click', () => {
          clearTimeout(confirmTimer);
          pendingReset = false;
          render(true);
        });
        foot.append(yes, no);
      } else {
        const reset = el('button', 'lk-btn lk-btn-ghost', 'נקה את כל הקישורים');
        reset.type = 'button';
        reset.addEventListener('click', () => {
          if (!guard()) return;
          pendingReset = true;
          armConfirm();
          render(true);
        });
        foot.appendChild(reset);
      }
    }
    root.appendChild(foot);
  }

  render();
  return { render, openAdd: () => openForm('') };
}
