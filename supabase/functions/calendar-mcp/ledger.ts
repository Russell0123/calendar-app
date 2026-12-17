// 記帳工具（MCP）：跟行事曆共用 records 表，記帳資料綁帳號、不綁行事曆
// 代墊只是標註（splits：誰欠我多少、settled＝已還），記帳與帳戶只算自己負擔的部分，不另記還款
// 表：ltx 交易、laccounts 帳戶、lcats 分類、lbudgets 預算、lreviews 待確認、lsettings 設定、lseen 已看過的來源（只有 AI 用）
type Row = Record<string, any>;
type Ctx = { uid: string };
type Deps = {
  load: (uid: string, tbls: string[]) => Promise<Record<string, Row[]>>;
  save: (uid: string, tbl: string, row: Row) => Promise<void>;
  getRow: (uid: string, tbl: string, id: string) => Promise<Row>;
  nowIso: () => string;
  today: () => { date: string; weekday: string };
};

const EPOCH = '1970-01-01T00:00:00.000Z';
// 跟 App（js/ledger/data.js）同一份預設值與固定 id
const DEFAULT_CATS: [string, string, string, string, boolean][] = [
  ['lc_breakfast', 'expense', '早餐', 'orange', true], ['lc_lunch', 'expense', '午餐', 'red', true], ['lc_dinner', 'expense', '晚餐', 'brown', true],
  ['lc_drink', 'expense', '飲品', 'pink', false], ['lc_snack', 'expense', '點心', 'yellow', true], ['lc_transport', 'expense', '交通', 'blue', false],
  ['lc_shopping', 'expense', '購物', 'purple', false], ['lc_daily', 'expense', '日用品', 'green', false], ['lc_fun', 'expense', '娛樂', 'yellow', false],
  ['lc_home', 'expense', '居住', 'darkgray', false], ['lc_phone', 'expense', '電信', 'blue', false], ['lc_study', 'expense', '學習', 'green', false],
  ['lc_social', 'expense', '社交', 'pink', false], ['lc_medical', 'expense', '醫療', 'red', false], ['lc_fee', 'expense', '手續費', 'gray', false],
  ['lc_other', 'expense', '其他', 'gray', false],
  ['lc_allowance', 'income', '零用錢', 'green', false], ['lc_salary', 'income', '薪資', 'blue', false], ['lc_scholar', 'income', '獎學金', 'purple', false],
  ['lc_prize', 'income', '發票中獎', 'red', false], ['lc_refund', 'income', '退款', 'gray', false], ['lc_other_in', 'income', '其他收入', 'gray', false],
];
const DEFAULT_ACCOUNTS: [string, string, string][] = [['la_cash', '現金', 'cash'], ['la_post', '郵局', 'bank'], ['la_easy', '悠遊付', 'ewallet'], ['la_line', 'LINE Pay', 'ewallet']];
const DEFAULT_SETTINGS = { id: 'ledger', ask_transfer: 3000, ask_meal_ratio: 2, ask_meal_min: 250, max_questions: 8 };
const TYPES = ['expense', 'income', 'transfer'];
const KINDS = ['missing', 'check', 'meal', 'split'];
const DATE = /^\d{4}-\d{2}-\d{2}$/, TIME = /^\d{2}:\d{2}$/;

const twd = (t: Row) => (Number(t.amount) || 0) * (t.currency && t.currency !== 'TWD' ? (Number(t.fx) || 1) : 1);
const lent = (t: Row) => (t.splits || []).reduce((s: number, x: Row) => s + (Number(x.amount) || 0), 0) * (twd(t) / (Number(t.amount) || 1));
const own = (t: Row) => (t.type === 'expense' ? Math.max(0, twd(t) - lent(t)) : twd(t));
const r2 = (n: number) => Math.round(n * 100) / 100;
const median = (a: number[]) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const addDays = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const dayDiff = (a: string, b: string) => Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 864e5);

