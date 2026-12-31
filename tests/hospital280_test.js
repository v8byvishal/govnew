'use strict';
/* v2.8.0 parser-capture harness (synthetic Letter-geometry fixtures,
 * anonymized — no patient data):
 * 1) Service Summary capture incl. leading-space span rows (Letter bills)
 *    with verbatim (999311 ) suffix labels preserved.
 * 2) Page-2 captures: Authorization Amount, Deposit, Tax Invoice.
 * 3) Bed Details rows captured separately (never claim items) and
 *    Payer Payable Total preserved independently of Authorization Amount
 *    (₹1.00 discrepancy case kept verbatim, never reconciled silently).
 * 4) hospEnsureMeta defaults for sumLabel/bed on legacy saved bills.
 * Run: node tests/hospital280_test.js
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const R = JSON.parse(html.match(/const R=(\{.*?\});\n/s)[1]);
const codeBlock = html.slice(html.indexOf('/*CODEEXTRACT_START*/'), html.indexOf('/*CODEEXTRACT_END*/'));
const hospBlock = html.slice(html.indexOf('/*HOSP240_START*/'), html.indexOf('/*HOSP240_END*/'));
const parseSeg = html.slice(html.indexOf('function parse(pages)'), html.indexOf('const UI=', html.indexOf('function parse(pages)')));
const isPh = (i) => /pharmacy/i.test(i.dept);
const isCn = (i) => /consumable/i.test(i.dept);
const money = (v) => (+v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const e = (s) => String(s == null ? '' : s);
const words = () => 'TEST WORDS';
const pctOf = (v) => { const x = +v; return v == null || isNaN(x) ? 10 : Math.min(100, Math.max(0, Math.round(x * 100) / 100)); };
const fmtPct = (v) => String(+pctOf(v).toFixed(2));
function pharmMoney(d) {
  const items = (d.items || []).concat(d.ex || []).filter(i => !i.hospRm && !((d.hospHidden || {})[i.dept]));
  const pc = items.filter(isPh).reduce((n, i) => n + Math.round((+i.amt || 0) * 100), 0);
  const cc = items.filter(isCn).reduce((n, i) => n + Math.round((+i.amt || 0) * 100), 0);
  const pp = pctOf(d.pharmDisc), cp = pctOf(d.consDisc);
  const pd = Math.floor(pc * pp / 100 + 0.5), cd = Math.floor(cc * cp / 100 + 0.5);
  return { pharmC: pc, consC: cc, combinedC: pc + cc, pharmPct: pp, consPct: cp, pharmDiscC: pd, consDiscC: cd, discC: pd + cd, netC: pc + cc - pd - cd };
}
const api = new Function('R', 'CR', 'isPh', 'isCn', 'ccConcept', 'extractPackageCodes', 'isAn', 'pharmMoney', 'fmtPct', 'words', 'money', 'e', 'w', 'doc',
  codeBlock + '\n' + hospBlock + '\n' + parseSeg + '\nreturn {hospEnsureMeta, parse, hospAudit, hospGroupKey, hospMergeInvestigation, hospSplitMerged};')
  (R, {}, isPh, isCn, undefined, undefined, (i) => isPh(i) || isCn(i), pharmMoney, fmtPct, words, money, e, 0, null);
const { hospEnsureMeta, parse, hospAudit, hospGroupKey, hospMergeInvestigation, hospSplitMerged } = api;

let fails = 0;
function check(name, cond, extra) {
  if (cond) console.log('PASS ' + name);
  else { fails++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); }
}

/* Letter-geometry page items: {s,x,y,h}; rows built top-down via y steps */
function buildPage(rows) {
  const items = [];
  let y = 760;
  for (const row of rows) {
    y -= 18;
    for (const [s, x] of row) items.push({ s, x, y, h: 9 });
  }
  return items;
}

