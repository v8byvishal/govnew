'use strict';
/* v2.3.0 harness (node, no browser):
 *  - Part 1: OP100R (letter suffix) and IMOP09U100 both import, in TSV,
 *    space-separated, serial-joined ("2.IMOP...") and serial-glued
 *    ("1OP100R...") forms; codes in / absent from the catalogue all
 *    import; a bare serial is never mistaken for a code; the two codes
 *    stay separate rows and their portal total is ₹25,690.00.
 *  - Part 2: ward detection from portal Procedure Cost vs the three
 *    workbook rate arrays (unique General/Semi-Private/Private match,
 *    equal-rate ambiguity, mixed evidence, unknown code, insufficient
 *    evidence, ₹1 rounding tolerance).
 *  - Part 3: manual ward switching reprices portal rows from workbook
 *    rate x ORIGINAL quantity x ORIGINAL adjustment (once, never from
 *    a recalculated amount); unlisted codes keep portal values with
 *    status "Portal Rate — Catalogue Match Unavailable"; originals
 *    preserved (portal + portalOrig), including legacy rows.
 * Run: node tests/portal230_test.js ; exit 0 = all pass.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const R = JSON.parse(html.match(/const R=(\{.*?\});\n/s)[1]);
const CR = {};
const portalBlock = html.slice(html.indexOf('/*PORTALPARSE_START*/'), html.indexOf('/*PORTALPARSE_END*/'));
const api = new Function('R', 'CR',
  portalBlock + '\nreturn {parsePortalPaste, detectCghsWard, applyPortalWardToRows, portalOriginals, portalWardRates};')(R, CR);
const { parsePortalPaste, detectCghsWard, applyPortalWardToRows, portalOriginals } = api;

