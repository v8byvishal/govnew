'use strict';
/* v2.0.0 sample-PDF generator (Node, offline).
 * Usage: node tests/pharm200_pdf.js <items.json> <out.pdf>
 * items.json is emitted by tests/pharm200_test.js. Builds a CGHS bill
 * whose pharmacy/consumables items carry the preserved hospital
 * identifiers, computes the AUTHORITATIVE merged lists with the real
 * mergePharmList from index.html, and passes them to billpdf.js as
 * input.mergedLists (exactly like the Save PDF / View PDF paths) so
 * the PDF renders the hospital-format annexure from the same merged
 * presentation the app displays.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const itemsFile = process.argv[2], outFile = process.argv[3];
if (!itemsFile || !outFile) { console.error('usage: node tests/pharm200_pdf.js <items.json> <out.pdf>'); process.exit(2); }
const payload = JSON.parse(fs.readFileSync(itemsFile, 'utf8'));

// --- browser-like context with jsPDF + AutoTable (same as pdf_test.js)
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

// --- real helpers/merge extracted from index.html ----------------------
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const grab = (a, b) => {
  const i = html.indexOf(a), j = html.indexOf(b, i);
  if (i < 0 || j < 0) throw new Error('block not found: ' + a);
  return html.slice(i, j);
};
const mergeBlock = grab('const fullKeyG=', 'function annexTbl(');
const api = new Function(mergeBlock + '\nreturn {mergePharmList};')();
const isPh = (i) => /pharmacy/i.test(i.dept);
const isCn = (i) => /consumable/i.test(i.dept);
const isAn = (i) => isPh(i) || isCn(i) || /cath|\bOT\b/i.test(i.dept) && !i.code;
const R = JSON.parse(html.match(/const R=(\{.*?\});\n/s)[1]);
const isProc = (c) => R[c] && !/^(LB|RI|CN|WC|PT|CI)|^CC00[1-4]$|^CC012$/.test(c);
const wordsSrc = html.slice(html.indexOf('function words'), html.indexOf('function paper'));
const words = new Function(wordsSrc + '; return words;')();
const fonts = {
  regular: fs.readFileSync(path.join(ROOT, 'resources/fonts/DejaVuSans.ttf')).toString('base64'),
  bold: fs.readFileSync(path.join(ROOT, 'resources/fonts/DejaVuSans-Bold.ttf')).toString('base64'),
};

// --- bill data with preserved identifiers ------------------------------
const pharmItems = payload.items.filter(isPh);
const consItems = payload.items.filter(isCn);
const strip = i => { const o = { ...i }; delete o.k; delete o.al; delete o.src; return o; };
const data = {
  p: { bill: 'BPLIP45953', ip: 'BPL-ICR-33164', name: 'Mr Jayant Rao Deo', date: '28/11/2026',
       age: '65Y/ 0M', sex: 'Male', doa: '25/11/2026 10:00 AM', dod: '28/11/2026 11:00 AM' },
  rows: [{ code: 'CN002', qty: 3, f: 1 }],
  items: pharmItems.map(strip),
  ex: consItems.map(strip),
  pp: [], off: {}, hr: {}, auto: true, sum: payload.sum, lines: [], manualMerges: {}, docId: '',
};
/* billpdf.js appends the DRGU100/CNSU100 summary rows itself */

const doc = GovClaimPdf.createPdf({
  scheme: 'CGHS', ward: 0, merge: true, breakupPos: 'page',
  settings: { paper: 'A4', orient: 'portrait', top: 44.2, right: 11, bottom: 69, left: 12, font: 11 },
  data, R, wordsFn: words, isPh, isCn, isAn, isProc, fonts, jsPDF,
  manualMerges: {},
  mergedLists: {
    pharm: api.mergePharmList(pharmItems, true, {}),
    cons: api.mergePharmList(consItems, false, {}),
  },
});
const buf = Buffer.from(doc.output('arraybuffer'));
if (!buf.toString('latin1', 0, 5).startsWith('%PDF')) throw new Error('output is not a PDF');
fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
fs.writeFileSync(outFile, buf);
console.log(outFile, buf.length, 'bytes');
