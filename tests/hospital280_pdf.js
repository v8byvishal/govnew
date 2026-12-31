/* v2.8.0 Chunk C PDF harness (node, offline; synthetic anonymized fixture,
 * same synthetic bill as hospital270_pdf.js).
 * Verifies the Format Settings model in createHospitalPdf:
 *  - deptHide omits only the printed detail section (summary + totals kept)
 *  - deptOrder reorders detail sections; unlisted depts keep source order
 *  - show.cghs / show.hsn / show.pmis / show.bed toggles
 *  - revN drives 'Revised Bill - Rev N'; Payer Payable Total prints the
 *    captured source value on Rev 1 and the computed total on Rev 2+
 *  - Authorization split: To Pay / To be Refunded / Net Payable pairs
 *  - paper/orientation/margins/fonts/spacing/border via input.fmt
 *  - resolveHospFmt deep-merge sanity (no mutation of defaults)
 * Display-only fmt changes must never alter computed amounts.
 * Run: node tests/hospital280_pdf.js
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const vm = require('vm');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hosp280-'));
let seq = 0;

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
  hospBlock + '\nreturn {deriveCodedRows, hospSummary, hospEnsureMeta, hospRederive};')(
  R, {}, isPh, isCn, ccConcept, undefined, isAn,
  (d) => {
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
    mk({ dept: 'Consumables', name: 'VENFLON I.V. CANNULA 20G', pcode: '923755', hsn: '90183990', pmis: P('60601'), qty: 6, rate: 45.50, amt: 273, pg: 2, deptCode: '999311' }),
  ];
}
function baseBill() {
  const d = {
    p: { bill: 'BPL-ICR-33941', name: 'MR. R.P. SAHU', ip: 'BPLIP47198', uhid: 'ASHB.0000138360', gstin: '23ADEFS5580L1ZQ', doctor: 'Dr. JUSTIN THOMAS', speciality: 'NEUROLOGY', ward: 'MICU', bed: 'MI12(ICU)', billingType: 'CREDIT', tpa: 'CENTRAL GOVERNMENT HEALTH SCHEME(CGHS)', employer: 'APOLLO BHOPAL GENERAL', refNo: 'REF44061', authNo: 'AUTH1234', pan: 'ABCDE1234F', billTo: 'CENTRAL GOVERNMENT HEALTH SCHEME(CGHS)', guardian: 'SASHANK', address: 'HOSHANGABAD, RAJA MOHALLA, Bhopal, Madhya Pradesh, India', billDateTime: '05/12/2026 02:36 PM', doa: '10/12/2026', dod: '15/12/2026', date: '15/12/2026', age: '62Y/ M' },
    items: sahuItems(),
    pp: [mk({ dept: 'Laboratory', name: 'PATIENT PAYABLE ITEM', qty: 1, rate: 999, amt: 999, pp: 1 })],
    ex: [], rows: [], hr: {}, off: {}, pharmDisc: 10, consDisc: 10, outputFormat: 'hospital', hospHidden: {},
  };
  const drv = api.deriveCodedRows(d, 'Railway', 0);
  d.rows = drv.rows; d.hr = drv.hr;
  api.hospEnsureMeta(d);
  const psa = d.items.filter(x => (x.codes || []).includes('LB143'));
  if (psa[0]) psa[0].hospF = 0.5;
  if (psa[1]) psa[1].hospF = 0.25;
  d.items.splice(4, 0, mk({ dept: 'Investigations', name: 'UNLISTED SPECIAL TEST', code: 'ZZ999', codes: ['ZZ999'], qty: 1, rate: 450, amt: 450, pg: 2 }));
  api.hospRederive(d);
  return d;
}
function pdfTextOf(file) {
  return execFileSync('python3', ['-c', "import sys;from pypdf import PdfReader;print(chr(10).join((p.extract_text() or '') for p in PdfReader(sys.argv[1]).pages))", file], { encoding: 'utf8' });
}
function gen(d, extra) {
  const hs = api.hospSummary(d, 0);
  const input = Object.assign({
    scheme: 'Railway', ward: 0, merge: false, breakupPos: 'page',
    settings: { paper: 'A4', orient: 'portrait', font: 11, top: 44.2, right: 11, bottom: 69, left: 12 },
    data: d, R, wordsFn: words, isPh, isCn, isAn, isProc, ccConcept, fonts, CR: {},
    manualMerges: {}, jsPDF,
    hospClaims: { totalC: hs.totalC, perItem: hs.perItem, unresolved: (hs.unresolved || []).map(u => u.uid) },
  }, extra || {});
  const doc = GovClaimPdf.createHospitalPdf(input);
  const f = path.join(tmpDir, 'v' + (++seq) + '.pdf');
  fs.writeFileSync(f, Buffer.from(doc.output('arraybuffer')));
  return { text: pdfTextOf(f), doc, hs };
}
const flat = (t) => ' ' + t.replace(/\s+/g, ' ') + ' ';
const fmtIN = (c) => (c / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 });
const grandOf = (t) => { const m = flat(t).match(/Grand Total\s*:?\s*([\d,]+\.\d\d)/); return m ? m[1] : '?'; };
const svcOf = (t) => { const m = flat(t).match(/Service Amount ([\d,]+\.\d\d) Total Discount/); return m ? m[1] : '?'; };
const rowAmt = (t, label) => { const m = t.match(new RegExp('(^|\\n)' + label + '\\s+([\\d,]+\\.\\d\\d)')); return m ? m[2] : '?'; };
let fails = 0;
function chk(cond, msg) { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) fails++; }

/* --- resolveHospFmt merge sanity --- */
{
  const r = GovClaimPdf.resolveHospFmt({ deptHide: { X: 1, Y: 0 }, deptOrder: ['A'], paper: 'Legal', bogus: 1, show: { cghs: false } });
  chk(r.paper === 'Legal' && r.deptHide.X === 1 && !r.deptHide.Y && r.deptOrder[0] === 'A' && r.show.cghs === false && r.show.hsn === true && !('bogus' in r), 'resolveHospFmt merges deptHide/deptOrder/paper/show safely');
  const dflt = GovClaimPdf.resolveHospFmt(null);
  chk(JSON.stringify(dflt.deptHide) === '{}' && dflt.deptOrder === null && dflt.paper === 'Letter', 'resolveHospFmt(null) returns Hospital defaults');
  chk(!GovClaimPdf.HOSP_FMT_DEFAULTS.deptHide.X, 'HOSP_FMT_DEFAULTS not mutated by merges');
}

