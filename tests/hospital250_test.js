'use strict';
/* v2.5.0 Railway Hospital Original Format (document-first) harness:
 *  - deriveCodedRows() reproduces the upload-time Railway derivation
 *    (Room Rent, Consultation, combined codes, CC002 Full/Half/explicit,
 *    CC003 once, half-day procedures, coded-row exclusions).
 *  - hospSummary() totals equal the GovClaim Standard rows-based total
 *    for identical source data (format switch never changes money).
 *  - Duplicates are NEVER auto-merged: hospPromptGroups surfaces them
 *    for the ask-before-merge prompt (investigations: exact same code
 *    + rate + discount + description only; pharmacy: same identity +
 *    same source rate only). Confirmed merges land at the first
 *    occurrence with exact combined quantities/amounts and every
 *    source record preserved; Undo Merge restores separate entries;
 *    Keep Separate suppresses the prompt for that group.
 *  - The workspace is one hospital-style document: no Source/Claim
 *    technical tables, no status badges, no section grids.
 * Run: node tests/hospital250_test.js ; exit 0 = all pass.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const R = JSON.parse(html.match(/const R=(\{.*?\});\n/s)[1]);
const CR = {};
const codeBlock = html.slice(html.indexOf('/*CODEEXTRACT_START*/'), html.indexOf('/*CODEEXTRACT_END*/'));
const hospBlock = html.slice(html.indexOf('/*HOSP240_START*/'), html.indexOf('/*HOSP240_END*/'));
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
  codeBlock + '\n' + hospBlock + '\nreturn {ccConcept, extractPackageCodes, deriveCodedRows, hospSummary, hospDupInfo, hospEnsureMeta, hospRecalcItem, hospitalWorkspaceHtml, hospCodesOf, hospPromptGroups, hospMergeInvestigation, hospMergePharmacy, hospSplitMerged, hospPharmDupGroups, hospCodeInfo, hospGroupKey, hospPharmGroupKey};')
  (R, CR, isPh, isCn, undefined, undefined, (i) => isPh(i) || isCn(i) || /cath|\bOT\b/i.test(i.dept) && !i.code, pharmMoney, fmtPct, words, money, e, 0, null);
const { deriveCodedRows, hospSummary, hospDupInfo, hospEnsureMeta, hospRecalcItem, hospitalWorkspaceHtml, hospPromptGroups, hospMergeInvestigation, hospMergePharmacy, hospSplitMerged, hospPharmDupGroups, hospCodeInfo, hospGroupKey } = api;