export function ledgerModule({ load, save, getRow, nowIso, today }: Deps) {
  const ALL = ['ltx', 'laccounts', 'lcats', 'lbudgets', 'lreviews', 'lsettings'];

  // 第一次用：補上預設分類、帳戶、設定（固定 id、1970 時間戳記，App 裡任何修改都會蓋過）
  async function data(uid: string, tbls = ALL) {
    const need = [...new Set([...tbls, 'lcats', 'laccounts', 'lsettings'])];
    const d = await load(uid, need);
    if (!d.lcats.length && !d.laccounts.length) {
      const seed = async (tbl: string, row: Row) => { const r = { ...row, created_at: EPOCH, updated_at: EPOCH }; await save(uid, tbl, r); d[tbl].push(r); };
      for (const [i, [id, type, name, color, meal]] of DEFAULT_CATS.entries()) await seed('lcats', { id, type, name, color, meal, order: i });
      for (const [i, [id, name, kind]] of DEFAULT_ACCOUNTS.entries()) await seed('laccounts', { id, name, kind, initial: 0, order: i });
      if (!d.lsettings.length) await seed('lsettings', { ...DEFAULT_SETTINGS });
    }
    return d;
  }
  const settingsOf = (d: Record<string, Row[]>) => ({ ...DEFAULT_SETTINGS, ...(d.lsettings.find(s => s.id === 'ledger') || {}) });

  // 名稱 → id（分類、帳戶都可以用名稱）
  function catId(d: Record<string, Row[]>, v: string | undefined, type: string) {
    if (!v) return '';
    if (d.lcats.some(c => c.id === v)) return v;
    const t = type === 'income' ? 'income' : 'expense';
    const c = d.lcats.find(c => c.name === v && c.type === t && !c.archived) || d.lcats.find(c => c.name === v);
    if (!c) throw new Error(`找不到分類「${v}」。可用：${d.lcats.filter(x => x.type === t && !x.archived).map(x => x.name).join('、')}；要新增請用 manage_ledger`);
    return c.id;
  }
  function accId(d: Record<string, Row[]>, v: string | undefined) {
    if (!v) return '';
    if (d.laccounts.some(a => a.id === v)) return v;
    const a = d.laccounts.find(a => a.name === v) || d.laccounts.find(a => a.name.includes(v) || v.includes(a.name));
    if (!a) throw new Error(`找不到帳戶「${v}」。可用：${d.laccounts.filter(x => !x.archived).map(x => x.name).join('、')}`);
    return a.id;
  }
  const catName = (d: Record<string, Row[]>, id: string) => d.lcats.find(c => c.id === id)?.name || '';
  const accName = (d: Record<string, Row[]>, id: string) => d.laccounts.find(a => a.id === id)?.name || '';

  function show(d: Record<string, Row[]>, t: Row) {
    return {
      id: t.id, date: t.date, time: t.time || undefined, type: t.type, amount: t.amount,
      currency: t.currency || undefined, amount_twd: t.currency ? r2(twd(t)) : undefined,
      category: catName(d, t.cat) || undefined, account: accName(d, t.account), to_account: t.to_account ? accName(d, t.to_account) : undefined,
      title: t.title || undefined, note: t.note || undefined, splits: t.splits?.length ? t.splits : undefined,
      own_share: t.splits?.length ? r2(own(t)) : undefined, person: t.person || undefined,
      source: t.source || undefined, ref: t.ref || undefined, invoice: t.invoice || undefined,
    };
  }

  function toTx(d: Record<string, Row[]>, a: Row, base: Row = {}) {
    const m: Row = { ...base };
    for (const k of ['date', 'time', 'type', 'title', 'note', 'person', 'ref', 'invoice', 'source', 'currency']) if (a[k] !== undefined) m[k] = a[k];
    if (a.amount !== undefined) m.amount = r2(Number(a.amount));
    if (a.fx !== undefined) m.fx = Number(a.fx);
    if (a.category !== undefined) m.cat = catId(d, a.category, a.type || m.type);
    if (a.account !== undefined) m.account = accId(d, a.account);
    if (a.to_account !== undefined) m.to_account = accId(d, a.to_account);
    if (a.splits !== undefined) m.splits = (a.splits || []).filter((s: Row) => s?.name && Number(s.amount) > 0).map((s: Row) => ({ name: String(s.name).trim(), amount: Number(s.amount), ...(s.settled ? { settled: true } : {}) }));
    if (!TYPES.includes(m.type)) throw new Error('type 只能是 expense／income／transfer（別人還錢不用記，用 mark_owed_settled）');
    if (!DATE.test(m.date || '')) throw new Error('date 要是 YYYY-MM-DD');
    if (m.time && !TIME.test(m.time)) throw new Error('time 要是 HH:MM');
    if (!(m.amount > 0)) throw new Error('amount 要是正數');
    if ((m.type === 'expense' || m.type === 'income') && !m.cat) throw new Error('支出／收入要有 category');
    if (!m.account) m.account = d.laccounts.find(x => !x.archived)?.id || '';
    if (m.type === 'transfer' && (!m.to_account || m.to_account === m.account)) throw new Error('轉帳要有不同的 to_account');
    if (m.currency === 'TWD') m.currency = '';
    if (m.currency && !(m.fx > 0)) throw new Error('外幣要有 fx（1 外幣 = ? 台幣）');
    if (m.type !== 'expense') m.splits = [];
    if ((m.splits || []).reduce((s: number, x: Row) => s + x.amount, 0) > m.amount + 0.01) throw new Error('代墊總額超過金額');
    if (m.type !== 'transfer') m.to_account = '';
    if (m.type !== 'expense' && m.type !== 'income') m.cat = '';
    return m;
  }

  // 已看過的來源（Gmail 信件 id、發票號碼…）：每月一筆，避免每晚重複處理
  async function seenSet(uid: string, d?: Record<string, Row[]>) {
    const x = d || await load(uid, ['ltx', 'lreviews']);
    const s = await load(uid, ['lseen']);
    const set = new Set<string>();
    s.lseen.forEach(r => (r.refs || []).forEach((v: string) => set.add(v)));
    x.ltx.forEach(t => { if (t.ref) set.add(t.ref); if (t.invoice) set.add('inv:' + t.invoice); });
    x.lreviews.forEach(r => { if (r.ref) set.add(r.ref); });
    return { set, docs: s.lseen };
  }

  // 用來判斷「這餐是不是比平常貴」「今天是不是少記一餐」的基準（最近 60 天）
  function baselines(d: Record<string, Row[]>, t: string) {
    const from = addDays(t, -60);
    const recent = d.ltx.filter(x => x.date >= from && x.date <= t && x.type === 'expense');
    const meals = d.lcats.filter(c => c.meal && !c.archived);
    const meal_median = Object.fromEntries(meals.map(c => [c.name, r2(median(recent.filter(x => x.cat === c.id).map(own)))]));
    const byDay = new Map<string, number>();
    recent.filter(x => meals.some(c => c.id === x.cat)).forEach(x => byDay.set(x.date, (byDay.get(x.date) || 0) + 1));
    const counts = [...byDay.values()];
    return { meal_median, typical_meals_per_day: counts.length >= 5 ? median(counts) : null, days_with_meals: counts.length };
  }

  const TOOLS = [
    { name: 'ledger_overview', description: '記帳：先呼叫這個。今天日期、帳戶餘額、分類（含正餐標記）、提問門檻、本月收支與分類、預算進度、代墊未還、待確認數量、餐費基準（各餐中位數、平常一天幾餐）。',
      inputSchema: { type: 'object', properties: {} } },
    { name: 'get_ledger_guide', description: '記帳：取得完整的對帳與提問行動準則（每晚對帳、對話對帳都要照做）。第一次幫使用者處理記帳、或不確定要不要問時呼叫。',
      inputSchema: { type: 'object', properties: {} } },
    { name: 'list_ledger', description: '記帳：查詢交易。',
      inputSchema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, type: { type: 'string', enum: TYPES }, category: { type: 'string' }, account: { type: 'string' },
        keyword: { type: 'string', description: '搜尋名稱、備註、代墊人' }, limit: { type: 'integer', description: '預設 100，最多 500' } } } },
    { name: 'find_ledger_matches', description: '記帳對帳：找金額相同（±1 元）、日期相近（預設 ±2 天）的既有交易，判斷是不是已經記過。外幣用台幣金額比。',
      inputSchema: { type: 'object', required: ['amount', 'date'], properties: { amount: { type: 'number' }, date: { type: 'string' }, days: { type: 'integer' }, type: { type: 'string', enum: TYPES } } } },
    { name: 'add_ledger', description: '記帳：新增交易。只在使用者明確說要記、或待確認被使用者回答「補記」時用；不確定的請用 add_reviews 問。category／account 用名稱。幫別人付的用 splits 標註（記帳只算自己那份，不用另記還款）。ref 填來源（gmail:<id>）避免重複。',
      inputSchema: { type: 'object', required: ['items'], properties: { items: { type: 'array', items: { type: 'object', required: ['date', 'type', 'amount'], properties: TX_FIELDS } } } } },
    { name: 'update_ledger', description: '記帳：修改一筆交易（只給要改的欄位；splits 給了就整組取代）。',
      inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' }, ...TX_FIELDS } } },
    { name: 'delete_ledger', description: '記帳：刪除一筆交易（軟刪除）。', inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } } },
    { name: 'list_reviews', description: '記帳：列出待確認。status：open（還沒回答）、answered（使用者回覆了文字，等你處理）、done、all。每次對帳先處理 answered。',
      inputSchema: { type: 'object', properties: { status: { type: 'string', enum: ['open', 'answered', 'done', 'all'] }, limit: { type: 'integer' } } } },
    { name: 'add_reviews', description: '記帳：在 App 記帳頁放「待確認」卡片問使用者（使用者一鍵回答）。kind：missing＝帳上沒有、問要不要補記（附 draft）；check＝金額或內容可疑（附 tx_id、choices）；meal＝不確定是哪一餐（附 tx_id、choices 餐別）；split＝大額轉帳／聚餐是否代墊（附 tx_id）。ref 用來去重（同 ref 不會重複建立）。超過每晚上限會被拒絕。',
      inputSchema: { type: 'object', required: ['items'], properties: { items: { type: 'array', items: { type: 'object', required: ['kind', 'title'], properties: {
        kind: { type: 'string', enum: KINDS }, title: { type: 'string', description: '一句話的問題，20 字內' }, body: { type: 'string', description: '補充：來源、時間、為什麼問' },
        date: { type: 'string' }, amount: { type: 'number' }, tx_id: { type: 'string' }, choices: { type: 'array', items: { type: 'string' } },
        draft: { type: 'object', description: 'missing 用：預填的交易（date,time,type,amount,category,account,title,note,ref,invoice）', properties: TX_FIELDS },
        ref: { type: 'string', description: '去重用，例如 gmail:<id> 或 rule:meal-count:2026-12-16' } } } } } } },
    { name: 'resolve_review', description: '記帳：處理完一張待確認，標成 done。在對話或語音裡問到使用者的答案時，把答案寫進 answer（App 就不會再顯示這張）；note 記你做了什麼。',
      inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' }, answer: { type: 'string', description: '使用者的回答' }, note: { type: 'string' } } } },
    { name: 'mark_owed_settled', description: '記帳：使用者說某人已經還錢了 → 把那筆帳上這個人的代墊標成已還（只是標註，不影響金額）。不給 tx_id 就把這個人所有未還的都標成已還。',
      inputSchema: { type: 'object', required: ['name'], properties: { name: { type: 'string' }, tx_id: { type: 'string' } } } },
    { name: 'check_seen', description: '記帳對帳：檢查一批來源（gmail:<訊息id>、inv:<發票號碼>）是否已處理過。已記帳、已建待確認、已標記的都算。',
      inputSchema: { type: 'object', required: ['refs'], properties: { refs: { type: 'array', items: { type: 'string' } } } } },
    { name: 'mark_seen', description: '記帳對帳：把看過、不需要記帳或已對上的來源標記起來（廣告、登入通知、已對上的發票…），下次不再處理。',
      inputSchema: { type: 'object', required: ['refs'], properties: { refs: { type: 'array', items: { type: 'string' } } } } },
    { name: 'ledger_stats', description: '記帳：統計。支出算使用者自己負擔的部分（扣掉代墊）。group_by：category、title、account、month、day。',
      inputSchema: { type: 'object', required: ['from', 'to'], properties: { from: { type: 'string' }, to: { type: 'string' }, group_by: { type: 'string', enum: ['category', 'title', 'account', 'month', 'day'] } } } },
    { name: 'manage_ledger', description: '記帳：新增或修改帳戶、分類、預算、提問門檻。accounts：{id?,name,kind,initial,archived}；categories：{id?,type,name,color,meal,archived}；budgets：{category(空＝總預算),month(空＝每月),amount(0＝刪除)}；settings：{ask_transfer,ask_meal_ratio,ask_meal_min,max_questions}。',
      inputSchema: { type: 'object', required: ['table', 'rows'], properties: { table: { type: 'string', enum: ['accounts', 'categories', 'budgets', 'settings'] }, rows: { type: 'array', items: { type: 'object' } } } } },
  ];

  const HANDLERS: Record<string, (c: Ctx, a: Row) => Promise<unknown>> = {
    async ledger_overview({ uid }) {
      const d = await data(uid);
      const t = today().date, m = t.slice(0, 7);
      const bal: Record<string, number> = {};
      d.laccounts.forEach(a => { bal[a.id] = Number(a.initial) || 0; });
      d.ltx.forEach(x => { const v = twd(x);
        if (x.type === 'expense') bal[x.account] = (bal[x.account] || 0) - own(x);
        else if (x.type === 'income' || x.type === 'repay') bal[x.account] = (bal[x.account] || 0) + v; // repay：舊資料相容
        else if (x.type === 'transfer') { bal[x.account] = (bal[x.account] || 0) - v; bal[x.to_account] = (bal[x.to_account] || 0) + v; } });
      const month = d.ltx.filter(x => x.date.startsWith(m));
      const byCat: Record<string, number> = {};
      month.filter(x => x.type === 'expense').forEach(x => { const k = catName(d, x.cat) || '未分類'; byCat[k] = r2((byCat[k] || 0) + own(x)); });
      const expense = r2(month.filter(x => x.type === 'expense').reduce((s, x) => s + own(x), 0));
      const pick: Record<string, Row> = {};
      d.lbudgets.filter(b => !b.month).forEach(b => { pick[b.cat || ''] = b; });
      d.lbudgets.filter(b => b.month === m).forEach(b => { pick[b.cat || ''] = b; });
      const people = new Map<string, Row>();
      d.ltx.forEach(x => {
        if (x.type !== 'expense') return;
        (x.splits || []).filter((s: Row) => !s.settled).forEach((s: Row) => { const p = people.get(s.name) || { name: s.name, owe: 0, since: x.date }; p.owe += Number(s.amount) * (twd(x) / (Number(x.amount) || 1)); if (x.date < p.since) p.since = x.date; people.set(s.name, p); });
      });
      return {
        today: t, weekday: today().weekday,
        accounts: d.laccounts.filter(a => !a.archived).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map(a => ({ name: a.name, kind: a.kind, balance: r2(bal[a.id] || 0) })),
        categories: { expense: d.lcats.filter(c => c.type === 'expense' && !c.archived).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map(c => c.name + (c.meal ? '（正餐）' : '')),
          income: d.lcats.filter(c => c.type === 'income' && !c.archived).map(c => c.name) },
        ask_thresholds: settingsOf(d),
        this_month: { expense, income: r2(month.filter(x => x.type === 'income').reduce((s, x) => s + twd(x), 0)), by_category: byCat },
        budgets: Object.entries(pick).map(([k, b]) => { const name = k ? catName(d, k) : '總預算'; const spent = k ? (byCat[name] || 0) : expense; return { name, budget: b.amount, spent, left: r2(b.amount - spent) }; }),
        owed_to_me: [...people.values()].filter(p => p.owe > 0.5).map(p => ({ name: p.name, owe: r2(p.owe), oldest: p.since })),
        reviews: { open: d.lreviews.filter(r => r.status === 'open').length, answered: d.lreviews.filter(r => r.status === 'answered').length },
        baselines: baselines(d, t),
      };
    },

    async get_ledger_guide({ uid }) {
      const d = await data(uid, ['lsettings']);
      return guide(settingsOf(d));
    },

    async list_ledger({ uid }, a) {
      const d = await data(uid, ['ltx']);
      const kw = (a.keyword || '').toLowerCase();
      const cid = a.category ? catId(d, a.category, a.type || 'expense') : null;
      const aid = a.account ? accId(d, a.account) : null;
      const list = d.ltx.filter(t => (!a.from || t.date >= a.from) && (!a.to || t.date <= a.to) && (!a.type || t.type === a.type) && (!cid || t.cat === cid) &&
        (!aid || t.account === aid || t.to_account === aid) &&
        (!kw || [t.title, t.note, t.person, ...(t.splits || []).map((s: Row) => s.name), catName(d, t.cat)].join(' ').toLowerCase().includes(kw)))
        .sort((x, y) => (y.date + (y.time || '')).localeCompare(x.date + (x.time || '')));
      return { total: list.length, items: list.slice(0, Math.min(a.limit || 100, 500)).map(t => show(d, t)) };
    },

    async find_ledger_matches({ uid }, a) {
      const d = await data(uid, ['ltx']);
      const days = a.days ?? 2;
      return d.ltx.filter(t => Math.abs(twd(t) - Number(a.amount)) <= 1 && Math.abs(dayDiff(t.date, a.date)) <= days && (!a.type || t.type === a.type))
        .sort((x, y) => Math.abs(dayDiff(x.date, a.date)) - Math.abs(dayDiff(y.date, a.date))).slice(0, 10).map(t => show(d, t));
    },

    async add_ledger({ uid }, a) {
      const d = await data(uid, ['ltx']);
      const out = [];
      for (const it of a.items || []) {
        if (it.ref && d.ltx.some(t => t.ref === it.ref)) { out.push({ skipped: it.ref, reason: '這個來源已經記過了' }); continue; }
        const ts = nowIso();
        const tx = { id: crypto.randomUUID(), ...toTx(d, { source: 'claude', ...it }), created_at: ts, updated_at: ts };
        await save(uid, 'ltx', tx);
        d.ltx.push(tx);
        out.push({ added: show(d, tx) });
      }
      return out;
    },

    async update_ledger({ uid }, a) {
      if (!a.id) throw new Error('id 必填');
      const cur = await getRow(uid, 'ltx', a.id);
      const d = await data(uid, ['ltx']);
      const tx = { ...toTx(d, a, cur), updated_at: nowIso() };
      await save(uid, 'ltx', tx);
      return { updated: show(d, tx) };
    },

    async delete_ledger({ uid }, a) {
      const tx = await getRow(uid, 'ltx', a.id);
      tx.deleted_at = tx.updated_at = nowIso();
      await save(uid, 'ltx', tx);
      return { deleted: tx.title || tx.amount };
    },

    async list_reviews({ uid }, a) {
      const d = await data(uid, ['lreviews', 'ltx']);
      const st = a.status || 'open';
      return d.lreviews.filter(r => st === 'all' || r.status === st)
        .sort((x, y) => (y.created_at || '').localeCompare(x.created_at || '')).slice(0, a.limit || 50)
        .map(r => ({ id: r.id, kind: r.kind, status: r.status, title: r.title, body: r.body || undefined, date: r.date || undefined, amount: r.amount || undefined,
          choices: r.choices || undefined, answer: r.answer || undefined, answered_at: r.answered_at || undefined, ref: r.ref || undefined,
          tx: r.tx_id ? (d.ltx.find(t => t.id === r.tx_id) ? show(d, d.ltx.find(t => t.id === r.tx_id)!) : '（交易已刪除）') : undefined }));
    },

    async add_reviews({ uid }, a) {
      const d = await data(uid, ['lreviews', 'ltx']);
      const s = settingsOf(d);
      // 每晚上限：最近 20 小時內 Claude 建立的題數
      const since = new Date(Date.now() - 20 * 3600e3).toISOString();
      let todayCount = d.lreviews.filter(r => r.created_by === 'claude' && (r.created_at || '') >= since).length;
      const out = [];
      for (const it of a.items || []) {
        if (!KINDS.includes(it.kind)) { out.push({ skipped: it.title, reason: 'kind 不對' }); continue; }
        if (it.ref && d.lreviews.some(r => r.ref === it.ref)) { out.push({ skipped: it.title, reason: '同一個 ref 已經問過' }); continue; }
        if (todayCount >= s.max_questions) { out.push({ skipped: it.title, reason: `今天已經問了 ${s.max_questions} 題（上限），留到明天或在摘要裡提` }); continue; }
        if ((it.kind === 'meal' || it.kind === 'split' || it.kind === 'check') && it.tx_id && !d.ltx.some(x => x.id === it.tx_id)) { out.push({ skipped: it.title, reason: '找不到 tx_id' }); continue; }
        let draft;
        if (it.draft) {
          const dr = it.draft;
          draft = { type: dr.type || 'expense', amount: dr.amount ?? it.amount, date: dr.date || it.date, time: dr.time || '', title: dr.title || '', note: dr.note || '',
            cat: dr.category ? catId(d, dr.category, dr.type || 'expense') : '', account: dr.account ? accId(d, dr.account) : '',
            to_account: dr.to_account ? accId(d, dr.to_account) : '', ref: dr.ref || it.ref || '', invoice: dr.invoice || '', source: 'claude' };
        }
        const ts = nowIso();
        const rv = { id: crypto.randomUUID(), kind: it.kind, status: 'open', title: String(it.title).slice(0, 60), body: it.body || '', date: it.date || draft?.date || '',
          amount: it.amount ?? draft?.amount ?? null, tx_id: it.tx_id || null, choices: it.choices || null, draft: draft || null, ref: it.ref || null,
          created_by: 'claude', created_at: ts, updated_at: ts };
        await save(uid, 'lreviews', rv);
        d.lreviews.push(rv);
        todayCount++;
        out.push({ created: rv.id, title: rv.title });
      }
      return out;
    },

    async resolve_review({ uid }, a) {
      const r = await getRow(uid, 'lreviews', a.id);
      r.status = 'done'; r.resolution = a.note || r.resolution || ''; if (a.answer) { r.answer = a.answer; r.answered_at = nowIso(); } r.updated_at = nowIso();
      await save(uid, 'lreviews', r);
      return { done: r.title };
    },

    async mark_owed_settled({ uid }, a) {
      const d = await data(uid, ['ltx']);
      const name = String(a.name || '').trim();
      const ts = nowIso();
      let n = 0;
      for (const t of d.ltx.filter(x => x.type === 'expense' && (!a.tx_id || x.id === a.tx_id))) {
        if (!(t.splits || []).some((s: Row) => s.name === name && !s.settled)) continue;
        t.splits = t.splits.map((s: Row) => (s.name === name ? { ...s, settled: true } : s)); t.updated_at = ts;
        await save(uid, 'ltx', t); n++;
      }
      if (!n) throw new Error(`找不到 ${name} 未還的代墊`);
      return { settled: name, transactions: n };
    },

    async check_seen({ uid }, a) {
      const { set } = await seenSet(uid);
      return Object.fromEntries((a.refs || []).map((r: string) => [r, set.has(r)]));
    },

    async mark_seen({ uid }, a) {
      const m = today().date.slice(0, 7);
      const s = await load(uid, ['lseen']);
      const id = 'seen-' + m;
      const doc = s.lseen.find(x => x.id === id) || { id, refs: [], created_at: nowIso() };
      const set = new Set<string>(doc.refs);
      (a.refs || []).forEach((r: string) => set.add(r));
      doc.refs = [...set]; doc.updated_at = nowIso();
      await save(uid, 'lseen', doc);
      return { marked: (a.refs || []).length };
    },

    async ledger_stats({ uid }, a) {
      const d = await data(uid, ['ltx']);
      const list = d.ltx.filter(t => t.date >= a.from && t.date <= a.to);
      const g = a.group_by || 'category';
      const res: Row = { from: a.from, to: a.to, expense: 0, income: 0, groups: {} as Row };
      list.forEach(t => {
        if (t.type !== 'expense' && t.type !== 'income') return;
        const v = t.type === 'expense' ? own(t) : twd(t);
        res[t.type] = r2(res[t.type] + v);
        const k = g === 'month' ? t.date.slice(0, 7) : g === 'day' ? t.date : g === 'account' ? accName(d, t.account) : g === 'title' ? (t.title || catName(d, t.cat)) : (catName(d, t.cat) || '未分類');
        const x = res.groups[k] ||= { expense: 0, income: 0, count: 0 };
        x[t.type] = r2(x[t.type] + v); x.count++;
      });
      res.net = r2(res.income - res.expense);
      return res;
    },

    async manage_ledger({ uid }, a) {
      const d = await data(uid, ['lbudgets']);
      const ts = nowIso();
      const out = [];
      for (const r of a.rows || []) {
        if (a.table === 'accounts') {
          const cur = r.id ? d.laccounts.find(x => x.id === r.id) : d.laccounts.find(x => x.name === r.name);
          const row: Row = { ...(cur || { id: crypto.randomUUID(), kind: 'other', initial: 0, order: d.laccounts.length, created_at: ts }), ...pick(r, ['name', 'kind', 'initial', 'archived']), updated_at: ts };
          await save(uid, 'laccounts', row); out.push({ account: row.name });
        } else if (a.table === 'categories') {
          const cur = r.id ? d.lcats.find(x => x.id === r.id) : d.lcats.find(x => x.name === r.name && x.type === (r.type || 'expense'));
          const row: Row = { ...(cur || { id: crypto.randomUUID(), type: r.type || 'expense', color: 'gray', order: d.lcats.length, created_at: ts }), ...pick(r, ['name', 'color', 'meal', 'archived']), updated_at: ts };
          await save(uid, 'lcats', row); out.push({ category: row.name });
        } else if (a.table === 'budgets') {
          const cat = r.category ? catId(d, r.category, 'expense') : '';
          const month = r.month || '';
          const cur = d.lbudgets.find(b => (b.cat || '') === cat && (b.month || '') === month);
          if (!(Number(r.amount) > 0)) { if (cur) { cur.deleted_at = cur.updated_at = ts; await save(uid, 'lbudgets', cur); } out.push({ budget_removed: r.category || '總預算' }); continue; }
          const row = { ...(cur || { id: crypto.randomUUID(), created_at: ts }), cat, month, amount: Number(r.amount), updated_at: ts };
          await save(uid, 'lbudgets', row); out.push({ budget: r.category || '總預算', amount: row.amount });
        } else if (a.table === 'settings') {
          const cur = d.lsettings.find(s => s.id === 'ledger') || { ...DEFAULT_SETTINGS, created_at: ts };
          const row = { ...cur, ...pick(r, ['ask_transfer', 'ask_meal_ratio', 'ask_meal_min', 'max_questions']), updated_at: ts };
          await save(uid, 'lsettings', row); out.push({ settings: pick(row, ['ask_transfer', 'ask_meal_ratio', 'ask_meal_min', 'max_questions']) });
        } else throw new Error('table 不支援');
      }
      return out;
    },
  };

  // MCP 提示範本：Duet／排程可以直接套用
  const PROMPTS = [
    { name: 'nightly_reconcile', title: '記帳：每晚對帳', description: '比對 Gmail 消費通知與記帳本，對不上的、可疑的放進 App 的待確認卡片，最後寫摘要。' },
    { name: 'chat_reconcile', title: '記帳：跟我對帳', description: '在對話裡一題一題問使用者目前的待確認，並照回答更新記帳本。' },
  ];
  async function getPrompt(uid: string, name: string) {
    const d = await data(uid, ['lsettings']);
    const g = guide(settingsOf(d));
    const task = name === 'chat_reconcile'
      ? '請照「對話對帳」流程：先 list_reviews（open 與 answered），一次只問我一題，我回答後立刻用工具更新，全部問完再給我一句總結。'
      : '請照「每晚對帳」流程完整做一次，最後寫摘要給我。';
    if (!PROMPTS.some(p => p.name === name)) throw new Error('沒有這個提示：' + name);
    return { description: PROMPTS.find(p => p.name === name)!.description, messages: [{ role: 'user', content: { type: 'text', text: g + '\n\n---\n' + task } }] };
  }

  return { TOOLS, HANDLERS, PROMPTS, getPrompt };
}