/* --- base variant --- */
const base = gen(baseBill());
const baseTotal = fmtIN(base.hs.totalC);
chk(grandOf(base.text) === baseTotal, 'base Grand Total equals app total (' + baseTotal + ')');
chk(flat(base.text).includes('Investigations(222222 )'), 'base summary keeps verbatim dept suffix label');

/* --- deptHide: detail omitted, summary + amounts untouched --- */
{
  const hid = gen(baseBill(), { fmt: { deptHide: { Investigations: 1 } } });
  chk(!flat(hid.text).includes('PROSTATIC SPECIFIC ANTIGEN'), 'deptHide removes hidden dept detail rows');
  chk(!flat(hid.text).includes('UNLISTED SPECIAL TEST'), 'deptHide removes hidden dept codeless row');
  chk(flat(hid.text).includes('Investigations(222222 )'), 'deptHide keeps Service Summary row');
  chk(grandOf(hid.text) === grandOf(base.text), 'deptHide leaves Grand Total unchanged');
  chk(svcOf(hid.text) === svcOf(base.text) && svcOf(hid.text) !== '?', 'deptHide leaves Service Amount unchanged');
}

/* --- deptOrder reorder --- */
{
  const re = gen(baseBill(), { fmt: { deptOrder: ['Profile', 'Room Rent'] } });
  const ft = flat(re.text), pill = ft.indexOf('Payer Payable');
  const pIdx = ft.indexOf('Profile', pill), rIdx = ft.indexOf('Room Rent', pill);
  chk(pill >= 0 && pIdx > pill && rIdx > pill && pIdx < rIdx, 'deptOrder moves Profile before Room Rent in detail pages');
  chk(grandOf(re.text) === grandOf(base.text), 'deptOrder leaves totals unchanged');
}

/* --- show toggles: cghs / hsn / pmis --- */
{
  const d1 = baseBill(); d1.items.find(x => x.code === 'CN002').al = 'ZZCGHS9';
  const on = gen(baseBill(), { fmt: { show: { cghs: true } } });
  const dOn = baseBill(); dOn.items.find(x => x.code === 'CN002').al = 'ZZCGHS9';
  const onT = gen(dOn, { fmt: { show: { cghs: true } } });
  const dOff = baseBill(); dOff.items.find(x => x.code === 'CN002').al = 'ZZCGHS9';
  const offT = gen(dOff, { fmt: { show: { cghs: false } } });
  chk(flat(onT.text).includes('ZZCGHS9'), 'show.cghs=true prints assigned CGHS code second line');
  chk(!flat(offT.text).includes('ZZCGHS9'), 'show.cghs=false hides assigned CGHS code');
  chk(flat(on.text).includes('( HSN:') && flat(on.text).includes('(PMIS4048'), 'base shows HSN and PMIS particulars');
  chk(!flat(on.text).includes('PMISPMIS'), 'base never prints a doubled PMIS prefix');
  const noHsn = gen(baseBill(), { fmt: { show: { hsn: false } } });
  chk(!flat(noHsn.text).includes('( HSN:') && flat(noHsn.text).includes('(PMIS4048'), 'show.hsn=false hides HSN only');
  const noPmis = gen(baseBill(), { fmt: { show: { pmis: false } } });
  chk(flat(noPmis.text).includes('( HSN:') && !flat(noPmis.text).includes('(PMIS'), 'show.pmis=false hides PMIS only');
}

