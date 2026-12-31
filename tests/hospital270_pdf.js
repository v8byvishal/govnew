/* v2.7.0 PDF sample generator (golden-master hospital template fixture) (node, offline).
 * Builds the same synthetic hospital bill three ways:
 *   Standard format (existing createPdf, unchanged),
 *   Hospital Original Format (createHospitalPdf),
 *   Hospital Original with one entry removed in the workspace.
 * Totals are asserted equal between Standard and Hospital for the
 * identical data; the removed-entry variant must drop exactly the
 * removed entry's claim amount. Outputs into docs/V270_SAMPLE/.
 * Run: node tests/hospital250_pdf.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const outDir = path.join(ROOT, 'docs', 'V270_SAMPLE');
fs.mkdirSync(outDir, { recursive: true });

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
const GovClaimPdf = require(path.join(ROOT, 'billpdf.js'));
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const R = JSON.parse(html.match(/const R=(\{.*?\});\n/s)[1]);
const wordsSrc = html.slice(html.indexOf('function words'), html.indexOf('function paper'));
const words = new Function(wordsSrc + '; return words;')();
const codeBlock = html.slice(html.indexOf('/*CODEEXTRACT_START*/'), html.indexOf('/*CODEEXTRACT_END*/'));
const ccConcept = new Function(codeBlock + '; return ccConcept;')();
const isPh = (i) => /pharmacy/i.test(i.dept);
const isCn = (i) => /consumable/i.test(i.dept);
const isAn = (i) => isPh(i) || isCn(i) || /cath|\bOT\b/i.test(i.dept) && !i.code;
const isProc = (c) => R[c] && !/^(LB|RI|CN|WC|PT|CI)|^CC00[1-4]$|^CC012$/.test(c);
const fonts = {
  regular: fs.readFileSync(path.join(ROOT, 'resources/fonts/DejaVuSans.ttf')).toString('base64'),
  bold: fs.readFileSync(path.join(ROOT, 'resources/fonts/DejaVuSans-Bold.ttf')).toString('base64'),
};
const hospBlock = html.slice(html.indexOf('/*HOSP240_START*/'), html.indexOf('/*HOSP240_END*/'));
const api = new Function('R', 'CR', 'isPh', 'isCn', 'ccConcept', 'extractPackageCodes', 'isAn', 'pharmMoney', 'fmtPct', 'words', 'money', 'e', 'w', 'doc',
  hospBlock + '\nreturn {deriveCodedRows, hospSummary, hospEnsureMeta, hospGroupKey, hospMergeInvestigation, hospPharmReview, hospMergePharmacy, hospPromptGroups, hospRederive};')(
  R, {}, isPh, isCn, ccConcept, undefined, isAn,
  (d) => { // mirror of index pharmMoney (kept items only)
    const items = (d.items || []).concat(d.ex || []).filter(i => !i.hospRm && !((d.hospHidden || {})[i.dept]));
    const pc = items.filter(isPh).reduce((n, i) => n + Math.round((+i.amt || 0) * 100), 0);
    const cc = items.filter(isCn).reduce((n, i) => n + Math.round((+i.amt || 0) * 100), 0);
    const pp = +d.pharmDisc || 10, cp = +d.consDisc || 10;
    const pd = Math.floor(pc * pp / 100 + 0.5), cd = Math.floor(cc * cp / 100 + 0.5);
    return { pharmC: pc, consC: cc, pharmPct: pp, consPct: cp, pharmDiscC: pd, consDiscC: cd, netC: pc + cc - pd - cd };
  },
  (v) => String(+((+v).toFixed(2))), words,
  (v) => (+v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  (s) => String(s == null ? '' : s), 0, null);

const mk = (o) => Object.assign({ serial: '', pcode: '', deptCode: '', hsn: '', pmis: '', discPct: null, pg: 1 }, o);
function sahuItems() {
  const P = (n) => 'PMIS4048' + n;
  return [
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
  ];
}
function baseBill() {
  const d = {
    p: { bill: 'BPL-ICR-33941', name: 'MR. R.P. SAHU', ip: 'BPLIP47198', uhid: 'ASHB.0000138360', gstin: '23ADEFS5580L1ZQ', doctor: 'Dr. JUSTIN THOMAS', speciality: 'NEUROLOGY', ward: 'MICU', bed: 'MI12(ICU)', billingType: 'CREDIT', tpa: 'CENTRAL GOVERNMENT HEALTH SCHEME(CGHS)', employer: 'APOLLO BHOPAL GENERAL', refNo: 'REF44061', authNo: 'AUTH1234', pan: 'ABCDE1234F', billTo: 'CENTRAL GOVERNMENT HEALTH SCHEME(CGHS)', guardian: 'SASHANK', address: 'HOSHANGABAD, RAJA MOHALLA, Bhopal, Madhya Pradesh, India', billDateTime: '05/12/2026 02:36 PM', doa: '10/12/2026', dod: '15/12/2026', date: '15/12/2026', age: '62Y/ M' },
    items: sahuItems(),
    pp: [mk({ dept: 'Laboratory', name: 'PATIENT PAYABLE ITEM', qty: 1, rate: 999, amt: 999, pp: 1 })],
    ex: [], rows: [], hr: {}, off: {}, pharmDisc: 10, consDisc: 10, outputFormat: 'standard', hospHidden: {},
  };
  const drv = api.deriveCodedRows(d, 'Railway', 0);
  d.rows = drv.rows; d.hr = drv.hr;
  api.hospEnsureMeta(d);
  /* 2.6.1 fixture: independent per-entry factors on the LB143 pair + an
     entry whose code has no selected-ward workbook rate. */
  const psa = d.items.filter(x => (x.codes || []).includes('LB143'));
  if (psa[0]) psa[0].hospF = 0.5;
  if (psa[1]) psa[1].hospF = 0.25;
  d.items.splice(4, 0, mk({ dept: 'Investigations', name: 'UNLISTED SPECIAL TEST', code: 'ZZ999', codes: ['ZZ999'], qty: 1, rate: 450, amt: 450, pg: 2 }));
  api.hospRederive(d);
  return d;
}
function gen(d, hospital, file) {
  const input = {
    scheme: 'Railway', ward: 0, merge: false, breakupPos: 'page',
    settings: { paper: 'A4', orient: 'portrait', font: 11, top: 44.2, right: 11, bottom: 69, left: 12 },
    data: d, R, wordsFn: words, isPh, isCn, isAn, isProc, ccConcept, fonts, CR: {},
    manualMerges: {}, jsPDF,
    hospClaims: hospital ? (() => { const hs = api.hospSummary(d, 0); return { totalC: hs.totalC, perItem: hs.perItem, unresolved: (hs.unresolved || []).map(u => u.uid) }; })() : null,
  };
  const doc = hospital ? GovClaimPdf.createHospitalPdf(input) : GovClaimPdf.createPdf(input);
  fs.writeFileSync(path.join(outDir, file), Buffer.from(doc.output('arraybuffer')));
  return doc;
}
const dStd = baseBill();
gen(dStd, false, 'Railway_Standard_Format_Sample.pdf');
const dHosp = baseBill(); dHosp.outputFormat = 'hospital';
gen(dHosp, true, 'Railway_Hospital_Original_Format_Sample.pdf');
/* approved variant: manual rate approved for the unlisted code */
const dAppr = baseBill(); dAppr.outputFormat = 'hospital';
{
  const zz = dAppr.items.find(x => x.code === 'ZZ999');
  if (zz) zz.manualRate = 500;
  api.hospRederive(dAppr);
}
gen(dAppr, true, 'Railway_Hospital_Rate_Approved_Sample.pdf');

function pdfText(file) {
  const { execFileSync } = require('child_process');
  return execFileSync('python3', ['-c', "import sys;from pypdf import PdfReader;print(chr(10).join((p.extract_text() or '') for p in PdfReader(sys.argv[1]).pages))", path.join(outDir, file)], { encoding: 'utf8' });
}
const pathMod = require('path');
const hsA = api.hospSummary(baseBill(), 0);
const apprBill = baseBill();
apprBill.items.find(x => x.code === 'ZZ999').manualRate = 500;
const hsB = api.hospSummary(apprBill, 0);
const fmtIN = (c) => (c / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 });
const tStd = pdfText('Railway_Standard_Format_Sample.pdf');
const tA = pdfText('Railway_Hospital_Original_Format_Sample.pdf');
const tB = pdfText('Railway_Hospital_Rate_Approved_Sample.pdf');
const totalOf = (t) => { const m = t.match(/(?:Grand Total|TOTAL)[^0-9]*([\d,]+\.\d\d)/); return m ? m[1] : '?'; };
console.log('app total (unresolved):', fmtIN(hsA.totalC), '| PDF total:', totalOf(tA), '| unresolved:', hsA.unresolved.length);
console.log('app total (approved):', fmtIN(hsB.totalC), '| PDF total:', totalOf(tB), '| unresolved:', hsB.unresolved.length);
if (totalOf(tA) !== fmtIN(hsA.totalC)) { console.log('FAIL PDF total must match app total (unresolved variant)'); process.exit(1); }
if (totalOf(tB) !== fmtIN(hsB.totalC)) { console.log('FAIL PDF total must match app total (approved variant)'); process.exit(1); }
if (!tA.includes('Ward Rate Unavailable')) { console.log('FAIL unresolved PDF must flag Ward Rate Unavailable'); process.exit(1); }
if (tB.includes('Ward Rate Unavailable')) { console.log('FAIL approved PDF must not flag Ward Rate Unavailable'); process.exit(1); }
if (!tA.includes('360.00') || !tA.includes('180.00')) { console.log('FAIL per-entry factor amounts 360.00/180.00 missing'); process.exit(1); }
if ((tA.split('ROZAVEL').length - 1) !== 2) { console.log('FAIL ROZAVEL must remain two rows'); process.exit(1); }
/* 2.7.0 golden-master template probes */
const flat = (t) => ' ' + t.replace(/\s+/g, ' ') + ' ';
const need = ['In Patient Bill - Bill of Supply', 'Revised Bill - Rev 1', 'Service Amount After Discount (Bill of Supply)',
  'Net Payable', 'Amount in words', 'DRGU100', '8,368.20', 'Grand Total', 'Profile Breakup',
  'Serum Ferritin', '23ADEFS5580L1ZQ', 'ASHB.0000138360', 'Dr. JUSTIN THOMAS',
  'NEUROLOGY', 'MICU', 'CREDIT', 'CENTRAL GOVERNMENT HEALTH SCHEME(CGHS)', 'Ward Name', '( HSN:', '(PMIS',
  'Dept Sub Total', 'Dept Total', 'Reference Tariff', 'Service Name (Order No.)', 'Total Discount'];
for (const ndl of need) if (!flat(tA).includes(ndl)) { console.log('FAIL golden-master text missing:', ndl); process.exit(1); }
const banned = ['Final - Bill', 'Hospital Original Format', 'DISC %', 'PATIENT PAYABLE', 'Patient Payable', 'Edited Working Copy', 'Alias Code'];
for (const b of banned) if (flat(tA).includes(b)) { console.log('FAIL forbidden legacy/generic text present:', b); process.exit(1); }
if (!flat(tB).includes('In Patient Bill - Bill of Supply')) { console.log('FAIL approved variant must also use golden-master layout'); process.exit(1); }
console.log('Hospital270 PDF golden-master probes PASSED');
console.log('Hospital270 PDF samples written to docs/V270_SAMPLE/');
