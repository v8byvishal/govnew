'use strict';
/* v2.0.0 Pharmacy source-data preservation + authoritative merge harness
 * (node, no browser). Extracts the REAL parse() and mergePharmList()
 * from index.html and feeds them word-positioned pages that replicate
 * the hospital bill layout (SL | Item Code | Particulars | Discount |
 * Qty | Rate | Amount) including the documented real identifiers:
 * KARE JET SYRINGE 21G WITH NEEDLE 10ML SS-6099 (ROMSON), Item Code
 * 100438, HSN 90183100, PMIS404986568 / PMIS404989612 / PMIS404990357,
 * merging 3 x 40.35 -> qty 7, amount 282.45.
 * NOTE: the actual uploaded hospital PDF (45953) was not present in the
 * workspace/Drive when this suite was written; this fixture verifies
 * every mandated rule on a faithful layout replica. Run the same
 * checks against the real file with tools/pharmacy_reconcile.py.
 * Run: node tests/pharm200_test.js ; exit 0 = all pass.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const grab = (a, b) => {
  const i = html.indexOf(a), j = html.indexOf(b, i);
  if (i < 0 || j < 0) throw new Error('block not found: ' + a);
  return html.slice(i, j);
};
const R = JSON.parse(html.match(/const R=(\{.*?\});\n/s)[1]);
const CR = {};
for (const c of Object.keys(R)) CR[c] = {};
const codeBlock = grab('/*CODEEXTRACT_START*/', '/*CODEEXTRACT_END*/');
const parseBlock = grab('function parse(pages){', '\nconst UI=');
const isPhLine = html.slice(html.indexOf('const isPh='), html.indexOf('\n', html.indexOf('const isPh=')));
const mergeBlock = grab('const fullKeyG=', 'function annexTbl(');
const api = new Function('R', 'CR',
  codeBlock + '\n' + isPhLine + '\n' + parseBlock + '\n' + mergeBlock +
  '\nreturn {parse, mergePharmList, identLineOf, authoritativeMerged};')(R, CR);
const { parse, mergePharmList, identLineOf, authoritativeMerged } = api;

let fails = 0;
function check(name, cond, extra) {
  if (cond) console.log('PASS ' + name);
  else { fails++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); }
}
const cents = v => Math.round((+v || 0) * 100);

/* ---- fixture: word-positioned hospital pages -------------------------
 * x columns (points): serial 20 | code 50 | name 80 | alias 220 |
 * discount 255 | qty 380 | rate 460 | amount 520                     */
