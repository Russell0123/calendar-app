// 鈴鐺通知列表：記下已經到時間的提醒，保留最近兩週
// 只存在這台裝置（localStorage），不會同步到雲端；App 關著時跳的提醒，下次打開會補記
import * as db from './db.js';
import { h, popover, fmtDate, ymd, toast } from './ui.js';
import { reminderList } from './reminders.js';
import { icon } from './icons.js';

const KEY = 'calapp.inbox';
const KEEP = 14 * 864e5;

let box = load();
const unread = () => box.items.filter(x => !x.read).length;

function load() {
  try { const b = JSON.parse(localStorage.getItem(KEY)); if (b?.items) return b; } catch {}
  return { last: null, items: [] };
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(box)); } catch {}
  renderBell();
}

// 把上次檢查到現在之間到時間的提醒加進列表；任務或那一次已經刪掉（或超過兩週）的從列表拿掉
export function refresh() {
  const now = Date.now();
  const from = Math.max(box.last ?? 0, now - KEEP);
  const all = reminderList(now - KEEP, now + 1);  // 依目前資料，最近兩週應該跳過的所有提醒
  const valid = new Set(all.map(r => r.key));
  const have = new Set(box.items.map(x => x.key));
  // 第一次使用時補上最近兩週的，但先當作已讀，不會一打開就一堆未讀
  const fresh = all.filter(r => r.at >= from && !have.has(r.key)).map(r => ({ ...r, read: box.last == null }));
  const before = box.items.length;
  box.items = [...box.items.filter(x => valid.has(x.key)), ...fresh];
  box.last = now + 1;
  if (fresh.length || box.items.length !== before) save();
  else try { localStorage.setItem(KEY, JSON.stringify(box)); } catch {}
}

// ready：第一次雲端同步完成。先等它，免得用手機上還沒更新的舊資料（例如已在別台刪掉的任務）補記通知
export async function startInbox(ready = Promise.resolve()) {
  await Promise.race([ready, new Promise(r => setTimeout(r, 8000))]);
  refresh();
  setInterval(refresh, 30e3); // 開著的時候半分鐘檢查一次
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
}

// 右上角鈴鐺：同一顆按鈕重複使用（頂欄重繪時不會關掉打開中的列表），有未讀時顯示數字
const bell = h('button', { class: 'icon bell', title: '通知', onclick: () => openInbox(bell) });
function renderBell() {
  const n = unread();
  bell.setAttribute('aria-label', n ? `通知（${n} 則未讀）` : '通知');
  bell.replaceChildren(icon('bell'), n ? h('span', { class: 'badge' }, n > 99 ? '99+' : n) : null);
}
renderBell();
export const bellButton = () => bell;

const hm = ms => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

function openInbox(anchor) {
  refresh();
  const items = [...box.items].sort((a, b) => b.at - a.at);
  const wasUnread = new Set(items.filter(x => !x.read).map(x => x.key));
  const list = h('div', { class: 'inbox-list' });
  let day = null;
  for (const x of items) {
    const d = ymd(new Date(x.at));
    if (d !== day) { day = d; list.append(h('div', { class: 'inbox-day' }, d === ymd(new Date()) ? '今天' : fmtDate(d))); }
    list.append(h('div', { class: 'inbox-row' + (wasUnread.has(x.key) ? ' new' : ''), onclick: () => {
      p.close();
      if (db.get('tasks', x.taskId)) return window.openTask(x.taskId);
      // 任務已經刪除：直接從列表拿掉
      box.items = box.items.filter(y => y.taskId !== x.taskId); save();
      toast('這個任務已經刪除，已從通知列表移除');
    } },
      h('span', { class: 'inbox-time' }, hm(x.at)),
      h('div', { class: 'inbox-main' }, h('div', { class: 'inbox-title' }, x.title || '（未命名）'), h('div', { class: 'inbox-body' }, x.body))));
  }
  const p = popover(anchor, h('div', { class: 'inbox' },
    h('div', { class: 'inbox-head' }, h('b', {}, '通知'), h('span', { class: 'spacer' }),
      items.length ? h('button', { class: 'link', onclick: () => { box.items = []; save(); p.close(); } }, '清除全部') : null),
    items.length ? list : h('div', { class: 'empty pad' }, '最近兩週沒有通知')), { width: 340 });
  // 打開就算已讀
  if (wasUnread.size) { box.items.forEach(x => (x.read = true)); save(); }
}
