'use strict';
/* v2.6.0 Railway Hospital Original Format — intelligent duplicate review.
 * Fixture reconstructs the R.P. Sahu bill data stated in the mandate
 * (candidate names/item codes/combined quantities, ROZAVEL rates,
 * PSA LB143, IRON LB068+LB075+LB126, section identifiers). Rates for
 * candidate consumables are fixture values; mandate-stated values
 * (quantities, codes, ROZAVEL rates) are exact.
 * Checks: derivation parity, full-identity candidate detection across
 * the whole bill (different PMIS may merge), different-rate and
 * different-HSN/item-code entries kept separate with stated reasons,
 * confirmed merges at first occurrence preserving PMIS/HSN/sources
 * and totals, Undo Merge, combined-code single entry, parse-level
 * section identifier fidelity (source-supported only), document
 * workspace prompt content.
 * Run: node tests/hospital250_test.js -> node tests/hospital260_test.js
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const R = JSON.parse(html.match(/const R=(\{.*?\});\n/s)[1]);
const CR = {};
const codeBlock = html.slice(html.indexOf('/*CODEEXTRACT_START*/'), html.indexOf('/*CODEEXTRACT_END*/'));
const hospBlock = html.slice(html.indexOf('/*HOSP240_START*/'), html.indexOf('/*HOSP240_END*/'));
const parseSeg = html.slice(html.indexOf('function parse(pages)'), html.indexOf('const UI=', html.indexOf('function parse(pages)')));
if (!hospBlock.includes('function hospSummary')) throw new Error('hospital block missing');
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
  codeBlock + '\n' + hospBlock + '\n' + parseSeg + '\nreturn {ccConcept, extractPackageCodes, deriveCodedRows, hospSummary, hospDupInfo, hospEnsureMeta, hospRecalcItem, hospitalWorkspaceHtml, hospCodesOf, hospPromptGroups, hospMergeInvestigation, hospMergePharmacy, hospSplitMerged, hospPharmDupGroups, hospPharmReview, hospCodeInfo, hospGroupKey, parse};')
  (R, CR, isPh, isCn, undefined, undefined, (i) => isPh(i) || isCn(i) || /cath|\bOT\b/i.test(i.dept) && !i.code, pharmMoney, fmtPct, words, money, e, 0, null);
const { deriveCodedRows, hospSummary, hospEnsureMeta, hospitalWorkspaceHtml, hospPromptGroups, hospMergeInvestigation, hospMergePharmacy, hospSplitMerged, hospPharmReview, parse } = api;