let fails = 0;
function check(name, cond, extra) {
  if (cond) console.log('PASS ' + name);
  else { fails++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); }
}
const mk = (o) => Object.assign({ serial: '', pcode: '', deptCode: '', hsn: '', pmis: '', discPct: null, pg: 1 }, o);
function fixture() {
  return {
    p: { bill: 'B250', name: 'TEST PATIENT', ip: 'BPLIP25001', doa: '01/01/2026', dod: '03/01/2026', date: '03/01/2026', age: '40/M' },
    items: [
      mk({ dept: 'Room Rent', name: 'ICU ROOM RENT', qty: 2, rate: 5000, amt: 10000 }),
      mk({ dept: 'Consultation', name: 'CONSULTATION', code: 'CN002', codes: ['CN002'], qty: 1, rate: 300, amt: 300 }),
      mk({ dept: 'Laboratory', name: 'CGHS-LB068+LB075+LB126-2025 CBC Panel', srcName: 'CGHS-LB068+LB075+LB126-2025 CBC Panel', code: 'LB068', codes: ['LB068', 'LB075', 'LB126'], qty: 1, rate: 1000, amt: 1000 }),
      mk({ dept: 'Laboratory', name: 'LB002 COMPLETE BLOOD COUNT', srcName: 'LB002 COMPLETE BLOOD COUNT', code: 'LB002', codes: ['LB002'], qty: 1, rate: 270, amt: 270 }),
      mk({ dept: 'Laboratory', name: 'LB002 COMPLETE BLOOD COUNT', srcName: 'LB002 COMPLETE BLOOD COUNT', code: 'LB002', codes: ['LB002'], qty: 1, rate: 270, amt: 270, pg: 2 }),
      mk({ dept: 'Laboratory', name: 'LB002 COMPLETE BLOOD COUNT', srcName: 'LB002 COMPLETE BLOOD COUNT', code: 'LB002', codes: ['LB002'], qty: 1, rate: 300, amt: 300, pg: 2 }),
      mk({ dept: 'Radiology', name: 'CGHS-RI066+RI070-2025 XRAY CHEST PA', srcName: 'CGHS-RI066+RI070-2025 XRAY CHEST PA', code: 'RI066', codes: ['RI066', 'RI070'], qty: 1, rate: 1500, amt: 1500 }),
      mk({ dept: 'Procedures', name: 'OXYGEN CHARGES FULL DAY', srcName: 'OXYGEN CHARGES FULL DAY', qty: 1, rate: 2160, amt: 2160 }),
      mk({ dept: 'Procedures', name: 'VENTILATOR CHARGES HALF DAY', srcName: 'VENTILATOR CHARGES HALF DAY', qty: 1, rate: 1350, amt: 1350 }),
      mk({ dept: 'Procedures', name: 'VENTILATOR CHARGES HALF DAY', srcName: 'VENTILATOR CHARGES HALF DAY', qty: 1, rate: 1350, amt: 1350, pg: 2 }),
      mk({ dept: 'Procedures', name: 'PP002 BRONCHOSCOPY HALF DAY', srcName: 'PP002 BRONCHOSCOPY HALF DAY', code: 'PP002', codes: ['PP002'], qty: 1, rate: 9900, amt: 9900 }),
      mk({ dept: 'Other Items', name: 'MISC SERVICE NO CODE', srcName: 'MISC SERVICE NO CODE', qty: 2, rate: 250, amt: 500 }),
      mk({ dept: 'IP Pharmacy', name: 'TAB PARACETAMOL 500MG', pcode: 'MED1', hsn: '300490', pmis: 'PMIS-001', qty: 10, rate: 10, amt: 100 }),
      mk({ dept: 'IP Pharmacy', name: 'TAB PARACETAMOL 500MG', pcode: 'MED1', hsn: '300490', pmis: 'PMIS-002', qty: 5, rate: 10, amt: 50 }),
      mk({ dept: 'Consumables', name: 'SYRINGE 5ML', pcode: 'CON1', qty: 20, rate: 5, amt: 100 }),
    ],
    pp: [mk({ dept: 'Laboratory', name: 'PATIENT PAYABLE ITEM', qty: 1, rate: 999, amt: 999, pp: 1 })],
    ex: [], rows: [], hr: {}, off: {}, pharmDisc: 10, consDisc: 10, outputFormat: 'hospital', hospHidden: {},
  };
}
const rate0 = (c) => R[c] ? R[c][1] : 0;

/* --- derivation (unchanged engine) --- */
const d = fixture();
const drv = deriveCodedRows(d, 'Railway', 0);
d.rows = drv.rows; d.hr = drv.hr;
const byCode = {};
drv.rows.forEach(r => { (byCode[r.code] = byCode[r.code] || []).push(r.qty); });
check('Room Rent ICU -> CC001 qty 2', JSON.stringify(byCode['CC001']) === '[2]', JSON.stringify(byCode));
check('Consultation CN002 qty 1', JSON.stringify(byCode['CN002']) === '[1]');
check('Combined LB068+LB075+LB126 -> 3 rows qty 1', ['LB068', 'LB075', 'LB126'].every(c => JSON.stringify(byCode[c]) === '[1]'), JSON.stringify(byCode));
check('Combined RI066+RI070 -> 2 rows qty 1', ['RI066', 'RI070'].every(c => JSON.stringify(byCode[c]) === '[1]'));
check('Oxygen FULL DAY -> CC002 qty 24', JSON.stringify(byCode['CC002']) === '[24]', JSON.stringify(byCode['CC002']));
check('Ventilator two events -> CC003 qty exactly 1', JSON.stringify(byCode['CC003']) === '[1]', JSON.stringify(byCode['CC003']));
check('HALF DAY procedure PP002 qty 0.5', JSON.stringify(byCode['PP002']) === '[0.5]', JSON.stringify(byCode['PP002']));
check('Pharmacy/Consumables produce no coded rows', !byCode['DRGU100'] && !byCode['CNSU100']);
check('LB002 duplicates aggregate qty 3 (upload behaviour)', JSON.stringify(byCode['LB002']) === '[3]', JSON.stringify(byCode['LB002']));

