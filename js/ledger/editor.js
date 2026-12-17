// 記一筆／編輯：仿任務頁版面（類型 → 金額 → 屬性列 → 代墊），底部儲存
import * as db from '../db.js';
import { h, modal, toast, confirmDelete, colorOf, canAutofocus } from '../ui.js';
import { selectButton, dateButton, timeButton } from '../pickers.js';
import * as L from './data.js';

const TYPES = [['expense', '支出'], ['income', '收入'], ['transfer', '轉帳'], ['repay', '還款']];
const CURS = ['TWD', 'JPY', 'USD', 'EUR', 'KRW', 'CNY', 'HKD', 'THB'];
const pad = n => String(n).padStart(2, '0');
const nowTime = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

/** 類別 chip（跟標籤同一套配色） */
export function catChip(c, attrs = {}) {
  if (!c) return h('span', { class: 'chip plain', ...attrs }, '未分類');
  const [bg, fg] = colorOf(c.color);
  return h('span', { class: 'chip', style: { background: bg, color: fg }, ...attrs }, c.name);
}
export const catFill = c => colorOf(c?.color || 'gray')[1];

/**
 * tx：要編輯的交易（null＝新增）；preset：新增時的預設值
 * opts.onSaved(tx)：儲存後回呼（待確認卡片「補記」用）；opts.focusSplit：打開就展開代墊
 */