/* Page 1: header line + service summary with leading-space SL spans */
const p1 = buildPage([
  [['GSTIN :', 30], ['23ADEFS5580L1ZQ', 80], ['Reference No :', 430]],
  [['In Patient Bill - Bill of Supply', 170]],
  [['Name :', 30], ['Mr. TEST PATIENT', 90], ['IP No :', 330], ['BPLIP00001', 380], ['Bill No :', 470], ['BPL-ICR-00001', 520]],
  [[' 1', 28], ['Blood Bank Procedure(999311 )', 45], ['9,450.00', 520]],
  [[' 2', 28], ['IP Pharmacy(999311 )', 45], ['1,819.00', 520]],
  [[' 3', 28], ['Room Rent(999311 )', 45], ['10,800.00', 520]],
]);
/* Page 2: financial summary rows */
const p2 = buildPage([
  [['Name :', 30], ['Mr. TEST PATIENT', 90], ['IP No :', 330], ['BPLIP00001', 380], ['Bill No :', 470], ['BPL-ICR-00001', 520]],
  [['Service Amount', 30], ['22,069.00', 520]],
  [['Authorization Amount(1)', 30], ['CENTRAL GOVERNMENT HEALTH SCHEME(CGHS)', 210], ['21,000.00', 520]],
  [['Deposit', 30], ['(Cash:29,000.00, NonCash:2,600.00)', 210], ['31,600.00', 520]],
  [['Tax Invoice :', 30], ['0.00', 540]],
  [['Net Payable', 30], ['21,000.00', 520]],
]);
/* Detail page: consultations under a department heading */
const p3 = buildPage([
  [['Name :', 30], ['Mr. TEST PATIENT', 90], ['IP No :', 330], ['BPLIP00001', 380], ['Bill No :', 470], ['BPL-ICR-00001', 520]],
  [['Payer Payable', 250]],
  [['Consultation(999311 )', 30]],
  [['1', 28], ['2117', 45], ['IP CONSULTATION CHARGES', 90], ['CGHS-CN002-2025', 240], ['1.00', 400], ['350.00', 470], ['350.00', 540]],
]);
/* Bed Details page: table + Payer Payable Total (₹1.00 above Authorization) */
const p4 = buildPage([
  [['Name :', 30], ['Mr. TEST PATIENT', 90], ['IP No :', 330], ['BPLIP00001', 380], ['Bill No :', 470], ['BPL-ICR-00001', 520]],
  [['Bed Details', 30]],
  [['Sl.No', 24], ['From Date', 70], ['To Date', 210], ['Duration', 330], ['Bed No', 420], ['Bed Category', 490]],
  [['1', 24], ['10-Aug-2026', 70], ['2:37 pm', 150], ['11-Aug-2026', 210], ['2:37 pm', 290], ['24.00', 335], ['MI12', 420], ['ICU', 490]],
  [['2', 24], ['11-Aug-2026', 70], ['2:37 pm', 150], ['12-Aug-2026', 210], ['2:37 pm', 290], ['24.00', 335], ['MI12', 420], ['ICU', 490]],
  [['Payer Payable Total :', 330], ['21,001.00', 520]],
]);

const r = parse([p1, p2, p3, p4]);
const p = r.p || {};
check('summary captured despite leading-space spans', r.sum && r.sum['Blood Bank Procedure'] === 9450 && r.sum['IP Pharmacy'] === 1819 && r.sum['Room Rent'] === 10800, JSON.stringify(r.sum));
check('summary labels keep verbatim suffix', r.sumLabel && r.sumLabel['Blood Bank Procedure'] === 'Blood Bank Procedure(999311 )' && r.sumLabel['Room Rent'] === 'Room Rent(999311 )', JSON.stringify(r.sumLabel));
check('Authorization Amount captured (payer-name row)', p.authAmt === 21000, String(p.authAmt));
check('Deposit captured (Cash-memo row, trailing amount)', p.deposit === 31600, String(p.deposit));
check('Tax Invoice captured as 0', p.taxInvAmt === 0, String(p.taxInvAmt));
check('Payer Payable Total captured independently (+1.00 vs Authorization)', p.payerTotal === 21001 && p.authAmt === 21000, JSON.stringify([p.authAmt, p.payerTotal]));
check('Bed Details rows captured', Array.isArray(r.bed) && r.bed.length === 2, JSON.stringify(r.bed && r.bed.length));
check('Bed row fields parsed', r.bed && r.bed[0] && r.bed[0].sl === 1 && /10-Aug-2026/.test(r.bed[0].from) && /11-Aug-2026/.test(r.bed[0].to) && +r.bed[0].dur === 24 && r.bed[0].bed === 'MI12' && r.bed[0].cat === 'ICU', JSON.stringify(r.bed && r.bed[0]));
check('Bed rows are NOT claim items', !(r.items || []).some(i => /bed/i.test(i.dept || '') || /Aug-2026/.test(i.name || '')));
check('consultation item still parsed', (r.items || []).some(i => i.code === 'CN002'));

