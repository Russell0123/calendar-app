// 課表頁：兩種檢視，可切換、會記住上次用的（預設週行程）
// 週行程：一整週 × 一整天的時間軸，有時間的任務依時間排（打工排班、行程），課程也畫在對應的時段
// 課表：節次 × 星期的格子；每門課連一個科目標籤，當天有該科目的任務會顯示在那堂課裡
import * as db from '../db.js';
import { h, today, parseYmd, addDays, WEEK, taskColor, colorOf } from '../ui.js';
import { openSubject, pickSubject } from '../subject.js';
import { PERIODS } from '../periods.js';
import { occurrences } from '../repeat.js';

let weekStart = null; // 週一

const hasTag = (x, id) => id && x.tag_ids?.includes(id);

// 這科之後的未完成任務（首頁用）
export function courseTasks(c) {
  const t = today();
  return db.tasks(x => x.status !== 'done' && x.date && x.date >= t && hasTag(x, c.tag_id)).sort(db.sortByDate);
}

export const scheduleView = () => db.meta().schedule_view || 'week'; // week | timetable

// 從桌面小工具打開：切到包含這一天的那週（沒給日期＝本週）
export function showWeek(day) {
  if (!day) { weekStart = null; return; }
  weekStart = addDays(day, -((parseYmd(day).getDay() + 6) % 7));
}

export function renderSchedule(el) {
  const t = today();
  if (!weekStart) { const d = parseYmd(t); weekStart = addDays(t, -((d.getDay() + 6) % 7)); }
  if (scheduleView() === 'week') return renderWeek(el);
  const dateOf = day => addDays(weekStart, (day + 6) % 7);
  const courses = db.mine('courses');
  // 週一到週五固定顯示；週末有課才顯示
  const days = [1, 2, 3, 4, 5, ...[6, 0].filter(d => courses.some(c => c.day === d))];
  const move = n => { weekStart = addDays(weekStart, n * 7); renderSchedule(el); };

  const grid = h('div', { class: 'tt', style: { gridTemplateColumns: `var(--tt-label) repeat(${days.length}, minmax(0, 1fr))`, gridTemplateRows: `auto repeat(${PERIODS.length}, minmax(var(--tt-row), auto))` } },
    h('div', { class: 'tt-corner' }),
    days.map((d, i) => {
      const date = dateOf(d);
      return h('div', { class: 'tt-day' + (date === t ? ' today' : ''), style: { gridColumn: i + 2 } },
        h('div', {}, WEEK[d]), h('div', { class: 'tt-date' }, `${+date.slice(5, 7)}/${+date.slice(8)}`));
    }),
    PERIODS.map(([label], p) => h('div', { class: 'tt-period', style: { gridRow: p + 2 } }, label)),
    // 空格：點了新增課程
    days.flatMap((d, i) => PERIODS.map((_, p) => h('div', { class: 'tt-cell', style: { gridColumn: i + 2, gridRow: p + 2 }, onclick: e => pickSubject(e.currentTarget, { day: d, start: p, end: p }) }))),
    courses.filter(c => days.includes(c.day)).map(c => {
      const date = dateOf(c.day);
      const due = occurrences(db.tasks(x => hasTag(x, c.tag_id)), date, date).sort(db.sortByDate);
      // 左邊那條用科目標籤的顏色
      return h('div', { class: 'tt-course', style: { gridColumn: days.indexOf(c.day) + 2, gridRow: `${c.start + 2} / ${c.end + 3}`, borderLeftColor: colorOf(db.get('tags', c.tag_id)?.color)[1] }, onclick: () => openCourse(c) },
        h('div', { class: 'tt-name' }, c.name),
        c.room ? h('div', { class: 'tt-room' }, c.room) : null,
        c.teacher ? h('div', { class: 'tt-teacher' }, c.teacher) : null,
        due.map(x => {
          const [bg, fg] = taskColor(x);
          return h('div', { class: 'tt-task' + (x.status === 'done' ? ' done' : ''), style: { background: bg, color: fg },
            onclick: e => { e.stopPropagation(); window.openTask(x.id, {}, { occ: x._occ }); } }, x.title);
        }));
    }));

  const s = parseYmd(weekStart), e = parseYmd(addDays(weekStart, 6));
  el.replaceChildren(
    h('div', { class: 'page-bar' },
      h('button', { class: 'icon', onclick: () => move(-1) }, '‹'),
      h('b', {}, `${s.getMonth() + 1}/${s.getDate()} – ${e.getMonth() + 1}/${e.getDate()}`),
      h('button', { class: 'icon', onclick: () => move(1) }, '›'),
      h('button', { onclick: () => { weekStart = null; renderSchedule(el); } }, '本週'),
      viewSwitch(),
      h('span', { class: 'spacer' }),
      h('button', { onclick: e => pickSubject(e.currentTarget, { day: parseYmd(t).getDay() || 1, start: 0, end: 0 }) }, '＋ 課程')),
    grid);
}

