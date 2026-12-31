'use strict';
/* v2.8.1 parser / summary / preservation harness (synthetic Letter-geometry
 * fixtures, anonymized - no patient data):
 * 1) Long Bed No captured in full (spaces allowed); Cell No captured
 *    separately instead of being discarded with the address.
 * 2) Pharmacy Date/Time + PMIN additional identifier captured from
 *    source rows when present; absent values stay absent.
 * 3) PMIS display normalization is display-only (raw stored values,
 *    including a doubled prefix, are preserved untouched).
 * 4) hospSummary fin: exact gross 62,074.03, rounding -0.03 applied
 *    once, pharmacy discount 3,063.10, final 59,010.90; exact totalC
 *    kept for compatibility.
 * 5) Authorization/Payer discrepancy: warning data + audit record
 *    stored once per value pair; both source values preserved.
 * 6) Merges preserve PMIN/Date/Time in audit snapshots and aggregates.
 * Run: node tests/hospital281_test.js
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const R = JSON.parse(html.match(/const R=(\{.*?\});\n/s)[1]);
const codeBlock = html.slice(html.indexOf('/*CODEEXTRACT_START*/'), html.indexOf('/*CODEEXTRACT_END*/'));
const extractPackageCodes = new Function(codeBlock + '; return extractPackageCodes;')();
const hospBlock = html.slice(html.indexOf('/*HOSP240_START*/'), html.indexOf('/*HOSP240_END*/'));
const parseSeg = html.slice(html.indexOf('function parse(pages)'), html.indexOf('const UI=', html.indexOf('function parse(pages)')));
const mergeSeg = html.slice(html.indexOf('const fullKeyG='), html.indexOf('function annexTbl'));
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
  hospBlock + '\n' + mergeSeg + '\n' + parseSeg + '\nreturn {parse, hospSummary, hospEnsureMeta, hospMergePharmacy, hospSplitMerged, hospFinDiscrepancy, mergePharmList, pmisDispOf, hospIdentLine};')(
  R, {}, isPh, isCn, () => null, extractPackageCodes, (i) => isPh(i) || isCn(i), pharmMoney, fmtPct, words, money, e, 0, null);
const { parse, hospSummary, hospEnsureMeta, hospMergePharmacy, hospSplitMerged, hospFinDiscrepancy, mergePharmList, pmisDispOf, hospIdentLine } = api;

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

/* Page 1: long Bed No (with spaces) + Address with Cell No; no Date Time */
const p1 = buildPage([
  [['GSTIN :', 30], ['23ADEFS5580L1ZQ', 80]],
  [['Name :', 30], ['Mr. TEST PATIENT', 90], ['IP No :', 330], ['BPLIP00001', 380], ['Bill No :', 470], ['BPL-ICR-00001', 520]],
  [['Ward Name :', 30], ['MICU', 90], ['Bed No :', 200], ['637C(Semi Private)', 260]],
  [['Address :', 30], ['MG Road, Bhopal, Madhya Pradesh, India, Cell No:91-9993037085', 90]],
]);
/* OT Pharmacy detail: slash date + time + PMIN additional identifier */
const pPharmOT = buildPage([
  [['OT Pharmacy(999311 )', 30]],
  [['1', 28], ['94671', 45], ['THEMIFENT 50MCG 10ML', 90], ['17/08/2026', 310], ['1.00', 400], ['223.85', 470], ['223.85', 540]],
  [['INJ(HSN:30049099 )', 90], ['11:52', 310]],
  [['(PMIN404937907 )', 90]],
]);
/* IP Pharmacy detail: HSN/PMIS lines; second entry stores a doubled prefix */
const pPharmIP = buildPage([
  [['IP Pharmacy(999311 )', 30]],
  [['1', 28], ['59438', 45], ['MALIDENS I.V. 100ML (', 90], ['2.00', 400], ['780.80', 470], ['1,561.60', 540]],
  [['( HSN:30049069 )', 90]],
  [['(PMIS404865870 )', 90]],
  [['2', 28], ['59439', 45], ['DOUBLE PREFIX MEDICINE', 90], ['1.00', 400], ['10.00', 470], ['10.00', 540]],
  [['(PMISPMIS405013176 )', 90]],
]);