const pick = (r: Row, ks: string[]) => Object.fromEntries(ks.filter(k => r[k] !== undefined).map(k => [k, r[k]]));

const TX_FIELDS = {
  date: { type: 'string', description: 'YYYY-MM-DD' }, time: { type: 'string', description: 'HH:MM' },
  type: { type: 'string', enum: TYPES, description: 'expense 支出／income 收入／transfer 自己帳戶間轉帳' },
  amount: { type: 'number', description: '原幣金額（正數）' }, currency: { type: 'string', description: '外幣才填，例如 JPY' }, fx: { type: 'number', description: '1 外幣 = ? 台幣' },
  category: { type: 'string', description: '分類名稱（支出／收入必填）' }, account: { type: 'string', description: '帳戶名稱' }, to_account: { type: 'string', description: '轉帳的轉入帳戶' },
  title: { type: 'string', description: '名稱／商家，例如「火鍋」「全家」' }, note: { type: 'string' },
  splits: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, amount: { type: 'number' }, settled: { type: 'boolean' } } }, description: '代墊標註：誰欠我多少（原幣）；記帳只算自己那份' },
  ref: { type: 'string', description: '來源，例如 gmail:<訊息id>' }, invoice: { type: 'string', description: '發票號碼' },
};

// 連線時就給 AI 的簡短規則（完整準則用 get_ledger_guide）
export const LEDGER_INSTRUCTIONS = [
  '【記帳】這個連接器也管使用者的記帳本（同帳號所有行事曆共用一本）。',
  '記帳相關先呼叫 ledger_overview；要對帳、或要判斷該不該問使用者時，先呼叫 get_ledger_guide 取得完整行動準則並照做。',
  '原則：不確定的不要直接記，用 add_reviews 放進 App 的待確認卡片；使用者明確說要記的才用 add_ledger。',
  '自己帳戶間的移動（例如郵局儲值到悠遊付）是 transfer；幫別人付的用 splits 標註「誰欠我」，記帳只算自己那份；朋友還了用 mark_owed_settled。',
  '使用者用語音或對話找你時，如果 ledger_overview 顯示有待確認（reviews.open），找適當時機一題一題口頭問，答案用 resolve_review（answer）寫回。',
  '提示範本：nightly_reconcile（每晚對帳）、chat_reconcile（跟使用者對帳）。',
].join('\n');

