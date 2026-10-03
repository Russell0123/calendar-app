// 手機提醒（只在 Android App 裡運作；網頁版不做事）
// 每次資料變動後，把接下來 60 天內的提醒重新排進手機的鬧鐘系統：App 關掉、沒網路也會準時跳
import * as db from './db.js';
import { reminderList } from './reminders.js';

export const isApp = () => !!window.Capacitor?.isNativePlatform?.();

const DAYS_AHEAD = 60;
const MAX = 400; // Android 每個 App 的鬧鐘數量有上限，留一點空間

let LN = null, timer = null;

export async function initNotifications() {
  if (!isApp()) return;
  const { registerPlugin } = await import('../vendor/capacitor.js');
  LN = registerPlugin('LocalNotifications');
  await LN.requestPermissions().catch(() => {});
  // 點通知 → 打開那個任務
  LN.addListener('localNotificationActionPerformed', e => {
    const id = e.notification?.extra?.taskId;
    if (id && db.get('tasks', id)) window.openTask(id);
  });
  // App 開著時跳通知：馬上記進鈴鐺通知列表
  LN.addListener('localNotificationReceived', () => import('./inbox.js').then(m => m.refresh()));
  db.onChange(() => { clearTimeout(timer); timer = setTimeout(reschedule, 1500); });
  reschedule();
}

// 通知權限與「準時提醒」權限狀態（給設定頁顯示）
export async function status() {
  if (!LN) return null;
  const p = await LN.checkPermissions().catch(() => ({}));
  const exact = await LN.checkExactNotificationSetting?.().catch(() => null);
  return { notify: p.display, exact: exact?.exact_alarm };
}
export const openExactSetting = () => LN?.changeExactNotificationSetting?.();
export const askPermission = () => LN?.requestPermissions();

// 文字 id → 通知需要的正整數 id
const intId = s => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h) || 1; };

export async function reschedule() {
  if (!LN) return;
  const now = Date.now();
  // 設定裡關掉手機通知：清掉已排的，不再排新的（鈴鐺通知列表照常記錄）
  const list = db.meta().notify_off ? [] : reminderList(now + 1, now + DAYS_AHEAD * 864e5 + 1).slice(0, MAX).map(r => ({
    id: intId(r.key), title: r.title, body: r.body,
    schedule: { at: new Date(r.at), allowWhileIdle: true }, extra: { taskId: r.taskId },
  }));
  try {
    const pending = await LN.getPending();
    if (pending.notifications?.length) await LN.cancel({ notifications: pending.notifications.map(n => ({ id: n.id })) });
    if (list.length) await LN.schedule({ notifications: list });
  } catch (e) { console.warn('排提醒失敗', e); }
}
