/* Headless PDF-generation regression harness (Node, offline).
 * Usage: node tests/pdf_test.js [outputDir]
 * Loads the bundled jsPDF + AutoTable in a browser-like VM context,
 * generates PDFs for every fixture x breakup position, and asserts the
 * filename rules. Text-level assertions live in tests/test_pdf_output.py.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const outDir = process.argv[2] || path.join(__dirname, 'output');
fs.mkdirSync(outDir, { recursive: true });

// --- browser-like context with jsPDF + AutoTable -------------------------
const sandbox = {
  console, setTimeout, clearTimeout, atob, btoa,
  navigator: { userAgent: 'Node.js', appVersion: '5.0', platform: 'node' },
  location: { origin: 'http://localhost', href: 'http://localhost/' },
  document: { title: '', documentElement: { style: {} }, createElement: () => ({ style: {}, setAttribute() {} }) },
};
sandbox.globalThis = sandbox;
sandbox.window = sandbox;
vm.createContext(sandbox);
for (const f of ['resources/pdfgen/jspdf.umd.min.js', 'resources/pdfgen/jspdf.plugin.autotable.min.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), sandbox, { filename: f });
}
const jsPDF = sandbox.jspdf.jsPDF;
{
  const probe = new jsPDF({ unit: 'mm', format: 'a4' });
  if (typeof probe.autoTable !== 'function') throw new Error('AutoTable plugin did not attach');
}

// --- billpdf module -------------------------------------------------------
const GovClaimPdf = require(path.join(ROOT, 'billpdf.js'));

// --- dependencies extracted from the real index.html ----------------------
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const R = JSON.parse(html.match(/const R=(\{.*?\});\n/s)[1]);
const wordsSrc = html.slice(html.indexOf('function words'), html.indexOf('function paper'));
const words = new Function(wordsSrc + '; return words;')();
const isPh = (i) => /pharmacy/i.test(i.dept);
const isCn = (i) => /consumable/i.test(i.dept);
const isAn = (i) => isPh(i) || isCn(i) || /cath|\bOT\b/i.test(i.dept) && !i.code;
const isProc = (c) => R[c] && !/^(LB|RI|CN|WC|PT|CI)|^CC00[1-4]$|^CC012$/.test(c);
// guard: harness helpers must match index.html (checked again in Python)
if (!html.includes("/pharmacy/i.test(i.dept)") || !html.includes("/consumable/i.test(i.dept)")) {
  throw new Error('harness helpers diverged from index.html');
}

const fonts = {
  regular: fs.readFileSync(path.join(ROOT, 'resources/fonts/DejaVuSans.ttf')).toString('base64'),
  bold: fs.readFileSync(path.join(ROOT, 'resources/fonts/DejaVuSans-Bold.ttf')).toString('base64'),
};

function generate(fixture, breakupPos, mergeOverride, manualMerges) {
  const doc = GovClaimPdf.createPdf({
    scheme: fixture.scheme,
    ward: fixture.ward,
    merge: mergeOverride !== undefined ? mergeOverride : fixture.merge,
    manualMerges,
    breakupPos,
    settings: Object.assign({}, fixture.settings, { breakupPos }),
    data: JSON.parse(JSON.stringify(fixture.data)),
    R, wordsFn: words, isPh, isCn, isAn, isProc, fonts, jsPDF,
  });
  return Buffer.from(doc.output('arraybuffer'));
}

// --- filename rules --------------------------------------------------------
const fixedToday = new Date(2026, 11, 25);
const cases = [
  [{ ip: 'BPLIP44061', name: 'Mr. Santosh Kumar Sharma', bill: '33538', date: '05/12/2026' },
   'BPLIP44061_MR._SANTOSH_KUMAR_SHARMA_33538_05-12-2026.pdf'],
  [{ ip: ' X<1> ', name: '  A/B  C:D ', bill: ' B-2 ', date: '2026-01-02' }, null], // checked below
  [{}, null],
];
const refName = GovClaimPdf.suggestFilename(cases[0][0], fixedToday);
if (refName !== cases[0][1]) throw new Error('filename reference mismatch: ' + refName);
const messy = GovClaimPdf.suggestFilename(cases[1][0], fixedToday);
if (/[<>:\"\/\\|?*]/.test(messy) || messy.includes('undefined') || messy.split('_').some(s => s === '')) {
  throw new Error('filename sanitisation failed: ' + messy);
}
if (!messy.endsWith('_02-01-2026.pdf')) throw new Error('ISO date reformat failed: ' + messy);
const empty = GovClaimPdf.suggestFilename({}, fixedToday);
if (empty.includes('undefined') || empty.split('_').some(s => !s.replace('.pdf', ''))) {
  throw new Error('empty filename components: ' + empty);
}
if (!empty.endsWith('_25-12-2026.pdf')) throw new Error('fallback date failed: ' + empty);
console.log('filename cases OK:', refName, '|', messy, '|', empty);

// --- generate fixture PDFs --------------------------------------------------
const fixtures = ['reference_bill', 'synthetic_small', 'synthetic_railway', 'synthetic_merge'];
for (const name of fixtures) {
  const fx = JSON.parse(fs.readFileSync(path.join(ROOT, `tests/fixtures/${name}.json`), 'utf8'));
  for (const pos of ['page', 'after', 'inline']) {
    const buf = generate(fx, pos);
    const file = path.join(outDir, `${name}_${pos}.pdf`);
    fs.writeFileSync(file, buf);
    console.log(file, buf.length, 'bytes');
  }
}
// merge-off variant keeps raw rows (60) for the reference fixture
const refFx = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/reference_bill.json'), 'utf8'));
fs.writeFileSync(path.join(outDir, 'reference_bill_page_nomerge.pdf'), generate(refFx, 'page', false));
console.log('reference_bill_page_nomerge.pdf written');
const mergeFx = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/synthetic_merge.json'), 'utf8'));
fs.writeFileSync(path.join(outDir, 'synthetic_merge_page_nomerge.pdf'), generate(mergeFx, 'page', false));
console.log('synthetic_merge_page_nomerge.pdf written');
// user-approved manual merge of MEDICINE A only (different rates)
fs.writeFileSync(path.join(outDir, 'synthetic_merge_manual.pdf'), generate(mergeFx, 'page', undefined, { MEDICINEA: true }));
console.log('synthetic_merge_manual.pdf written');
// browser-path test: jsPDF resolved from the global (window.jspdf in the
// packaged app) with NO input.jsPDF — this is the path that threw
// "root is not defined" in the browser before the globalThis fix.
{
  globalThis.jspdf = { jsPDF };
  const fx2 = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/synthetic_merge.json'), 'utf8'));
  const doc2 = GovClaimPdf.createPdf({
    scheme: fx2.scheme, ward: fx2.ward, merge: true, breakupPos: 'page',
    settings: fx2.settings, data: JSON.parse(JSON.stringify(fx2.data)),
    R, wordsFn: words, isPh, isCn, isAn, isProc, fonts,
  });
  const buf2 = Buffer.from(doc2.output('arraybuffer'));
  if (!buf2.toString('latin1', 0, 5).startsWith('%PDF')) throw new Error('browser-path output is not a PDF');
  fs.writeFileSync(path.join(outDir, 'synthetic_merge_browserpath.pdf'), buf2);
  console.log('browser-path PDF generation OK (%PDF header, no root reference)');
}
// golden-layout visual fixture: reference patient block + long main bill
{
  const codes = Object.keys(R).slice(0, 130);
  const rows = codes.map((c, i) => ({ code: c, qty: (i % 5) + 1, f: 1 }));
  const items = [];
  for (let i = 0; i < 40; i++) items.push({ dept: 'IP Pharmacy', name: 'PHARMACY ITEM ' + String(i + 1).padStart(2, '0'), rate: 100 + i * 10, qty: 2, amt: (100 + i * 10) * 2, code: '' });
  items.push({ dept: 'IP Pharmacy', name: 'MALIDENS I.V. 100ML', rate: 780.80, qty: 9, amt: 7027.20, code: '' });
  items.push({ dept: 'IP Pharmacy', name: 'MALIDENS I.V. 100ML', rate: 819.84, qty: 6, amt: 4919.04, code: '' });
  for (let i = 0; i < 8; i++) items.push({ dept: 'Ward Consumables', name: 'CONSUMABLE ITEM ' + String(i + 1).padStart(2, '0'), rate: 50 + i * 5, qty: 3, amt: (50 + i * 5) * 3, code: '' });
  const fx = { scheme: 'CGHS', ward: 0, merge: true, settings: {}, data: {
    p: { bill: 'BPL-ICR-33538', ip: 'BPLIP44061', name: 'MR. SANTOSH KUMAR SHARMA', date: '05/12/2026', age: '75Y/ 5M', doa: '18/10/2026 06:01 PM', dod: '05/12/2026 12:56 PM' },
    rows, items, ex: [], pp: [], off: {}, hr: {}, auto: true, sum: {}, lines: [], manualMerges: {}, docId: '' } };
  fs.writeFileSync(path.join(outDir, 'layout_visual.pdf'), generate(fx, 'page'));
  console.log('layout_visual.pdf written');
}

// --- layoutFor: shared geometry (PDF engine + live preview, 1.1.0) ---
{
  const lf = GovClaimPdf.layoutFor;
  const approx = (a, b) => Math.abs(a - b) < 0.01;
  const g = lf({}, 210, 297);
  if (!(approx(g.L, 12) && approx(g.Rr, 199) && approx(g.TOP, 44.2) && approx(g.BOTLIM, 228)))
    throw new Error('layoutFor golden defaults drifted: ' + JSON.stringify(g));
  const m = lf({ left: 20, right: 15, top: 25, bottom: 30 }, 210, 297);
  if (!(approx(m.L, 20) && approx(m.Rr, 195) && approx(m.TOP, 25) && approx(m.BOTLIM, 267)))
    throw new Error('layoutFor custom margins wrong: ' + JSON.stringify(m));
  if (Math.abs(m.cols.reduce((a, b) => a + b, 0) - m.contentW) > 0.01)
    throw new Error('layoutFor cols do not sum to content width');
  console.log('layoutFor checks OK (golden defaults + custom margins)');
  const fxm = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/synthetic_merge.json'), 'utf8'));
  fxm.settings = Object.assign({}, fxm.settings, { left: 25, right: 25, top: 20, bottom: 40 });
  fs.writeFileSync(path.join(outDir, 'synthetic_margins.pdf'), generate(fxm, 'page'));
  console.log('synthetic_margins.pdf written');
}

// --- code extraction + CC002/CC003 recognition (1.2.0, from index.html) ---
{
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const seg = html.split('/*CODEEXTRACT_START*/')[1].split('/*CODEEXTRACT_END*/')[0];
  eval(seg);
  const cases = [
    ['CGHS-LB068+LB075+LB126-2025', ['LB068', 'LB075', 'LB126']],
    ['CGHS-RI066+RI070-2025', ['RI066', 'RI070']],
    ['CGHS-LB269+LB270-2025', ['LB269', 'LB270']],
    ['STEREOTAXIC PROCEDURES- BIOPSY/ASPIRATION OF CYST - NS039 (CGHS - PACKAGE)', ['NS039']],
    ['NS039 - STEREOTAXIC PROCEDURES', ['NS039']],
    ['Some service without a code 12345', []],
    ['XYZ9999 nonsense', []],
    ['lb068 lower case', ['LB068']],
  ];
  for (const [inp, want] of cases) {
    const got = extractPackageCodes(inp).map(x => x.code);
    if (JSON.stringify(got) !== JSON.stringify(want))
      throw new Error('extractPackageCodes(' + inp + ') = ' + got + ', want ' + want);
  }
  const d0 = extractPackageCodes('STEREOTAXIC PROCEDURES- BIOPSY/ASPIRATION OF CYST - NS039 (CGHS - PACKAGE)')[0];
  if (!/BIOPSY\/ASPIRATION OF CYST/.test(d0.desc)) throw new Error('NS039 description not preserved: ' + d0.desc);
  const cc = (txt) => ccConcept(txt);
  if (cc('Oxygen Full Day').qty !== 24 || cc('Oxygen Full Day').code !== 'CC002') throw new Error('CC002 full day must be 24h');
  if (cc('Oxygen Half Day').qty !== 12) throw new Error('CC002 half day must be 12h');
  if (cc('Oxygen Full Day + Half Day').qty !== 24) throw new Error('CC002 combined must use explicit rule, not sum misread');
  if (cc('Compressed Air / Piped Oxygen per hour 18 hours').qty !== 18) throw new Error('CC002 explicit hours must not be multiplied');
  if (cc('Ventilator Charges - Full Day').qty !== 1 || cc('Ventilator Charges - Half Day').qty !== 1 || cc('Ventilator Per Day').qty !== 1)
    throw new Error('CC003 must always be quantity 1');
  if (cc('Ventilator Charges - Half Day').code !== 'CC003') throw new Error('CC003 concept misread');
  if (cc('Room Rent') !== null) throw new Error('ccConcept false positive');
  console.log('code extraction + CC002/CC003 checks OK');
}

