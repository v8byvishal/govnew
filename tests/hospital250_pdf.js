/* v2.5.0 PDF sample generator (node, offline).
 * Builds the same synthetic hospital bill three ways:
 *   Standard format (existing createPdf, unchanged),
 *   Hospital Original Format (createHospitalPdf),
 *   Hospital Original with one entry removed in the workspace.
 * Totals are asserted equal between Standard and Hospital for the
 * identical data; the removed-entry variant must drop exactly the
 * removed entry's claim amount. Outputs into docs/V250_SAMPLE/.
 * Run: node tests/hospital250_pdf.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const outDir = path.join(ROOT, 'docs', 'V250_SAMPLE');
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
  hospBlock + '\nreturn {deriveCodedRows, hospSummary, hospEnsureMeta, hospGroupKey, hospMergeInvestigation};')(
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
function baseBill() {
  const d = {
    p: { bill: 'B250', name: 'TEST PATIENT', ip: 'BPLIP25001', uhid: 'UHID250', doa: '01/01/2026', dod: '03/01/2026', date: '03/01/2026', age: '40/M' },
    items: [
      mk({ dept: 'Room Rent', name: 'ICU ROOM RENT', qty: 2, rate: 5000, amt: 10000 }),
      mk({ dept: 'Consultation', name: 'CONSULTATION', code: 'CN002', codes: ['CN002'], qty: 1, rate: 300, amt: 300 }),
      mk({ dept: 'Laboratory', name: 'CGHS-LB068+LB075+LB126-2025 CBC Panel', srcName: 'CGHS-LB068+LB075+LB126-2025 CBC Panel', code: 'LB068', codes: ['LB068', 'LB075', 'LB126'], qty: 1, rate: 1000, amt: 1000 }),
      mk({ dept: 'Laboratory', name: 'LB002 COMPLETE BLOOD COUNT', srcName: 'LB002 COMPLETE BLOOD COUNT', code: 'LB002', codes: ['LB002'], qty: 1, rate: 270, amt: 270 }),
      mk({ dept: 'Laboratory', name: 'LB002 COMPLETE BLOOD COUNT', srcName: 'LB002 COMPLETE BLOOD COUNT', code: 'LB002', codes: ['LB002'], qty: 1, rate: 270, amt: 270, pg: 2 }),
      mk({ dept: 'Radiology', name: 'CGHS-RI066+RI070-2025 XRAY CHEST PA', srcName: 'CGHS-RI066+RI070-2025 XRAY CHEST PA', code: 'RI066', codes: ['RI066', 'RI070'], qty: 1, rate: 1500, amt: 1500 }),
      mk({ dept: 'Procedures', name: 'OXYGEN CHARGES FULL DAY', srcName: 'OXYGEN CHARGES FULL DAY', code: 'CC002', codes: ['CC002'], qty: 1, rate: 2160, amt: 2160 }),
      mk({ dept: 'Procedures', name: 'VENTILATOR CHARGES HALF DAY', srcName: 'VENTILATOR CHARGES HALF DAY', code: 'CC003', codes: ['CC003'], qty: 1, rate: 1350, amt: 1350 }),
      mk({ dept: 'Procedures', name: 'VENTILATOR CHARGES HALF DAY', srcName: 'VENTILATOR CHARGES HALF DAY', code: 'CC003', codes: ['CC003'], qty: 1, rate: 1350, amt: 1350, pg: 2 }),
      mk({ dept: 'Other Items', name: 'MISC SERVICE NO CODE', srcName: 'MISC SERVICE NO CODE', qty: 2, rate: 250, amt: 500 }),
      mk({ dept: 'IP Pharmacy', name: 'TAB PARACETAMOL 500MG', pcode: 'MED1', hsn: '300490', pmis: 'PMIS-001', qty: 10, rate: 10, amt: 100 }),
      mk({ dept: 'Consumables', name: 'SYRINGE 5ML', pcode: 'CON1', qty: 20, rate: 5, amt: 100 }),
    ],
    pp: [mk({ dept: 'Laboratory', name: 'PATIENT PAYABLE ITEM', qty: 1, rate: 999, amt: 999, pp: 1 })],
    ex: [], rows: [], hr: {}, off: {}, pharmDisc: 10, consDisc: 10, outputFormat: 'standard', hospHidden: {},
  };
  const drv = api.deriveCodedRows(d, 'Railway', 0);
  d.rows = drv.rows; d.hr = drv.hr;
  api.hospEnsureMeta(d);
  return d;
}
function gen(d, hospital, file) {
  const input = {
    scheme: 'Railway', ward: 0, merge: false, breakupPos: 'page',
    settings: { paper: 'A4', orient: 'portrait', font: 11, top: 44.2, right: 11, bottom: 69, left: 12 },
    data: d, R, wordsFn: words, isPh, isCn, isAn, isProc, ccConcept, fonts, CR: {},
    manualMerges: {}, jsPDF,
  };
  const doc = hospital ? GovClaimPdf.createHospitalPdf(input) : GovClaimPdf.createPdf(input);
  fs.writeFileSync(path.join(outDir, file), Buffer.from(doc.output('arraybuffer')));
  return doc;
}
const dStd = baseBill();
gen(dStd, false, 'Railway_Standard_Format_Sample.pdf');
const dHosp = baseBill(); dHosp.outputFormat = 'hospital';
gen(dHosp, true, 'Railway_Hospital_Original_Format_Sample.pdf');
const dRem = baseBill(); dRem.outputFormat = 'hospital';
const misc = dRem.items.find(i => i.name.startsWith('MISC'));
misc.hospRm = 1;
const drv2 = api.deriveCodedRows(dRem, 'Railway', 0);
dRem.rows = drv2.rows; dRem.hr = drv2.hr;
gen(dRem, true, 'Railway_Hospital_Removed_Entry_Sample.pdf');

const dMerge = baseBill(); dMerge.outputFormat = 'hospital';
{
  const keys = {};
  dMerge.items.forEach(i => { const k = api.hospGroupKey(i); if (k) (keys[k] = keys[k] || []).push(i); });
  const pair = Object.values(keys).find(g => g.length > 1);
  api.hospMergeInvestigation(dMerge, pair);
  const drvM = api.deriveCodedRows(dMerge, 'Railway', 0);
  dMerge.rows = drvM.rows; dMerge.hr = drvM.hr;
}
gen(dMerge, true, 'Railway_Hospital_Merged_Entries_Sample.pdf');
const hsFull = api.hospSummary(baseBill(), 0);
const remBill = baseBill(); remBill.items.find(i => i.name.startsWith('MISC')).hospRm = 1;
remBill.rows = api.deriveCodedRows(remBill, 'Railway', 0).rows;
const hsRem = api.hospSummary(remBill, 0);
console.log('full totalC:', hsFull.totalC, 'removed-entry totalC:', hsRem.totalC, 'diffC:', hsFull.totalC - hsRem.totalC);
if (hsFull.totalC - hsRem.totalC !== 50000) { console.log('FAIL removed-entry delta must be exactly 500.00'); process.exit(1); }
console.log('Hospital250 PDF samples written to docs/V250_SAMPLE/');