function W(x, y, s) { return { s, x, y, h: 9 }; }
function rowLines(spec) {
  const lines = [];
  let y = spec.y;
  const words = [W(20, y, spec.serial), W(50, y, spec.code), W(80, y, spec.name)];
  if (spec.alias) words.push(W(220, y, spec.alias));
  if (spec.disc) words.push(W(255, y, spec.disc));
  words.push(W(380, y, spec.qty), W(460, y, spec.rate), W(520, y, spec.amt));
  lines.push(words);
  (spec.cont || []).forEach(c => { y -= 12; lines.push([W(80, y, c)]); });
  return lines;
}
const KARE = 'KARE JET SYRINGE 21G WITH NEEDLE 10ML SS-6099 (ROMSON)';
const page1 = [];
let yy = 760;
const pushLine = ws => { page1.push(...ws); };
const deptLine = t => { pushLine([W(80, yy, t)]); yy -= 16; };
const rows = [
  { serial: '1', code: '100438', name: KARE + ' (HSN 90183100) (PMIS404986568)', qty: '3', rate: '40.35', amt: '121.05' },
  { serial: '2', code: '100438', name: KARE, cont: ['(HSN 90183100) (PMIS404989612)'], qty: '1', rate: '40.35', amt: '40.35' },
  { serial: '3', code: '100438', name: KARE + ' (HSN 90183100)', alias: 'PMIS404990357', qty: '3', rate: '40.35', amt: '121.05' },
  { serial: '4', code: '200111', name: 'MEDICINE A TAB', cont: ['10MG'], qty: '5', rate: '100.00', amt: '500.00' },
  { serial: '5', code: '200111', name: 'MEDICINE A TAB 10MG', qty: '3', rate: '120.00', amt: '360.00' },
  { serial: '6', code: '300222', name: 'PRIVAMED CAP 20MG (HSN 30049000)', qty: '2', rate: '50.00', amt: '100.00' },
  { serial: '7', code: '300222', name: 'PRIVAMED CAP 20MG (HSN 30049010)', qty: '4', rate: '50.00', amt: '200.00' },
  { serial: '8', code: '400001', name: 'CETIRIZINE 10MG TAB (HSN 30038012) (PMIS404111222)', disc: '5', qty: '10', rate: '5.50', amt: '55.00' },
  { serial: '9', code: '400001', name: 'CETIRIZINE 10MG TAB (HSN 30038012) (PMIS404111222)', disc: '2.5', qty: '10', rate: '5.50', amt: '55.00' }
];
pushLine([W(80, yy, 'Name : Mr Jayant Rao Deo IP No : BPLIP45953')]); yy -= 16;
pushLine([W(80, yy, 'SL. No. Item Code Particulars')]); yy -= 16;
deptLine('IP Pharmacy (999311)');
rows.forEach(r => { r.y = yy; rowLines(r).forEach(ws => pushLine(ws)); yy -= 12 * (1 + (r.cont ? r.cont.length : 0)); });
pushLine([W(20, yy, '9'), W(80, yy, 'IP Pharmacy (999311)'), W(520, yy, '1,552.45')]); yy -= 26;
deptLine('IP Consumables (999312)');
[
  { serial: '1', code: '500001', name: 'GLOVES EXAMINATION (HSN 90189010)', qty: '2', rate: '12.00', amt: '24.00' },
  { serial: '2', code: '500001', name: 'GLOVES EXAMINATION (HSN 90189010)', qty: '3', rate: '12.00', amt: '36.00' }
].forEach(r => { r.y = yy; rowLines(r).forEach(ws => pushLine(ws)); yy -= 12; });
pushLine([W(20, yy, '2'), W(80, yy, 'IP Consumables (999312)'), W(520, yy, '60.00')]);

const res = parse([page1]);
const items = res.items;
const pharm = items.filter(i => /pharmacy/i.test(i.dept));
const cons = items.filter(i => /consumable/i.test(i.dept));
const bySerial = s => pharm.find(i => i.serial === s);

/* 1. all source entries extracted */
check('1 all 9 pharmacy + 2 consumable source entries extracted',
  pharm.length === 9 && cons.length === 2, `pharm=${pharm.length} cons=${cons.length}`);

/* 2. item codes preserved */
check('2 every hospital Item Code preserved',
  ['100438', '100438', '100438', '200111', '200111', '300222', '300222', '400001', '400001']
    .every((c, i) => pharm[i] && pharm[i].pcode === c),
  pharm.map(i => i.pcode).join(','));

/* 3. HSN preserved; never invented */
check('3 HSN preserved where printed, blank where absent',
  bySerial('1').hsn === '90183100' && bySerial('2').hsn === '90183100' &&
  bySerial('3').hsn === '90183100' && bySerial('6').hsn === '30049000' &&
  bySerial('7').hsn === '30049010' && bySerial('8').hsn === '30038012' &&
  !bySerial('4').hsn && !bySerial('5').hsn,
  pharm.map(i => i.serial + ':' + (i.hsn || '-')).join(' '));