// --- Railway pharmacy 10% discount (1.2.0): Railway net, CGHS untouched ---
{
  const rp = GovClaimPdf._railwayPharmCents;
  const r = rp([{ amt: 5000 }, { amt: 5000 }]);
  if (r.grossC !== 1000000 || r.discC !== 100000 || r.netC !== 900000) throw new Error('railwayPharmCents 10000 case: ' + JSON.stringify(r));
  const rfx = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/synthetic_railway_pharm.json'), 'utf8'));
  fs.writeFileSync(path.join(outDir, 'railway_pharm_page.pdf'), generate(rfx, 'page'));
  // simulate save -> reopen: JSON round-trip of the bill data must give identical amounts (no double discount)
  const reopened = JSON.parse(JSON.stringify(rfx));
  fs.writeFileSync(path.join(outDir, 'railway_pharm_reopened.pdf'), generate(reopened, 'page'));
  const cfx = JSON.parse(JSON.stringify(rfx)); cfx.scheme = 'CGHS';
  fs.writeFileSync(path.join(outDir, 'cghs_pharm_page.pdf'), generate(cfx, 'page'));
  console.log('railway discount PDFs written');
  // 1.2.1 combined fixture (screenshot reconstruction amounts)
  const combFx = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/synthetic_railway_combined.json'), 'utf8'));
  fs.writeFileSync(path.join(outDir, 'railway_combined_page.pdf'), generate(combFx, 'page'));
  const combCg = JSON.parse(JSON.stringify(combFx)); combCg.scheme = 'CGHS';
  fs.writeFileSync(path.join(outDir, 'cghs_combined_page.pdf'), generate(combCg, 'page'));
  const rc = GovClaimPdf._railwayPharmCents([{ amt: 1113588.04 }, { amt: 1000000 }, { amt: 104734.35 }]);
  if (rc.grossC !== 221832239 || rc.discC !== 22183224 || rc.netC !== 199649015)
    throw new Error('combined screenshot amounts wrong: ' + JSON.stringify(rc));
  console.log('railway combined PDFs written (screenshot reconstruction verified)');
  // 1.2.2: 19-page reference reconstruction — Other Items join the main
  // bill (blank Package Code), single continuous PHARMACY BREAKUP, and
  // adjustable per-category discount percentages saved with the bill.
  const fx19 = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/synthetic_railway_19.json'), 'utf8'));
  fs.writeFileSync(path.join(outDir, 'railway_19_page.pdf'), generate(fx19, 'page'));
  const fx19cg = JSON.parse(JSON.stringify(fx19)); fx19cg.scheme = 'CGHS';
  fs.writeFileSync(path.join(outDir, 'cghs_19_page.pdf'), generate(fx19cg, 'page'));
  const asym = JSON.parse(JSON.stringify(rfx));
  asym.data.pharmDisc = 10; asym.data.consDisc = 5;
  fs.writeFileSync(path.join(outDir, 'railway_disc_asym.pdf'), generate(asym, 'page'));
  // 1.6.0 optional Railway procedure 100/50/25 rule: before/after samples.
  // Candidates (Semi-Private workbook rates): AG001 47700x1 -> 100%,
  // NS039 38700x1 -> 50%, CC011 4500 x agg qty2 -> 25% on both rows.
  // EP092 already 50% (preserved); CC001/LB068 not in workbook; CC002 excluded.
  const procBase = { scheme: 'Railway', ward: 1, merge: false,
    settings: { paper: 'A4', orient: 'portrait', top: 44.2, right: 11, bottom: 69, left: 12, font: 11 },
    data: { p: { bill: '33543', billRef: '33543', ip: 'BPLIP44065', name: 'Procedure Rule Test', date: '06/12/2026', age: '55Y/ 0M', doa: '01/12/2026 09:00 AM', dod: '06/12/2026 10:00 AM' },
      items: [], ex: [], pp: 0, off: {}, hr: {}, auto: false, sum: {}, lines: [], manualMerges: {}, docId: 'proc-rule-test', pharmDisc: 10, consDisc: 10,
      rows: [
        { code: 'AG001', qty: 1, f: 1, fix: false, manualRate: 47700 },
        { code: 'NS039', qty: 1, f: 1, fix: false, manualRate: 38700 },
        { code: 'CC011', qty: 1, f: 1, fix: false, manualRate: 4500 },
        { code: 'CC011', qty: 1, f: 1, fix: false, manualRate: 4500 },
        { code: 'EP092', qty: 1, f: 0.5, fix: true, manualRate: 12060 },
        { code: 'CC001', qty: 7, f: 1, fix: false, manualRate: 5400 },
        { code: 'LB068', qty: 2, f: 1, fix: false, manualRate: 225 },
        { code: 'CC002', qty: 12, f: 1, fix: false, manualRate: 600 },
      ] } };
  fs.writeFileSync(path.join(outDir, 'railway_proc_before.pdf'), generate(JSON.parse(JSON.stringify(procBase)), 'page'));
  const procAfter = JSON.parse(JSON.stringify(procBase));
  procAfter.data.rows.forEach(r => { if (r.code === 'AG001') { r.f = 1; r.fix = true; } else if (r.code === 'NS039') { r.f = .5; r.fix = true; } else if (r.code === 'CC011') { r.f = .25; r.fix = true; } });
  fs.writeFileSync(path.join(outDir, 'railway_proc_after.pdf'), generate(procAfter, 'page'));
  console.log('railway procedure-rule before/after sample bills written');
  const rcAsym = GovClaimPdf._railwayCombinedCents(211358804, 10473435, 10, 5);
  if (rcAsym.netC !== 200172687 || rcAsym.consDiscC !== 523672)
    throw new Error('asymmetric discount cents wrong: ' + JSON.stringify(rcAsym));
  if (GovClaimPdf._railwayDiscDesc(rcAsym) !== 'Pharmacy Discount 10% | Consumables Discount 5%')
    throw new Error('asymmetric discount description wrong');
  if (GovClaimPdf._railwayDiscDesc(GovClaimPdf._railwayCombinedCents(1, 1, 10, 10)) !== 'Discount 10% Applied')
    throw new Error('equal discount description wrong');
  console.log('railway 1.2.2 PDFs written (19-page reconstruction + asymmetric discounts verified)');
  // 1.3.0 CGHS portal paste: parser fidelity (verbatim sample rows,
  // space-separated variant, second batch, 65-row stress, rejection).
  const portalSrc = html.slice(html.indexOf('/*PORTALPARSE_START*/'), html.indexOf('/*PORTALPARSE_END*/'));
  const PP = new Function(portalSrc + '; return { parsePortalPaste, parsePortalMoney, parsePortalAdj, parsePortalQty, fmtAdjPct, portalTotalOf, portalAdjOf, sortCghsPortalRows };')();
  const HDR = 'No.\tPackage Code\tPackage Type\tProcedure Cost\tStratification Cost\tQuantity\tPackage Cost\tAdj Factor\tTotal Amount';
  const sample = [HDR,
    '1\tCC001\tMedical\t\u20b95,400.00\tNot Available\t7\t\u20b937,800.00\t100%\t\u20b937,800.00',
    '2\tCC001\tMedical\t\u20b95,400.00\tNot Available\t7\t\u20b937,800.00\t100%\t\u20b937,800.00',
    '3\tCC011\tSurgical\t\u20b94,500.00\tNot Available\t1\t\u20b94,500.00\t50%\t\u20b92,250.00',
    '4\tCC011\tSurgical\t\u20b94,500.00\tNot Available\t1\t\u20b94,500.00\t25%\t\u20b91,125.00',
    '5\tGP009\tSurgical\t\u20b9630.00\tNot Available\t1\t\u20b9630.00\t25%\t\u20b9157.50',
    'garbage line here'].join('\n');
  const pr = PP.parsePortalPaste(sample);
  if (pr.rows.length !== 5 || pr.rejected.length !== 1) throw new Error('portal sample parse counts wrong: ' + JSON.stringify(pr));
  const expectRow = (r, code, qty, adj, total) => { if (r.code !== code || r.qty !== qty || r.adjPct !== adj || r.total !== total || r.issues.length) throw new Error('portal row mismatch: ' + JSON.stringify(r)); };
  expectRow(pr.rows[0], 'CC001', 7, 100, 37800); expectRow(pr.rows[1], 'CC001', 7, 100, 37800);
  expectRow(pr.rows[2], 'CC011', 1, 50, 2250); expectRow(pr.rows[3], 'CC011', 1, 25, 1125);
  expectRow(pr.rows[4], 'GP009', 1, 25, 157.5);
  if (pr.rows[0].procCost !== 5400 || pr.rows[0].packageCost !== 37800 || pr.rows[0].stratCost !== 'Not Available' || pr.rows[0].pkgType !== 'Medical') throw new Error('portal row fields wrong: ' + JSON.stringify(pr.rows[0]));
  const sp = PP.parsePortalPaste('1 CC001 Medical \u20b95,400.00 Not Available 7 \u20b937,800.00 100% \u20b937,800.00\n2  CC011   Surgical   \u20b94,500.00   Not Available   1   \u20b94,500.00   50%   \u20b92,250.00');
  if (sp.rows.length !== 2 || sp.rows[0].total !== 37800 || sp.rows[1].adjPct !== 50) throw new Error('portal space-variant parse wrong: ' + JSON.stringify(sp));
  const b2 = PP.parsePortalPaste([HDR,
    '1\tLB068\tSurgical\t\u20b910,000.00\tNot Available\t2\t\u20b920,000.00\t75%\t\u20b915,000.00',
    '2\tRI066\tMedical\t\u20b92,500.50\tNot Available\t0.5\t\u20b91,250.25\t100%\t\u20b91,250.25'].join('\n'));
  if (b2.rows.length !== 2 || b2.rows[0].adjPct !== 75 || b2.rows[0].total !== 15000 || b2.rows[1].qty !== 0.5 || b2.rows[1].total !== 1250.25) throw new Error('portal second batch wrong: ' + JSON.stringify(b2));
  const pat = [['CC001', 'Medical', 5400, 7, 100], ['CC011', 'Surgical', 4500, 1, 50], ['CC011', 'Surgical', 4500, 1, 25], ['GP009', 'Surgical', 630, 1, 25]];
  const moneyIN = v => '\u20b9' + v.toLocaleString('en-IN', { minimumFractionDigits: 2 });
  const lines65 = [HDR];
  for (let i65 = 0; i65 < 65; i65++) { const [c65, t65, pc65, q65, a65] = pat[i65 % 4]; lines65.push([i65 + 1, c65, t65, moneyIN(pc65), 'Not Available', q65, moneyIN(pc65 * q65), a65 + '%', moneyIN(pc65 * q65 * a65 / 100)].join('\t')); }
  const r65 = PP.parsePortalPaste(lines65.join('\n'));
  if (r65.rows.length !== 65 || r65.rejected.length !== 0) throw new Error('portal 65-row stress counts wrong');
  if (r65.rows.filter(r => r.code === 'CC001').length !== 17) throw new Error('portal 65-row CC001 repeats merged or lost');
  if (r65.rows.reduce((s, r) => s + r.issues.length, 0) !== 0) throw new Error('portal 65-row unexpected review issues');
  if (PP.parsePortalMoney('\u20b91,23,456.50') !== 123456.5 || PP.parsePortalMoney('Not Available') !== null || PP.parsePortalAdj('0.5') !== 50 || PP.parsePortalAdj('75') !== 75) throw new Error('portal scalar helpers wrong');
  const portalFx = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/synthetic_cghs_portal.json'), 'utf8'));
  fs.writeFileSync(path.join(outDir, 'cghs_portal_page.pdf'), generate(portalFx, 'page'));
  console.log('cghs portal PDFs + parser checks written (sample/second-batch/65-row verified)');
  // 1.4.0 adversarial cases from the actual failed paste: serial with a
  // dot, spaced rupee symbol, 4-letter codes, Indian lakh formatting.
  const adv = PP.parsePortalPaste([
    '1. WC001 Medical \u20b9 1,500.00 Not Available 7 \u20b9 10,500.00 100% \u20b9 10,500.00',
    '6. CC011 Surgical \u20b9 4,500.00 Not Available 1 \u20b9 4,500.00 50% \u20b9 2,250.00',
    '7. CC011 Surgical \u20b9 4,500.00 Not Available 1 \u20b9 4,500.00 25% \u20b9 1,125.00',
    '8. DRGU100 Pharmacy \u20b9 12,000.00 Not Available 1 \u20b9 12,000.00 100% \u20b9 12,000.00',
    '9. CNSU100 Consumables \u20b9 2,500.00 Not Available 2 \u20b9 5,000.00 100% \u20b9 5,000.00',
    '10. RP001 Surgical \u20b9 5,96,177.65 Not Available 1 \u20b9 5,96,177.65 100% \u20b9 5,96,177.65',
    '11. LB042 Medical \u20b9 800.00 Not Available 0.25 \u20b9 200.00 100% \u20b9 200.00',
    '12.CN002 Medical \u20b9 350.00 Not Available 1 \u20b9 350.00 100% \u20b9 350.00',
  ].join('\n'), 'BADVB');
  if (adv.rows.length !== 8 || adv.rejected.length !== 0) throw new Error('adversarial parse failed: ' + JSON.stringify(adv));
  const advExp = [['WC001', 1, 7, 1500, 10500], ['CC011', 6, 1, 4500, 2250], ['CC011', 7, 1, 4500, 1125], ['DRGU100', 8, 1, 12000, 12000], ['CNSU100', 9, 2, 2500, 5000], ['RP001', 10, 1, 596177.65, 596177.65], ['LB042', 11, 0.25, 800, 200], ['CN002', 12, 1, 350, 350]];
  adv.rows.forEach((r, i2) => { const [c2, s2, q2, pc2, t2] = advExp[i2]; if (r.code !== c2 || r.serial !== s2 || r.qty !== q2 || r.procCost !== pc2 || r.total !== t2 || r.batchId !== 'BADVB' || !r.raw.includes(c2)) throw new Error('adversarial row mismatch: ' + JSON.stringify(r)); });
  if (PP.portalTotalOf({ total: 5 }) !== 5 || PP.portalTotalOf({ final_total_amount: 9 }) !== 9 || PP.portalAdjOf({ adjPct: 25 }) !== 25 || PP.portalAdjOf({ adjustment_factor: 50 }) !== 50) throw new Error('portal legacy/snake readers wrong');
  const fx65 = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/synthetic_cghs_portal65.json'), 'utf8'));
  fs.writeFileSync(path.join(outDir, 'cghs_portal65_page.pdf'), generate(fx65, 'page'));
  console.log('cghs portal adversarial + 65-row bill PDF verified');
  const fx24 = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/synthetic_cghs_portal24.json'), 'utf8'));
  const ord24 = PP.sortCghsPortalRows(fx24.data.rows).map(r => r.code).join(',');
  const exp24 = 'CC001,CC001,WC001,CN002,RP001,LB042,DRGU100,RI066,LB068,CNSU100,CN001,LB012,LB017,DRGU100,RI066,CC011,RI070,LB068,CC011,RP001,GP009,CC011,GP009,LB042';
  if (ord24 !== exp24) throw new Error('portal24 order mismatch: ' + ord24);
  fs.writeFileSync(path.join(outDir, 'cghs_portal24_page.pdf'), generate(fx24, 'page'));
  console.log('cghs portal24 ordering (CC001/WC001/CN002 pins + adj groups) verified');
}

