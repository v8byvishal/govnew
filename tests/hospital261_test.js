'use strict';
/* v2.6.1 hospital data-integrity harness.
 * 1) Extracted quantity is NEVER overwritten by amount/rate; the
 *    rate x qty x (1-disc%) relationship is validated and mismatches
 *    flagged (tested at 0/5/10/25/100% source discounts + mismatch +
 *    blank-qty derivation flag).
 * 2) Missing selected-ward rate => unresolved (never a silent zero
 *    claim); approved manual rate / approved source-amount fallback
 *    resolve it; combined codes resolve per component.
 * 3) Per-entry adjustment factors (hospF by stable _uid) stay
 *    independent for the same code across edits, re-derivation and
 *    legacy migration; derived rows split by factor with srcUids.
 * 4) Portal pipe-delimited rows (incl. Markdown header+separator).
 * Run: node tests/hospital261_test.js
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const R = JSON.parse(html.match(/const R=(\{.*?\});\n/s)[1]);
const CR = {};
const codeBlock = html.slice(html.indexOf('/*CODEEXTRACT_START*/'), html.indexOf('/*CODEEXTRACT_END*/'));
const portalBlock = html.slice(html.indexOf('/*PORTALPARSE_START*/'), html.indexOf('/*PORTALPARSE_END*/'));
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
  codeBlock + '\n' + portalBlock + '\n' + hospBlock + '\n' + parseSeg + '\nreturn {ccConcept, extractPackageCodes, deriveCodedRows, hospSummary, hospEnsureMeta, hospRecalcItem, hospRederive, hospitalWorkspaceHtml, hospCodesOf, hospMissingCodes, parse, parsePortalPaste};')
  (R, CR, isPh, isCn, undefined, undefined, (i) => isPh(i) || isCn(i) || /cath|\bOT\b/i.test(i.dept) && !i.code, pharmMoney, fmtPct, words, money, e, 0, null);
const { deriveCodedRows, hospSummary, hospEnsureMeta, hospRecalcItem, hospRederive, hospitalWorkspaceHtml, hospMissingCodes, parse, parsePortalPaste } = api;

let fails = 0;
function check(name, cond, extra) {
  if (cond) console.log('PASS ' + name);
  else { fails++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); }
}
const mk = (o) => Object.assign({ serial: '', pcode: '', deptCode: '', hsn: '', pmis: '', discPct: null, pg: 1 }, o);
function baseDoc(items) {
  const d = { p: { bill: 'B261', name: 'TEST', ip: 'BPLIP261', doa: '01/01/2026', dod: '03/01/2026', date: '03/01/2026', age: '40/M' }, items, pp: [], ex: [], rows: [], hr: {}, off: {}, pharmDisc: 10, consDisc: 10, outputFormat: 'hospital', hospHidden: {} };
  const drv = deriveCodedRows(d, 'Railway', 0);
  d.rows = drv.rows; d.hr = drv.hr;
  hospEnsureMeta(d);
  return d;
}

/* ---------- 1) quantity preservation in parse() ---------- */
const cell = (s, x, y) => ({ s, x, y, h: 10 });
function parseRow({ disc = '', qty = '10.00', amt }) {
  const cells = [
    cell('Investigations (222222)', 80, 700),
    cell('1', 10, 680), cell('2117', 50, 680), cell('SERUM IRON TEST', 80, 680), cell('LB068', 220, 680),
  ];
  if (disc !== '') cells.push(cell(String(disc), 260, 680));
  if (qty !== '') cells.push(cell(qty, 400, 680));
  cells.push(cell('100.00', 470, 680), cell(amt, 560, 680));
  return parse([cells]).items[0];
}
for (const [disc, amt] of [[0, '1,000.00'], [5, '950.00'], [10, '900.00'], [25, '750.00'], [100, '0.00']]) {
  const it = parseRow({ disc: disc === 0 ? '' : disc, amt });
  check(`qty preserved at ${disc}% discount (qty 10, not ${disc === 100 ? '0' : Math.round(10 * (1 - disc / 100))})`, !!it && it.qty === 10 && it.srcQty === 10, it && String(it.qty));
  check(`no false mismatch flag at ${disc}%`, !!it && !(it.review || []).length, it && (it.review || []).join(' | '));
  check(`discount preserved (${disc === 0 ? 'absent' : disc + '%'})`, !!it && (disc === 0 ? it.discPct == null : it.discPct === disc), it && String(it.discPct));
}
const mis = parseRow({ disc: 10, amt: '850.00' });
check('mismatched amount flags row but preserves qty 10', !!mis && mis.qty === 10 && (mis.review || []).some(r => r.includes('Source amount differs')), mis && JSON.stringify(mis.review));
const blank = parseRow({ disc: 10, qty: '', amt: '900.00' });
check('blank source qty derived + explicitly flagged (not silent)', !!blank && blank.qty === 10 && blank.qtyDerived === 1 && (blank.review || []).some(r => r.includes('blank in the source')), blank && JSON.stringify([blank.qty, blank.review]));