let fails = 0;
function check(name, cond, extra) {
  if (cond) console.log('PASS ' + name);
  else { fails++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); }
}
const mk = (o) => Object.assign({ serial: '', pcode: '', deptCode: '', hsn: '', pmis: '', discPct: null, pg: 1 }, o);
const P = (n) => 'PMIS4048' + n;
function sahuFixture() {
  return {
    p: { bill: 'BPL-ICR-33941', name: 'MR. R.P. SAHU', ip: 'BPLIP47198', doa: '10/12/2026', dod: '15/12/2026', date: '15/12/2026', age: '62Y/ M' },
    items: [
      mk({ dept: 'Room Rent', name: 'ICU ROOM RENT', qty: 2, rate: 5000, amt: 10000, deptCode: '999311' }),
      mk({ dept: 'Consultation', name: 'CONSULTATION', code: 'CN002', codes: ['CN002'], qty: 1, rate: 350, amt: 350, deptCode: '999311' }),
      mk({ dept: 'Investigations', name: 'PROSTATIC SPECIFIC ANTIGEN (PSA)', srcName: 'PROSTATIC SPECIFIC ANTIGEN (PSA)', code: 'LB143', codes: ['LB143'], qty: 1, rate: 720, amt: 720, pg: 2, deptCode: '222222' }),
      mk({ dept: 'Investigations', name: 'PROSTATIC SPECIFIC ANTIGEN (PSA)', srcName: 'PROSTATIC SPECIFIC ANTIGEN (PSA)', code: 'LB143', codes: ['LB143'], qty: 1, rate: 720, amt: 720, pg: 3, deptCode: '222222' }),
      mk({ dept: 'Profile', name: 'IRON PROFILE', srcName: 'IRON PROFILE', code: 'LB068', codes: ['LB068', 'LB075', 'LB126'], codeStr: 'LB068+LB075+LB126', qty: 1, rate: 810, amt: 810, pg: 1 }),
      mk({ dept: 'IP Pharmacy', name: 'MALIDENS I.V. 100ML', pcode: '594381', hsn: '300490', pmis: P('10101'), qty: 1, rate: 320, amt: 320, pg: 3, deptCode: '999311' }),
      mk({ dept: 'IP Pharmacy', name: 'MALIDENS I.V. 100ML', pcode: '594381', hsn: '300490', pmis: P('10102'), qty: 1, rate: 320, amt: 320, pg: 4, deptCode: '999311' }),
      mk({ dept: 'IP Pharmacy', name: 'S-PANORIYA INJ', pcode: '103586', hsn: '300420', pmis: P('20201'), qty: 5, rate: 95, amt: 475, pg: 3, deptCode: '999311' }),
      mk({ dept: 'IP Pharmacy', name: 'S-PANORIYA INJ', pcode: '103586', hsn: '300420', pmis: P('20202'), qty: 3, rate: 95, amt: 285, pg: 5, deptCode: '999311' }),
      mk({ dept: 'IP Pharmacy', name: 'ROZAVEL F 10/160MG TAB', pcode: '101273', hsn: '300490', pmis: P('30301'), qty: 5, rate: 27.94, amt: 139.70, pg: 4, deptCode: '999311' }),
      mk({ dept: 'IP Pharmacy', name: 'ROZAVEL F 10/160MG TAB', pcode: '101273', hsn: '300490', pmis: P('30302'), qty: 10, rate: 27.93, amt: 279.30, pg: 6, deptCode: '999311' }),
      mk({ dept: 'IP Pharmacy', name: 'TEST ITEM HSNX', pcode: '555001', hsn: '11111111', pmis: P('40401'), qty: 1, rate: 100, amt: 100, pg: 6, deptCode: '999311' }),
      mk({ dept: 'IP Pharmacy', name: 'TEST ITEM HSNX', pcode: '555001', hsn: '22222222', pmis: P('40402'), qty: 1, rate: 100, amt: 100, pg: 6, deptCode: '999311' }),
      mk({ dept: 'IP Pharmacy', name: 'TEST ITEM PCX', pcode: '555002', hsn: '90183990', pmis: P('50501'), qty: 1, rate: 50, amt: 50, pg: 6, deptCode: '999311' }),
      mk({ dept: 'IP Pharmacy', name: 'TEST ITEM PCX', pcode: '555003', hsn: '90183990', pmis: P('50502'), qty: 1, rate: 50, amt: 50, pg: 6, deptCode: '999311' }),
      mk({ dept: 'Consumables', name: 'VENFLON I.V. CANNULA 20G', pcode: '923755', hsn: '90183990', pmis: P('60601'), qty: 6, rate: 45.50, amt: 273, pg: 2, deptCode: '999311' }),
      mk({ dept: 'Consumables', name: 'VENFLON I.V. CANNULA 20G', pcode: '923755', hsn: '90183990', pmis: P('60602'), qty: 4, rate: 45.50, amt: 182, pg: 4, deptCode: '999311' }),
      mk({ dept: 'Consumables', name: 'TEGADERM 1633', pcode: '606285', hsn: '96190090', pmis: P('70701'), qty: 5, rate: 285, amt: 1425, pg: 2, deptCode: '999311' }),
      mk({ dept: 'Consumables', name: 'TEGADERM 1633', pcode: '606285', hsn: '96190090', pmis: P('70702'), qty: 3, rate: 285, amt: 855, pg: 5, deptCode: '999311' }),
      mk({ dept: 'Consumables', name: 'NITRILE EXAM GLOVES 50S', pcode: '658122', hsn: '401508', pmis: P('80801'), qty: 2, rate: 420, amt: 840, pg: 3, deptCode: '999311' }),
      mk({ dept: 'Consumables', name: 'NITRILE EXAM GLOVES 50S', pcode: '658122', hsn: '401508', pmis: P('80802'), qty: 2, rate: 420, amt: 840, pg: 5, deptCode: '999311' }),
      mk({ dept: 'Consumables', name: 'KARE JET SYRINGE 10ML', pcode: '100438', hsn: '90183100', pmis: P('90901'), qty: 5, rate: 38, amt: 190, pg: 3, deptCode: '999311' }),
      mk({ dept: 'Consumables', name: 'KARE JET SYRINGE 10ML', pcode: '100438', hsn: '90183100', pmis: P('90902'), qty: 3, rate: 38, amt: 114, pg: 5, deptCode: '999311' }),
      mk({ dept: 'Consumables', name: 'IVSET TRANSFLOW', pcode: '578273', hsn: '90183990', pmis: P('11001'), qty: 2, rate: 210, amt: 420, pg: 4, deptCode: '999311' }),
      mk({ dept: 'Consumables', name: 'IVSET TRANSFLOW', pcode: '578273', hsn: '90183990', pmis: P('11002'), qty: 2, rate: 210, amt: 420, pg: 6, deptCode: '999311' }),
      mk({ dept: 'Consumables', name: 'MICRO POLYSYTE TRIO', pcode: '745992', hsn: '90183990', pmis: P('12001'), qty: 2, rate: 640, amt: 1280, pg: 4, deptCode: '999311' }),
      mk({ dept: 'Consumables', name: 'MICRO POLYSYTE TRIO', pcode: '745992', hsn: '90183990', pmis: P('12002'), qty: 1, rate: 640, amt: 640, pg: 6, deptCode: '999311' }),
      mk({ dept: 'Other Items', name: 'MISC SERVICE NO CODE', srcName: 'MISC SERVICE NO CODE', qty: 2, rate: 250, amt: 500 }),
    ],
    pp: [mk({ dept: 'Laboratory', name: 'PATIENT PAYABLE ITEM', qty: 1, rate: 999, amt: 999, pp: 1 })],
    ex: [], rows: [], hr: {}, off: {}, pharmDisc: 10, consDisc: 10, outputFormat: 'hospital', hospHidden: {},
  };
}
function prepared() {
  const d = sahuFixture();
  const drv = deriveCodedRows(d, 'Railway', 0);
  d.rows = drv.rows; d.hr = drv.hr;
  hospEnsureMeta(d);
  return d;
}
const sumQ = (g) => g.items.reduce((a, i) => a + (+i.qty || 0), 0);
const sumA = (g) => g.items.reduce((a, i) => a + Math.round((+i.amt || 0) * 100), 0) / 100;