// --- medicine merge unit checks (1.0.4: different rates stay separate) --
{
  const gm = GovClaimPdf._groupedMerge;
  const item = (name, rate, qty) => ({ dept: 'IP Pharmacy', name, rate, qty, amt: Math.round(rate * qty * 100) / 100 });
  const diff = gm([item('MEDICINE A', 100, 5), item('Medicine A', 120, 3)], true, true);
  if (diff.length !== 2 || diff.some(x => x.manualMerged)) {
    throw new Error('different-rate entries must stay separate by default: ' + JSON.stringify(diff));
  }
  const manual = gm([item('MEDICINE A', 100, 5), item('Medicine A', 120, 3)], true, true, { MEDICINEA: true });
  if (manual.length !== 1 || manual[0].qty !== 8 || manual[0].amt !== 860 || !manual[0].diffRates || !manual[0].manualMerged ||
      Math.abs(manual[0].rate - 107.5) > 1e-9 || manual[0].sources.length !== 2) {
    throw new Error('approved manual merge failed: ' + JSON.stringify(manual));
  }
  const malidens = gm([item('MALIDENS I.V. 100ML', 780.80, 9), item('MALIDENS I.V. 100ML', 819.84, 6)], true, true);
  if (malidens.length !== 2) throw new Error('MALIDENS different-rate rows must stay separate');
  const same = gm([item('MEDICINE B', 50, 2), item('MEDICINE B', 50, 2)], true, true);
  if (same.length !== 1 || same[0].qty !== 4 || same[0].amt !== 200 || same[0].diffRates) {
    throw new Error('same-rate merge failed: ' + JSON.stringify(same));
  }
  const strengths = gm([item('MEDICINE A 100MG', 100, 1), item('MEDICINE A 250MG', 100, 1)], true, true);
  if (strengths.length !== 2) throw new Error('different strengths must not merge');
  const forms = gm([item('MEDICINE A TAB', 100, 1), item('MEDICINE A CAPSULE', 100, 1)], true, true);
  if (forms.length !== 2) throw new Error('different formulations must not merge');
  const similar = gm([item('MEDICINE A', 100, 1), item('MEDICINE AA', 100, 1)], true, true);
  if (similar.length !== 2) throw new Error('similar-but-different names must not merge');
  const qtyOnly = gm([item('MEDICINE C', 75, 1), item('MEDICINE C', 75, 9)], true, true);
  if (qtyOnly.length !== 1 || qtyOnly[0].diffRates || qtyOnly[0].amt !== 750) {
    throw new Error('quantity-only difference must not flag different rates');
  }
  console.log('medicine merge unit checks OK');
}