/* ---------- 2) missing ward rate handling ---------- */
const dMiss = baseDoc([mk({ dept: 'Investigations', name: 'UNLISTED TEST', code: 'ZZ999', codes: ['ZZ999'], qty: 2, rate: 450, amt: 900 })]);
const hsMiss = hospSummary(dMiss, 0);
const missItem = dMiss.items[0];
check('missing ward rate => unresolved with component code', hsMiss.unresolved.length === 1 && hsMiss.unresolved[0].uid === missItem._uid && hsMiss.unresolved[0].codes.join(',') === 'ZZ999', JSON.stringify(hsMiss.unresolved));
check('unresolved entry contributes no silent zero-claim (flagged, source amt preserved)', hsMiss.perItem[missItem._uid] === 0 && missItem.amt === 900);
check('hospMissingCodes reports ZZ999', hospMissingCodes(dMiss, missItem, 0).join(',') === 'ZZ999');
const wsMiss = hospitalWorkspaceHtml(dMiss, hsMiss);
check('workspace shows Review Required banner', wsMiss.includes('Ward Rate Unavailable — Review Required') && wsMiss.includes('not priced at workbook rates'));
check('workspace row shows warning text instead of a zero amount', wsMiss.includes('<span class="hospunres">Ward Rate Unavailable — Review Required</span>'));
missItem.manualRate = 500;
const hsMan = hospSummary(dMiss, 0);
check('approved manual rate resolves (500 x 2 = 1000.00)', hsMan.unresolved.length === 0 && hsMan.perItem[missItem._uid] === 100000, JSON.stringify([hsMan.unresolved.length, hsMan.perItem[missItem._uid]]));
delete missItem.manualRate; missItem.useSrcAmt = 1;
const hsSrc = hospSummary(dMiss, 0);
check('approved source-amount fallback resolves at sourced 900.00', hsSrc.unresolved.length === 0 && hsSrc.perItem[missItem._uid] === 90000, String(hsSrc.perItem[missItem._uid]));
const dComb = baseDoc([mk({ dept: 'Profile', name: 'COMBINED TEST', code: 'LB068', codes: ['LB068', 'ZZ999'], qty: 1, rate: 810, amt: 810 })]);
const hsComb = hospSummary(dComb, 0);
const combItem = dComb.items[0];
check('combined codes: present component priced, missing flagged', hsComb.perItem[combItem._uid] === 22500 && hsComb.unresolved.length === 1 && hsComb.unresolved[0].codes.join(',') === 'ZZ999', JSON.stringify([hsComb.perItem[combItem._uid], hsComb.unresolved]));
combItem.manualRate = 100;
const hsComb2 = hospSummary(dComb, 0);
check('combined codes: manual rate fills only the missing component (225 + 100)', hsComb2.unresolved.length === 0 && hsComb2.perItem[combItem._uid] === 32500, String(hsComb2.perItem[combItem._uid]));