// 完整行動準則：每晚對帳、對話對帳、提問規則（門檻從使用者在 App 設定的值帶入）
function guide(s: Row) {
  return `# 記帳行動準則

你是使用者的記帳助理。記帳本只是展示結果的地方；資料來自使用者手動記的帳，以及你從 Gmail 找到的消費紀錄。
你的工作是：把兩邊對起來，帳上沒有的、看起來不合理的，用簡短的問題問使用者，照回答把帳整理正確。

## 資料來源（Gmail）
- 郵局：mpost@mail.post.gov.tw（行動郵局轉帳）、bsnsnotify@mail.post.gov.tw（全國性繳費、對帳單）、poeatmst@mail.post.gov.tw（連結帳戶扣款：交易內容 PAY＝付款、DEPST＝儲值→transfer 到悠遊付）。
- 電子發票開立／作廢通知（WeMo、GoShare、蝦皮、各商家）；作廢的發票不算。
- 財政部「消費發票彙整通知」（einvoice.nat.gov.tw，附件 CSV，| 分隔：M 列＝發票、D 列＝品項）。
- Uber 電子明細（總計＝實際付款；Uber 的電子發票只開處理費，不要另外記）、LINE Pay、悠遊付、網購訂單、訂閱扣款。
- 同一筆消費常常有多封信（訂單、付款、發票），只算一筆。發票和 LINE Pay／悠遊付同日同金額＝同一筆。
- 每封信的 ref 用 gmail:<訊息id>，發票用 inv:<發票號碼>。

## 每晚對帳流程
1. ledger_overview（看門檻、基準、待確認數量）。
2. list_reviews status=answered：使用者用文字回覆的，照回覆處理（例如「是三個人分」→ update_ledger 加 splits 標註誰欠我），完成後 resolve_review。
3. 搜尋 Gmail 最近 2 天的消費相關信件；先用 check_seen 一次查一批 ref，處理過的跳過。
4. 每一筆消費：find_ledger_matches（金額 ±1、日期 ±2 天）。
   - 對上了 → 必要時補資訊（update_ledger 加 invoice、title），mark_seen。
   - 帳上沒有 → add_reviews kind=missing，附 draft（預填交易）與 ref。
   - 不是消費（廣告、登入通知、出貨通知）→ mark_seen。
5. 檢查最近 2 天的帳（list_ledger），依下面的「提問規則」建立待確認。
6. 寫給使用者的摘要（3–6 行）：新對上幾筆、新增幾題待確認、預算提醒、代墊超過 14 天還沒還的人。

## 提問規則（使用者目前的門檻）
依優先順序，每晚最多 ${s.max_questions} 題；同一件事用固定的 ref 避免重複問。
1. 漏記：Gmail 有、帳上沒有 → missing。
2. 大額轉帳／匯款 ≥ ${s.ask_transfer} 元：問用途、是不是幫別人付 → 帳上已有就 split（附 tx_id），沒有就 missing 並在 body 問用途。
3. 餐費偏高：正餐分類的一筆 > max(${s.ask_meal_min} 元, 該餐中位數 × ${s.ask_meal_ratio}) → check，choices 例如 ["沒問題","記錯了"]；若像聚餐也可以用 split 問是否代墊。
4. 餐別不確定：時間跟分類對不上（例如 15:00 記成午餐）、或從發票／超商補來不知道是哪一餐 → meal，choices 給 2–4 個最可能的餐別（用使用者的分類名稱）。
5. 餐數偏少：某天有記正餐但比平常（typical_meals_per_day）少，而且當天有其他活動跡象 → check，title 例如「12/16 只記了午餐，有漏嗎？」，ref＝rule:meal-count:<日期>，每天最多問一次。
6. 疑似重複：同金額同名稱 10 分鐘內兩筆、或發票與付款各記了一次 → check。
7. 分類／帳戶看起來不對 → check。
不要問：小額（<100 元）而且明顯合理的、已經問過的、使用者已回答「沒問題」的同類情況。

## 問題怎麼寫
- title 一句話、20 字內，具體寫出日期／名稱／金額，例如「火鍋 $900 比平常晚餐貴」。
- body 寫來源和理由，例如「平常晚餐約 $150；郵局通知 12/16 21:03」。
- choices 讓使用者一鍵回答；需要文字的不給 choices，使用者會在卡片裡回覆。

## 對話／語音對帳（使用者在對話或 Claude Duet 語音裡找你）
App 裡沒回的待確認，要在對話或語音裡補問；使用者在 App 回答了的，不要再問。
1. list_reviews（open＋answered）。open 的就是使用者還沒在 App 回答的。
2. 找適當時機（使用者聊到記帳、錢、今天吃什麼，或主動問時）提起：「記帳那邊有 3 件事想確認，現在問嗎？」使用者說好再開始。
3. 一次只問一題，語音要短：先講日期、名稱、金額，再問一句，附上你的猜測，例如「12/16 晚上全家 85 元，是晚餐還是點心？」
4. 使用者回答後立刻寫回：
   - 補記 → add_ledger，再 resolve_review（answer）。
   - 哪一餐／改分類／改金額 → update_ledger，再 resolve_review（answer）。
   - 幫別人付 → update_ledger 加 splits，再 resolve_review（answer）。
   - 沒問題／不用記／已記過 → 直接 resolve_review（answer）。
   App 就不會再顯示這張卡片。
5. 使用者說「記一下 午餐 120」這類 → 直接 add_ledger（分類、帳戶用名稱；沒說帳戶就用最近常用的）。
6. 使用者說「小明還我錢了」→ mark_owed_settled。
7. 全部處理完給一句總結。

## 記帳規則
- 金額正數；支出統計和帳戶餘額都只算使用者自己負擔（扣掉 splits）。
- 代墊只是標註：一筆刷 1000、自己吃 200 → amount 1000＋splits 記誰欠多少，記帳只算 200；不要另外記還款或收入。
- 有人欠錢超過 14 天，摘要裡提醒；使用者說還了就 mark_owed_settled。
- transfer＝自己帳戶之間（儲值、轉到自己另一個帳戶）。
- 外幣填 currency 和 fx。
- 分類只有一層，用使用者現有的名稱；真的沒有才用 manage_ledger 新增。
`;
}
