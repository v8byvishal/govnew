'use strict';
/* v1.7.0 audit regression harness (node, no browser):
 *  - CGHS portal parser: full TSV / space-separated / MIXED clipboard
 *    formats (serial<TAB>combined-row was the 1.6.0 defect) rendered
 *    from the 65-row and 24-row portal fixtures, plus serial-joined,
 *    4-letter catalogue code and catalogue-absent rows.
 *  - extractPackageCodes: combined strings, descriptive suffix,
 *    4-letter catalogue codes, PDF split codes; no fabricated codes.
 *  - ccConcept: CC002 Full=24h / Half=12h / explicit hours; CC003 once.
 * Run: node tests/parser170_test.js ; exit 0 = all pass.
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
const catCodes = Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, 'resources/rates.json'), 'utf8')).codes);
const CR = {};
for (const c of catCodes) CR[c] = {};
const codeBlock = grab('/*CODEEXTRACT_START*/', '/*CODEEXTRACT_END*/');
const portalBlock = grab('/*PORTALPARSE_START*/', '/*PORTALPARSE_END*/');
const api = new Function('R', 'CR',
  codeBlock + '\n' + portalBlock +
  '\nreturn {extractPackageCodes, ccConcept, parsePortalPaste};')(R, CR);
const { extractPackageCodes, ccConcept, parsePortalPaste } = api;

let fails = 0;
function check(name, cond, extra) {
  if (cond) console.log('PASS ' + name);
  else { fails++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); }
}
const money = n => '₹ ' + Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const HDR = 'No.\tPackage Code\tPackage Type\tProcedure Cost\tStratification Cost\tQuantity\tPackage Cost\tAdj Factor\tTotal Amount';

function renderVariant(fx, variant) {
  const lines = variant === 'tsv' ? [HDR] : [];
  fx.data.rows.forEach(r => {
    const p = r.portal;
    const strat = p.stratification_cost === 'Not Available' ? 'Not Available' : money(p.stratification_cost);
    const cells = [String(p.source_serial_number), p.package_code, p.package_type,
      money(p.procedure_cost), strat, String(p.quantity), money(p.package_cost),
      String(p.adjustment_factor) + '%', money(p.final_total_amount)];
    if (variant === 'tsv') lines.push(cells.join('\t'));
    else if (variant === 'space') lines.push(p.source_row_text);
    else if (variant === 'mixed') lines.push(cells[0] + '\t' + cells.slice(1).join(' ')); // serial TAB combined row
    else if (variant === 'joined') lines.push(p.source_row_text.replace(/^(\d+)\.\s+/, '$1.'));
    else if (variant === 'mixedtabs') lines.push(cells.join('\t')); // tabs everywhere, no header
    else throw new Error('unknown variant ' + variant);
  });
  return lines.join('\n');
}

function portalOf(row) {
  // Rows returned by the parser carry the portal fields either directly
  // or nested; normalise for comparison.
  const p = row.portal || row;
  return {
    serial: +(p.source_serial_number ?? p.serial),
    code: p.package_code || p.code,
    qty: +(p.quantity ?? row.qty),
    adj: +(p.adjustment_factor ?? p.adjPct ?? Math.round((row.f ?? 1) * 100)),
    total: +(p.final_total_amount ?? p.total),
  };
}

for (const [fxName, fxFile] of [['portal65', 'synthetic_cghs_portal65.json'], ['portal24', 'synthetic_cghs_portal24.json']]) {
  const fx = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures', fxFile), 'utf8'));
  const want = fx.data.rows.map(r => portalOf(r));
  const wantTotal = Math.round(want.reduce((a, r) => a + r.total, 0) * 100) / 100;
  for (const variant of ['tsv', 'space', 'mixed', 'joined', 'mixedtabs']) {
    const text = renderVariant(fx, variant);
    const res = parsePortalPaste(text);
    const got = (res.rows || []).map(portalOf);
    const gotTotal = Math.round(got.reduce((a, r) => a + r.total, 0) * 100) / 100;
    const sameCodes = JSON.stringify(got.map(r => r.code)) === JSON.stringify(want.map(r => r.code));
    const sameSerials = JSON.stringify(got.map(r => r.serial)) === JSON.stringify(want.map(r => r.serial));
    check(`${fxName}/${variant}: all ${want.length} rows imported, 0 rejected`,
      got.length === want.length && (res.rejected || []).length === 0,
      `got=${got.length} rejected=${(res.rejected || []).length} firstRej=${JSON.stringify((res.rejected || [])[0] || '')}`);
    check(`${fxName}/${variant}: codes+serials preserved in order`, sameCodes && sameSerials);
    check(`${fxName}/${variant}: final total ${wantTotal} exact`, Math.abs(gotTotal - wantTotal) < 0.005, `got=${gotTotal}`);
  }
}