/* --- candidate detection (mandate §2) --- */
const d = prepared();
const rev = hospPharmReview(d);
const byName = (list, frag) => list.find(g => (g.items[0].name || '').includes(frag));
const expectQty = [['VENFLON', 10], ['TEGADERM', 8], ['MALIDENS', 2], ['NITRILE', 4], ['KARE JET', 8], ['IVSET', 4], ['S-PANORIYA', 8], ['MICRO POLYSYTE', 3]];
for (const [frag, q] of expectQty) {
  const g = byName(rev.eligible, frag);
  check(`candidate ${frag} detected with combined qty ${q}`, !!g && sumQ(g) === q, g ? String(sumQ(g)) : 'missing');
}
const ven = byName(rev.eligible, 'VENFLON');
check('VENFLON pair spans pages 2 and 4 (whole-bill search)', ven && ven.items.map(i => i.pg).join(',') === '2,4', ven && ven.items.map(i => i.pg).join(','));
check('VENFLON pair has different PMIS (preservable together)', ven && ven.items[0].pmis !== ven.items[1].pmis);

/* --- different rates / HSN / item codes stay separate with reasons (§3) --- */
const roz = byName(rev.conflicts, 'ROZAVEL');
check('ROZAVEL flagged as conflict, NOT merge-eligible', !byName(rev.eligible, 'ROZAVEL') && !!roz && roz.items.length === 2);
check('ROZAVEL conflict states both rates, never averaged', !!roz && roz.reasons.join(' ').includes('different source rates') && roz.reasons.join(' ').includes('27.94') && roz.reasons.join(' ').includes('27.93'), roz && roz.reasons.join('; '));
const hsnC = byName(rev.conflicts, 'TEST ITEM HSNX');
check('different-HSN pair flagged with HSN reason, not eligible', !byName(rev.eligible, 'TEST ITEM HSNX') && !!hsnC && hsnC.reasons.join(' ').includes('HSN'));
const pcC = byName(rev.conflicts, 'TEST ITEM PCX');
check('different-item-code pair flagged with code reason, not eligible', !byName(rev.eligible, 'TEST ITEM PCX') && !!pcC && pcC.reasons.join(' ').includes('different item codes'));