const r = parse([p1, pPharmOT, pPharmIP]);
const p = r.p || {};
check('long Bed No captured in full (no truncation at space)', p.bed === '637C(Semi Private)', String(p.bed));
check('Cell No captured separately', p.cell === '91-9993037085', String(p.cell));
check('address kept without the cell number', /MG Road/.test(p.address || '') && !/9993037085/.test(p.address || ''), String(p.address));
check('absent Date Time stays empty (never invented)', p.billDateTime === '', JSON.stringify(p.billDateTime));

const byName = (frag) => (r.items || []).find(i => (i.name || '').includes(frag));
const ot = byName('THEMIFENT');
check('OT pharmacy item parsed', !!ot, JSON.stringify((r.items || []).map(i => i.name)));
check('pharmacy Date captured verbatim', ot && ot.pharmDt === '17/08/2026', ot && String(ot.pharmDt));
check('pharmacy Time captured verbatim', ot && ot.pharmTm === '11:52', ot && String(ot.pharmTm));
check('PMIN additional identifier captured', ot && ot.pmin === 'PMIN404937907', ot && String(ot.pmin));
check('HSN captured and stripped from name', ot && ot.hsn === '30049099' && !/HSN|PMIN/.test(ot.name || ''), ot && (ot.hsn + '|' + ot.name));

const ip1 = byName('MALIDENS');
check('IP pharmacy PMIS captured raw', ip1 && ip1.pmis === 'PMIS404865870', ip1 && String(ip1.pmis));
check('absent pharmacy Date/Time stay absent', ip1 && ip1.pharmDt == null && ip1.pharmTm == null);
const ip2 = byName('DOUBLE PREFIX');
check('doubled PMIS prefix stored raw untouched', ip2 && ip2.pmis === 'PMISPMIS405013176', ip2 && String(ip2.pmis));
check('display normalization collapses to one prefix', ip2 && pmisDispOf(ip2.pmis) === 'PMIS405013176');
check('pmisDispOf: bare digits gain prefix, PMIN/other preserved',
  pmisDispOf('405013176') === 'PMIS405013176' && pmisDispOf('PMIN404937907') === 'PMIN404937907' && pmisDispOf('ABC123') === 'ABC123' && pmisDispOf('') === '');

/* hospSummary authoritative fin (Sahu targets at summary level) */
{
  const d = {
    p: { authAmt: 68872, payerTotal: 68871 },
    items: [
      { dept: 'IP Pharmacy', name: 'MED A', qty: 1, rate: 30631.03, amt: 30631.03, pcode: '1', hsn: '30049069', pmis: 'PMIS405013176' },
      { dept: 'Consultation', name: 'CONS', qty: 1, rate: 20000, amt: 20000 },
      { dept: 'Investigations', name: 'INV', qty: 1, rate: 8000, amt: 8000 },
      { dept: 'Equipment', name: 'EQ', qty: 1, rate: 3443, amt: 3443 },
    ],
    ex: [], rows: [], off: {}, pharmDisc: 10, consDisc: 10, hospHidden: {},
  };
  hospEnsureMeta(d);
  check('hospEnsureMeta defaults finAudit', Array.isArray(d.finAudit));
  check('origSrc preserves PMIS/raw identifiers', d.items[0].origSrc && d.items[0].origSrc.pmis === 'PMIS405013176');
  const hs = hospSummary(d, 0);
  check('fin exact gross 62,074.03', hs.fin && hs.fin.exactGrossC === 6207403, hs.fin && String(hs.fin.exactGrossC));
  check('fin rounding -0.03 applied once', hs.fin && hs.fin.roundOffC === -3 && hs.fin.roundedGrossC === 6207400);
  check('fin pharmacy discount 3,063.10', hs.fin && hs.fin.discC === 306310 && hs.grossPhC === 3063103);
  check('fin final 59,010.90 (exact net totalC kept)', hs.fin && hs.fin.finalC === 5901090 && hs.totalC === 5901093);

  /* Authorization / Payer Payable discrepancy */
  const disc = hospFinDiscrepancy(d);
  check('discrepancy detected (diff 1.00)', disc && disc.authC === 6887200 && disc.payerC === 6887100 && disc.diffC === 100, JSON.stringify(disc));
  hospFinDiscrepancy(d);
  check('discrepancy stored once in audit record', d.finAudit.length === 1 && d.finAudit[0].field === 'authorization-payer-discrepancy' && d.finAudit[0].diffC === 100 && /differ by/.test(d.finAudit[0].reason || ''), JSON.stringify(d.finAudit));
  check('both source values preserved independently', d.p.authAmt === 68872 && d.p.payerTotal === 68871);
  const dEq = { p: { authAmt: 68872, payerTotal: 68872 }, items: [], ex: [] };
  check('equal Authorization/Payer -> no discrepancy', hospFinDiscrepancy(dEq) === null);
}