let fails = 0;
function check(name, cond, extra) {
  if (cond) console.log('PASS ' + name);
  else { fails++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const HDR = 'No.\tPackage Code\tPackage Type\tProcedure Cost\tStratification Cost\tQuantity\tPackage Cost\tAdj Factor\tTotal Amount';
const moneyIN = v => '₹' + v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/* --- Part 1: exact two-row sample, TSV --- */
const tsv = [HDR,
  ['1', 'OP100R', 'Surgical', moneyIN(15300), 'Not Available', 1, moneyIN(15300), '100%', moneyIN(15300)].join('\t'),
  ['2', 'IMOP09U100', 'Surgical', moneyIN(10390), 'Not Available', 1, moneyIN(10390), '100%', moneyIN(10390)].join('\t')].join('\n');
let res = parsePortalPaste(tsv, 'BTEST');
check('TSV exact sample: 2 rows, 0 rejected', res.rows.length === 2 && res.rejected.length === 0, JSON.stringify(res));
check('TSV exact sample: OP100R present, IMOP09U100 present, separate',
  res.rows[0].code === 'OP100R' && res.rows[1].code === 'IMOP09U100', JSON.stringify(res.rows.map(r => r.code)));
check('TSV exact sample: qty/adj/totals preserved, combined 25690.00',
  res.rows.every(r => r.qty === 1 && r.adjPct === 100) &&
  res.rows[0].procCost === 15300 && res.rows[0].total === 15300 &&
  res.rows[1].procCost === 10390 && res.rows[1].total === 10390 &&
  Math.round(res.rows.reduce((s, r) => s + r.total * 100, 0)) / 100 === 25690, JSON.stringify(res.rows));

/* space-separated (browser copy) variant */
const space = '1 OP100R Surgical ₹15,300.00 Not Available 1 ₹15,300.00 100% ₹15,300.00\n' +
  '2 IMOP09U100 Surgical ₹10,390.00 Not Available 1 ₹10,390.00 100% ₹10,390.00';
res = parsePortalPaste(space);
check('space variant: both codes preserved', res.rows.length === 2 && res.rows[0].code === 'OP100R' && res.rows[1].code === 'IMOP09U100' && res.rows[0].serial === 1 && res.rows[1].serial === 2, JSON.stringify(res));

/* serial-joined and serial-glued variants */
const joined = '1OP100R Surgical ₹15,300.00 Not Available 1 ₹15,300.00 100% ₹15,300.00\n' +
  '2.IMOP09U100 Surgical ₹10,390.00 Not Available 1 ₹10,390.00 100% ₹10,390.00\n' +
  '3. OP100R Surgical ₹15,300.00 Not Available 1 ₹15,300.00 100% ₹15,300.00';
res = parsePortalPaste(joined);
check('glued/joined serials: 3 rows, serials 1/2/3, codes intact',
  res.rows.length === 3 && eq(res.rows.map(r => r.code), ['OP100R', 'IMOP09U100', 'OP100R']) && eq(res.rows.map(r => r.serial), [1, 2, 3]), JSON.stringify(res));

/* codes present and absent from the catalogue all import */
const mixed = [
  '1 LB012 Medical ₹270.00 Not Available 1 ₹270.00 100% ₹270.00',
  '2 RI066 Medical ₹2,588.00 Not Available 1 ₹2,588.00 100% ₹2,588.00',
  '3 IMCP01 Surgical ₹23,625.00 Not Available 1 ₹23,625.00 100% ₹23,625.00',
  '4 IMAG01U100 Surgical ₹10,000.00 Not Available 1 ₹10,000.00 100% ₹10,000.00',
  '5 OP100R Surgical ₹15,300.00 Not Available 1 ₹15,300.00 100% ₹15,300.00',
  '6 ZZ999 Surgical ₹100.00 Not Available 2 ₹200.00 50% ₹100.00'].join('\n');
res = parsePortalPaste(mixed);
check('catalogue present/absent codes all import (LB012, RI066, IMCP01, IMAG01U100, OP100R, ZZ999)',
  res.rows.length === 6 && res.rejected.length === 0 &&
  eq(res.rows.map(r => r.code), ['LB012', 'RI066', 'IMCP01', 'IMAG01U100', 'OP100R', 'ZZ999']), JSON.stringify(res));

/* structured TSV: lowercase code cell kept (uppercased), code column authoritative */
res = parsePortalPaste([HDR, '1\top100r\tSurgical\t₹15,300.00\tNot Available\t1\t₹15,300.00\t100%\t₹15,300.00'].join('\n'));
check('TSV lowercase code cell -> OP100R kept', res.rows.length === 1 && res.rows[0].code === 'OP100R', JSON.stringify(res));

/* a bare serial is never a code */
res = parsePortalPaste('1. Surgical ₹15,300.00 Not Available 1 ₹15,300.00 100% ₹15,300.00');
check('bare serial line rejected, not imported as a code', res.rows.length === 0 && res.rejected.length === 1, JSON.stringify(res));

/* --- Part 2: ward detection --- */
const prow = (code, rate) => ({ code, procCost: rate }); // parser-shaped rows
let det = detectCghsWard([prow('WC001', 1500)]);
check('detect General (WC001 ₹1,500)', det.status === 'detected' && det.ward === 0 && det.evidence[0].code === 'WC001', JSON.stringify(det));
det = detectCghsWard([prow('WC001', 3000)]);
check('detect Semi-Private (WC001 ₹3,000)', det.status === 'detected' && det.ward === 1, JSON.stringify(det));
det = detectCghsWard([prow('WC001', 4500)]);
check('detect Private (WC001 ₹4,500)', det.status === 'detected' && det.ward === 2 && det.wardName === 'Private Ward', JSON.stringify(det));
det = detectCghsWard([prow('WC001', 4500), prow('AG001', 50085)]);
check('detect Private from two codes (votes 2)', det.status === 'detected' && det.ward === 2 && det.votes[2] === 2, JSON.stringify(det));
det = detectCghsWard([prow('LB012', 270)]);
check('equal rates all wards (LB012 ₹270) -> ambiguous, insufficient',
  det.status === 'insufficient' && det.ward === null && det.ambiguous.length === 1 && det.votes.every(v => v === 0), JSON.stringify(det));
det = detectCghsWard([prow('WC001', 1500), prow('AG001', 50085)]);
check('mixed evidence (General + Private) -> mixed, no ward chosen',
  det.status === 'mixed' && det.ward === null && det.votes[0] === 1 && det.votes[2] === 1, JSON.stringify(det));
det = detectCghsWard([prow('OP100R', 15300)]);
check('unknown code OP100R -> unmatched, insufficient',
  det.status === 'insufficient' && det.unmatched.length === 1 && det.unmatched[0].code === 'OP100R', JSON.stringify(det));
det = detectCghsWard([prow('OP100R', 15300), prow('IMOP09U100', 10390), prow('LB012', 270)]);
check('exact sample + equal-rate code -> insufficient (retain current)',
  det.status === 'insufficient' && det.ward === null && det.unmatched.length === 2, JSON.stringify(det));
det = detectCghsWard([prow('WC001', 2000)]);
check('portal rate matching no ward (WC001 ₹2,000) -> no vote', det.status === 'insufficient' && det.votes.every(v => v === 0), JSON.stringify(det));
det = detectCghsWard([prow('WC001', 3000.5)]);
check('₹1 rounding tolerance (WC001 ₹3,000.50 -> Semi-Private)', det.status === 'detected' && det.ward === 1, JSON.stringify(det));

/* --- Part 3: manual ward switching --- */
function billRow(code, procCost, qty, adjPct, total) {
  return {
    code, qty, f: adjPct / 100, fix: true, manualRate: procCost,
    portalOrig: { code, rate: procCost, qty, packageCost: procCost * qty, adjPct, total },
    portal: {
      source_serial_number: 1, package_code: code, package_type: 'Surgical',
      procedure_cost: procCost, stratification_cost: 'Not Available', quantity: qty,
      package_cost: procCost * qty, adjustment_factor: adjPct, final_total_amount: total,
      source_row_text: '', catalogue_match_status: 'Matched', source_batch_identifier: 'BTEST'
    }
  };
}
const wc = billRow('WC001', 1500, 2, 50, 1500); // General: 1500x2 @50% = 1500
let rr = applyPortalWardToRows([wc], 2, 'manual');
check('General->Private: rate 4500, package 9000, final 4500 (adj once)',
  rr.matched === 1 && wc.wardCalc.rate === 4500 && wc.wardCalc.packageCost === 9000 && wc.wardCalc.finalAmount === 4500, JSON.stringify(wc.wardCalc));
check('manual override recorded, originals preserved',
  wc.wardCalc.manualOverride === true && wc.wardCalc.ward === 2 && wc.wardCalc.origRate === 1500 && wc.wardCalc.origQty === 2 &&
  wc.portal.procedure_cost === 1500 && wc.portal.final_total_amount === 1500 && wc.portalOrig.rate === 1500, JSON.stringify(wc));
rr = applyPortalWardToRows([wc], 1, 'manual');
check('Private->Semi-Private from ORIGINALS: 3000/6000/3000 (no compounding)',
  wc.wardCalc.rate === 3000 && wc.wardCalc.packageCost === 6000 && wc.wardCalc.finalAmount === 3000, JSON.stringify(wc.wardCalc));
rr = applyPortalWardToRows([wc], 0, 'manual');
check('Semi->General restores portal amounts exactly (1500/3000/1500)',
  wc.wardCalc.rate === 1500 && wc.wardCalc.packageCost === 3000 && wc.wardCalc.finalAmount === 1500, JSON.stringify(wc.wardCalc));

const op = billRow('OP100R', 15300, 1, 100, 15300);
const im = billRow('IMOP09U100', 10390, 1, 100, 10390);
rr = applyPortalWardToRows([op, im, wc], 2, 'manual');
check('unlisted codes keep portal rate/final + exact status, matched row still repriced',
  op.wardCalc.matched === false && op.wardCalc.status === 'Portal Rate — Catalogue Match Unavailable' &&
  op.wardCalc.rate === 15300 && op.wardCalc.finalAmount === 15300 &&
  im.wardCalc.matched === false && im.wardCalc.finalAmount === 10390 &&
  wc.wardCalc.finalAmount === 4500 && rr.matched === 1 && rr.unmatched === 2, JSON.stringify({ op: op.wardCalc, im: im.wardCalc, wc: wc.wardCalc }));

const adjRow = billRow('WC001', 1500, 4, 25, 1500);
applyPortalWardToRows([adjRow], 2, 'manual');
check('adjustment applied exactly once (4500x4 @25% = 4500, not double-discounted)',
  adjRow.wardCalc.packageCost === 18000 && adjRow.wardCalc.finalAmount === 4500, JSON.stringify(adjRow.wardCalc));

const dec = billRow('AG001', 45315, 0.5, 100, 22657.5);
applyPortalWardToRows([dec], 1, 'manual');
check('decimal quantity: Semi 47700 x 0.5 = 23850',
  dec.wardCalc.rate === 47700 && dec.wardCalc.packageCost === 23850 && dec.wardCalc.finalAmount === 23850, JSON.stringify(dec.wardCalc));

/* legacy pre-2.3 row (no portalOrig, mutated final) still reprices from originals */
const legacy = {
  code: 'WC001', qty: 2, f: 0.5, fix: true, manualRate: 1500,
  portal: { package_code: 'WC001', procedure_cost: 1500, quantity: 2, package_cost: 3000, adjustment_factor: 50, final_total_amount: 9999 }
};
applyPortalWardToRows([legacy], 2, 'manual');
const lo = portalOriginals(legacy);
check('legacy row: originals derived from portal record, Private final 4500',
  lo.qty === 2 && lo.adjPct === 50 && lo.rate === 1500 && legacy.wardCalc.finalAmount === 4500, JSON.stringify({ lo, wc: legacy.wardCalc }));

console.log(fails ? ('\nFAILED: ' + fails) : '\nALL PORTAL230 CHECKS OK');
process.exit(fails ? 1 : 0);