/* Extra rows: 4-letter catalogue code + catalogue-absent code import. */
const extra = [
  '900. IMAG01U100 Medical ₹ 10,000.00 Not Available 1 ₹ 10,000.00 100% ₹ 10,000.00',
  '901\tZZ999 Surgical ₹ 1,234.56 Not Available 2 ₹ 2,469.12 50% ₹ 1,234.56',
  '902.NS039 Surgical ₹ 36,765.00 Not Available 0.5 ₹ 18,382.50 25% ₹ 4,595.63',
].join('\n');
const er = parsePortalPaste(extra);
const eg = (er.rows || []).map(portalOf);
check('extra/space+mixed: 3 rows imported (4-letter, absent, decimal qty)',
  eg.length === 3 && (er.rejected || []).length === 0, JSON.stringify(eg));
check('extra: catalogue-absent ZZ999 preserved verbatim (qty 2, adj 50, total 1234.56)',
  !!eg[1] && eg[1].code === 'ZZ999' && eg[1].qty === 2 && eg[1].adj === 50 && Math.abs(eg[1].total - 1234.56) < 0.005,
  JSON.stringify(eg[1]));
check('extra: 4-letter IMAG01U100 imported', !!eg[0] && eg[0].code === 'IMAG01U100', JSON.stringify(eg[0]));
check('extra: serial joined to code (902.NS039) imported', !!eg[2] && eg[2].code === 'NS039' && eg[2].qty === 0.5, JSON.stringify(eg[2]));

/* extractPackageCodes mandated examples. */
const codesOf = t => extractPackageCodes(t).map(x => x.code);
check('extract combined LB', JSON.stringify(codesOf('CGHS-LB068+LB075+LB126-2025')) === JSON.stringify(['LB068', 'LB075', 'LB126']),
  JSON.stringify(codesOf('CGHS-LB068+LB075+LB126-2025')));
check('extract combined RI', JSON.stringify(codesOf('CGHS-RI066+RI070-2025')) === JSON.stringify(['RI066', 'RI070']));
const ns = extractPackageCodes('STEREOTAXIC PROCEDURES - BIOPSY/ASPIRATION OF CYST - NS039 (CGHS - PACKAGE)');
check('extract descriptive NS039', ns.length === 1 && ns[0].code === 'NS039' && /STEREOTAXIC/.test(ns[0].desc), JSON.stringify(ns));
check('extract 4-letter IMAG01U100', codesOf('HIGH END IMAGING - IMAG01U100 (CGHS - PACKAGE)').includes('IMAG01U100'),
  JSON.stringify(codesOf('HIGH END IMAGING - IMAG01U100 (CGHS - PACKAGE)')));
check('extract split code LB 068', codesOf('BIOPSY OF CYST - LB 068 (CGHS - PACKAGE)').includes('LB068'),
  JSON.stringify(codesOf('BIOPSY OF CYST - LB 068 (CGHS - PACKAGE)')));
check('extract code at start NS039 - desc', codesOf('NS039 - STEREOTAXIC PROCEDURES').includes('NS039'));
check('extract no fabrication from reference/HSN', codesOf('REF NO 999311 HSN 1234 MISC').length === 0,
  JSON.stringify(codesOf('REF NO 999311 HSN 1234 MISC')));

/* ccConcept mandated semantics. */
check('CC002 full day = 24h', ccConcept('OXYGEN - FULL DAY').qty === 24);
check('CC002 half day = 12h', ccConcept('PIPED OXYGEN HALF DAY').qty === 12);
check('CC002 explicit hours as-is', ccConcept('OXYGEN 36 HOURS').qty === 36);
check('CC003 ventilator full day = 1', ccConcept('VENTILATOR FULL DAY').code === 'CC003' && ccConcept('VENTILATOR FULL DAY').qty === 1);
check('CC003 ventilator half day = 1', ccConcept('VENTILATOR HALF DAY').qty === 1);

console.log(fails === 0 ? 'ALL PARSER/EXTRACT CHECKS OK' : ('FAILURES=' + fails));
process.exit(fails ? 1 : 0);