// --- v1.7.0: legacy `auto:true` saved bills must render STORED factors ---
// The removed automatic assignment re-ranked rows by catalogue rate
// (NS039->100%, EP092->50%, CC011->25%). Stored factors below differ on
// every row; the PDF must honour storage, never the legacy flag.
{
  const fx170 = { scheme: 'Railway', ward: 0, merge: true, settings: {}, data: {
    p: { bill: 'T170', ip: 'TEST170', name: 'TEST PATIENT', date: '01/01/2026', age: '40Y', doa: '01/01/2026', dod: '02/01/2026' },
    rows: [
      { code: 'NS039', qty: 1, f: 0.5 },
      { code: 'EP092', qty: 1, f: 0.25 },
      { code: 'CC011', qty: 2, f: 1 },
      { code: 'CC003', qty: 1, f: 1 },
      { code: 'CC002', qty: 12, f: 1 },
    ],
    items: [], ex: [], pp: [], off: {}, hr: {}, auto: true, sum: {}, lines: [], manualMerges: {}, docId: 'v170-legacy-auto', pharmDisc: 10, consDisc: 10 } };
  fs.writeFileSync(path.join(outDir, 'v170_legacy_auto.pdf'), generate(fx170, 'page'));
  console.log('v170 legacy-auto PDF written (stored factors authoritative)');
}