/* --- confirmed merges: first position, PMIS/HSN preserved, totals frozen (§4, §7) --- */
const pmBefore = pharmMoney(d);
const totBefore = hospSummary(d, 0).totalC;
const venFirst = ven.items[0];
hospMergePharmacy(d, ven.items);
check('VENFLON merge: combined qty 10 / amt 455 at first entry', venFirst.qty === 10 && venFirst.amt === 455, venFirst.qty + '/' + venFirst.amt);
check('VENFLON merge preserves both PMIS + HSN + pcodes', venFirst.pmisList.includes(P('60601')) && venFirst.pmisList.includes(P('60602')) && venFirst.hsns.includes('90183990') && venFirst.pcodes.includes('923755'));
check('VENFLON merge keeps pharmacy/consumables gross + net unchanged', (() => { const m = pharmMoney(d); return m.pharmC === pmBefore.pharmC && m.consC === pmBefore.consC && m.netC === pmBefore.netC; })());
check('VENFLON merge keeps bill total unchanged (no discount re-applied)', hospSummary(d, 0).totalC === totBefore);
hospSplitMerged(d, venFirst);
check('Undo Merge restores VENFLON separate entries + totals', venFirst.qty === 6 && venFirst.amt === 273 && hospSummary(d, 0).totalC === totBefore && pharmMoney(d).consC === pmBefore.consC);

/* --- PSA investigation duplicate (§2) --- */
const d2 = prepared();
const pr2 = hospPromptGroups(d2);
const psa = pr2.inv.find(g => g.items.every(i => (i.codes || []).includes('LB143')));
check('PSA LB143 duplicate offered as investigation candidate', !!psa && psa.items.length === 2);
const tot2 = hospSummary(d2, 0).totalC;
const psaFirst = psa.items[0];
hospMergeInvestigation(d2, psa.items);
check('PSA merge combines qty 2 at first occurrence, claim unchanged', psaFirst.qty === 2 && hospSummary(d2, 0).totalC === tot2 && deriveCodedRows(d2, 'Railway', 0).rows.find(r => r.code === 'LB143').qty === 2);

/* --- IRON combined profile: one entry, catalogue sum, no triple count (§5) --- */
const iron = d2.items.find(i => i.name === 'IRON PROFILE');
check('IRON profile is a single source entry with 3 component codes', !!iron && JSON.stringify(iron.codes) === '["LB068","LB075","LB126"]');
const ironClaim = hospSummary(d2, 0).perItem[iron._uid];
check('IRON claim = 225+270+315 = 810.00 (not 3 x 810)', ironClaim === 81000, String(ironClaim));
const wsIron = hospitalWorkspaceHtml(d2, hospSummary(d2, 0));
check('workspace shows IRON profile once with combined code string', (wsIron.split('IRON PROFILE').length - 1) === 1 && wsIron.includes('LB068+LB075+LB126'));