/* hospEnsureMeta defaults on a legacy-shaped bill */
{
  const d = { items: [{ _uid: 'x1', dept: 'Consultation', name: 'T', qty: 1, rate: 1, amt: 1 }] };
  hospEnsureMeta(d);
  check('hospEnsureMeta defaults sumLabel/bed', d.sumLabel && typeof d.sumLabel === 'object' && Array.isArray(d.bed));
}

/* Chunk D: audit completeness + merge eligibility rules */
{
  const it = { _uid: 'u1', dept: 'Investigations', name: 'X', qty: 1, rate: 100, amt: 100, codes: ['LB002'], code: 'LB002', srcName: 'X' };
  hospAudit(it, 'qty', 1, 3, 'Verified against order');
  const a = it.audit[it.audit.length - 1];
  check('audit stores reason/rev/user/uid/at', a.field === 'qty' && a.from === 1 && a.to === 3 && a.reason === 'Verified against order' && a.uid === 'u1' && !!a.at && 'rev' in a && 'user' in a, JSON.stringify(a));
  const cn = { dept: 'Consultation', name: 'CONSULTATION', codes: ['CN002'], code: 'CN002', qty: 1, rate: 350, amt: 350 };
  check('CN002 never merge-grouped', hospGroupKey(cn) === null);
  const cc2 = { dept: 'Room Rent', name: 'ICU', codes: ['CC002'], code: 'CC002', qty: 1, rate: 90, amt: 90 };
  check('CC002 still excluded from merge groups', hospGroupKey(cc2) === null);
  const a1 = { dept: 'Investigations', subDept: 'Biochemistry', name: 'CBC', codes: ['LB002'], code: 'LB002', qty: 1, rate: 219, amt: 219, srcName: 'CBC' };
  const a2 = Object.assign({}, a1, { subDept: 'Haematology' });
  const a3 = Object.assign({}, a1);
  check('different sub-department -> different merge key', hospGroupKey(a1) !== hospGroupKey(a2) && hospGroupKey(a1) === hospGroupKey(a3));
  const a4 = Object.assign({}, a1, { rate: 220 });
  check('different rate -> different merge key (no averaging)', hospGroupKey(a1) !== hospGroupKey(a4));
  const d = { items: [
    { _uid: 'm1', dept: 'Investigations', subDept: 'Biochemistry', name: 'CBC', srcName: 'CBC', codes: ['LB002'], code: 'LB002', qty: 1, rate: 219, amt: 219 },
    { _uid: 'm2', dept: 'Investigations', subDept: 'Biochemistry', name: 'CBC', srcName: 'CBC', codes: ['LB002'], code: 'LB002', qty: 2, rate: 219, amt: 438 },
  ], ex: [] };
  const first = hospMergeInvestigation(d, d.items.slice());
  const mergedOk = !!(first && first.qty === 3 && first.amt === 657 && d.items[1].hospRm === 1);
  const splitOk = !!(hospSplitMerged(d, first) && d.items[0].qty === 1 && d.items[0].amt === 219 && d.items[1].qty === 2 && !d.items[1].hospRm);
  check('merge sums at first position; split restores originals', mergedOk && splitOk);
}

console.log(fails ? ('\n' + fails + ' CHECK(S) FAILED') : '\nALL HOSPITAL280 CHECKS PASSED');
process.exit(fails ? 1 : 0);