// --- v1.8.0: portal holdout exclusion + blank particulars in PDF ---
// Hospital WC001 row is held out (portal row carries the claim); ZZ999 has
// no description anywhere (particulars must print BLANK, code only in the
// code column); AB123 carries a manually entered particular.
{
  const P = (serial, code, proc, qty, adj, total) => ({
    source_serial_number: serial, package_code: code, package_type: 'Surgical',
    procedure_cost: proc, stratification_cost: 'Not Available', quantity: qty,
    package_cost: Math.round(proc * qty * 100) / 100, adjustment_factor: adj,
    final_total_amount: total, source_row_text: '', catalogue_match_status: 'Matched',
    source_batch_identifier: 'B180' });
  const fx180 = { scheme: 'CGHS', ward: 0, merge: true, settings: {}, data: {
    p: { bill: 'T180', ip: 'TEST180', name: 'TEST PATIENT', date: '01/01/2026', age: '40Y', doa: '01/01/2026', dod: '02/01/2026' },
    rows: [
      { code: 'WC001', qty: 4, f: 1, manualRate: 1500, portal: P(1, 'WC001', 1500, 4, 100, 6000) },
      { code: 'WC001', qty: 4, f: 1, manualRate: 1500, au: true, holdout: true },
      { code: 'ZZ999', qty: 2, f: 0.5, manualRate: 1234.56, portal: P(2, 'ZZ999', 1234.56, 2, 50, 1234.56) },
      { code: 'AB123', qty: 1, f: 1, manualRate: 450, descOverride: 'Manual Particulars Text', portal: P(3, 'AB123', 450, 1, 100, 450) },
    ],
    items: [], ex: [], pp: [], off: {}, hr: {}, sum: {}, lines: [], manualMerges: {}, docId: 'v180-holdout', pharmDisc: 10, consDisc: 10 } };
  fs.writeFileSync(path.join(outDir, 'v180_portal_holdout.pdf'), generate(fx180, 'page'));
  console.log('v180 portal-holdout PDF written');
}

