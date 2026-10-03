// 重複任務展開：跟 App 的 js/repeat.js 同一套規則（修改時兩邊要一起改）
// 日期一律是 'YYYY-MM-DD' 字串，只做日期運算，不受伺服器時區影響
type Row = Record<string, any>;

const pad = (n: number) => String(n).padStart(2, '0');
const parseYmd = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (s: string, n: number) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
const diffDays = (a: string, b: string) => Math.round((+parseYmd(b) - +parseYmd(a)) / 864e5);
const spanOf = (t: Row) => (t.end_date ? Math.max(0, diffDays(t.date, t.end_date)) : 0);

export function repeatDates(t: Row, from: string, to: string): string[] {
  const span = spanOf(t);
  const r = t.repeat;
  if (!r?.freq) return t.date && t.date <= to && addDays(t.date, span) >= from ? [t.date] : [];
  const start = t.date, s = parseYmd(start);
  const iv = Math.max(1, r.interval || 1);
  const last = r.until && r.until < to ? r.until : to;
  const lo = addDays(from, -span);
  const skip = new Set(t.skip_dates || []);
  const out: string[] = [];
  const push = (d: string) => { if (d >= start && d >= lo && d <= last && !skip.has(d)) out.push(d); };
  let guard = 0;

  if (r.freq === 'daily') {
    const k = Math.max(0, Math.floor(diffDays(start, lo) / iv));
    for (let d = addDays(start, k * iv); d <= last && guard++ < 2000; d = addDays(d, iv)) push(d);
  } else if (r.freq === 'weekly') {
    const wds = [...(r.weekdays?.length ? r.weekdays : [s.getDay()])].sort();
    const week0 = addDays(start, -s.getDay());
    const k = Math.max(0, Math.floor(diffDays(week0, lo) / 7 / iv));
    for (let w = addDays(week0, k * 7 * iv); w <= last && guard++ < 2000; w = addDays(w, 7 * iv)) wds.forEach((x: number) => push(addDays(w, x)));
  } else if (r.freq === 'monthly' || r.freq === 'yearly') {
    const step = r.freq === 'yearly' ? 12 * iv : iv;
    const nth = r.freq === 'monthly' && r.monthly === 'nth';
    const wd = s.getDay(), n = r.nth ?? Math.ceil(s.getDate() / 7);
    const l = parseYmd(lo);
    let k = Math.max(0, Math.floor(((l.getFullYear() - s.getFullYear()) * 12 + l.getMonth() - s.getMonth()) / step) - 1);
    for (; guard++ < 1200; k++) {
      const m0 = new Date(s.getFullYear(), s.getMonth() + k * step, 1);
      if (ymd(m0) > last) break;
      let d: Date;
      if (nth && n === -1) {
        d = new Date(m0.getFullYear(), m0.getMonth() + 1, 0);
        d.setDate(d.getDate() - ((d.getDay() - wd + 7) % 7));
      } else if (nth) {
        d = new Date(m0); d.setDate(1 + ((wd - m0.getDay() + 7) % 7) + (n - 1) * 7);
        if (d.getMonth() !== m0.getMonth()) continue;
      } else {
        d = new Date(m0.getFullYear(), m0.getMonth(), s.getDate());
        if (d.getDate() !== s.getDate()) continue;
      }
      push(ymd(d));
    }
  }
  return out;
}

export function occurrences(list: Row[], from: string, to: string): Row[] {
  const out: Row[] = [];
  for (const t of list) {
    if (!t.date) continue;
    if (!t.repeat?.freq) { if (t.date <= to && (t.end_date || t.date) >= from) out.push(t); continue; }
    const span = spanOf(t);
    for (const d of repeatDates(t, from, to)) out.push({
      ...t, date: d, end_date: span ? addDays(d, span) : null, _occ: d,
      status: (t.done_dates || []).includes(d) ? 'done' : 'todo',
    });
  }
  return out;
}

export { addDays };