/* 4. PMIS preserved (name suffix, continuation line, alias column) */
check('4 PMIS preserved from name/continuation/alias',
  bySerial('1').pmis === 'PMIS404986568' && bySerial('2').pmis === 'PMIS404989612' &&
  bySerial('3').pmis === 'PMIS404990357' && bySerial('8').pmis === 'PMIS404111222' &&
  !bySerial('4').pmis,
  pharm.map(i => i.serial + ':' + (i.pmis || '-')).join(' '));

/* 5/6/7. quantities, rates, amounts (qty recomputed amt/rate stays exact) */
check('5 quantities preserved', pharm.map(i => i.qty).join(',') === '3,1,3,5,3,2,4,10,10',
  pharm.map(i => i.qty).join(','));
check('6 unit rates preserved', pharm.map(i => i.rate).join(',') === '40.35,40.35,40.35,100,120,50,50,5.5,5.5',
  pharm.map(i => i.rate).join(','));
check('7 amounts preserved', pharm.map(i => cents(i.amt)).join(',') ===
  [12105, 4035, 12105, 50000, 36000, 10000, 20000, 5500, 5500].join(','),
  pharm.map(i => cents(i.amt)).join(','));

/* names cleaned of identifiers but identity intact; continuation joined */
check('names cleaned, continuation appended, strength kept',
  bySerial('1').name === KARE && bySerial('4').name === 'MEDICINE A TAB 10MG' &&
  bySerial('8').name === 'CETIRIZINE 10MG TAB',
  pharm.map(i => i.name).join(' | '));

/* department code captured for the PDF heading */
check('deptCode 999311/999312 captured', pharm.every(i => i.deptCode === '999311') &&
  cons.every(i => i.deptCode === '999312'));

/* discount % captured, absent stays absent */
check('discount % captured only when printed',
  bySerial('8').discPct === 5 && bySerial('9').discPct === 2.5 && bySerial('1').discPct === undefined);

/* ---- authoritative merge ---- */
const merged = mergePharmList(pharm, true, {});
const kare = merged.find(i => i.name.startsWith('KARE JET'));

/* 8. approved merge count */
check('8 merged pharmacy entries = 6 (9 -> 6)', merged.length === 6, 'got ' + merged.length);

/* 2.1.0 original source order: merged entries stay at FIRST occurrence */
check('2.1 merged list preserves original source order (never alphabetical)',
  merged.map(i => i.name.split(' ')[0] + '@' + (i.hsns[0] || '')).join(',') ===
  'KARE@90183100,MEDICINE@,MEDICINE@,PRIVAMED@30049000,PRIVAMED@30049010,CETIRIZINE@30038012',
  merged.map(i => i.name).join(' | '));
check('2.1 KARE merged entry sits at its first occurrence (index 0), serials retained internally',
  merged[0].name.startsWith('KARE JET') && merged[0].serials.join(',') === '1,2,3',
  'first=' + (merged[0] && merged[0].name));
check('2.1 different-rate MEDICINE A rows keep source positions 2 and 3',
  merged[1].qty === 5 && cents(merged[1].rate) === 10000 && merged[2].qty === 3 && cents(merged[2].rate) === 12000);

/* 9. eligible same-name/same-rate merge (documented example) */
check('9 KARE JET 3+1+3 @40.35 -> qty 7, amt 282.45',
  kare && kare.qty === 7 && cents(kare.rate) === 4035 && cents(kare.amt) === 28245,
  kare ? `qty=${kare.qty} rate=${kare.rate} amt=${kare.amt}` : 'missing');

/* 10. different source rates stay separate, no weighted rate invented */
const medA = merged.filter(i => i.name.startsWith('MEDICINE A'));
check('10 same name different rates stay separate',
  medA.length === 2 && medA.some(i => cents(i.rate) === 10000 && i.qty === 5) &&
  medA.some(i => cents(i.rate) === 12000 && i.qty === 3) &&
  !merged.some(i => cents(i.rate) === 10750));

