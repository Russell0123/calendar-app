// 記帳資料：查詢、統計、預設分類／帳戶、代墊
// 資料表（都綁帳號、不綁行事曆）：
//   ltx       交易   date time type(expense|income|transfer) amount currency? fx? cat account to_account?
//                    title note splits?[{name,amount,settled?}]（代墊標註：別人欠我，不另記進出帳） source ref? invoice?
//   lcats     分類   type(expense|income) name color meal?(早午晚餐等，給 AI 判斷餐數) order archived
//   laccounts 帳戶   name kind initial order archived
//   lbudgets  預算   month(''＝每月) cat(''＝總預算) amount
//   lreviews  待確認 kind(missing|check|meal|split) date title body amount tx_id? draft? choices?[] status(open|answered|done) answer?
//   lsettings 設定   id='ledger' ask_transfer ask_meal_ratio ask_meal_min max_questions
import * as db from '../db.js';
import { today, addDays, parseYmd } from '../ui.js';

const EPOCH = '1970-01-01T00:00:00.000Z';

// 預設分類：固定 id、時間戳記設在 1970 年 → 雲端只要有任何修改都會蓋過它，多台裝置也不會重複
export const DEFAULT_CATS = [
  ['lc_breakfast', 'expense', '早餐', 'orange', true], ['lc_lunch', 'expense', '午餐', 'red', true], ['lc_dinner', 'expense', '晚餐', 'brown', true],
  ['lc_drink', 'expense', '飲品', 'pink', false], ['lc_snack', 'expense', '點心', 'yellow', true], ['lc_transport', 'expense', '交通', 'blue', false],
  ['lc_shopping', 'expense', '購物', 'purple', false], ['lc_daily', 'expense', '日用品', 'green', false], ['lc_fun', 'expense', '娛樂', 'yellow', false],
  ['lc_home', 'expense', '居住', 'darkgray', false], ['lc_phone', 'expense', '電信', 'blue', false], ['lc_study', 'expense', '學習', 'green', false],
  ['lc_social', 'expense', '社交', 'pink', false], ['lc_medical', 'expense', '醫療', 'red', false], ['lc_fee', 'expense', '手續費', 'gray', false],
  ['lc_other', 'expense', '其他', 'gray', false],
  ['lc_allowance', 'income', '零用錢', 'green', false], ['lc_salary', 'income', '薪資', 'blue', false], ['lc_scholar', 'income', '獎學金', 'purple', false],
  ['lc_prize', 'income', '發票中獎', 'red', false], ['lc_refund', 'income', '退款', 'gray', false], ['lc_other_in', 'income', '其他收入', 'gray', false],
];
export const DEFAULT_ACCOUNTS = [['la_cash', '現金', 'cash'], ['la_post', '郵局', 'bank'], ['la_easy', '悠遊付', 'ewallet'], ['la_line', 'LINE Pay', 'ewallet']];
export const DEFAULT_SETTINGS = { id: 'ledger', ask_transfer: 3000, ask_meal_ratio: 2, ask_meal_min: 250, max_questions: 8 };

export function ensureDefaults() {
  const rows = [];
  DEFAULT_CATS.forEach(([id, type, name, color, meal], i) => { if (!db.everExisted('lcats', id)) rows.push(['lcats', { id, type, name, color, meal, order: i }]); });
  DEFAULT_ACCOUNTS.forEach(([id, name, kind], i) => { if (!db.everExisted('laccounts', id)) rows.push(['laccounts', { id, name, kind, initial: 0, order: i }]); });
  if (!db.everExisted('lsettings', 'ledger')) rows.push(['lsettings', { ...DEFAULT_SETTINGS }]);
  if (rows.length) db.seed(rows, EPOCH);
}

// ---------- 基本查詢 ----------
const byOrder = (a, b) => (a.order ?? 0) - (b.order ?? 0);
export const cats = type => db.all('lcats', c => !c.archived && (!type || c.type === type)).sort(byOrder);
export const cat = id => db.get('lcats', id);
export const accounts = (all = false) => db.all('laccounts', a => all || !a.archived).sort(byOrder);
export const account = id => db.get('laccounts', id);
export const settings = () => ({ ...DEFAULT_SETTINGS, ...(db.get('lsettings', 'ledger') || {}) });
export const txs = pred => db.all('ltx', pred);
export const reviews = (status = 'open') => db.all('lreviews', r => status === 'all' || r.status === status)
  .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.created_at || '').localeCompare(a.created_at || ''));
export const txIn = (from, to, pred) => txs(t => t.date >= from && t.date <= to && (!pred || pred(t)));

// 換算台幣
export const twd = t => (Number(t.amount) || 0) * (t.currency && t.currency !== 'TWD' ? (Number(t.fx) || 1) : 1);
// 代墊出去的部分（台幣）
export const lentOf = t => (t.splits || []).reduce((s, x) => s + (Number(x.amount) || 0), 0) * (twd(t) / (Number(t.amount) || 1));
// 自己實際負擔的支出（扣掉代墊）
export const ownOf = t => t.type === 'expense' ? Math.max(0, twd(t) - lentOf(t)) : twd(t);

/** 加總：支出算自己負擔的部分；收入不含還款 */
export function total(list, type) {
  return list.reduce((s, t) => s + (t.type === type ? (type === 'expense' ? ownOf(t) : twd(t)) : 0), 0);
}
export function groupBy(list, key) {
  const m = new Map();
  list.forEach(t => { const k = key(t); if (!m.has(k)) m.set(k, []); m.get(k).push(t); });
  return m;
}