/* --- Bed Details toggle --- */
{
  const mkBed = () => { const d = baseBill(); d.bed = [{ sl: 1, from: '10/12/2026', to: '15/12/2026', dur: '5', bed: 'MI12', cat: 'ICU' }]; return d; };
  const withBed = gen(mkBed());
  const noBed = gen(mkBed(), { fmt: { show: { bed: false } } });
  chk(flat(withBed.text).includes('Bed Details') && flat(withBed.text).includes('Payer Payable Total'), 'Bed Details + Payer Payable Total printed when available');
  chk(!flat(noBed.text).includes('Bed Details'), 'show.bed=false suppresses Bed Details section');
}

/* --- revN + Payer Payable Total source-vs-computed rule --- */
{
  const mkPt = () => { const d = baseBill(); d.p.payerTotal = 999999.99; d.bed = [{ sl: 1, from: '10/12/2026', to: '15/12/2026', dur: '5', bed: 'MI12', cat: 'ICU' }]; return d; };
  const r1 = gen(mkPt(), { revN: 1 });
  chk(flat(r1.text).includes('Revised Bill - Rev 1') && flat(r1.text).includes('9,99,999.99'), 'Rev 1 prints captured source Payer Payable Total');
  const r2 = gen(mkPt(), { revN: 2 });
  const m2 = flat(r2.text).match(/Payer Payable Total\s*:\s*([\d,]+\.\d\d)/);
  chk(flat(r2.text).includes('Revised Bill - Rev 2') && !flat(r2.text).includes('9,99,999.99') && m2 && m2[1] === fmtIN(r2.hs.totalC), 'Rev 2 prints computed Payer Payable Total');
}

/* --- Authorization split pairs --- */
{
  const mkAuth = (a) => { const d = baseBill(); d.p.authAmt = a; return d; };
  const probe = gen(mkAuth(0)); const payableC = probe.hs.totalC;
  const lo = gen(mkAuth((payableC - 100000) / 100));
  chk(rowAmt(lo.text, 'To Pay') === '1,000.00', 'auth < payable: To Pay = payable - auth');
  chk(rowAmt(lo.text, 'To be Refunded') === '0.00', 'auth < payable: To be Refunded 0.00');
  chk(rowAmt(lo.text, 'Net Payable') === fmtIN(payableC - 100000), 'auth < payable: Net Payable follows Authorization');
  const hi = gen(mkAuth((payableC + 100000) / 100));
  chk(rowAmt(hi.text, 'To Pay') === '0.00', 'auth > payable: To Pay 0.00');
  chk(rowAmt(hi.text, 'To be Refunded') === '1,000.00', 'auth > payable: To be Refunded = auth - payable');
  chk(rowAmt(hi.text, 'Net Payable') === fmtIN(hi.hs.totalC), 'auth > payable: Net Payable = payable total');
}

/* --- paper/orientation + margins/fonts/border smoke (amounts unchanged) --- */
{
  const legal = gen(baseBill(), { fmt: { paper: 'Legal', orient: 'landscape' } });
  const ps = legal.doc.internal.pageSize;
  chk(ps.getWidth() > ps.getHeight() && Math.abs(ps.getWidth() - 355.6) < 1.5, 'Legal landscape page geometry');
  const styled = gen(baseBill(), { fmt: { margin: { top: 20, bottom: 20, left: 16, right: 16 }, fonts: { table: 9.5, title: 15 }, spacing: { row: 1.25, section: 1.3 }, border: false } });
  chk(grandOf(styled.text) === grandOf(base.text), 'margin/font/spacing/border changes leave amounts unchanged');
}

console.log(fails ? ('HOSPITAL280 PDF CHECKS FAILED: ' + fails) : 'ALL HOSPITAL280 PDF CHECKS PASSED');
process.exit(fails ? 1 : 0);
