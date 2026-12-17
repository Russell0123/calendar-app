// 記帳頁（最右邊）：總覽／分析／代墊
import * as db from '../db.js';
import { h, modal, toast, fmtDate } from '../ui.js';
import * as L from './data.js';
import { openTx, catChip, catFill } from './editor.js';
import { donut, columns, lines, hbars } from './charts.js';
import { openLedgerSettings } from './settings.js';

const C_EXP = 'var(--today)';
const C_INC = '#34516a';
const C_NET = '#3d5a35';
let lastEl = null;
const S = {
  view: 'overview', month: L.thisMonth(),
  st: { tab: 'expense', range: 'month', year: L.today().slice(0, 4), from: L.addDays(L.today(), -29), to: L.today(), cur: 'ALL', chart: 'donut', by: 'cat', sort: 'desc' },
};

export function renderLedger(el) {
  lastEl = el;
  L.ensureDefaults();
  const open = L.reviews('open').length;
  const bar = h('div', { class: 'page-bar' },
    h('div', { class: 'seg' }, [['overview', '總覽'], ['stats', '分析'], ['people', '代墊']].map(([k, l]) =>
      h('button', { class: S.view === k ? 'on' : '', onclick: () => { S.view = k; renderLedger(el); } }, l, k === 'overview' && open ? h('span', { class: 'l-badge' }, open) : null))),
    h('span', { class: 'spacer' }),
    S.view !== 'people' ? monthNav(el) : null,
    h('button', { class: 'icon', title: '帳戶、分類、預算', 'aria-label': '記帳設定', onclick: openLedgerSettings }, '⋯'));
  const body = h('div', { class: 'l-body' });
  el.replaceChildren(h('div', { class: 'ledger' }, bar, body));
  if (S.view === 'overview') overview(body);
  else if (S.view === 'stats') stats(body, el);
  else peopleView(body);
}

function monthNav(el) {
  if (S.view === 'stats' && S.st.range !== 'month') return null;
  const [y, m] = S.month.split('-').map(Number);
  return [h('button', { class: 'icon', onclick: () => { S.month = L.addMonths(S.month, -1); renderLedger(el); } }, '‹'),
    h('b', { class: 'month-title' }, `${y}年${m}月`),
    h('button', { class: 'icon', onclick: () => { S.month = L.addMonths(S.month, 1); renderLedger(el); } }, '›')];
}

// ---------- 交易列 ----------
export function txRow(t) {
  const c = L.cat(t.cat);
  const sign = t.type === 'expense' ? '−' : t.type === 'income' || t.type === 'repay' ? '+' : '';
  const sub = [];
  if (t.time) sub.push(t.time);
  if (t.type === 'transfer') sub.push(`${L.account(t.account)?.name || ''} → ${L.account(t.to_account)?.name || ''}`);
  else sub.push(L.account(t.account)?.name || '');
  if (t.splits?.length) sub.push(`代墊 ${t.splits.map(s => s.name).join('、')}`);
  if (t.note) sub.push(t.note);
  const amt = t.currency ? `${sign}${t.currency} ${Number(t.amount).toLocaleString()}` : sign + L.money(t.amount).replace('−', '');
  return h('div', { class: 'task l-row', onclick: () => openTx(t) },
    t.type === 'expense' || t.type === 'income' ? catChip(c) : h('span', { class: 'chip plain' }, t.type === 'transfer' ? '轉帳' : '還款'),
    h('div', { class: 'task-main' }, h('div', { class: 'task-title' }, L.txTitle(t)), h('div', { class: 'small muted' }, sub.filter(Boolean).join('・'))),
    h('div', { class: 'l-amt ' + t.type }, amt, t.currency ? h('div', { class: 'small muted' }, '≈' + L.money(L.twd(t))) : null,
      t.splits?.length ? h('div', { class: 'small muted' }, '自付 ' + L.money(L.ownOf(t))) : null));
}

function dayBlocks(list) {
  const days = L.groupBy(list.slice().sort((a, b) => (b.date + (b.time || '') + (b.created_at || '')).localeCompare(a.date + (a.time || '') + (a.created_at || ''))), t => t.date);
  return [...days].map(([d, ts]) => {
    const net = L.total(ts, 'income') - L.total(ts, 'expense');
    return h('section', { class: 'block l-day' },
      h('div', { class: 'l-day-h' }, h('span', {}, fmtDate(d)), h('span', { class: net < 0 ? '' : 'l-pos' }, L.money(net, true))),
      ts.map(txRow));
  });
}

