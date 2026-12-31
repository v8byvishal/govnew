'use strict';
/* v2.3.0 CGHS portal PDF harness (Node, offline).
 * Usage: node tests/portal230_pdf.js <outDir>
 * Generates through the real billpdf.js:
 *  - Portal_Code_Preservation_Sample.pdf: the exact two-row portal
 *    sample (OP100R ₹15,300.00 + IMOP09U100 ₹10,390.00 @100%),
 *    imported with portal values intact, total ₹25,690.00.
 *  - Ward_Switching_Sample.pdf: ward manually switched to Private —
 *    WC001 repriced 1500x2@50% (portal) -> 4500x2@50% = 4500,
 *    AG001 45315 -> 50085, OP100R (unlisted) kept at its portal rate;
 *    total ₹69,885.00. Original portal values stay on the rows.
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

function portalRow(code, procCost, qty, adjPct, serial) {
  const total = Math.round(procCost * qty * adjPct) / 100;
  return {
    code, qty, f: adjPct / 100, fix: true, manualRate: procCost,
    portalOrig: { code, rate: procCost, qty, packageCost: procCost * qty, adjPct, total },
    portal: {
      source_serial_number: serial, package_code: code, package_type: 'Surgical',
      procedure_cost: procCost, stratification_cost: 'Not Available', quantity: qty,
      package_cost: procCost * qty, adjustment_factor: adjPct, final_total_amount: total,
      source_row_text: '', catalogue_match_status: R[code] ? 'Matched' : 'Portal Source — Catalogue Match Unverified',
      source_batch_identifier: 'BSAMPLE230'
    }
  };
}
function wardCalc(ward, rate, matched, matchedRate, qty, adjPct, orig) {
  const pkg = Math.round(rate * qty * 100) / 100;
  return {
    ward, rate, matched, matchedRate, source: matched ? 'official' : null,
    packageCost: pkg, finalAmount: Math.round(pkg * adjPct) / 100,
    status: matched ? 'Matched' : 'Portal Rate — Catalogue Match Unavailable',
    manualOverride: true, mode: 'manual',
    origRate: orig.rate, origQty: orig.qty, origAdjPct: orig.adjPct, origTotal: orig.total
  };
}

function buildData(rows) {
  return {
    p: { bill: 'SAMPLE230', ip: 'SAMPLE', name: 'CGHS Portal Sample (v2.3.0)', date: '24/12/2026',
         age: '40Y/ 0M', sex: 'Male', doa: '23/12/2026 09:00 AM', dod: '24/12/2026 11:00 AM' },
    rows, items: [], ex: [], pp: [], off: {}, hr: {}, auto: true, sum: {}, lines: [], manualMerges: {}, docId: '',
  };
}
function generate(name, rows, ward) {
  const doc = GovClaimPdf.createPdf({
    scheme: 'CGHS', ward, merge: false, breakupPos: 'page', jsPDF,
    settings: { paper: 'A4', orient: 'portrait', top: 44.2, right: 11, bottom: 69, left: 12, font: 11 },
    data: buildData(rows), R, wordsFn: words, isPh, isCn, isAn, isProc, fonts, manualMerges: {},
  });
  const buf = Buffer.from(doc.output('arraybuffer'));
  if (!buf.toString('latin1', 0, 5).startsWith('%PDF')) throw new Error(name + ' is not a PDF');
  const file = path.join(outDir, name);
  fs.writeFileSync(file, buf);
  console.log(file, buf.length, 'bytes');
}

/* 1) Exact two-row sample: both codes, portal values intact, ₹25,690.00 */
generate('Portal_Code_Preservation_Sample.pdf', [
  portalRow('OP100R', 15300, 1, 100, 1),
  portalRow('IMOP09U100', 10390, 1, 100, 2),
], 0);

/* 2) Manual ward switch to Private (wardCalc as materialised on screen) */
const wcRow = portalRow('WC001', 1500, 2, 50, 1);
wcRow.wardCalc = wardCalc(2, 4500, true, 4500, 2, 50, { rate: 1500, qty: 2, adjPct: 50, total: 1500 });
const opRow = portalRow('OP100R', 15300, 1, 100, 2);
opRow.wardCalc = wardCalc(2, 15300, false, null, 1, 100, { rate: 15300, qty: 1, adjPct: 100, total: 15300 });
const agRow = portalRow('AG001', 45315, 1, 100, 3);
agRow.wardCalc = wardCalc(2, 50085, true, 50085, 1, 100, { rate: 45315, qty: 1, adjPct: 100, total: 45315 });
generate('Ward_Switching_Sample.pdf', [wcRow, opRow, agRow], 2);

console.log('portal230 PDF samples OK');