/* 11. different HSN never auto-merges */
const priv = merged.filter(i => i.name.startsWith('PRIVAMED'));
check('11 same name+rate different HSN stays separate',
  priv.length === 2 && priv.map(i => i.hsns[0]).sort().join(',') === '30049000,30049010',
  priv.map(i => i.hsns.join('/')).join(' | '));

/* 12/13. subtotal exact, nothing lost or double-counted */
const srcC = pharm.reduce((n, i) => n + cents(i.amt), 0);
const merC = merged.reduce((n, i) => n + cents(i.amt), 0);
check('12/13 merged subtotal equals source subtotal (1552.45)',
  srcC === 155245 && merC === 155245, `src=${srcC} merged=${merC}`);
check('no merged row drops or duplicates a source record',
  merged.reduce((n, i) => n + i.sources.length, 0) === 9 &&
  merged.every(i => i.sources.reduce((m, x) => m + cents(x.amt), 0) === cents(i.amt) &&
    i.sources.reduce((m, x) => m + Math.round(x.qty * 1e6), 0) === Math.round(i.qty * 1e6)));

/* 14. merged identifiers complete */
const cet = merged.find(i => i.name.startsWith('CETIRIZINE'));
check('14 merged row keeps ALL codes/HSNs/PMIS/serials/discounts',
  kare.pcodes.join(',') === '100438' && kare.hsns.join(',') === '90183100' &&
  kare.pmisList.join(',') === 'PMIS404986568,PMIS404989612,PMIS404990357' &&
  kare.serials.join(',') === '1,2,3' &&
  cet.discPcts.join(',') === '5,2.5' && cet.qty === 20 && cents(cet.amt) === 11000,
  JSON.stringify({ p: kare.pcodes, h: kare.hsns, pm: kare.pmisList, s: kare.serials, d: cet && cet.discPcts }));
check('identifier line shows HSN + every PMIS',
  identLineOf(kare) === 'HSN: 90183100 | PMIS: PMIS404986568, PMIS404989612, PMIS404990357',
  identLineOf(kare));

/* 15. save/reopen: identifiers survive JSON round-trip (store blob) */
const reopened = JSON.parse(JSON.stringify({ items }));
const rp = reopened.items.filter(i => /pharmacy/i.test(i.dept));
check('15 source identifiers survive save/reopen (JSON)',
  rp.length === 9 && rp[0].pcode === '100438' && rp[0].hsn === '90183100' &&
  rp[0].pmis === 'PMIS404986568' && rp[2].pmis === 'PMIS404990357' &&
  rp[7].discPct === 5 && rp[0].pg === 1);

/* authoritativeMerged over a bill-shaped object (screen/PDF shared list) */
const bill = { items: pharm, ex: cons, manualMerges: {} };
const auth = authoritativeMerged(bill, true);
check('authoritativeMerged: pharm 6 + cons 1, sums preserved',
  auth.pharm.length === 6 && auth.cons.length === 1 &&
  auth.cons[0].qty === 5 && cents(auth.cons[0].amt) === 6000 &&
  auth.pharm.reduce((n, i) => n + cents(i.amt), 0) === 155245);
const authOff = authoritativeMerged(bill, false);
check('merge off keeps every source row (9 + 2)',
  authOff.pharm.length === 9 && authOff.cons.length === 2);

/* dept summary captured */
check('dept summary from hospital total line', res.sum['IP Pharmacy'] === 1552.45 && res.sum['IP Consumables'] === 60,
  JSON.stringify(res.sum));

/* emit merged presentation (consumed by pharm200_pdf.js / reconcile tool) */
if (process.argv[2]) {
  fs.writeFileSync(process.argv[2], JSON.stringify({
    items, pharmMerged: merged, consMerged: mergePharmList(cons, false, {}), sum: res.sum
  }, null, 1));
}
console.log(fails ? `${fails} PHARM200 CHECK(S) FAILED` : 'ALL PHARM200 CHECKS OK');
process.exit(fails ? 1 : 0);