// 週行程／課表切換（選了就記住，下次打開還是同一種）
const viewSwitch = () => h('div', { class: 'seg' }, [['week', '週行程'], ['timetable', '課表']].map(([k, l]) =>
  h('button', { class: scheduleView() === k ? 'on' : '', onclick: () => db.setMeta({ schedule_view: k }) }, l)));

// ---------- 週行程：週一到週日 × 時間軸 ----------
export const toMin = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const hhmm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

// 一個任務在這週每一天佔的時段（跨日的打工、夜班會拆成兩天）；沒有時間的放「整天」列
export function taskSegments(x, days, push, pushAllDay) {
  const last = x.end_date && x.end_date > x.date ? x.end_date : x.date;
  if (!x.start_time) { days.forEach((d, i) => { if (d >= x.date && d <= last) pushAllDay(i, x); }); return; }
  const s = toMin(x.start_time);
  let endDate = x.date, e;
  if (x.end_date && x.end_date > x.date) { endDate = x.end_date; e = x.end_time ? toMin(x.end_time) : 1440; }
  else if (x.end_time && toMin(x.end_time) > s) e = toMin(x.end_time);
  else if (x.end_time) { endDate = addDays(x.date, 1); e = toMin(x.end_time); } // 結束時間比開始早＝隔天（夜班）
  else e = Math.min(1440, s + 60);                                              // 沒填結束時間：先畫一小時
  days.forEach((d, i) => {
    if (d < x.date || d > endDate) return;
    const a = d === x.date ? s : 0, b = d === endDate ? e : 1440;
    if (b > a) push(i, { a, b, x });
  });
}

// 同一天重疊的項目並排：每一群互相重疊的分成幾欄
function layout(items) {
  items.sort((p, q) => p.a - q.a || q.b - p.b);
  let group = [], end = -1;
  const flush = () => { const cols = Math.max(...group.map(g => g.col)) + 1; group.forEach(g => (g.cols = cols)); group = []; };
  for (const it of items) {
    if (it.a >= end && group.length) flush();
    const used = new Set(group.filter(g => g.b > it.a).map(g => g.col));
    let c = 0; while (used.has(c)) c++;
    it.col = c; group.push(it); end = Math.max(end, it.b);
  }
  if (group.length) flush();
  return items;
}