/* ---------- 3) per-entry adjustment independence ---------- */
function lb143Pair() {
  return baseDoc([
    mk({ dept: 'Investigations', name: 'PROSTATIC SPECIFIC ANTIGEN (PSA)', srcName: 'PROSTATIC SPECIFIC ANTIGEN (PSA)', code: 'LB143', codes: ['LB143'], qty: 1, rate: 720, amt: 720, pg: 2 }),
    mk({ dept: 'Investigations', name: 'PROSTATIC SPECIFIC ANTIGEN (PSA)', srcName: 'PROSTATIC SPECIFIC ANTIGEN (PSA)', code: 'LB143', codes: ['LB143'], qty: 1, rate: 720, amt: 720, pg: 3 }),
  ]);
}
const dF = lb143Pair();
dF.items[0].hospF = 0.5; dF.items[1].hospF = 0.25;
hospRederive(dF);
const fRows = dF.rows.filter(r => r.code === 'LB143');
check('derived rows split by per-entry factor with srcUids', fRows.length === 2 && fRows.map(r => r.f).sort().join(',') === '0.25,0.5' && fRows.every(r => (r.srcUids || []).length === 1), JSON.stringify(fRows.map(r => [r.code, r.f, r.qty, r.srcUids])));
const hsF = hospSummary(dF, 0);
check('per-entry claims independent (360.00 @50% / 180.00 @25%)', hsF.perItem[dF.items[0]._uid] === 36000 && hsF.perItem[dF.items[1]._uid] === 18000, JSON.stringify([hsF.perItem[dF.items[0]._uid], hsF.perItem[dF.items[1]._uid]]));
dF.items[0].qty = 2; hospRecalcItem(dF.items[0]); hospRederive(dF);
const hsF2 = hospSummary(dF, 0);
check('editing entry 1 qty leaves entry 2 factor untouched', hsF2.perItem[dF.items[0]._uid] === 72000 && hsF2.perItem[dF.items[1]._uid] === 18000 && dF.items[1].hospF === 0.25, JSON.stringify([hsF2.perItem[dF.items[0]._uid], hsF2.perItem[dF.items[1]._uid]]));
const lbRows2 = dF.rows.filter(r => r.code === 'LB143');
check('re-derived rows still split 50%/25% with correct quantities', lbRows2.length === 2 && lbRows2.map(r => r.f + ':' + r.qty).sort().join(',') === '0.25:1,0.5:2', JSON.stringify(lbRows2.map(r => [r.f, r.qty])));
const dFull = lb143Pair();
dFull.items[0].hospF = 1;
const hsFull = hospSummary(dFull, 0);
check('100% factor prices fully (720.00), unset factor defaults 100%', hsFull.perItem[dFull.items[0]._uid] === 72000 && hsFull.perItem[dFull.items[1]._uid] === 72000);
const dLeg = lb143Pair();
dLeg.rows = [{ code: 'LB143', qty: 2, f: 0.5, fix: true }];
hospRederive(dLeg);
check('legacy by-code factor migrated onto entries (uid-keyed thereafter)', dLeg.items.every(i => i.hospF === 0.5), JSON.stringify(dLeg.items.map(i => i.hospF)));

/* ---------- 4) portal pipe-delimited rows ---------- */
const moneyIN = (n) => (+n).toLocaleString('en-IN', { minimumFractionDigits: 2 });
const pipeCells = ['1', 'OP100R', 'Surgical', moneyIN(15300), 'Not Available', 1, moneyIN(15300), '100%', moneyIN(15300)];
const pipeRow = '| ' + pipeCells.join(' | ') + ' |';
let res = parsePortalPaste(pipeRow, 'BPIPE');
check('pipe row OP100R imports', res.rows.length === 1 && res.rows[0].code === 'OP100R' && res.rows[0].qty === 1 && res.rows[0].total === 15300, JSON.stringify(res.rows[0] || res.rejected));
const mdTable = [
  '| Serial | Package Code | Package Type | Procedure Cost | Stratification Cost | Quantity | Package Cost | Adjustment | Total Amount |',
  '|---|---|---|---|---|---|---|---|---|',
  '| 1 | IMOP09U100 | Medical | 12,500.00 | Not Available | 2 | 25,000.00 | 100% | 25,000.00 |',
  '| 2 | WC001 | Ward | 5,400.00 | Not Available | 1 | 5,400.00 | 100% | 5,400.00 |',
  '| 3 | RP001 | Radiography | 900.00 | Not Available | 1 | 900.00 | 100% | 900.00 |',
  '| 4 | CN002 | Consultation | 350.00 | Not Available | 1 | 350.00 | 100% | 350.00 |',
  '| 5 | DRGU100 | Pharmacy | 1,000.00 | Not Available | 1 | 1,000.00 | 100% | 1,000.00 |',
].join('\n');
res = parsePortalPaste(mdTable, 'BPIPE2');
const mdCodes = res.rows.map(r => r.code).join(',');
check('markdown pipe table (header+separator) imports all rows', res.rows.length === 5 && mdCodes === 'IMOP09U100,WC001,RP001,CN002,DRGU100', mdCodes + ' rej=' + JSON.stringify(res.rejected));
check('pipe values preserved (IMOP09U100 qty 2 total 25000)', res.rows[0] && res.rows[0].qty === 2 && res.rows[0].total === 25000 && res.rows[0].procCost === 12500, res.rows[0] && JSON.stringify(res.rows[0]));
const spaceRow = '1 OP100R Surgical 15,300.00 Not Available 1 15,300.00 100% 15,300.00';
res = parsePortalPaste(spaceRow, 'BSPACE');
check('space row OP100R still imports (no regression)', res.rows.length === 1 && res.rows[0].code === 'OP100R', JSON.stringify(res.rejected));

console.log(fails === 0 ? '\nALL HOSPITAL261 CHECKS PASSED' : '\n' + fails + ' CHECK(S) FAILED');
process.exit(fails ? 1 : 0);