// ---------- 總覽 ----------
function overview(body) {
  const m = S.month;
  const list = L.txIn(m + '-01', L.monthEnd(m));
  const exp = L.total(list, 'expense'), inc = L.total(list, 'income');
  const isCur = m === L.thisMonth();
  const dayN = isCur ? Number(L.today().slice(8)) : L.daysIn(m);
  const bud = L.budgetsFor(m)[''];
  const ring = h('div', { class: 'l-ring' });
  const side = h('div', { class: 'l-sumside' },
    h('div', {}, h('span', { class: 'muted small' }, '支出'), h('b', {}, L.money(exp))),
    h('div', {}, h('span', { class: 'muted small' }, '收入'), h('b', {}, L.money(inc))),
    h('div', {}, h('span', { class: 'muted small' }, '日均'), h('b', {}, L.money(Math.round(exp / Math.max(1, dayN))))),
    bud ? budgetBar(exp, Number(bud.amount), m) : null);
  const reviews = L.reviews('open');
  body.replaceChildren(
    reviews.length ? h('section', { class: 'block' }, h('h3', {}, `待確認 ${reviews.length}`), reviews.map(reviewCard)) : null,
    h('div', { class: 'l-sum' }, ring, side),
    list.length ? dayBlocks(list) : h('div', { class: 'empty' }, '這個月還沒有紀錄'));
  const net = inc - exp;
  donut(ring, [{ label: '支出', value: exp, color: C_EXP }, { label: '收入', value: inc, color: C_INC }], {
    size: 150, thick: 0.13, empty: '無紀錄',
    center: `<span class="small muted">結餘</span><b class="${net < 0 ? '' : 'l-pos'}">${L.money(net)}</b>`,
  });
}

function budgetBar(spent, amount, m) {
  const isCur = m === L.thisMonth();
  const left = amount - spent;
  const pct = Math.min(100, spent / amount * 100);
  const ideal = isCur ? Number(L.today().slice(8)) / L.daysIn(m) * 100 : 100;
  const remain = isCur ? L.daysIn(m) - Number(L.today().slice(8)) + 1 : 0;
  return h('div', { class: 'l-budget' },
    h('div', { class: 'row small' }, h('span', { class: 'muted' }, '預算'), h('span', { class: 'spacer' }), `${L.money(spent)} / ${L.money(amount)}`),
    h('div', { class: 'l-bar' + (pct >= 100 ? ' over' : pct > ideal + 5 ? ' warn' : '') }, h('span', { style: { width: pct + '%' } }), h('i', { style: { left: ideal + '%' } })),
    h('div', { class: 'small muted' }, left >= 0 ? `剩 ${L.money(left)}${isCur && remain ? `・每天 ${L.money(Math.floor(left / remain))}` : ''}` : `超支 ${L.money(-left)}`));
}

