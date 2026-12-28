'use strict';
/* CGHS items-without-package-code PDF harness (Node, offline).
 * Usage: node tests/other_items_pdf.js <outDir>
 * Generates the Rashmi Tiwari regression variants through the real
 * billpdf.js: default Other Items treatment (main total 4,057.50,
 * Other Items subtotal 1,150.00), emergency item moved to Main Bill
 * (4,407.50), daycare excluded, emergency removed.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const outDir = process.argv[2] || path.join(__dirname, 'output');
fs.mkdirSync(outDir, { recursive: true });

const sandbox = {
  console, setTimeout, clearTimeout, atob, btoa,
  navigator: { userAgent: 'Node.js', appVersion: '5.0', platform: 'node' },
  location: { origin: 'http://localhost', href: 'http://localhost/' },
  document: { title: '', documentElement: { style: {}, setAttribute() {} }, createElement: () => ({ style: {}, setAttribute() {} }) },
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
const isPh = (i) => /pharmacy/i.test(i.dept);
const isCn = (i) => /consumable/i.test(i.dept);
const isAn = (i) => isPh(i) || isCn(i) || /cath|\bOT\b/i.test(i.dept) && !i.code;
const isProc = (c) => R[c] && !/^(LB|RI|CN|WC|PT|CI)|^CC00[1-4]$|^CC012$/.test(c);
const wordsSrc = html.slice(html.indexOf('function words'), html.indexOf('function paper'));
const words = new Function(wordsSrc + '; return words;')();
const fonts = {
  regular: fs.readFileSync(path.join(ROOT, 'resources/fonts/DejaVuSans.ttf')).toString('base64'),
  bold: fs.readFileSync(path.join(ROOT, 'resources/fonts/DejaVuSans-Bold.ttf')).toString('base64'),
};

const MAIN_ROWS = [ // 2,100 + 1,890 + 67.50 = 4,057.50
  { code: 'CN002', qty: 6, f: 1 },
  { code: 'LB126', qty: 6, f: 1 },
  { code: 'LB075', qty: 0.25, f: 1 },
];
const EMERGENCY = { dept: 'IP Emergency', name: 'Emergency Consultation', qty: 1, rate: 350, amt: 350, code: '', oid: 'oc-emerg' };
const DAYCARE = { dept: 'IP Daycare', name: 'Daycare Charges', qty: 1, rate: 800, amt: 800, code: '', oid: 'oc-day' };

function buildData(items, rows) {
  return {
    p: { bill: 'BPLEP15581', ip: 'BPL-ECR-157', name: 'Mrs Rashmi Tiwari', date: '01/12/2026',
         age: '48Y/ 0M', sex: 'Female', doa: '30/11/2026 09:00 AM', dod: '01/12/2026 11:00 AM' },
    rows: JSON.parse(JSON.stringify(rows)),
    items: JSON.parse(JSON.stringify(items)),
    ex: [], pp: [], off: {}, hr: {}, auto: true, sum: {}, lines: [], manualMerges: {}, docId: '',
  };
}
function generate(name, items, rows) {
  const doc = GovClaimPdf.createPdf({
    scheme: 'CGHS', ward: 0, merge: true, breakupPos: 'page', jsPDF,
    settings: { paper: 'A4', orient: 'portrait', top: 44.2, right: 11, bottom: 69, left: 12, font: 11 },
    data: buildData(items, rows), R, wordsFn: words, isPh, isCn, isAn, isProc, fonts, manualMerges: {},
  });
  const buf = Buffer.from(doc.output('arraybuffer'));
  if (!buf.toString('latin1', 0, 5).startsWith('%PDF')) throw new Error(name + ' is not a PDF');
  const file = path.join(outDir, name);
  fs.writeFileSync(file, buf);
  console.log(file, buf.length, 'bytes');
}

// default: both items stay in the separate Other Items section
generate('other_items_default.pdf', [EMERGENCY, DAYCARE], MAIN_ROWS);
// emergency moved to the Main Bill as a blank-code row (counted once)
generate('other_items_main.pdf',
  [{ ...EMERGENCY, place: 'main' }, DAYCARE],
  [...MAIN_ROWS, { code: '', qty: 1, f: 1, manualRate: 350, descOverride: 'Emergency Consultation', codeless: 1, oid: 'oc-emerg' }]);
// daycare excluded from the final claim
generate('other_items_exclude.pdf', [EMERGENCY, { ...DAYCARE, place: 'exclude' }], MAIN_ROWS);
// emergency removed (source record retained internally)
generate('other_items_removed.pdf', [{ ...EMERGENCY, rm: 1 }, DAYCARE], MAIN_ROWS);
console.log('other-items PDF variants OK');
