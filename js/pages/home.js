// 首頁：像助理的白板。今天的行程、任務、隨手記排在一起
import * as db from '../db.js';
import { h, taskRow, empty, today, addDays, parseYmd, WEEK, fmtDate, modal, toast } from '../ui.js';
import { occurrences } from '../repeat.js';
import { heroFrame } from '../hero.js';
import { icon } from '../icons.js';
import { parseQuick } from '../ledger/data.js';

export function renderHome(el) {
  const t = today();
  const d = parseYmd(t);

  // 今天：只放任務。長按拖曳排過的依 day_order，其餘依時間、建立順序；「不顯示在日曆」的預設排最後
  const lastKey = x => x.day_order ?? (x.hide_cal ? 2e9 : 1e9);
  const todayTasks = occurrences(db.tasks(), t, t).sort((a, b) =>
    lastKey(a) - lastKey(b) || (a.start_time || '99').localeCompare(b.start_time || '99') || a.created_at.localeCompare(b.created_at));
  const todayList = h('div', { class: 'today-list' }, todayTasks.map(x => {
    const row = taskRow(x, { showDate: false });
    if (x.start_time) row.querySelector('.task-main').prepend(h('span', { class: 'time inline' }, x.start_time));
    row.dataset.sort = x.id;
    return row;
  }));
  sortable(todayList, ids => db.putMany('tasks', ids.map((id, i) => ({ id, day_order: i }))));

  const upcoming = occurrences(db.tasks(), addDays(t, 1), addDays(t, 7)).filter(x => x.date > t)
    .sort((a, b) => a.date.localeCompare(b.date) || !!a.hide_cal - !!b.hide_cal || db.sortByDate(a, b));
  const byDay = {};
  upcoming.forEach(x => (byDay[x.date] ??= []).push(x));
  // 待安排：依星數分組（多→少），同組新的在前；首頁最多 15 項
  const unscheduled = db.tasks(x => !x.date && x.status !== 'done')
    .sort((a, b) => (b.priority || 0) - (a.priority || 0) || b.created_at.localeCompare(a.created_at));
  const shown = unscheduled.slice(0, HOME_LIMIT);
  const pending = [];
  shown.forEach((x, i) => {
    const p = x.priority || 0;
    if (i === 0 || p !== (shown[i - 1].priority || 0)) pending.push(h('div', { class: 'prio-label' }, p ? '★'.repeat(p) : '未標記'));
    pending.push(taskRow(x));
  });

  // 快速輸入：Enter 或儲存鈕直接變成今天的任務
  const input = h('input', { id: 'quick', class: 'quick-input', placeholder: '記點什麼…', enterkeyhint: 'done',
    oninput: e => e.target.closest('.quick').classList.toggle('has', !!e.target.value) });
  const addToday = () => {
    const v = input.value.trim(); if (!v) return;
    // 有金額（「午餐 120」「$80 飲品」）→ 記一筆帳，不變成任務
    const q = parseQuick(v, { strict: true });
    if (q) {
      const d = new Date();
      const row = db.put('ltx', { ...q, date: t, time: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`, source: 'manual' });
      toast(`已記帳：${[db.get('lcats', row.cat)?.name, row.title].filter(Boolean).join(' ')} $${row.amount}`);
      return;
    }
    db.put('tasks', { title: v, notes: '', date: t, end_date: null, start_time: null, end_time: null, status: 'todo', priority: 0, tag_ids: [], reminders: [] });
    document.getElementById('quick')?.focus();
  };

  el.replaceChildren(h('div', { class: 'home' },
    h('div', { class: 'home-top' },
      heroFrame(),
      h('div', { class: 'home-head' },
      h('div', {}, h('div', { class: 'big-date' }, `${d.getMonth() + 1}月${d.getDate()}日`), h('div', { class: 'muted' }, `星期${WEEK[d.getDay()]}`)),
      h('form', { class: 'quick', onsubmit: e => { e.preventDefault(); addToday(); } }, input,
        h('button', { type: 'submit', class: 'quick-save', title: '儲存', 'aria-label': '儲存' }, icon('save'))))),
    h('div', { class: 'home-grid' },
      h('section', { class: 'block today-block' }, h('h3', {}, '今天'), todayList),
      h('div', { class: 'home-side' },
        h('section', { class: 'block' },
          h('h3', {}, '接下來一週'),
          Object.keys(byDay).length ? Object.entries(byDay).map(([day, list]) => h('div', { class: 'day-group' },
            h('div', { class: 'day-label' }, fmtDate(day)), list.map(x => taskRow(x, { showDate: false })))) : empty('沒有')),
        h('section', { class: 'block' },
          h('h3', {}, '待安排'),
          unscheduled.length ? pending : empty('沒有'),
          h('button', { class: 'add', onclick: openAllTasks }, `顯示全部${unscheduled.length > HOME_LIMIT ? `（還有 ${unscheduled.length - HOME_LIMIT} 項）` : ''}`))))));
}

const HOME_LIMIT = 15;

// 全部任務列表：依建立時間新到舊；可切換只看待安排或所有任務
function openAllTasks() {
  let mode = 'pending';
  const list = h('div', { class: 'all-list' });
  const seg = h('div', { class: 'seg' });
  const render = () => {
    const items = db.tasks(x => mode === 'all' || (!x.date && x.status !== 'done')).sort((a, b) => b.created_at.localeCompare(a.created_at));
    seg.replaceChildren(...[['pending', '待安排'], ['all', '所有任務']].map(([k, l]) =>
      h('button', { class: mode === k ? 'on' : '', onclick: () => { mode = k; render(); } }, l)));
    list.replaceChildren(h('div', { class: 'muted small' }, `${items.length} 項・新到舊`), ...(items.length ? items.map(x => taskRow(x)) : [empty('沒有')]));
  };
  const close = modal(h('div', { class: 'page' },
    h('div', { class: 'page-head' }, seg, h('span', { class: 'spacer' }), h('button', { class: 'icon', onclick: () => close() }, '✕')),
    h('div', { class: 'page-body' }, list)), { cls: 'page-modal' });
  render();
  // 在清單裡勾完成或編輯後即時更新
  db.onChange(() => list.isConnected && render());
}

// 長按（約 0.35 秒）後拖曳排序；手指／滑鼠一開始就移動則視為捲動
function sortable(list, onDrop) {
  let suppress = false;
  list.addEventListener('click', e => { if (suppress) { e.stopPropagation(); e.preventDefault(); suppress = false; } }, true);
  list.addEventListener('contextmenu', e => e.preventDefault());
  list.addEventListener('pointerdown', e => {
    const row = e.target.closest('[data-sort]');
    if (!row || e.button > 0 || e.target.closest('input, button')) return;
    const sx = e.clientX, sy = e.clientY;
    let dragging = false;
    const timer = setTimeout(() => { dragging = true; row.classList.add('lifting'); navigator.vibrate?.(15); }, 350);
    const blockScroll = ev => { if (dragging) ev.preventDefault(); };
    const move = ev => {
      if (!dragging) { if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) > 8) end(); return; }
      ev.preventDefault();
      const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-sort]');
      if (over && over !== row && over.parentNode === list) {
        const r = over.getBoundingClientRect();
        list.insertBefore(row, ev.clientY > r.top + r.height / 2 ? over.nextSibling : over);
      }
    };
    const end = () => {
      clearTimeout(timer);
      removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', end);
      row.removeEventListener('touchmove', blockScroll);
      row.classList.remove('lifting');
    };
    const up = () => {
      const was = dragging; end();
      if (was) { suppress = true; setTimeout(() => (suppress = false), 300); onDrop([...list.querySelectorAll('[data-sort]')].map(x => x.dataset.sort)); }
    };
    addEventListener('pointermove', move, { passive: false }); addEventListener('pointerup', up); addEventListener('pointercancel', end);
    row.addEventListener('touchmove', blockScroll, { passive: false });
  });
}