// ---------- 待確認卡片（Claude 每晚寫進來） ----------
function reviewCard(r) {
  const done = (patch = {}) => db.put('lreviews', { id: r.id, status: 'done', answered_at: new Date().toISOString(), ...patch });
  const answered = (answer, patch = {}) => db.put('lreviews', { id: r.id, status: 'answered', answer, answered_at: new Date().toISOString(), ...patch });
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
    // 直接選這筆是哪一餐
    actions = (r.choices?.length ? r.choices : ['早餐', '午餐', '晚餐', '點心']).map(name => {
      const c = L.cats('expense').find(x => x.name === name);
      return h('button', { onclick: () => { if (c) db.put('ltx', { id: tx.id, cat: c.id }); done({ answer: name }); } }, name);
    });
  } else if (r.kind === 'split' && tx) {
    actions = [
      h('button', { class: 'primary', onclick: () => openTx(tx, {}, { focusSplit: true, onSaved: t => done({ answer: (t.splits || []).map(s => `${s.name} ${s.amount}`).join('、') || '自己的' }) }) }, '填代墊'),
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

// ---------- 分析 ----------
function period() {
  const st = S.st;
  if (st.range === 'month') { const pm = L.addMonths(S.month, -1); return { from: S.month + '-01', to: L.monthEnd(S.month), prev: [pm + '-01', L.monthEnd(pm)], unit: 'day', prevLabel: '上月' }; }
  if (st.range === '6m') { const a = L.addMonths(S.month, -5); return { from: a + '-01', to: L.monthEnd(S.month), prev: [L.addMonths(S.month, -11) + '-01', L.monthEnd(L.addMonths(S.month, -6))], unit: 'month', prevLabel: '前六個月', label: `${a.replace('-', '/')}–${S.month.replace('-', '/')}` }; }
  if (st.range === 'year') { const y = st.year, py = String(+y - 1); return { from: y + '-01-01', to: y + '-12-31', prev: [py + '-01-01', py + '-12-31'], unit: 'month', prevLabel: '去年', label: y + '年' }; }
  const days = Math.round((L.parseYmd(st.to) - L.parseYmd(st.from)) / 864e5) + 1;
  return { from: st.from, to: st.to, prev: [L.addDays(st.from, -days), L.addDays(st.from, -1)], unit: days > 62 ? 'month' : 'day', prevLabel: '前一段' };
}
const valOf = t => (S.st.cur === 'ALL' ? (t.type === 'expense' ? L.ownOf(t) : L.twd(t)) : (t.type === 'expense' ? L.ownOf(t) / (L.twd(t) / (+t.amount || 1)) : +t.amount));
const tot = (list, type) => list.reduce((s, t) => s + (t.type === type ? valOf(t) : 0), 0);
const fmtC = v => (S.st.cur === 'ALL' || S.st.cur === 'TWD' ? L.money(v) : S.st.cur + ' ' + Math.round(v).toLocaleString());

function stats(body, el) {
  const st = S.st;
  if (st.tab === 'net' && st.range === '6m') st.range = 'month';
  const P = period();
  const curs = [...new Set(L.txs().map(t => t.currency || 'TWD'))];
  const filt = list => (st.cur === 'ALL' ? list : list.filter(t => (t.currency || 'TWD') === st.cur));
  const list = filt(L.txIn(P.from, P.to)), prev = filt(L.txIn(P.prev[0], P.prev[1]));
  const rerender = () => renderLedger(el);
  const ranges = st.tab === 'net' ? [['month', '月'], ['year', '年'], ['custom', '自訂']] : [['month', '月'], ['6m', '六個月'], ['year', '年'], ['custom', '自訂']];
  const nav = st.range === 'year' ? h('div', { class: 'row' }, h('button', { class: 'icon', onclick: () => { st.year = String(+st.year - 1); rerender(); } }, '‹'), h('b', {}, P.label), h('button', { class: 'icon', onclick: () => { st.year = String(+st.year + 1); rerender(); } }, '›'))
    : st.range === '6m' ? h('div', { class: 'row' }, h('button', { class: 'icon', onclick: () => { S.month = L.addMonths(S.month, -1); rerender(); } }, '‹'), h('b', {}, P.label), h('button', { class: 'icon', onclick: () => { S.month = L.addMonths(S.month, 1); rerender(); } }, '›'))
    : st.range === 'custom' ? h('div', { class: 'row' }, h('input', { type: 'date', value: st.from, onchange: e => { st.from = e.target.value; if (st.from > st.to) st.to = st.from; rerender(); } }), '–',
      h('input', { type: 'date', value: st.to, onchange: e => { st.to = e.target.value; if (st.to < st.from) st.from = st.to; rerender(); } })) : null;
  const chartBox = h('div', { class: 'l-chart' });
  body.replaceChildren(
    h('div', { class: 'row wrap l-statbar' },
      h('div', { class: 'tabs' }, [['expense', '支出'], ['income', '收入'], ['net', '結餘']].map(([k, l]) => h('button', { class: st.tab === k ? 'on' : '', onclick: () => { st.tab = k; rerender(); } }, l))),
      h('span', { class: 'spacer' }),
      h('div', { class: 'seg' }, ranges.map(([k, l]) => h('button', { class: st.range === k ? 'on' : '', onclick: () => { st.range = k; rerender(); } }, l)))),
    h('div', { class: 'row wrap l-statbar' }, nav, h('span', { class: 'spacer' }),
      curs.length > 1 ? h('select', { class: 'l-cur', onchange: e => { st.cur = e.target.value; rerender(); } },
        ['ALL', ...curs].map(c => h('option', { value: c, selected: st.cur === c }, c === 'ALL' ? '全幣別（台幣）' : c))) : null),
    chartBox);
  if (st.tab === 'net') netView(chartBox, list, P);
  else catView(chartBox, st.tab, list, prev, P);
}

function catView(box, type, list, prev, P) {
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
  box.replaceChildren(
    h('div', { class: 'row l-statbar' },
      h('div', { class: 'tabs' }, [['cat', '分類'], ['title', '名稱']].map(([k, l]) => h('button', { class: st.by === k ? 'on' : '', onclick: () => { st.by = k; renderLedgerAgain(); } }, l))),
      h('span', { class: 'spacer' }),
      h('button', { class: 'icon', title: '切換圖表', onclick: () => { st.chart = st.chart === 'donut' ? 'bar' : 'donut'; renderLedgerAgain(); } }, st.chart === 'donut' ? '長條' : '圓環')),
    main,
    st.chart === 'donut' ? h('div', { class: 'l-legend' }, chartRows.map(r => h('span', {}, h('i', { style: { background: r.color } }), r.label, h('b', {}, total ? (r.value / total * 100).toFixed(1) + '%' : '0%')))) : null,
    P.unit === 'month' ? h('section', { class: 'block' }, h('h3', {}, '每月'), months) : null,
    h('section', { class: 'block' },
      h('div', { class: 'row' }, h('h3', { class: 'grow' }, `明細・與${P.prevLabel}比`), h('button', { class: 'icon', onclick: () => { st.sort = st.sort === 'desc' ? 'asc' : 'desc'; renderLedgerAgain(); } }, st.sort === 'desc' ? '多→少' : '少→多')),
      sorted.map(r => {
        const d = r.value - r.prev, good = type === 'expense' ? d < 0 : d > 0;
        return h('div', { class: 'task l-row', onclick: () => groupSheet(r, type, items, keyOf) },
          h('i', { class: 'l-dot', style: { background: r.color } }),
          h('div', { class: 'task-main' }, h('div', { class: 'task-title' }, r.label), h('div', { class: 'small muted' }, `${r.count} 筆・${total ? (r.value / total * 100).toFixed(1) : 0}%`)),
          h('div', { class: 'l-amt' }, fmtC(r.value), r.prev || r.value ? h('div', { class: 'small ' + (d ? (good ? 'l-pos' : 'l-neg') : 'muted') }, d ? `${d > 0 ? '↑' : '↓'} ${fmtC(Math.abs(d))}` : '持平') : null));
      }),
      rows.length ? null : h('div', { class: 'empty' }, '沒有紀錄')));
  const center = `<span class="small muted">${type === 'expense' ? '總支出' : '總收入'}</span><b>${fmtC(total)}</b><span class="small muted">${items.length} 筆</span>`;
  if (st.chart === 'donut') donut(main, chartRows, { size: 220, thick: 0.16, center, fmt: fmtC, onPick: r => r.key !== '_other' && groupSheet(r, type, items, keyOf) });
  else hbars(main, rows.slice(0, 15), { fmt: fmtC, onPick: r => groupSheet(r, type, items, keyOf) });
  if (P.unit === 'month') {
    const ms = []; for (let mm = L.monthOf(P.from); mm <= L.monthOf(P.to); mm = L.addMonths(mm, 1)) ms.push(mm);
    columns(months, { labels: ms.map(x => +x.slice(5) + '月'), fmt: fmtC, series: [{ name: type === 'expense' ? '支出' : '收入', color: type === 'expense' ? C_EXP : C_INC, values: ms.map(mm => tot(items.filter(t => L.monthOf(t.date) === mm), type)) }] });
  }
}
const renderLedgerAgain = () => lastEl && renderLedger(lastEl);

/** 點分類 → 依日期列出每一筆與佔比 */
function groupSheet(r, type, items, keyOf) {
  const ts = items.filter(t => keyOf(t) === r.key);
  const total = tot(ts, type);
  let mode = 'date';
  const list = h('div', { class: 'l-group' });
  const item = t => { const v = valOf(t), pct = total ? v / total * 100 : 0;
    return h('div', { class: 'l-gitem', onclick: () => { close(); openTx(t); } },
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

function netView(box, list, P) {
  const st = S.st;
  const unit = st.range === 'year' ? 'month' : P.unit;
  const keyOf = t => (unit === 'month' ? L.monthOf(t.date) : t.date);
  const g = L.groupBy(list.filter(t => t.type === 'expense' || t.type === 'income'), keyOf);
  const keys = [...g.keys()].sort();
  const ex = keys.map(k => tot(g.get(k), 'expense')), ic = keys.map(k => tot(g.get(k), 'income'));
  const exp = tot(list, 'expense'), inc = tot(list, 'income');
  const chart = h('div', {});
  const order = st.sort === 'desc' ? keys.slice().reverse() : keys;
  box.replaceChildren(
    h('div', { class: 'l-netsum' }, h('div', {}, h('span', { class: 'small muted' }, '支出'), h('b', {}, fmtC(-exp))),
      h('div', {}, h('span', { class: 'small muted' }, '收入'), h('b', {}, fmtC(inc))), h('div', {}, h('span', { class: 'small muted' }, '結餘'), h('b', { class: inc - exp >= 0 ? 'l-pos' : '' }, fmtC(inc - exp)))),
    chart,
    h('section', { class: 'block' },
      h('div', { class: 'row' }, h('h3', { class: 'grow' }, unit === 'month' ? '月份明細' : '日期明細'), h('button', { class: 'icon', onclick: () => { st.sort = st.sort === 'desc' ? 'asc' : 'desc'; renderLedgerAgain(); } }, st.sort === 'desc' ? '新→舊' : '舊→新')),
      order.map(k => { const i = keys.indexOf(k), n = ic[i] - ex[i];
        return h('div', { class: 'task l-row', onclick: () => {
          const close = modal(h('div', { class: 'page' }, h('div', { class: 'page-head' }, h('b', {}, unit === 'month' ? k.replace('-', '年') + '月' : fmtDate(k)), h('span', { class: 'spacer' }), h('button', { class: 'icon', onclick: () => close() }, '✕')),
            h('div', { class: 'page-body' }, g.get(k).slice().sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || ''))).map(t => { const row = txRow(t); row.addEventListener('click', () => close(), true); return row; }))));
        } },
          h('div', { class: 'task-main' }, h('div', { class: 'task-title' }, unit === 'month' ? k.replace('-', '年') + '月' : fmtDate(k)), h('div', { class: 'small muted' }, `支出 ${fmtC(ex[i])}・收入 ${fmtC(ic[i])}`)),
          h('div', { class: 'l-amt ' + (n >= 0 ? 'l-pos' : '') }, fmtC(n))); }),
      keys.length ? null : h('div', { class: 'empty' }, '沒有紀錄')));
  if (keys.length) lines(chart, { labels: keys.map(k => (unit === 'month' ? +k.slice(5) + '月' : `${+k.slice(5, 7)}/${+k.slice(8)}`)), fmt: fmtC, dots: true,
    series: [{ name: '支出', color: C_EXP, values: ex.map(v => -v) }, { name: '收入', color: C_INC, values: ic }, { name: '結餘', color: C_NET, values: ic.map((v, i) => v - ex[i]) }] });
}

// ---------- 代墊 ----------
function peopleView(body) {
  const ps = L.people();
  const owing = ps.filter(p => p.owe > 0.5), settled = ps.filter(p => p.owe <= 0.5);
  const totalOwe = owing.reduce((s, p) => s + p.owe, 0);
  const row = p => h('div', { class: 'task l-row', onclick: () => personSheet(p) },
    h('div', { class: 'task-main' }, h('div', { class: 'task-title' }, p.name), h('div', { class: 'small muted' }, `代墊 ${L.money(p.lent)}・已還 ${L.money(p.repaid)}`)),
    h('div', { class: 'l-amt' }, p.owe > 0.5 ? L.money(p.owe) : '結清'));
  body.replaceChildren(
    h('div', { class: 'l-netsum' }, h('div', {}, h('span', { class: 'small muted' }, '別人還欠我'), h('b', {}, L.money(totalOwe)))),
    h('section', { class: 'block' }, h('h3', {}, '未還'), owing.length ? owing.map(row) : h('div', { class: 'empty' }, '沒有')),
    settled.length ? h('section', { class: 'block' }, h('h3', {}, '已結清'), settled.map(row)) : null);
}

function personSheet(p) {
  const close = modal(h('div', { class: 'page' },
    h('div', { class: 'page-head' }, h('b', {}, p.name), h('span', { class: 'muted small' }, p.owe > 0.5 ? `還欠 ${L.money(p.owe)}` : '已結清'), h('span', { class: 'spacer' }),
      h('button', { class: 'primary', onclick: () => { close(); openTx(null, { type: 'repay', person: p.name, amount: p.owe > 0 ? Math.round(p.owe) : '' }); } }, '記還款'),
      h('button', { class: 'icon', onclick: () => close() }, '✕')),
    h('div', { class: 'page-body' }, p.items.slice().sort((a, b) => b.t.date.localeCompare(a.t.date)).map(({ t, amount, kind }) =>
      h('div', { class: 'task l-row', onclick: () => { close(); openTx(t); } },
        h('div', { class: 'task-main' }, h('div', { class: 'task-title' }, kind === 'repay' ? '還款' : L.txTitle(t)), h('div', { class: 'small muted' }, fmtDate(t.date))),
        h('div', { class: 'l-amt ' + (kind === 'repay' ? 'l-pos' : '') }, (kind === 'repay' ? '−' : '+') + L.money(amount).replace('−', '')))))));
}
