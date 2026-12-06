// 科目頁：課程綁在「科目」分組的標籤上
// 一個科目＝一個標籤（名稱、顏色、筆記），底下有每週的上課時段（星期、節次、教室、老師）
// 課表與週行程上的課都從這裡來；任務加上這個標籤，就會出現在那堂課裡
import * as db from './db.js';
import { h, modal, popover, ask, confirmBox, COLORS, WEEK } from './ui.js';
import { selectButton } from './pickers.js';
import { PERIODS } from './periods.js';

export const SUBJECT = '科目';
const DAYS = [1, 2, 3, 4, 5, 6, 0].map(n => [n, '週' + WEEK[n]]);
const PERIOD_OPTS = PERIODS.map(([l], i) => [i, `第 ${l} 節`]);

export const slotsOf = tagId => db.mine('courses', c => c.tag_id === tagId)
  .sort((a, b) => ((a.day + 6) % 7) - ((b.day + 6) % 7) || a.start - b.start);

// 「週一 1–2 節、週三 3 節」
export const slotSummary = tagId => slotsOf(tagId).map(c =>
  `週${WEEK[c.day]} ${PERIODS[c.start][0]}${c.end > c.start ? '–' + PERIODS[c.end][0] : ''} 節`).join('、');

// 新增一個時段（教室、老師沿用這科最後一個時段的）
function addSlot(tag, preset = {}) {
  const last = slotsOf(tag.id).at(-1);
  db.put('courses', { name: last?.name || tag.name, tag_id: tag.id, day: 1, start: 0, end: 0, room: last?.room || '', teacher: last?.teacher || '', notes: '', ...preset });
}

// 從課表空格或「＋ 課程」：選一個科目（或建立新科目），在那個時段加一堂課
export function pickSubject(anchor, preset) {
  const subjects = db.tags().filter(t => t.group === SUBJECT);
  const p = popover(anchor, h('div', { class: 'menu' },
    h('div', { class: 'muted small pad' }, `週${WEEK[preset.day]} 第 ${PERIODS[preset.start][0]} 節加上哪一科？`),
    subjects.map(t => h('div', { class: 'menu-row', onclick: () => { p.close(); addSlot(t, preset); openSubject(t.id); } }, t.name)),
    subjects.length ? h('div', { class: 'menu-sep' }) : null,
    h('div', { class: 'menu-row', onclick: () => {
      p.close();
      ask(anchor, '科目名稱（例：微積分）', '', name => {
        const id = db.ensureSubjectTag(name);
        addSlot(db.get('tags', id), preset);
        openSubject(id);
      });
    } }, '＋ 新科目')), { width: 240 });
}

export function openSubject(tagId) {
  const tag = () => db.get('tags', tagId);
  if (!tag()) return;
  const body = h('div', { class: 'page-body' });
  const close = modal(h('div', { class: 'page' },
    h('div', { class: 'page-head' }, h('span', { class: 'muted small' }, '科目'), h('span', { class: 'spacer' }),
      h('button', { class: 'icon', onclick: () => {
        const n = slotsOf(tagId).length;
        confirmBox(`刪除科目「${tag().name}」？${n ? `它的 ${n} 個上課時段會一起刪除，` : ''}任務上的這個標籤也會拿掉（任務本身保留）。`, () => { close(); db.remove('tags', tagId); });
      } }, '刪除'),
      h('button', { class: 'icon', onclick: () => close() }, '✕')),
    body,
    h('div', { class: 'page-foot' },
      h('button', { onclick: () => { close(); window.openTask(null, { tag_ids: [tagId] }); } }, '＋ 這科的任務'),
      h('span', { class: 'spacer' }),
      h('button', { class: 'primary', onclick: () => close() }, '完成'))), { cls: 'page-modal' });

  const prop = (k, v) => h('div', { class: 'prop' }, h('div', { class: 'prop-k' }, k), v);

  function render() {
    const t = tag();
    if (!t) return close();
    const title = h('input', { class: 'page-title', value: t.name, placeholder: '科目名稱',
      onchange: e => { const v = e.target.value.trim(); if (v) db.renameTag(tagId, v); else e.target.value = t.name; } });

    const colors = h('div', { class: 'chips' }, Object.entries(COLORS).map(([k, [bg, fg, label]]) =>
      h('span', { class: 'chip color-pick' + (t.color === k ? ' on' : ''), style: { background: bg, color: fg }, title: label + '色',
        onclick: () => { db.put('tags', { id: tagId, color: k }); render(); } }, label)));

    // 每個時段一列：星期、節次、教室、老師、刪除
    const slots = slotsOf(tagId).map(c => {
      const set = patch => db.put('courses', { id: c.id, ...patch });
      const inp = (k, ph) => h('input', { class: 'bare slot-in', placeholder: ph, value: c[k] || '', onchange: e => set({ [k]: e.target.value.trim() }) });
      return h('div', { class: 'slot' },
        h('div', { class: 'row wrap' },
          selectButton(DAYS, c.day, v => set({ day: v }), { width: 120 }),
          selectButton(PERIOD_OPTS, c.start, v => set({ start: v, end: Math.max(v, c.end) }), { width: 140 }), '到',
          selectButton(PERIOD_OPTS, c.end, v => set({ end: Math.max(v, c.start) }), { width: 140 }),
          h('span', { class: 'spacer' }),
          h('button', { class: 'icon', title: '刪除這個時段', onclick: () => db.remove('courses', c.id) }, '✕')),
        h('div', { class: 'row wrap slot-more' }, inp('room', '教室'), inp('teacher', '老師')));
    });

    // 全名：課表上顯示的課名，可以跟標籤不同（標籤「化反」、全名「化學反應工程」）
    const fullName = h('input', { class: 'bare', placeholder: t.name, value: slotsOf(tagId).find(c => c.name !== t.name)?.name || '',
      onchange: e => { const v = e.target.value.trim() || t.name; slotsOf(tagId).forEach(c => db.put('courses', { id: c.id, name: v })); } });

    body.replaceChildren(
      title,
      h('div', { class: 'props' },
        prop('全名', fullName),
        prop('顏色', colors),
        prop('上課時段', h('div', { class: 'slots' }, slots.length ? slots : h('span', { class: 'blank' }, '還沒有排課'),
          h('button', { class: 'add', onclick: () => addSlot(t) }, '＋ 新增時段')))),
      h('textarea', { class: 'page-notes', placeholder: '筆記…', value: t.notes || '', onchange: e => db.put('tags', { id: tagId, notes: e.target.value }) }));
  }
  render();
  // 資料變動（例如改了時段、另一台裝置同步過來）就重畫；正在打字時先不動，視窗關掉後停止
  const onData = () => {
    if (!body.isConnected) return db.offChange(onData);
    if (!body.contains(document.activeElement) || !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) render();
  };
  db.onChange(onData);
}
