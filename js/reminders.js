// 提醒時間計算：手機通知與鈴鐺通知列表共用同一套規則
// 提前 N 分鐘；沒設時間的任務用預設提醒時間；重複任務每一次分開算；已完成的不提醒
import * as db from './db.js';
import { fmtWhen, ymd } from './ui.js';
import { occurrences } from './repeat.js';

const LABEL = { 0: '現在', 10: '10 分鐘後', 60: '1 小時後', 180: '3 小時後', 1440: '明天', 2880: '後天', 4320: '3 天後', 10080: '1 週後' };

// [from, to) 之間該跳的提醒（毫秒時間），依時間排序
export function reminderList(from, to) {
  const fallback = db.meta().default_remind_time || '09:00';
  const out = [];
  // 所有行事曆的任務都算；提醒最多提前一週，所以任務日期往後多抓 8 天
  const tasks = db.all('tasks', x => x.date && (x.reminders?.length || x.remind_at?.length));
  for (const t of occurrences(tasks, ymd(new Date(from - 864e5)), ymd(new Date(to + 8 * 864e5)))) {
    if (t.status === 'done') continue;
    const [y, m, d] = t.date.split('-').map(Number);
    const [hh, mm] = (t.start_time || fallback).split(':').map(Number);
    const at = new Date(y, m - 1, d, hh, mm).getTime();
    const key = t.id + '|' + (t._occ || '');
    const add = (fire, tag, label) => {
      if (fire < from || fire >= to) return;
      out.push({ key: key + '|' + tag, at: fire, title: t.title, body: [label, fmtWhen(t)].join('・'), taskId: t.id });
    };
    for (const before of t.reminders || []) add(at - before * 60e3, before, LABEL[before] ?? `${before} 分鐘後`);
    // 指定時間的提醒只跟著原本那一次（重複任務的後續幾次不會重複跳）
    if (!t._occ || t._occ === db.get('tasks', t.id)?.date)
      for (const a of t.remind_at || []) add(new Date(a).getTime(), 'at' + a, '提醒');
  }
  return out.sort((a, b) => a.at - b.at);
}