/* --- summary parity with Standard rows-based total --- */
hospEnsureMeta(d);
const hs = hospSummary(d, 0);
const rowsAmtC = drv.rows.reduce((n, r) => n + Math.round(rate0(r.code) * r.qty * (r.f == null ? 1 : r.f) * 100), 0);
const pm = pharmMoney(d);
const stdCodelessC = d.items.filter(i => !i.code && !isPh(i) && !isCn(i) && i.dept !== 'Room Rent').reduce((n, i) => n + Math.round(i.amt * 100), 0);
const standardTotalC = rowsAmtC + stdCodelessC + pm.netC;
check('hospSummary total == Standard total (rows + codeless + DRGU100 net)', hs.totalC === standardTotalC, hs.totalC + ' vs ' + standardTotalC);
check('DRGU100 net = (150 + 100) less 10% each = 225.00', pm.netC === 22500 && hs.drguC === 22500, String(hs.drguC));
check('Patient Payable excluded from hospital total', hs.totalC === standardTotalC && !JSON.stringify(hs.perItem).includes('999'));
const expectedCoded = Math.round((rate0('CC001') * 2 + rate0('CN002') + rate0('LB068') + rate0('LB075') + rate0('LB126')
  + rate0('LB002') * 3 + rate0('RI066') + rate0('RI070') + rate0('CC002') * 24 + rate0('CC003') + rate0('PP002') * 0.5) * 100);
check('coded claim matches workbook ward-0 rates', hs.codedC === expectedCoded, hs.codedC + ' vs ' + expectedCoded);

/* --- duplicate detection: prompt groups, conflicts, pharmacy --- */
const dup = hospDupInfo(d);
const lb002 = d.items.filter(i => (i.codes || []).join('+') === 'LB002');
check('LB002 trio kept separate (no auto-merge in derivation)', lb002.length === 3 && lb002.every(i => !i.hospRm));
check('LB002 different-rate entry flagged as conflict', lb002.some(i => dup.conflicts.has(i._uid)), JSON.stringify([...dup.conflicts]));
const pr = hospPromptGroups(d);
check('prompt offers identical LB002 pair for confirmation', pr.inv.some(g => g.items.length === 2 && g.items.every(i => Math.round(i.rate * 100) === 27000)));
check('prompt flags LB002 conflict group (kept separate)', pr.conflicts.length >= 1 && pr.conflicts[0].code === 'LB002');
check('prompt offers same-rate pharmacy duplicates', pr.pharm.some(g => g.items.length === 2 && g.items.every(i => i.name.includes('PARACETAMOL'))));

/* --- confirmed investigation merge at first occurrence; undo restores --- */
const d2 = fixture();
d2.items = d2.items.filter(i => !(i.codes || []).includes('LB002'));
d2.items.push(mk({ dept: 'Laboratory', name: 'LB002 COMPLETE BLOOD COUNT', srcName: 'LB002 COMPLETE BLOOD COUNT', code: 'LB002', codes: ['LB002'], qty: 1, rate: 270, amt: 270 }));
d2.items.push(mk({ dept: 'Laboratory', name: 'LB002 COMPLETE BLOOD COUNT', srcName: 'LB002 COMPLETE BLOOD COUNT', code: 'LB002', codes: ['LB002'], qty: 2, rate: 270, amt: 540, pg: 2 }));
d2.rows = deriveCodedRows(d2, 'Railway', 0).rows;
hospEnsureMeta(d2);
const totBefore = hospSummary(d2, 0).totalC;
const grp2 = d2.items.filter(i => hospGroupKey(i));
const lbKey = grp2.find(i => (i.codes || []).includes('LB002')) && hospGroupKey(d2.items.find(i => (i.codes || []).includes('LB002')));
const pair = d2.items.filter(i => hospGroupKey(i) === lbKey);
check('identical LB002 pair forms one merge group of 2', pair.length === 2);
const firstM = hospMergeInvestigation(d2, pair);
check('merge combines qty/amt at first occurrence (3 / 810)', firstM.qty === 3 && firstM.amt === 810, firstM.qty + '/' + firstM.amt);
check('merged source preserved, second entry held out', firstM.mergedSources.length === 1 && pair[1].hospRm === 1 && pair[1].mergedInto === firstM._uid);
check('merge preserves bill total exactly', hospSummary(d2, 0).totalC === totBefore);
hospSplitMerged(d2, firstM);
check('undo merge restores separate entries', pair[1].hospRm !== 1 && firstM.qty === 1 && firstM.amt === 270 && hospSummary(d2, 0).totalC === totBefore);

