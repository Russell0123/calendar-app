// 記帳設定：帳戶／分類／預算／提問門檻（Claude 判斷要不要問你的標準）
import * as db from '../db.js';
import { h, modal, toast, colorOf, COLORS } from '../ui.js';
import * as L from './data.js';

let tab = 'accounts';

export function openLedgerSettings() {
  const body = h('div', { class: 'page-body' });
  const tabs = h('div', { class: 'tabs' });
  const draw = () => {
    tabs.replaceChildren(...[['accounts', '帳戶'], ['cats', '分類'], ['budgets', '預算'], ['ask', '提問']].map(([k, l]) =>
      h('button', { class: tab === k ? 'on' : '', onclick: () => { tab = k; draw(); } }, l)));
    body.replaceChildren(({ accounts, cats, budgets, ask })[tab](draw));
  };
  const close = modal(h('div', { class: 'page' }, h('div', { class: 'page-head' }, tabs, h('span', { class: 'spacer' }), h('button', { class: 'icon', onclick: () => close() }, '✕')), body));
  draw();
}

const num = (value, onSave, attrs = {}) => h('input', { class: 'l-num', inputmode: 'decimal', value: value ?? '', ...attrs,
  onchange: e => onSave(e.target.value === '' ? '' : Number(e.target.value)) });

// ---------- 帳戶 ----------
function accounts(redraw) {
  const bal = L.balances();
  return h('div', {},
    L.accounts(true).map(a => h('div', { class: 'l-set-row' + (a.archived ? ' muted' : '') },
      h('input', { class: 'grow', value: a.name, onchange: e => e.target.value.trim() && db.put('laccounts', { id: a.id, name: e.target.value.trim() }) }),
      h('span', { class: 'l-amt' }, L.money(bal[a.id] || 0)),
      h('button', { class: 'icon', title: '輸入實際餘額，自動調整起始金額', onclick: e => {
        const input = h('input', { inputmode: 'decimal', placeholder: '目前實際餘額', onkeydown: ev => { if (ev.key === 'Enter') go(); } });
        const go = () => { const v = Number(input.value); if (input.value === '' || isNaN(v)) return; db.put('laccounts', { id: a.id, initial: (Number(a.initial) || 0) + v - (bal[a.id] || 0) }); toast('已校正'); redraw(); };
        e.target.replaceWith(h('span', { class: 'row' }, input, h('button', { onclick: go }, '校正')));
      } }, '校正'),
      h('button', { class: 'icon', onclick: () => { db.put('laccounts', { id: a.id, archived: !a.archived }); redraw(); } }, a.archived ? '恢復' : '封存'))),
    h('button', { class: 'add', onclick: () => { db.put('laccounts', { name: '新帳戶', kind: 'other', initial: 0, order: L.accounts(true).length }); redraw(); } }, '＋ 帳戶'));
}

// ---------- 分類（一層） ----------
let catType = 'expense';
function cats(redraw) {
  const list = db.all('lcats', c => c.type === catType).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const move = (i, d) => { const a = list[i], b = list[i + d]; if (!b) return; db.putMany('lcats', [{ id: a.id, order: b.order ?? i + d }, { id: b.id, order: a.order ?? i }]); redraw(); };
  return h('div', {},
    h('div', { class: 'seg' }, [['expense', '支出'], ['income', '收入']].map(([k, l]) => h('button', { class: catType === k ? 'on' : '', onclick: () => { catType = k; redraw(); } }, l))),
    list.map((c, i) => {
      const [bg, fg] = colorOf(c.color);
      return h('div', { class: 'l-set-row' + (c.archived ? ' muted' : '') },
        h('select', { class: 'l-color', style: { background: bg, color: fg }, onchange: e => { db.put('lcats', { id: c.id, color: e.target.value }); redraw(); } },
          Object.entries(COLORS).map(([k, v]) => h('option', { value: k, selected: c.color === k }, v[2]))),
        h('input', { class: 'grow', value: c.name, onchange: e => e.target.value.trim() && db.put('lcats', { id: c.id, name: e.target.value.trim() }) }),
        catType === 'expense' ? h('label', { class: 'small row', title: '正餐：Claude 會用來判斷一天的餐數' }, h('input', { type: 'checkbox', checked: !!c.meal, onchange: e => db.put('lcats', { id: c.id, meal: e.target.checked }) }), '餐') : null,
        h('button', { class: 'icon', onclick: () => move(i, -1) }, '↑'),
        h('button', { class: 'icon', onclick: () => { db.put('lcats', { id: c.id, archived: !c.archived }); redraw(); } }, c.archived ? '恢復' : '隱藏'));
    }),
    h('button', { class: 'add', onclick: () => { db.put('lcats', { type: catType, name: '新分類', color: 'gray', order: list.length }); redraw(); } }, '＋ 分類'));
}

// ---------- 預算（每月沿用） ----------
function budgets(redraw) {
  const find = cat => db.all('lbudgets', b => !b.month && (b.cat || '') === cat)[0];
  const setB = (cat, v) => {
    const cur = find(cat);
    if (v === '' || !(v > 0)) { if (cur) db.remove('lbudgets', cur.id); }
    else db.put('lbudgets', { id: cur?.id, month: '', cat, amount: v });
  };
  return h('div', {},
    h('div', { class: 'l-set-row' }, h('b', { class: 'grow' }, '每月總預算'), num(find('')?.amount, v => setB('', v), { placeholder: '不設' })),
    h('div', { class: 'block-h' }, '分類預算'),
    L.cats('expense').map(c => h('div', { class: 'l-set-row' }, h('span', { class: 'grow' }, c.name), num(find(c.id)?.amount, v => setB(c.id, v), { placeholder: '不設' }))));
}

// ---------- 提問門檻 ----------
function ask() {
  const s = L.settings();
  const set = (k, v) => db.put('lsettings', { id: 'ledger', [k]: v === '' ? L.DEFAULT_SETTINGS[k] : v });
  const row = (label, k, unit) => h('div', { class: 'l-set-row' }, h('span', { class: 'grow' }, label), num(s[k], v => set(k, v)), h('span', { class: 'small muted' }, unit));
  return h('div', {},
    h('p', { class: 'small muted' }, 'Claude 每晚對帳時，超過這些門檻才會問你。'),
    row('轉帳／匯款超過', 'ask_transfer', '元'),
    row('單餐高於平常的', 'ask_meal_ratio', '倍'),
    row('且至少', 'ask_meal_min', '元'),
    row('每晚最多問', 'max_questions', '題'));
}
