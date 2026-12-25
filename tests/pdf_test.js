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

function generate(fixture, breakupPos, mergeOverride) {
  const doc = GovClaimPdf.createPdf({
    scheme: fixture.scheme,
    ward: fixture.ward,
    merge: mergeOverride !== undefined ? mergeOverride : fixture.merge,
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
  [{ ip: 'BPLIP44061', name: 'Mr Santosh Kumar Sharma', bill: '33538', date: '05/12/2026' },
   'BPLIP44061_MR_SANTOSH_KUMAR_SHARMA_33538_05-12-2026.pdf'],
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
const fixtures = ['reference_bill', 'synthetic_small', 'synthetic_railway'];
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