// ---------- 帳戶餘額 ----------
export function balances() {
  const bal = {};
  db.all('laccounts').forEach(a => { bal[a.id] = Number(a.initial) || 0; });
  txs().forEach(t => {
    const a = twd(t);
    // 代墊只是標註：帳戶只扣自己負擔的部分，別人還錢也不另記
    if (t.type === 'expense') bal[t.account] = (bal[t.account] || 0) - ownOf(t);
    else if (t.type === 'income' || t.type === 'repay') bal[t.account] = (bal[t.account] || 0) + a;
    else if (t.type === 'transfer') { bal[t.account] = (bal[t.account] || 0) - a; bal[t.to_account] = (bal[t.to_account] || 0) + a; }
  });
  return bal;
}

// ---------- 代墊：誰還欠我多少（只是標註；勾「已還」就不再列入） ----------
export function people() {
  const map = new Map();
  txs(t => t.type === 'expense').forEach(t => {
    const ratio = twd(t) / (Number(t.amount) || 1);
    (t.splits || []).forEach((sp, i) => {
      if (!sp.name) return;
      const name = sp.name.trim();
      if (!map.has(name)) map.set(name, { name, owe: 0, settled: 0, items: [] });
      const p = map.get(name), amt = (Number(sp.amount) || 0) * ratio;
      if (sp.settled) p.settled += amt; else p.owe += amt;
      p.items.push({ t, i, amount: amt, settled: !!sp.settled });
    });
  });
  return [...map.values()].map(p => ({ ...p, owe: Math.round(p.owe * 100) / 100 })).sort((a, b) => b.owe - a.owe || a.name.localeCompare(b.name));
}
/** 把某一筆的某個代墊標成已還／未還 */
export function setSettled(t, i, settled) {
  const splits = (t.splits || []).map((x, j) => (j === i ? { ...x, settled } : x));
  db.put('ltx', { id: t.id, splits });
}

// ---------- 預算 ----------
export function budgetsFor(month) {
  const pick = {};
  db.all('lbudgets', b => !b.month).forEach(b => { pick[b.cat || ''] = b; });
  db.all('lbudgets', b => b.month === month).forEach(b => { pick[b.cat || ''] = b; });
  return pick;
}

// ---------- 日期 ----------
export const monthOf = s => s.slice(0, 7);
export const monthEnd = m => { const [y, mm] = m.split('-').map(Number); const d = new Date(y, mm, 0); return `${m}-${String(d.getDate()).padStart(2, '0')}`; };
export const daysIn = m => Number(monthEnd(m).slice(8));
export const addMonths = (m, n) => { const [y, mm] = m.split('-').map(Number); const d = new Date(y, mm - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
export const thisMonth = () => monthOf(today());
export { today, addDays, parseYmd };

// ---------- 顯示 ----------
export const money = (n, sign = false) => {
  n = Math.round((Number(n) || 0) * 100) / 100;
  const s = Math.abs(n).toLocaleString('zh-TW', { maximumFractionDigits: 2 });
  return (n < 0 ? '−' : sign && n > 0 ? '+' : '') + '$' + s;
};
export const txTitle = t => t.title || (t.type === 'transfer' ? '轉帳' : cat(t.cat)?.name || '未分類');

// ---------- 首頁快速輸入：「午餐 120」「$80 飲品」「晚餐120 現金」 ----------
// 有金額才算記帳；分類名稱出現在文字裡就用那個分類，帳戶名稱同理
// strict：沒有 $／元／塊、也沒提到分類或帳戶名稱時不算記帳（避免「讀第5章」變成一筆帳）
export function parseQuick(text, { strict = false } = {}) {
  const s = String(text || '').trim();
  // 取最後一個「獨立」的數字當金額（「7-11 午餐 120」→ 120），前面可以有 $，後面可以有 元／塊；
  // 數字後面緊接著文字的是名稱的一部分（「50嵐」「7-11」的 7），不算
  const nums = [...s.matchAll(/(?:NT\$|\$|＄)?\s*(\d+(?:\.\d+)?)\s*(?:元|塊)?(?=$|[\s,，。])/gi)];
  if (!nums.length) return null;
  const m = nums[nums.length - 1];
  const amount = Number(m[1]);
  if (!(amount > 0)) return null;
  const rest = (s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim();
  const isIncome = /收入|薪水|薪資|零用錢|獎學金|退款|中獎/.test(rest);
  const pool = cats(isIncome ? 'income' : 'expense');
  const c = pool.filter(x => rest.includes(x.name)).sort((a, b) => b.name.length - a.name.length)[0];
  const a = accounts().filter(x => rest.includes(x.name)).sort((p, q) => q.name.length - p.name.length)[0];
  if (strict && !/[\$＄元塊]|NT/i.test(s) && !c && !a) return null;
  let title = rest;
  if (c) title = title.replace(c.name, '');
  if (a) title = title.replace(a.name, '');
  title = title.replace(/\s+/g, ' ').trim();
  return { type: isIncome ? 'income' : 'expense', amount, cat: c?.id || (isIncome ? 'lc_other_in' : guessMealCat()), account: a?.id || lastAccount(), title: title === c?.name ? '' : title };
}
// 沒寫分類時依時間猜餐別：10 點前早餐、10–15 午餐、15–17 點心、17 點後晚餐
export function guessMealCat(time = new Date()) {
  const h = time.getHours();
  const id = h < 10 ? 'lc_breakfast' : h < 15 ? 'lc_lunch' : h < 17 ? 'lc_snack' : 'lc_dinner';
  return cat(id) ? id : (cats('expense')[0]?.id || '');
}
export function lastAccount() {
  const last = txs().sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))[0];
  return last?.account || accounts()[0]?.id || '';
}
