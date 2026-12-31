/* v2.8.0 Chunk E baseline fixture (node, offline; fully synthetic —
 * department amounts are the mandate's published 44061 baseline targets,
 * items/identifiers are invented test data, no patient information).
 * One codeless item per department carrying the exact target amount is
 * rendered through createHospitalPdf and the printed Service Summary,
 * page-2 financial chain and end sections are asserted paise-exact:
 *   exact service sum 33,49,068.56 -> rounded Service Amount 33,49,069.00
 *   with a separate Rounding Off +0.44 memo row; the Grand Total is the
 *   same final amount (2.8.1: rounding applied exactly once, so the
 *   end-of-bill total never re-adds the adjustment); Authorization Amount
 *   32,50,901.00 and captured Payer Payable Total 32,50,902.00 preserved
 *   independently (the source 1.00 discrepancy is never reconciled).
 * This verifies renderer arithmetic against the baseline targets; it is
 * NOT a reconciliation against the real 44061 file (not available in
 * this repository — see docs/V280_FORENSICS.md).
 * Run: node tests/hospital280_fixture.js
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const vm = require('vm');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hosp280fix-'));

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
const fonts = {
  regular: fs.readFileSync(path.join(ROOT, 'resources/fonts/DejaVuSans.ttf')).toString('base64'),
  bold: fs.readFileSync(path.join(ROOT, 'resources/fonts/DejaVuSans-Bold.ttf')).toString('base64'),
};
const isPh = (i) => /pharmacy/i.test(i.dept);
const isCn = (i) => /consumable/i.test(i.dept);

/* Mandate baseline targets (paise), in source summary sequence */
const TARGETS = [
  ['Blood Bank Procedure', 4095000],
  ['Consultation', 4935000],
  ['Equipment', 12393000],
  ['Hospital services (others)', 63000],
  ['Investigations', 23091000],
  ['IP Pharmacy', 215023767],
  ['Non Invasive Procedure', 22176975],
  ['OT Consumables', 967640],
  ['OT Pharmacy', 1316579],
  ['Outsource Investigations', 6910000],
  ['Package Charges', 4063500],
  ['Physiotherapy', 3275000],
  ['Profile', 2970600],
  ['Room Rent', 24120000],
  ['Ward Consumables', 9505795],
];
const SUM_C = TARGETS.reduce((n, t) => n + t[1], 0);
const fmtIN = (c) => (c / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 });