/* Merge preservation: identifiers + Date/Time survive merge and split */
{
  const a = { _uid: 'ma', dept: 'IP Pharmacy', name: 'MED A', qty: 1, rate: 100, amt: 100, pcode: '111', hsn: '30049069', pmis: 'PMIS111', pmin: 'PMIN111', pharmDt: '17/08/2026', pharmTm: '11:52' };
  const b = { _uid: 'mb', dept: 'IP Pharmacy', name: 'MED A', qty: 2, rate: 100, amt: 200, pcode: '111', hsn: '30049069', pmis: 'PMIS222', pmin: 'PMIN222', pharmDt: '18/08/2026', pharmTm: '09:15' };
  const d = { items: [a, b], ex: [], p: {} };
  hospEnsureMeta(d);
  check('origSrc preserves PMIN + pharmacy Date/Time', a.origSrc.pmin === 'PMIN111' && a.origSrc.pharmDt === '17/08/2026' && a.origSrc.pharmTm === '11:52');
  hospMergePharmacy(d, [a, b]);
  check('manual pharmacy merge sums qty/amt at first entry', a.qty === 3 && a.amt === 300 && b.hospRm === 1);
  check('merge aggregates keep every PMIS and PMIN', (a.pmisList || []).join(',') === 'PMIS111,PMIS222' && (a.pminList || []).join(',') === 'PMIN111,PMIN222', JSON.stringify([a.pmisList, a.pminList]));
  check('merged sources preserve Date/Time per source', a.sources && a.sources[1].pharmDt === '18/08/2026' && a.sources[1].pharmTm === '09:15' && a.sources[1].pmin === 'PMIN222');
  const line = hospIdentLine(a);
  check('workspace identifier line shows PMIN + Date/Time', /PMIN111/.test(line) && /17\/08\/2026/.test(line) && /11:52/.test(line), line);
  hospSplitMerged(d, a);
  check('split restores separate entries', a.qty === 1 && !b.hospRm && !a.pmisList && !a.pminList);

  const a2 = { dept: 'IP Pharmacy', name: 'MED A', qty: 1, rate: 100, amt: 100, pcode: '111', hsn: '30049069', pmis: 'PMIS111', pmin: 'PMIN111', pharmDt: '17/08/2026', pharmTm: '11:52' };
  const b2 = { dept: 'IP Pharmacy', name: 'MED A', qty: 2, rate: 100, amt: 200, pcode: '111', hsn: '30049069', pmis: 'PMIS222', pmin: 'PMIN222', pharmDt: '18/08/2026', pharmTm: '09:15' };
  const mg = mergePharmList([a2, b2], true, {});
  check('mergePharmList aggregates PMIN + Date/Time sources', mg.length === 1 && (mg[0].pminList || []).join(',') === 'PMIN111,PMIN222' && mg[0].sources[1].pharmTm === '09:15' && mg[0].qty === 3, JSON.stringify(mg[0] && [mg[0].pminList, mg[0].sources && mg[0].sources[1]]));
}

console.log(fails ? ('\n' + fails + ' HOSPITAL281 CHECK(S) FAILED') : '\nALL HOSPITAL281 CHECKS PASSED');
process.exit(fails ? 1 : 0);
