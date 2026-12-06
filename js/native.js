// Android App 專用：返回鍵、桌面小工具的資料
import * as db from './db.js';
import { registerPlugin } from '../vendor/capacitor.js';
import { occurrences } from './repeat.js';
import { taskColor, colorOf, ymd, addDays } from './ui.js';
import { taskSegments, toMin } from './pages/schedule.js';
import { PERIODS } from './periods.js';

const App = registerPlugin('App');
const Widget = registerPlugin('WidgetBridge');

export function initNative() {
  // 返回鍵：先關選單 → 再關視窗（會照常自動儲存）→ 不在首頁就回首頁 → 在首頁才離開 App
  App.addListener('backButton', () => {
    const pops = document.querySelectorAll('.pop');
    if (pops.length) return pops[pops.length - 1]._close?.();
    if (document.querySelector('.modal-bg')) return history.back();
    if (window.appNav.current() !== window.appNav.HOME) return window.appNav.home();
    App.exitApp();
  });

  // 桌面小工具：資料一變就把前後幾個月的任務交給小工具
  let timer = 0;
  const push = () => { clearTimeout(timer); timer = setTimeout(sendWidget, 800); };
  db.onChange(push);
  App.addListener('resume', push);
  push();

  // App 開著時點小工具：直接切到月曆（點某一天就選到那天）
  App.addListener('appUrlOpen', ({ url }) => openFromWidget(url));
}

// 點小工具的網址：月曆 catlandar://calendar?d=2026-09-29（某一天）或 ?m=2026-09（標題列）；週行程 catlandar://schedule?d=…
function openFromWidget(url) {
  const day = url?.match(/[?&]d=(\d{4}-\d{2}-\d{2})/)?.[1], month = url?.match(/[?&]m=(\d{4}-\d{2})/)?.[1];
  if (url?.startsWith('catlandar://calendar')) { closePops(); window.showCalendar(day, month); return true; }
  if (url?.startsWith('catlandar://schedule')) { closePops(); window.showSchedule(day); return true; }
  return false;
}
const closePops = () => document.querySelectorAll('.pop').forEach(p => p._close?.());

// App 是被小工具叫起來的嗎？是的話跳過開場動畫直接開月曆
export async function launchFromWidget() {
  const res = await Promise.race([App.getLaunchUrl().catch(() => null), new Promise(r => setTimeout(r, 400))]);
  return !!res?.url && openFromWidget(res.url);
}

function sendWidget() {
  const now = new Date();
  const from = ymd(new Date(now.getFullYear(), now.getMonth() - 3, 1));
  const to = ymd(new Date(now.getFullYear(), now.getMonth() + 5, 0));
  // 小工具外觀跟 App 的主題色一樣
  const neon = db.meta().accent === 'neon';
  const days = {};
  for (const x of occurrences(db.tasks(x => !x.hide_cal), from, to).sort(db.sortByDate)) {
    const [bg, fg] = taskColor(x);
    const end = (x.end_date || x.date) > to ? to : (x.end_date || x.date);
    // 跨日任務每一天都顯示
    for (let d = x.date < from ? from : x.date; d <= end; d = addDays(d, 1))
      (days[d] ??= []).push([x.title, bg, fg, x.status === 'done' ? 1 : 0]);
  }
  // 週行程小工具：每天有時間的任務（跨日的拆開），加上每週固定的課
  const dates = [];
  for (let d = from; d <= to; d = addDays(d, 1)) dates.push(d);
  const timed = {};
  for (const x of occurrences(db.tasks(x => !x.hide_cal && x.start_time), from, to)) {
    const bar = taskColor(x)[1];
    taskSegments(x, dates, (i, s) => (timed[dates[i]] ??= []).push([s.a, s.b, x.title, bar, x.status === 'done' ? 1 : 0]), () => {});
  }
  const courses = db.mine('courses').map(c => [c.day, toMin(PERIODS[c.start][1]), toMin(PERIODS[c.end][2]), c.name, colorOf(db.get('tags', c.tag_id)?.color)[1]]);
  Widget.update({ data: JSON.stringify({ mode: 'light', neon, days, week: { timed, courses } }) }).catch(() => {});
}