const suffixOf = (dept) => dept === 'Investigations' ? '(222222 )' : '(999311 )';
const sumLabel = {};
TARGETS.forEach(([dept]) => { sumLabel[dept] = dept + suffixOf(dept); });
const items = TARGETS.map(([dept, c], ix) => ({
  dept, deptCode: '999311', serial: String(ix + 1), pcode: '', hsn: '', pmis: '', discPct: null, pg: 3,
  name: 'SYNTHETIC ' + dept.toUpperCase() + ' ITEM', srcName: 'SYNTHETIC ' + dept.toUpperCase() + ' ITEM',
  codes: [], code: '', qty: 1, rate: c / 100, amt: c / 100, _uid: 'fx' + ix,
}));
const d = {
  p: {
    bill: 'TEST280', name: 'TEST PATIENT', ip: 'TESTIP0001', uhid: 'TESTUHID0001',
    gstin: '00AAAAA0000A1ZA', refNo: 'TESTREF280', doctor: 'Dr. TEST', speciality: 'TESTOLOGY',
    ward: 'TEST WARD', bed: 'BED-A1', billingType: 'CREDIT', tpa: 'TEST PAYER',
    employer: 'TEST EMPLOYER', authNo: 'TESTAUTH1', billDateTime: '01/01/2026 10:00 AM',
    doa: '28/12/2025', dod: '01/01/2026', date: '01/01/2026', age: '40Y', sex: 'M',
    authAmt: 3250901, payerTotal: 3250902, taxInvAmt: 0, deposit: '',
  },
  items, ex: [],
  pp: [{ dept: 'Patient Payable', name: 'PATIENT PAYABLE ITEM', qty: 1, rate: 123.45, amt: 123.45, pp: 1, _uid: 'fxpp' }],
  rows: [], hr: {}, off: {}, pharmDisc: 10, consDisc: 10, outputFormat: 'hospital', hospHidden: {},
  sumLabel,
  bed: [
    { sl: 1, from: '28-Dec-2025', to: '30-Dec-2025', dur: '2', bed: 'BED-A1', cat: 'ICU' },
    { sl: 2, from: '30-Dec-2025', to: '01-Jan-2026', dur: '2', bed: 'BED-A1', cat: 'ICU' },
  ],
};
const input = {
  scheme: 'Railway', ward: 0, merge: false, breakupPos: 'page',
  settings: { paper: 'A4', orient: 'portrait', font: 11 },
  data: d, R, wordsFn: words, isPh, isCn, isAn: (i) => isPh(i) || isCn(i),
  isProc: () => false, ccConcept: () => null, fonts, CR: {}, manualMerges: {}, jsPDF,
  hospClaims: { totalC: SUM_C, perItem: {}, unresolved: [] },
};
const doc = GovClaimPdf.createHospitalPdf(input);
const f = path.join(tmpDir, 'fixture280.pdf');
fs.writeFileSync(f, Buffer.from(doc.output('arraybuffer')));
const text = execFileSync('python3', ['-c', "import sys;from pypdf import PdfReader;print(chr(10).join((p.extract_text() or '') for p in PdfReader(sys.argv[1]).pages))", f], { encoding: 'utf8' });
const flat = ' ' + text.replace(/\s+/g, ' ') + ' ';
const rowAmt = (label) => { const m = text.match(new RegExp('(^|\\n)' + label + '\\s+([\\d,]+\\.\\d\\d)')); return m ? m[2] : '?'; };
let fails = 0;
function chk(cond, msg) { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) fails++; }

chk(SUM_C === 334906856, 'target dept amounts sum to exact 33,49,068.56 (' + SUM_C + ')');
for (const [dept, c] of TARGETS) {
  chk(flat.includes(dept + suffixOf(dept) + ' ' + fmtIN(c)), 'summary carries ' + dept + ' at ' + fmtIN(c));
}
chk(flat.includes('Service Amount 33,49,069.00'), 'Service Amount rounded to whole rupees');
chk(flat.includes('Rounding Off +0.44'), 'Rounding Off memo row +0.44 shown separately');
chk(flat.includes('Total Discount 0.00'), 'Total Discount 0.00 (no adjustments in fixture)');
chk(flat.includes('Service Amount After Discount (Bill of Supply) 33,49,069.00'), 'Bill of Supply amount after discount');
chk(flat.includes('Authorization Amount(1) TEST PAYER 32,50,901.00'), 'Authorization Amount preserved at source value');
chk(rowAmt('To Pay') === '98,168.00', 'To Pay = Total Payable - Authorization');
chk(rowAmt('To be Refunded') === '0.00', 'To be Refunded 0.00');
chk(rowAmt('Net Payable') === '32,50,901.00', 'Net Payable follows Authorization');
chk(flat.includes('Grand Total : 33,49,069.00'), 'Grand Total equals the page-2 final (rounded gross less discount)');
chk(!flat.includes('Grand Total : 33,49,068.56'), 'Grand Total does not re-add the +0.44 rounding adjustment');
chk(flat.includes('Bed Details') && flat.includes('BED-A1'), 'Bed Details rows printed');
chk(flat.includes('Payer Payable Total : 32,50,902.00'), 'Payer Payable Total preserved independently (+1.00 vs Authorization)');
chk(flat.includes('Revised Bill - Rev 1'), 'Revised Bill - Rev 1 heading');
chk(!flat.includes('PATIENT PAYABLE ITEM'), 'Patient Payable rows excluded from PDF');

console.log(fails ? ('\n' + fails + ' FIXTURE CHECK(S) FAILED') : '\nALL HOSPITAL280 FIXTURE CHECKS PASSED');
process.exit(fails ? 1 : 0);
