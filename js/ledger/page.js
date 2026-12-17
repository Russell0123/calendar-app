// 記帳頁：只有一頁。上方置中圓餅圖（點了開分析）→ 記一筆 → 每天的紀錄
// 待確認：有還沒回的項目時，右下「＋ 記帳」上方浮出小泡泡（reviewBubble，由 app.js 放進畫面）
import * as db from '../db.js';
import { h, modal, toast, fmtDate } from '../ui.js';
import * as L from './data.js';
import { openTx, catChip, catFill } from './editor.js';
import { donut, columns, lines, hbars } from './charts.js';
import { openLedgerSettings } from './settings.js';

const C_EXP = 'var(--today)';
const C_INC = '#34516a';
const C_NET = '#3d5a35';
const S = {
  month: L.thisMonth(),
  st: { tab: 'expense', range: 'month', year: L.today().slice(0, 4), from: L.addDays(L.today(), -29), to: L.today(), cur: 'ALL', chart: 'donut', by: 'cat', sort: 'desc' },
};

// ---------- 記帳頁 ----------
export function renderLedger(el) {
  L.ensureDefaults();
  const m = S.month;
  const [y, mm] = m.split('-').map(Number);
  const list = L.txIn(m + '-01', L.monthEnd(m));
  const exp = L.total(list, 'expense'), inc = L.total(list, 'income');
  const bud = L.budgetsFor(m)[''];
  const move = n => { S.month = L.addMonths(S.month, n); renderLedger(el); };

  // 圓餅：本月支出依分類（最多 8 塊，其餘併成「其他」）
  const g = L.groupBy(list.filter(t => t.type === 'expense'), t => t.cat || '_none');
  let rows = [...g].map(([k, ts]) => ({ key: k, label: L.cat(k)?.name || '未分類', value: L.total(ts, 'expense'), color: catFill(L.cat(k)) })).sort((a, b) => b.value - a.value);
  if (rows.length > 8) rows = rows.slice(0, 7).concat([{ key: '_other', label: '其他', value: rows.slice(7).reduce((s, r) => s + r.value, 0), color: 'var(--line)' }]);
  const pie = h('div', { class: 'l-pie', role: 'button', 'aria-label': '看分析', onclick: () => openAnalysis() });

  const quick = h('input', { class: 'quick-input', placeholder: '記一筆：午餐 120', enterkeyhint: 'done' });
  const addQuick = () => {
    const v = quick.value.trim();
    if (!v) return openTx(null);
    const q = L.parseQuick(v);
    if (!q) return openTx(null, { title: v });
    const d = new Date();
    const row = db.put('ltx', { ...q, date: S.month === L.thisMonth() ? L.today() : S.month + '-01', time: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`, source: 'manual' });
    toast(`已記 ${[L.cat(row.cat)?.name, row.title].filter(Boolean).join(' ')} ${L.money(row.amount)}`);
  };

  el.replaceChildren(h('div', { class: 'ledger' },
    h('div', { class: 'l-top' },
      h('button', { class: 'icon', onclick: () => move(-1) }, '‹'),
      h('b', { class: 'month-title' }, `${y}年${mm}月`),
      h('button', { class: 'icon', onclick: () => move(1) }, '›'),
      h('button', { class: 'icon l-gear', title: '帳戶、分類、預算', 'aria-label': '記帳設定', onclick: openLedgerSettings }, '⋯')),
    pie,
    h('div', { class: 'l-mini' },
      h('div', {}, h('span', { class: 'small muted' }, '收入'), h('b', {}, L.money(inc))),
      h('div', {}, h('span', { class: 'small muted' }, '結餘'), h('b', { class: inc - exp >= 0 ? 'l-pos' : '' }, L.money(inc - exp))),
      bud ? h('div', {}, h('span', { class: 'small muted' }, '預算剩'), h('b', { class: bud.amount - exp < 0 ? 'l-neg' : '' }, L.money(bud.amount - exp))) : null),
    h('form', { class: 'quick l-quick', onsubmit: e => { e.preventDefault(); addQuick(); } },
      quick, h('button', { type: 'submit', class: 'primary' }, '記')),
    list.length ? dayBlocks(list) : h('div', { class: 'empty center' }, '這個月還沒有紀錄')));

  donut(pie, rows, { size: 230, thick: 0.15, fmt: L.money, empty: '還沒有支出',
    center: `<span class="small muted">本月支出</span><b>${L.money(exp)}</b><span class="small muted">點我看分析</span>`,
    onPick: () => openAnalysis() });
}

// ---------- 交易列 ----------
export function txRow(t, onOpen) {
  const c = L.cat(t.cat);
  const sign = t.type === 'expense' ? '−' : t.type === 'income' || t.type === 'repay' ? '+' : '';
  const owed = (t.splits || []).filter(s => !s.settled);
  const sub = [];
  if (t.time) sub.push(t.time);
  if (t.type === 'transfer') sub.push(`${L.account(t.account)?.name || ''} → ${L.account(t.to_account)?.name || ''}`);
  else sub.push(L.account(t.account)?.name || '');
  if (t.note) sub.push(t.note);
  // 有代墊：主金額只顯示自己的那份，下面註明共付與誰欠我
  const mine = t.splits?.length ? L.ownOf(t) : null;
  const amt = mine !== null ? sign + L.money(mine).replace('−', '')
    : t.currency ? `${sign}${t.currency} ${Number(t.amount).toLocaleString()}` : sign + L.money(t.amount).replace('−', '');
  return h('div', { class: 'task l-row', onclick: () => { onOpen?.(); openTx(t); } },
    t.type === 'expense' || t.type === 'income' ? catChip(c) : h('span', { class: 'chip plain' }, t.type === 'transfer' ? '轉帳' : '還款'),
    h('div', { class: 'task-main' }, h('div', { class: 'task-title' }, L.txTitle(t)),
      h('div', { class: 'small muted' }, sub.filter(Boolean).join('・')),
      owed.length ? h('div', { class: 'small l-owed' }, '欠我 ' + owed.map(s => `${s.name} ${L.money(s.amount)}`).join('、')) : null),
    h('div', { class: 'l-amt ' + t.type }, amt,
      t.currency && mine === null ? h('div', { class: 'small muted' }, '≈' + L.money(L.twd(t))) : null,
      mine !== null ? h('div', { class: 'small muted' }, '共付 ' + (t.currency ? `${t.currency} ${t.amount}` : L.money(t.amount))) : null));
}

function dayBlocks(list) {
  const days = L.groupBy(list.slice().sort((a, b) => (b.date + (b.time || '') + (b.created_at || '')).localeCompare(a.date + (a.time || '') + (a.created_at || ''))), t => t.date);
  return [...days].map(([d, ts]) => {
    const net = L.total(ts, 'income') - L.total(ts, 'expense');
    return h('section', { class: 'block l-day' },
      h('div', { class: 'l-day-h' }, h('span', {}, fmtDate(d)), h('span', { class: net < 0 ? '' : 'l-pos' }, L.money(net, true))),
      ts.map(t => txRow(t)));
  });
}

// ---------- 待確認：浮動泡泡＋清單 ----------
/** 有還沒回的待確認時回傳泡泡按鈕（放在「＋ 記帳」上方），沒有就回傳 null */
export function reviewBubble() {
  const n = L.reviews('open').length;
  if (!n) return null;
  return h('button', { class: 'l-bubble', 'aria-label': `${n} 筆待確認`, onclick: openReviews }, h('span', {}, `${n} 筆待確認`));
}

export function openReviews() {
  const body = h('div', { class: 'page-body' });
  const draw = () => {
    const list = L.reviews('open');
    if (!list.length) { close(); toast('都確認完了'); return; }
    body.replaceChildren(...list.map(r => reviewCard(r, draw)));
  };
  const close = modal(h('div', { class: 'page' },
    h('div', { class: 'page-head' }, h('b', {}, '待確認'), h('span', { class: 'spacer' }), h('button', { class: 'icon', onclick: () => close() }, '✕')),
    body));
  draw();
}

function reviewCard(r, refresh) {
  const stamp = () => new Date().toISOString();
  const done = (patch = {}) => { db.put('lreviews', { id: r.id, status: 'done', answered_at: stamp(), ...patch }); refresh(); };
  const answered = (answer, patch = {}) => { db.put('lreviews', { id: r.id, status: 'answered', answer, answered_at: stamp(), ...patch }); refresh(); };
  const tx = r.tx_id ? db.get('ltx', r.tx_id) : null;
  const reply = h('input', { class: 'grow', placeholder: '回覆 Claude…', enterkeyhint: 'send',
    onkeydown: e => { if (e.key === 'Enter' && reply.value.trim()) { answered(reply.value.trim()); toast('已回覆，Claude 下次對帳會處理'); } } });
  let actions = [];
  if (r.kind === 'missing') {
    actions = [
      h('button', { class: 'primary', onclick: () => openTx(null, { ...(r.draft || {}), source: r.draft?.source || 'claude' }, { onSaved: t => done({ answer: '補記', tx_id: t.id }) }) }, '補記'),
      h('button', { onclick: () => done({ answer: '已記過' }) }, '已記過'),
      h('button', { onclick: () => done({ answer: '不用記' }) }, '不用記')];
  } else if (r.kind === 'meal' && tx) {
    actions = (r.choices?.length ? r.choices : ['早餐', '午餐', '晚餐', '點心']).map(name => {
      const c = L.cats('expense').find(x => x.name === name);
      return h('button', { onclick: () => { if (c) db.put('ltx', { id: tx.id, cat: c.id }); done({ answer: name }); } }, name);
    });
  } else if (r.kind === 'split' && tx) {
    actions = [
      h('button', { class: 'primary', onclick: () => openTx(tx, {}, { focusSplit: true, onSaved: t => done({ answer: (t.splits || []).map(s => `${s.name} ${s.amount}`).join('、') || '自己的' }) }) }, '填誰欠我'),
      h('button', { onclick: () => done({ answer: '都是自己的' }) }, '都是自己的')];
  } else {
    actions = (r.choices?.length ? r.choices : ['沒問題']).map(ch => h('button', { onclick: () => (ch === '沒問題' || ch === '正確' ? done({ answer: ch }) : answered(ch)) }, ch));
    if (tx) actions.push(h('button', { onclick: () => openTx(tx, {}, { onSaved: () => done({ answer: '已修改' }) }) }, '修改'));
  }
  return h('div', { class: 'l-review' },
    h('div', { class: 'row' }, h('b', { class: 'grow' }, r.title || ''), r.amount ? h('span', { class: 'l-amt' }, L.money(r.amount)) : null),
    r.date || r.body ? h('div', { class: 'small muted' }, [r.date ? fmtDate(r.date) : '', r.body || ''].filter(Boolean).join('・')) : null,
    tx ? h('div', { class: 'small' }, catChip(L.cat(tx.cat)), ' ', L.txTitle(tx), ' ', L.money(tx.amount)) : null,
    h('div', { class: 'row wrap l-review-act' }, actions),
    h('div', { class: 'row' }, reply, h('button', { class: 'icon', title: '略過', onclick: () => done({ answer: '略過' }) }, '略過')));
}

// ---------- 分析（點圓餅圖開啟） ----------
function period() {
  const st = S.st;
  if (st.range === 'month') { const pm = L.addMonths(S.month, -1); return { from: S.month + '-01', to: L.monthEnd(S.month), prev: [pm + '-01', L.monthEnd(pm)], unit: 'day', prevLabel: '上月', label: `${+S.month.slice(0, 4)}年${+S.month.slice(5)}月` }; }
  if (st.range === '6m') { const a = L.addMonths(S.month, -5); return { from: a + '-01', to: L.monthEnd(S.month), prev: [L.addMonths(S.month, -11) + '-01', L.monthEnd(L.addMonths(S.month, -6))], unit: 'month', prevLabel: '前六個月', label: `${a.replace('-', '/')}–${S.month.replace('-', '/')}` }; }
  if (st.range === 'year') { const y = st.year, py = String(+y - 1); return { from: y + '-01-01', to: y + '-12-31', prev: [py + '-01-01', py + '-12-31'], unit: 'month', prevLabel: '去年', label: y + '年' }; }
  const days = Math.round((L.parseYmd(st.to) - L.parseYmd(st.from)) / 864e5) + 1;
  return { from: st.from, to: st.to, prev: [L.addDays(st.from, -days), L.addDays(st.from, -1)], unit: days > 62 ? 'month' : 'day', prevLabel: '前一段' };
}
const valOf = t => (S.st.cur === 'ALL' ? (t.type === 'expense' ? L.ownOf(t) : L.twd(t)) : (t.type === 'expense' ? L.ownOf(t) / (L.twd(t) / (+t.amount || 1)) : +t.amount));
const tot = (list, type) => list.reduce((s, t) => s + (t.type === type ? valOf(t) : 0), 0);
const fmtC = v => (S.st.cur === 'ALL' || S.st.cur === 'TWD' ? L.money(v) : S.st.cur + ' ' + Math.round(v).toLocaleString());

export function openAnalysis() {
  const head = h('div', { class: 'page-head' });
  const body = h('div', { class: 'page-body l-analysis' });
  const close = modal(h('div', { class: 'page' }, head, body));
  const rr = () => draw();
  function draw() {
    const st = S.st;
    if (st.tab === 'net' && st.range === '6m') st.range = 'month';
    const P = period();
    const curs = [...new Set(L.txs().map(t => t.currency || 'TWD'))];
    const filt = list => (st.cur === 'ALL' ? list : list.filter(t => (t.currency || 'TWD') === st.cur));
    const list = filt(L.txIn(P.from, P.to)), prev = filt(L.txIn(P.prev[0], P.prev[1]));
    head.replaceChildren(
      h('div', { class: 'tabs' }, [['expense', '支出'], ['income', '收入'], ['net', '結餘']].map(([k, l]) => h('button', { class: st.tab === k ? 'on' : '', onclick: () => { st.tab = k; rr(); } }, l))),
      h('span', { class: 'spacer' }), h('button', { class: 'icon', 'aria-label': '關閉', onclick: () => close() }, '✕'));
    const ranges = st.tab === 'net' ? [['month', '月'], ['year', '年'], ['custom', '自訂']] : [['month', '月'], ['6m', '六個月'], ['year', '年'], ['custom', '自訂']];
    const shift = n => { if (st.range === 'year') st.year = String(+st.year + n); else S.month = L.addMonths(S.month, n); rr(); };
    const nav = st.range === 'custom'
      ? h('div', { class: 'row' }, h('input', { type: 'date', value: st.from, onchange: e => { st.from = e.target.value; if (st.from > st.to) st.to = st.from; rr(); } }), '–',
        h('input', { type: 'date', value: st.to, onchange: e => { st.to = e.target.value; if (st.to < st.from) st.from = st.to; rr(); } }))
      : h('div', { class: 'row' }, h('button', { class: 'icon', onclick: () => shift(-1) }, '‹'), h('b', {}, P.label), h('button', { class: 'icon', onclick: () => shift(1) }, '›'));
    const box = h('div', {});
    body.replaceChildren(
      h('div', { class: 'row wrap l-statbar' }, nav, h('span', { class: 'spacer' }),
        h('div', { class: 'seg' }, ranges.map(([k, l]) => h('button', { class: st.range === k ? 'on' : '', onclick: () => { st.range = k; rr(); } }, l)))),
      curs.length > 1 ? h('div', { class: 'row l-statbar' }, h('span', { class: 'spacer' }), h('select', { class: 'l-cur', onchange: e => { st.cur = e.target.value; rr(); } },
        ['ALL', ...curs].map(c => h('option', { value: c, selected: st.cur === c }, c === 'ALL' ? '全幣別（台幣）' : c)))) : null,
      box,
      st.tab === 'expense' ? owedSection(rr) : null);
    if (st.tab === 'net') netView(box, list, P, rr, close);
    else catView(box, st.tab, list, prev, P, rr, close);
  }
  draw();
}

function catView(box, type, list, prev, P, rr, closeAll) {
  const st = S.st;
  const items = list.filter(t => t.type === type);
  const total = tot(items, type);
  const keyOf = st.by === 'title' ? (t => L.txTitle(t)) : (t => t.cat || '_none');
  const labelOf = k => (st.by === 'title' ? k : L.cat(k)?.name || '未分類');
  const colorOfKey = (k, i) => (st.by === 'title' ? ['#8a5424', '#34516a', '#3d5a35', '#6b571a', '#7a3f52', '#54436b', '#6b4a33', '#8a3b2c'][i % 8] : catFill(L.cat(k)));
  const g = L.groupBy(items, keyOf), pg = L.groupBy(prev.filter(t => t.type === type), keyOf);
  const rows = [...g].map(([k, ts]) => ({ key: k, label: labelOf(k), value: tot(ts, type), count: ts.length, prev: tot(pg.get(k) || [], type) }))
    .sort((a, b) => b.value - a.value).map((r, i) => ({ ...r, color: colorOfKey(r.key, i) }));
  let chartRows = rows;
  if (rows.length > 8) chartRows = rows.slice(0, 7).concat([{ key: '_other', label: '其他', value: rows.slice(7).reduce((s, r) => s + r.value, 0), color: 'var(--line)' }]);
  const main = h('div', { class: 'l-donut' });
  const months = h('div', {});
  const sorted = rows.slice().sort((a, b) => (st.sort === 'desc' ? b.value - a.value : a.value - b.value));
  const open = r => groupSheet(r, type, items, keyOf, closeAll);
  box.replaceChildren(
    h('div', { class: 'row l-statbar' },
      h('div', { class: 'tabs' }, [['cat', '分類'], ['title', '名稱']].map(([k, l]) => h('button', { class: st.by === k ? 'on' : '', onclick: () => { st.by = k; rr(); } }, l))),
      h('span', { class: 'spacer' }),
      h('button', { class: 'icon', title: '切換圖表', onclick: () => { st.chart = st.chart === 'donut' ? 'bar' : 'donut'; rr(); } }, st.chart === 'donut' ? '長條' : '圓餅')),
    main,
    st.chart === 'donut' ? h('div', { class: 'l-legend' }, chartRows.map(r => h('span', {}, h('i', { style: { background: r.color } }), r.label, h('b', {}, total ? (r.value / total * 100).toFixed(1) + '%' : '0%')))) : null,
    P.unit === 'month' ? h('section', { class: 'block' }, h('h3', {}, '每月'), months) : null,
    h('section', { class: 'block' },
      h('div', { class: 'row' }, h('h3', { class: 'grow' }, `明細・與${P.prevLabel}比`), h('button', { class: 'icon', onclick: () => { st.sort = st.sort === 'desc' ? 'asc' : 'desc'; rr(); } }, st.sort === 'desc' ? '多→少' : '少→多')),
      sorted.map(r => {
        const d = r.value - r.prev, good = type === 'expense' ? d < 0 : d > 0;
        return h('div', { class: 'task l-row', onclick: () => open(r) },
          h('i', { class: 'l-dot', style: { background: r.color } }),
          h('div', { class: 'task-main' }, h('div', { class: 'task-title' }, r.label), h('div', { class: 'small muted' }, `${r.count} 筆・${total ? (r.value / total * 100).toFixed(1) : 0}%`)),
          h('div', { class: 'l-amt' }, fmtC(r.value), r.prev || r.value ? h('div', { class: 'small ' + (d ? (good ? 'l-pos' : 'l-neg') : 'muted') }, d ? `${d > 0 ? '↑' : '↓'} ${fmtC(Math.abs(d))}` : '持平') : null));
      }),
      rows.length ? null : h('div', { class: 'empty' }, '沒有紀錄')));
  const center = `<span class="small muted">${type === 'expense' ? '總支出' : '總收入'}</span><b>${fmtC(total)}</b><span class="small muted">${items.length} 筆</span>`;
  if (st.chart === 'donut') donut(main, chartRows, { size: 220, thick: 0.16, center, fmt: fmtC, onPick: r => r.key !== '_other' && open(r) });
  else hbars(main, rows.slice(0, 15), { fmt: fmtC, onPick: open });
  if (P.unit === 'month') {
    const ms = []; for (let mm = L.monthOf(P.from); mm <= L.monthOf(P.to); mm = L.addMonths(mm, 1)) ms.push(mm);
    columns(months, { labels: ms.map(x => +x.slice(5) + '月'), fmt: fmtC, series: [{ name: type === 'expense' ? '支出' : '收入', color: type === 'expense' ? C_EXP : C_INC, values: ms.map(mm => tot(items.filter(t => L.monthOf(t.date) === mm), type)) }] });
  }
}

/** 點分類 → 依日期列出每一筆與佔比 */
function groupSheet(r, type, items, keyOf, closeAll) {
  const ts = items.filter(t => keyOf(t) === r.key);
  const total = tot(ts, type);
  let mode = 'date';
  const list = h('div', { class: 'l-group' });
  const item = t => { const v = valOf(t), pct = total ? v / total * 100 : 0;
    return h('div', { class: 'l-gitem', onclick: () => { close(); closeAll?.(); openTx(t); } },
      h('div', { class: 'row' }, h('span', { class: 'grow' }, L.txTitle(t), h('span', { class: 'small muted' }, `  ${pct.toFixed(1)}%`)), h('b', {}, fmtC(v))),
      h('div', { class: 'l-bar thin' }, h('span', { style: { width: pct + '%', background: r.color } }))); };
  const draw = () => {
    if (mode === 'amount') list.replaceChildren(...ts.slice().sort((a, b) => valOf(b) - valOf(a)).map(item));
    else list.replaceChildren(...[...L.groupBy(ts.slice().sort((a, b) => b.date.localeCompare(a.date)), t => t.date)].flatMap(([d, l]) =>
      [h('div', { class: 'l-day-h' }, h('span', {}, fmtDate(d)), h('span', {}, fmtC(tot(l, type)))), ...l.map(item)]));
    sortBtn.textContent = mode === 'date' ? '依日期' : '依金額';
  };
  const sortBtn = h('button', { onclick: () => { mode = mode === 'date' ? 'amount' : 'date'; draw(); } });
  const close = modal(h('div', { class: 'page' },
    h('div', { class: 'page-head' }, h('i', { class: 'l-dot', style: { background: r.color } }), h('b', {}, r.label), h('span', { class: 'muted small' }, `${ts.length} 筆・${fmtC(total)}`),
      h('span', { class: 'spacer' }), sortBtn, h('button', { class: 'icon', onclick: () => close() }, '✕')),
    h('div', { class: 'page-body' }, list)));
  draw();
}

function netView(box, list, P, rr, closeAll) {
  const st = S.st;
  const unit = st.range === 'year' ? 'month' : P.unit;
  const keyOf = t => (unit === 'month' ? L.monthOf(t.date) : t.date);
  const g = L.groupBy(list.filter(t => t.type === 'expense' || t.type === 'income'), keyOf);
  const keys = [...g.keys()].sort();
  const ex = keys.map(k => tot(g.get(k), 'expense')), ic = keys.map(k => tot(g.get(k), 'income'));
  const exp = tot(list, 'expense'), inc = tot(list, 'income');
  const chart = h('div', {});
  const order = st.sort === 'desc' ? keys.slice().reverse() : keys;
  const label = k => (unit === 'month' ? k.replace('-', '年') + '月' : fmtDate(k));
  box.replaceChildren(
    h('div', { class: 'l-netsum' }, h('div', {}, h('span', { class: 'small muted' }, '支出'), h('b', {}, fmtC(-exp))),
      h('div', {}, h('span', { class: 'small muted' }, '收入'), h('b', {}, fmtC(inc))), h('div', {}, h('span', { class: 'small muted' }, '結餘'), h('b', { class: inc - exp >= 0 ? 'l-pos' : '' }, fmtC(inc - exp)))),
    chart,
    h('section', { class: 'block' },
      h('div', { class: 'row' }, h('h3', { class: 'grow' }, unit === 'month' ? '月份明細' : '日期明細'), h('button', { class: 'icon', onclick: () => { st.sort = st.sort === 'desc' ? 'asc' : 'desc'; rr(); } }, st.sort === 'desc' ? '新→舊' : '舊→新')),
      order.map(k => { const i = keys.indexOf(k), n = ic[i] - ex[i];
        return h('div', { class: 'task l-row', onclick: () => {
          const close = modal(h('div', { class: 'page' }, h('div', { class: 'page-head' }, h('b', {}, label(k)), h('span', { class: 'spacer' }), h('button', { class: 'icon', onclick: () => close() }, '✕')),
            h('div', { class: 'page-body' }, g.get(k).slice().sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || ''))).map(t => txRow(t, () => { close(); closeAll?.(); })))));
        } },
          h('div', { class: 'task-main' }, h('div', { class: 'task-title' }, label(k)), h('div', { class: 'small muted' }, `支出 ${fmtC(ex[i])}・收入 ${fmtC(ic[i])}`)),
          h('div', { class: 'l-amt ' + (n >= 0 ? 'l-pos' : '') }, fmtC(n))); }),
      keys.length ? null : h('div', { class: 'empty' }, '沒有紀錄')));
  if (keys.length) lines(chart, { labels: keys.map(k => (unit === 'month' ? +k.slice(5) + '月' : `${+k.slice(5, 7)}/${+k.slice(8)}`)), fmt: fmtC, dots: true,
    series: [{ name: '支出', color: C_EXP, values: ex.map(v => -v) }, { name: '收入', color: C_INC, values: ic }, { name: '結餘', color: C_NET, values: ic.map((v, i) => v - ex[i]) }] });
}

// 別人欠我（代墊標註）：只是提醒，不影響金額；勾「已還」就消失
function owedSection(rr) {
  const ps = L.people().filter(p => p.owe > 0.5);
  if (!ps.length) return null;
  return h('section', { class: 'block' }, h('h3', {}, '別人欠我'),
    ps.map(p => h('div', {},
      h('div', { class: 'row l-owe-h' }, h('b', { class: 'grow' }, p.name), h('b', {}, L.money(p.owe))),
      p.items.filter(x => !x.settled).map(x => h('div', { class: 'task l-row' },
        h('div', { class: 'task-main' }, h('div', { class: 'task-title' }, L.txTitle(x.t)), h('div', { class: 'small muted' }, fmtDate(x.t.date))),
        h('span', { class: 'l-amt' }, L.money(x.amount)),
        h('button', { onclick: () => { L.setSettled(x.t, x.i, true); toast(`${p.name} 已還`); rr(); } }, '已還'))))));
}