/* --- prompt rendering (§1) --- */
const ws = hospitalWorkspaceHtml(prepared(), undefined);
check('prompt heading uses Review and Merge text', ws.includes('Duplicate entries found. Would you like to merge them?'));
check('merge button labelled Merge Selected (not Entries)', ws.includes('>Merge Selected</button>') && !ws.includes('Merge Selected Entries'));
check('prompt shows proposed combined quantity 10 for VENFLON', ws.includes('Proposed combined: quantity 10'));
check('prompt shows HSN + PMIS per original entry', ws.includes('HSN 90183990') && ws.includes(P('60601')) && ws.includes(P('60602')));
check('prompt explains ROZAVEL conflict in-app', ws.includes('ROZAVEL') && ws.includes('different source rates') && ws.includes('27.94'));
check('ROZAVEL has no merge button (separate groups only)', (() => { const idx = ws.indexOf('ROZAVEL'); const seg = ws.slice(idx, idx + 1400); return !seg.includes('data-hmergegroup'); })());
check('no Patient Payable entry in document', !ws.includes('PATIENT PAYABLE ITEM'));

/* --- section identifiers: source-supported only (§6, parse-level) --- */
const cell = (s, x, y) => ({ s, x, y, h: 10 });
const pages = [[
  cell('IP Pharmacy (111111)', 80, 700),
  cell('1', 10, 680), cell('594381', 50, 680), cell('MALIDENS I.V. 100ML', 80, 680), cell('1.00', 380, 680), cell('320.00', 460, 680), cell('320.00', 520, 680),
  cell('Investigations (222222)', 80, 660),
  cell('1', 10, 640), cell('2117', 50, 640), cell('PROSTATIC SPECIFIC ANTIGEN', 80, 640), cell('LB143', 220, 640), cell('1.00', 380, 640), cell('720.00', 460, 640), cell('720.00', 520, 640),
  cell('Consultation (999311)', 80, 620),
  cell('1', 10, 600), cell('2117', 50, 600), cell('IP CONSULTATION CHARGES', 80, 600), cell('CN002', 220, 600), cell('1.00', 380, 600), cell('350.00', 460, 600), cell('350.00', 520, 600),
]];
const parsed = parse(pages);
const pItems = parsed.items;
check('parse keeps per-section identifiers distinct (111111/222222/999311)', (() => {
  const ph = pItems.find(i => i.dept === 'IP Pharmacy');
  const inv = pItems.find(i => i.dept === 'Investigations');
  const co = pItems.find(i => i.dept === 'Consultation');
  return !!ph && ph.deptCode === '111111' && !!inv && inv.deptCode === '222222' && !!co && co.deptCode === '999311';
})(), JSON.stringify(pItems.map(i => [i.dept, i.deptCode])));
check('parse invents no identifier for codeless-header sections (items dropped, none fabricated)', pItems.every(i => /^\d{6}$/.test(i.deptCode || '')) && pItems.length === 3, JSON.stringify(pItems.length));

/* --- section identifier DISPLAY rule (2.6.0 §6): a code captured for
 * several different sections is a print constant, shown only on
 * Pharmacy; unique codes shown as captured; captured data untouched --- */
const wsD = hospitalWorkspaceHtml(prepared(), undefined);
check('shared (999311) suppressed on Consultation heading', !wsD.includes('CONSULTATION (999311)'));
check('shared (999311) suppressed on Room Rent heading', !wsD.includes('ROOM RENT (999311)'));
check('shared (999311) kept on Pharmacy heading', wsD.includes('IP PHARMACY (999311)'));
check('unique Investigations code (222222) shown as captured', wsD.includes('INVESTIGATIONS (222222)'));
check('captured deptCode data preserved internally (display-only rule)', prepared().items.find(i => i.dept === 'Consultation').deptCode === '999311');

console.log(fails === 0 ? '\nALL HOSPITAL260 CHECKS PASSED' : '\n' + fails + ' CHECK(S) FAILED');
process.exit(fails ? 1 : 0);