// --- v1.9.0: Railway independent discount matrix + financial summary ---
// Grosses: Pharmacy 10,000.00 (MED A 5,000 + MED B 5,000), Consumables
// 2,500.00. Nets are derived from ORIGINAL grosses every render
// (integer cents, half-up), so repeated percentage changes can never
// accumulate a second discount.
{
  const unit = GovClaimPdf._railwayCombinedCents(1000000, 250000, 10, 5);
  if (unit.netC !== 1137500 || unit.pharmDiscC !== 100000 || unit.consDiscC !== 12500)
    throw new Error('v190 unit cents wrong: ' + JSON.stringify(unit));
  if (GovClaimPdf._railwayDiscDesc(GovClaimPdf._railwayCombinedCents(100, 100, 0, 0)) !== 'Discount 0% Applied')
    throw new Error('v190 zero discount note wrong');
  if (GovClaimPdf._railwayDiscDesc(GovClaimPdf._railwayCombinedCents(100, 100, 100, 100)) !== 'Discount 100% Applied')
    throw new Error('v190 full discount note wrong');
  const base190 = { scheme: 'Railway', ward: 1, merge: false,
    settings: { paper: 'A4', orient: 'portrait', top: 44.2, right: 11, bottom: 69, left: 12, font: 11 },
    data: { p: { bill: 'V190', billRef: 'V190', ip: 'BPLIP190', name: 'Discount Matrix Test', date: '06/12/2026', age: '55Y/ 0M', doa: '01/12/2026 09:00 AM', dod: '06/12/2026 10:00 AM' },
      items: [
        { name: 'MED A', dept: 'IP Pharmacy', rate: 1000, qty: 5, amt: 5000 },
        { name: 'MED B 100MG', dept: 'IP Pharmacy', rate: 2500, qty: 2, amt: 5000 },
        { name: 'GLOVES', dept: 'Ward Consumables', rate: 250, qty: 10, amt: 2500 },
      ], ex: [], pp: [], off: {}, hr: {}, auto: false, sum: {}, lines: [], manualMerges: {}, docId: 'v190-disc',
      rows: [{ code: 'CN001', qty: 1, f: 1, manualRate: 350 }] } };
  const cases190 = [[10,10,'v190_d10_10'],[10,5,'v190_d10_5'],[15,10,'v190_d15_10'],[0,5,'v190_d0_5'],[0,0,'v190_d0_0'],[100,100,'v190_d100_100']];
  for (const [pp190, cp190, nm190] of cases190) {
    const fx = JSON.parse(JSON.stringify(base190));
    fx.data.pharmDisc = pp190; fx.data.consDisc = cp190;
    fs.writeFileSync(path.join(outDir, nm190 + '.pdf'), generate(fx, 'page'));
  }
  console.log('v190 discount matrix PDFs written');
}