function renderWeek(el) {
  const t = today();
  const days = [...Array(7)].map((_, i) => addDays(weekStart, i));
  const move = n => { weekStart = addDays(weekStart, n * 7); renderSchedule(el); };

  const timed = days.map(() => []), allDay = days.map(() => []);
  for (const x of occurrences(db.tasks(x => !x.hide_cal), days[0], days[6]).sort(db.sortByDate))
    taskSegments(x, days, (i, seg) => timed[i].push(seg), (i, task) => allDay[i].push(task));
  // 課程也畫上去（依節次的時間），方便看排班有沒有撞課
  for (const c of db.mine('courses')) {
    const i = (c.day + 6) % 7;
    timed[i].push({ a: toMin(PERIODS[c.start][1]), b: toMin(PERIODS[c.end][2]), course: c });
  }

  // 顯示一整天 0–24 點；第一次打開時自動捲到早上 7 點
  const from = 0, to = 24;
  const hours = [...Array(to - from)].map((_, i) => from + i);
  const now = new Date(), nowMin = now.getHours() * 60 + now.getMinutes();
  const top = m => `calc(${(m - from * 60) / 60} * var(--wv-h))`;

  const head = h('div', { class: 'wv-head' }, h('div', { class: 'wv-corner' }),
    days.map(d => { const w = parseYmd(d).getDay(); return h('div', { class: 'tt-day' + (d === t ? ' today' : '') }, h('div', {}, WEEK[w]), h('div', { class: 'tt-date' }, `${+d.slice(5, 7)}/${+d.slice(8)}`)); }));

  const allDayRow = allDay.some(a => a.length) ? h('div', { class: 'wv-allday' }, h('div', { class: 'wv-label' }, '整天'),
    allDay.map((list, i) => h('div', { class: 'wv-allday-cell' + (days[i] === t ? ' today' : '') }, list.map(x => {
      const [bg, fg] = taskColor(x);
      return h('div', { class: 'wv-chip' + (x.status === 'done' ? ' done' : ''), style: { background: bg, color: fg }, onclick: () => window.openTask(x.id, {}, { occ: x._occ }) }, x.title);
    })))) : null;

  const body = h('div', { class: 'wv-body', style: { '--wv-rows': hours.length } },
    h('div', { class: 'wv-hours' }, hours.map(hr => h('div', { class: 'wv-hour' }, hr % 24 + ':00'))),
    days.map((d, i) => {
      const col = h('div', { class: 'wv-col' + (d === t ? ' today' : ''),
        // 點空白處＝在那個整點新增一小時的任務
        onclick: e => {
          if (e.target !== col) return;
          const m = Math.max(0, Math.min(23, from + Math.floor((e.offsetY / col.clientHeight) * hours.length))) * 60;
          window.openTask(null, { date: d, start_time: hhmm(m), end_time: hhmm(Math.min(m + 60, 23 * 60 + 55)) });
        } });
      for (const it of layout(timed[i])) {
        const style = { top: top(it.a), height: `max(18px, calc(${(it.b - it.a) / 60} * var(--wv-h) - 2px))`,
          left: `calc(${it.col / it.cols * 100}% + 1px)`, width: `calc(${100 / it.cols}% - 2px)` };
        // 課程和任務同一種樣子：白底＋左邊一條標籤顏色（課程用它的科目標籤）
        const c = it.course;
        const bar = c ? colorOf(db.get('tags', c.tag_id)?.color)[1] : taskColor(it.x)[1];
        col.append(h('div', { class: 'wv-ev' + (!c && it.x.status === 'done' ? ' done' : ''), style: { ...style, borderLeftColor: bar },
          onclick: () => (c ? openCourse(c) : window.openTask(it.x.id, {}, { occ: it.x._occ })) },
          h('b', {}, c ? c.name : it.x.title),
          c ? (c.room ? h('span', {}, c.room) : null) : h('span', { class: 'wv-time' }, `${hhmm(it.a)}–${it.b >= 1440 ? '24:00' : hhmm(it.b)}`)));
      }
      if (d === t && nowMin >= from * 60 && nowMin < to * 60) col.append(h('div', { class: 'wv-now', style: { top: top(nowMin) } }));
      return col;
    }));

  const s = parseYmd(days[0]), e = parseYmd(days[6]);
  el.replaceChildren(
    h('div', { class: 'page-bar' },
      h('button', { class: 'icon', onclick: () => move(-1) }, '‹'),
      h('b', {}, `${s.getMonth() + 1}/${s.getDate()} – ${e.getMonth() + 1}/${e.getDate()}`),
      h('button', { class: 'icon', onclick: () => move(1) }, '›'),
      h('button', { onclick: () => { weekStart = null; renderSchedule(el); } }, '本週'),
      viewSwitch()),
    h('div', { class: 'wv' }, head, allDayRow, body));
  // 第一次打開時讓 7:00 那一格剛好接在星期列下面（版面還沒排好就下一格畫面再試）
  if (!scrolled) {
    const tryScroll = n => {
      if (scrolled || !body.isConnected) return;
      // 7:00 的格線位置；星期列捲動後會黏在上面，所以先捲一次、再依黏住後的位置補正
      const line = () => body.getBoundingClientRect().top + 7 * body.querySelector('.wv-hour').offsetHeight;
      if (el.clientHeight && line() > head.getBoundingClientRect().bottom) {
        el.scrollTop += line() - head.getBoundingClientRect().bottom;
        el.scrollTop += line() - head.getBoundingClientRect().bottom;
        scrolled = el.scrollTop > 0;
      }
      if (!scrolled && n) requestAnimationFrame(() => tryScroll(n - 1));
    };
    requestAnimationFrame(() => tryScroll(120));
  }
}
let scrolled = false;

// 點課程＝打開它的科目頁（舊資料沒有科目標籤的，先用課名補一個）
function openCourse(c) {
  if (!db.get('tags', c.tag_id)) db.put('courses', { id: c.id, tag_id: db.ensureSubjectTag(c.name) });
  openSubject(db.get('courses', c.id).tag_id);
}