/* --- keep separate suppresses the prompt --- */
const d3 = fixture();
d3.rows = deriveCodedRows(d3, 'Railway', 0).rows;
hospEnsureMeta(d3);
const invKey = hospPromptGroups(d3).inv.find(g => g.items.some(i => (i.codes || []).includes('LB002'))).key;
d3.hospKeepSeparate = { [invKey]: 1 };
check('Keep Separate suppresses that duplicate prompt', !hospPromptGroups(d3).inv.some(g => g.key === invKey));

/* --- pharmacy merge: same identity + same rate only --- */
const d4 = fixture();
d4.items.push(mk({ dept: 'IP Pharmacy', name: 'TAB PARACETAMOL 500MG', pcode: 'MED1', hsn: '300490', pmis: 'PMIS-003', qty: 4, rate: 12, amt: 48 }));
d4.rows = deriveCodedRows(d4, 'Railway', 0).rows;
hospEnsureMeta(d4);
const pgroups = hospPharmDupGroups(d4);
const para = pgroups.filter(g => g.items[0].name.includes('PARACETAMOL'));
check('different-rate paracetamol never grouped for merge', para.length === 1 && para[0].items.length === 2 && para[0].items.every(i => +i.rate === 10));
const totP = hospSummary(d4, 0).totalC;
const pf = hospMergePharmacy(d4, para[0].items);
check('pharmacy merge combines qty/amt (15 / 150) at same rate', pf.qty === 15 && pf.amt === 150, pf.qty + '/' + pf.amt);
check('pharmacy merge preserves sources (HSN/PMIS codes)', pf.sources.length === 2 && pf.hsns.includes('300490') && pf.pmisList.includes('PMIS-001') && pf.pmisList.includes('PMIS-002'));
check('pharmacy merge preserves bill total exactly', hospSummary(d4, 0).totalC === totP);

/* --- catalogue lookup for + Add Code / Qty --- */
const infOk = hospCodeInfo('LB002', 0);
check('known code lookup returns ward-0 rate + description', infOk.found && infOk.rate === R['LB002'][1] && infOk.desc === R['LB002'][0]);
check('unknown code lookup not found (no invented rate)', hospCodeInfo('ZZ9999Q', 0).found === false);

/* --- recalc + document workspace rendering --- */
const probe = { qty: 2, rate: 250, discPct: 20, amt: 500 };
hospRecalcItem(probe);
check('hospRecalcItem applies discount once (250x2 less 20% = 400)', probe.amt === 400, String(probe.amt));
const d5 = fixture();
d5.rows = deriveCodedRows(d5, 'Railway', 0).rows;
hospEnsureMeta(d5);
const ws = hospitalWorkspaceHtml(d5, hospSummary(d5, 0));
check('workspace is a hospital document (hospdoc/hospbill)', ws.includes('hospdoc') && ws.includes('hospbill') && ws.includes('Particulars'));
check('workspace asks before merging with exact prompt text', ws.includes('Duplicate entries detected. Would you like to merge them?'));
check('workspace offers Merge Selected Entries / Keep Separate / Cancel', ws.includes('Merge Selected Entries') && ws.includes('Keep Separate') && ws.includes('data-hmergecancel'));
check('toolbar has Undo/Redo/Merge Selected/+ Add Code / Qty/Save/Save PDF', ws.includes('id="hospUndo"') && ws.includes('id="hospRedo"') && ws.includes('Merge Selected') && ws.includes('+ Add Code / Qty') && ws.includes('data-hsavebill') && ws.includes('data-hsavepdf'));
check('rows are clickable in place (data-hselrow)', ws.includes('data-hselrow'));
check('document shows section totals + single DRGU100 + TOTAL', ws.includes('Section Total') && ws.includes('DRGU100') && ws.includes('225.00') && ws.includes('hosptotal'));
check('no technical Source/Claim columns or status badges', !ws.includes('Source Amount') && !ws.includes('Claim Amount') && !ws.includes('Original Source Entry') && !ws.includes('Needs Review'));
check('document excludes Patient Payable entry', !ws.includes('PATIENT PAYABLE ITEM'));
check('document does not present CNSU100 as a main entry', !ws.includes('CNSU100'));
check('blank() default standard (CGHS unaffected)', html.includes("outputFormat:'standard'"));

console.log(fails === 0 ? '\nALL HOSPITAL250 CHECKS PASSED' : '\n' + fails + ' CHECK(S) FAILED');
process.exit(fails ? 1 : 0);