export function openTx(tx, preset = {}, opts = {}) {
  L.ensureDefaults();
  const isNew = !tx;
  const d = tx ? structuredClone(tx) : {
    type: 'expense', amount: '', date: L.today(), time: nowTime(), cat: '', account: L.lastAccount(), to_account: '',
    title: '', note: '', splits: [], person: '', currency: '', fx: '', source: 'manual', ...preset,
  };
  d.splits ??= [];
  if (isNew && !d.cat && d.type === 'expense') d.cat = L.guessMealCat();

  const amount = h('input', { class: 'l-amount', inputmode: 'decimal', placeholder: '0', value: d.amount === '' ? '' : String(d.amount),
    oninput: () => { renderSplitSum(); renderFx(); } });
  const curSel = h('select', { class: 'l-cur', onchange: () => { d.currency = curSel.value === 'TWD' ? '' : curSel.value; fx.value = d.currency ? (localStorage.getItem('ledger.fx.' + d.currency) || '') : ''; renderFx(); } },
    CURS.map(c => h('option', { value: c, selected: (d.currency || 'TWD') === c }, c)));
  const fx = h('input', { class: 'l-fx', inputmode: 'decimal', placeholder: '匯率', value: d.fx || '', oninput: () => renderFx() });
  const fxRow = h('div', { class: 'l-fxrow small muted' });
  const renderFx = () => {
    fxRow.hidden = !d.currency;
    fxRow.replaceChildren(`1 ${d.currency} = `, fx, ` TWD　≈ ${L.money(Math.round(evalAmt() * (Number(fx.value) || 0)))}`);
  };
  const evalAmt = () => {
    // 允許簡單加減：50+25、120-20
    const s = amount.value.replace(/[^\d.+\-]/g, '');
    if (!s) return 0;
    return Math.round(s.split(/(?=[+\-])/).reduce((t, x) => t + (Number(x) || 0), 0) * 100) / 100;
  };

  const typeSeg = h('div', { class: 'seg' });
  const catBox = h('div', { class: 'l-cats chips' });
  const props = h('div', { class: 'props' });
  const splitBox = h('div', { class: 'l-splits' });
  const splitSum = h('div', { class: 'small muted' });

  const prop = (label, value) => h('div', { class: 'prop' }, h('div', { class: 'prop-k' }, label), h('div', { class: 'pv-plain' }, value));
  const accOpts = () => L.accounts().map(a => [a.id, a.name]);

  function renderType() {
    typeSeg.replaceChildren(...TYPES.map(([k, l]) => h('button', { type: 'button', class: d.type === k ? 'on' : '', onclick: () => {
      if (d.type === k) return;
      d.type = k;
      const c = L.cat(d.cat);
      if (k === 'expense' || k === 'income') { if (!c || c.type !== k) d.cat = k === 'expense' ? L.guessMealCat() : 'lc_other_in'; } else d.cat = '';
      renderAll();
    } }, l)));
  }
  function renderCats() {
    const show = d.type === 'expense' || d.type === 'income';
    catBox.hidden = !show;
    if (!show) return;
    catBox.replaceChildren(...L.cats(d.type).map(c => {
      const [bg, fg] = colorOf(c.color);
      const on = d.cat === c.id;
      return h('button', { type: 'button', class: 'l-catbtn' + (on ? ' on' : ''), style: on ? { background: fg, color: bg, borderColor: fg } : { background: bg, color: fg, borderColor: bg },
        onclick: () => { d.cat = c.id; renderCats(); } }, c.name);
    }));
  }
  function renderProps() {
    const people = L.people().map(p => p.name);
    props.replaceChildren(
      prop(d.type === 'transfer' ? '轉出' : d.type === 'repay' ? '存入' : '帳戶', selectButton(accOpts(), d.account, v => { d.account = v; })),
      d.type === 'transfer' ? prop('轉入', selectButton([['', '選擇帳戶'], ...accOpts()], d.to_account || '', v => { d.to_account = v; })) : null,
      d.type === 'repay' ? prop('誰還的', h('input', { value: d.person || '', list: 'l-people', placeholder: '名字', oninput: e => { d.person = e.target.value; } })) : null,
      prop('時間', h('div', { class: 'row' }, dateButton(d.date, v => { d.date = v || L.today(); }, { clearable: false }), timeButton(d.time, v => { d.time = v || ''; }))),
      prop('名稱', h('input', { value: d.title || '', placeholder: L.cat(d.cat)?.name || '', list: 'l-titles', oninput: e => { d.title = e.target.value; } })),
      prop('備註', h('input', { value: d.note || '', oninput: e => { d.note = e.target.value; } })),
      d.invoice ? prop('發票', h('span', { class: 'muted' }, d.invoice)) : null,
      h('datalist', { id: 'l-people' }, people.map(n => h('option', { value: n }))),
      h('datalist', { id: 'l-titles' }, [...new Set(L.txs().map(t => t.title).filter(Boolean))].slice(-150).map(n => h('option', { value: n }))));
  }
  // 代墊：幫誰付了多少；自己負擔＝總額 − 代墊
  let splitOpen = opts.focusSplit || d.splits.length > 0;
  function renderSplits() {
    const show = d.type === 'expense';
    splitBox.hidden = !show;
    if (!show) return;
    if (!splitOpen) { splitBox.replaceChildren(h('button', { type: 'button', class: 'add', onclick: () => { splitOpen = true; if (!d.splits.length) d.splits.push({ name: '', amount: '' }); renderSplits(); } }, '＋ 代墊（幫別人付）')); return; }
    const people = L.people().map(p => p.name);
    splitBox.replaceChildren(
      h('div', { class: 'block-h' }, '代墊'),
      ...d.splits.map((s, i) => h('div', { class: 'row l-split' },
        h('input', { class: 'grow', value: s.name, placeholder: '名字', list: 'l-people', oninput: e => { s.name = e.target.value; } }),
        h('input', { class: 'l-split-amt', inputmode: 'decimal', value: s.amount, placeholder: '金額', oninput: e => { s.amount = e.target.value; renderSplitSum(); } }),
        h('button', { type: 'button', class: 'icon', 'aria-label': '移除', onclick: () => { d.splits.splice(i, 1); renderSplits(); } }, '✕'))),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'link', onclick: () => { d.splits.push({ name: '', amount: '' }); renderSplits(); } }, '＋ 一位'),
        h('button', { type: 'button', class: 'link', onclick: () => {
          // 平分：總額 ÷（代墊人數＋自己）
          const n = d.splits.length + 1, each = Math.round(evalAmt() / n);
          d.splits.forEach(s => { s.amount = String(each); }); renderSplits();
        } }, '平分（含自己）'),
        people.length ? h('span', { class: 'small muted' }, '') : null),
      splitSum);
    renderSplitSum();
  }
  function renderSplitSum() {
    const lent = d.splits.reduce((s, x) => s + (Number(x.amount) || 0), 0);
    splitSum.textContent = d.splits.length ? `自己負擔 ${L.money(evalAmt() - lent)}` : '';
  }
  function renderAll() { renderType(); renderCats(); renderProps(); renderSplits(); renderFx(); }

  const save = () => {
    const amt = evalAmt();
    if (!(amt > 0)) return toast('請輸入金額');
    if ((d.type === 'expense' || d.type === 'income') && !d.cat) return toast('請選分類');
    if (d.type === 'transfer' && (!d.to_account || d.to_account === d.account)) return toast('請選不同的轉入帳戶');
    if (d.type === 'repay' && !d.person?.trim()) return toast('請填誰還的');
    if (d.currency && !(Number(fx.value) > 0)) return toast('請填匯率');
    const splits = d.type === 'expense' ? d.splits.filter(s => s.name.trim() && Number(s.amount) > 0).map(s => ({ name: s.name.trim(), amount: Number(s.amount) })) : [];
    if (splits.reduce((s, x) => s + x.amount, 0) > amt + 0.01) return toast('代墊金額超過總額');
    if (d.currency) localStorage.setItem('ledger.fx.' + d.currency, fx.value);
    const row = {
      id: tx?.id, date: d.date, time: d.time || '', type: d.type, amount: amt, cat: d.type === 'expense' || d.type === 'income' ? d.cat : '',
      account: d.account, to_account: d.type === 'transfer' ? d.to_account : '', title: (d.title || '').trim(), note: (d.note || '').trim(),
      splits, person: d.type === 'repay' ? d.person.trim() : '', currency: d.currency || '', fx: d.currency ? Number(fx.value) : '',
    };
    if (isNew) { row.source = d.source || 'manual'; if (d.ref) row.ref = d.ref; if (d.invoice) row.invoice = d.invoice; }
    const saved = db.put('ltx', row);
    close();
    toast(`${isNew ? '已記' : '已更新'} ${L.txTitle(saved)} ${d.currency ? d.currency + ' ' + amt : L.money(amt)}`);
    opts.onSaved?.(saved);
  };

  const body = h('div', { class: 'page l-editor' },
    h('div', { class: 'page-head' }, typeSeg, h('span', { class: 'spacer' }),
      !isNew ? h('button', { class: 'icon danger', title: '刪除', onclick: () => confirmDelete(`刪除「${L.txTitle(tx)}」？`, () => { db.remove('ltx', tx.id); close(); }) }, '刪除') : null,
      h('button', { class: 'icon', 'aria-label': '關閉', onclick: () => close() }, '✕')),
    h('div', { class: 'page-body' },
      h('div', { class: 'l-amtrow' }, curSel, amount), fxRow,
      catBox, props, splitBox),
    h('div', { class: 'page-foot' }, h('span', { class: 'spacer' }), h('button', { class: 'primary save-btn', onclick: save }, '儲存')));
  const close = modal(body, { cls: 'l-modal' });
  renderAll();
  if (isNew && canAutofocus()) setTimeout(() => amount.focus(), 30); // 手機不自動跳鍵盤（跟任務頁一致）
}
