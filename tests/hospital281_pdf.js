/* v2.8.1 Hospital-format correction harness (node, offline; synthetic
 * data built to the R.P. Sahu reconciliation targets published in the
 * 2.8.1 mandate - no patient source rows):
 *   exact gross 62,074.03 -> rounded Service Amount 62,074.00
 *   Rounding Off -0.03 (applied EXACTLY ONCE)
 *   pharmacy gross 30,631.03 (51 entries kept separate), discount
 *   3,063.10 (10%), net 27,567.93; other sections 31,443.00
 *   page-2 final AND Grand Total both 59,010.90 (never 59,010.93)
 *   Authorization 68,872.00 / Payer Payable 68,871.00 preserved
 *   PMIS prints with one prefix (raw stored value untouched), PMIN
 *   preserved, pharmacy Date/Time columns only from source values,
 *   long Bed No wraps (never truncated), empty optional labels omitted.
 * Run: node tests/hospital281_pdf.js
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const vm = require('vm');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hosp281-'));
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
const fonts = {
  regular: fs.readFileSync(path.join(ROOT, 'resources/fonts/DejaVuSans.ttf')).toString('base64'),
  bold: fs.readFileSync(path.join(ROOT, 'resources/fonts/DejaVuSans-Bold.ttf')).toString('base64'),
};
const isPh = (i) => /pharmacy/i.test(i.dept);
const isCn = (i) => /consumable/i.test(i.dept);
const isAn = (i) => isPh(i) || isCn(i) || /cath|\bOT\b/i.test(i.dept) && !i.code;
const isProc = () => false;
const ccConcept = () => null;

let fails = 0;
function chk(cond, msg) { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) fails++; }
const flat = (t) => ' ' + String(t || '').replace(/\s+/g, ' ') + ' ';

const LONG_BED = '637C(SemiPrivateACWardNumber12NorthWing)';
function bill(opts) {
  opts = opts || {};
  const items = [];
  items.push({ dept: 'Consultation', deptCode: '999311', serial: '1', pcode: '', hsn: '', pmis: '', discPct: null, pg: 3, name: 'SYNTHETIC CONSULTATION', srcName: 'SYNTHETIC CONSULTATION', codes: [], code: '', qty: 1, rate: 20000, amt: 20000, _uid: 'so1' });
  items.push({ dept: 'Investigations', deptCode: '999311', serial: '2', pcode: '', hsn: '', pmis: '', discPct: null, pg: 3, name: 'SYNTHETIC INVESTIGATION', srcName: 'SYNTHETIC INVESTIGATION', codes: [], code: '', qty: 1, rate: 8000, amt: 8000, _uid: 'so2' });
  items.push({ dept: 'Equipment', deptCode: '999311', serial: '3', pcode: '', hsn: '', pmis: '', discPct: null, pg: 3, name: 'SYNTHETIC EQUIPMENT', srcName: 'SYNTHETIC EQUIPMENT', codes: [], code: '', qty: 1, rate: 3443, amt: 3443, _uid: 'so3' });
  for (let ix = 0; ix < 50; ix++) {
    const it = { dept: 'IP Pharmacy', deptCode: '999311', serial: String(ix + 1), pcode: '59438' + ix, hsn: '30049069', pmis: 'PMIS405013' + (200 + ix), pmin: '', discPct: null, pg: 4, qty: 1, rate: 600, amt: 600, name: 'SYNTHETIC MEDICINE ' + ix + ' SYRUP 100ML', srcName: 'SYNTHETIC MEDICINE ' + ix, codes: [], code: '', _uid: 'sp' + ix };
    if (ix === 0) it.pmis = 'PMIS405013176';            /* already prefixed */
    if (ix === 1) it.pmis = 'PMISPMIS405013177';      /* doubled prefix stored raw */
    if (ix === 2) it.pmis = '405013178';               /* bare digit value */
    if (ix === 3) { it.pmis = ''; it.pmin = 'PMIN404937907'; }
    items.push(it);
  }
  const last = { dept: 'IP Pharmacy', deptCode: '999311', serial: '51', pcode: '5943851', hsn: '30049099', pmis: 'PMIS405013176', pmin: '', discPct: null, pg: 4, qty: 1, rate: 631.03, amt: 631.03, name: 'SYNTHETIC MEDICINE LAST 100ML BOTTLE', srcName: 'SYNTHETIC MEDICINE LAST', codes: [], code: '', _uid: 'sp50' };
  if (opts.withDt !== false) { last.pharmDt = '17/08/2026'; last.pharmTm = '11:52'; }
  items.push(last);
  const p = Object.assign({
    bill: 'BPL-ICR-47198', name: 'Mr. R. P. SAHU', ip: 'BPLIP47198', uhid: 'ASHB.000047198',
    gstin: '23ADEFS5580L1ZQ', doctor: 'Dr. TEST DOCTOR', speciality: 'NEUROLOGY', ward: 'MICU',
    bed: LONG_BED, billingType: 'CREDIT', tpa: 'CENTRAL GOVERNMENT HEALTH SCHEME(CGHS)',
    employer: 'APOLLO BHOPAL GENERAL', authNo: 'AUTH47198', doa: '01/11/2026', dod: '05/11/2026',
    date: '05/11/2026', age: '62Y', sex: '', guardian: '', pan: '', refNo: '',
    address: 'MG Road, Bhopal, Madhya Pradesh', cell: '91-9993037085', billDateTime: '',
    authAmt: 68872, payerTotal: 68871, taxInvAmt: '', deposit: '',
  }, opts.p || {});
  return {
    p, items, ex: [], rows: [], hr: {}, off: {}, pharmDisc: 10, consDisc: 10,
    outputFormat: 'hospital', hospHidden: {}, sumLabel: {},
    pp: [{ dept: 'Laboratory', name: 'PATIENT PAYABLE ITEM', qty: 1, rate: 999, amt: 999, pp: 1, _uid: 'spp', codes: [], code: '' }],
    bed: [{ sl: 1, from: '01-Nov-2026', to: '05-Nov-2026', dur: '4', bed: '637C', cat: 'Semi Private' }],
  };
}
function pdfPagesOf(file) {
  const out = execFileSync('python3', ['-c', "import sys;from pypdf import PdfReader;print((chr(10)+'---PAGE---'+chr(10)).join((p.extract_text() or '') for p in PdfReader(sys.argv[1]).pages))", file], { encoding: 'utf8' });
  return out.split('---PAGE---');
}
function gen(opts) {
  opts = opts || {};
  const fin = GovClaimPdf._hospFinSummary(6207403, 306310);
  const input = {
    scheme: 'Railway', ward: 0, merge: false, breakupPos: 'page',
    settings: { paper: 'A4', orient: 'portrait', font: 11 },
    data: opts.data || bill(opts.billOpts), R, wordsFn: words, isPh, isCn, isAn, isProc, ccConcept, fonts, CR: {}, manualMerges: {}, jsPDF,
    hospClaims: opts.noFin ? { totalC: 5901093, perItem: {}, unresolved: [] } : { totalC: 5901093, fin, perItem: {}, unresolved: [] },
    revN: opts.revN || 1, fmt: opts.fmt || null,
  };
  const doc = GovClaimPdf.createHospitalPdf(input);
  const f = path.join(tmpDir, 'v281-' + (++seq) + '.pdf');
  fs.writeFileSync(f, Buffer.from(doc.output('arraybuffer')));
  const pages = pdfPagesOf(f);
  return { pages, full: pages.join('\n'), flat: flat(pages.join(' ')), input };
}
const rowAmt = (t, label) => { const m = t.match(new RegExp('(^|\\n)' + label + '\\s+([\\d,]+\\.\\d\\d)')); return m ? m[2] : '?'; };

/* --- authoritative summary helper (paise-exact, rounding once) --- */
{
  const fin = GovClaimPdf._hospFinSummary(6207403, 306310);
  chk(fin.exactGrossC === 6207403 && fin.roundedGrossC === 6207400 && fin.roundOffC === -3 && fin.discC === 306310 && fin.finalC === 5901090,
    'hospFinSummary: exact 62,074.03, rounding -0.03, discount 3,063.10, final 59,010.90');
  const fin0 = GovClaimPdf._hospFinSummary(334906856, 0);
  chk(fin0.roundOffC === 44 && fin0.finalC === 334906900, 'hospFinSummary: +0.44 fixture case rounds once to 33,49,069.00');
}

/* --- PMIS display normalization (raw values never touched) --- */
{
  const D = GovClaimPdf._pmisDispOf;
  chk(D('PMIS405013176') === 'PMIS405013176', 'pmisDisp: prefixed value printed once');
  chk(D('PMISPMIS405013176') === 'PMIS405013176', 'pmisDisp: doubled prefix collapses to one');
  chk(D('405013176') === 'PMIS405013176', 'pmisDisp: bare digit value gains prefix for display');
  chk(D('PMIN404937907') === 'PMIN404937907', 'pmisDisp: PMIN preserved exactly');
  chk(D('ABC123') === 'ABC123' && D('') === '', 'pmisDisp: other prefixes/empty untouched');
}

/* --- base Sahu-target render --- */
const baseData = bill();
const base = gen({ data: baseData });
const p1 = flat(base.pages[0] || ''), p2text = base.pages[1] || '', F = base.flat;

chk(p1.includes('Consultation(999311 ) 20,000.00') && p1.includes('Investigations(999311 ) 8,000.00') && p1.includes('Equipment(999311 ) 3,443.00'),
  'p1 other-section amounts (sum 31,443.00)');
chk(p1.includes('IP Pharmacy(999311 ) 30,631.03'), 'p1 pharmacy gross section amount 30,631.03 (exact gross 62,074.03)');
chk(p1.replace(/ /g, '').includes(LONG_BED), 'p1 long Bed No fully wrapped, never truncated');
chk(!p1.includes('Date Time'), 'p1 blank Date Time label omitted (no source value)');
chk(!p1.includes('Guardian') && !p1.includes('Reference No') && !p1.includes('Sex :'), 'p1 empty Guardian/Reference/Sex labels omitted');
chk(p1.includes('Cell') && p1.includes('91-9993037085'), 'p1 source Cell No preserved with address');
chk(p2text.includes('Service Amount') && flat(p2text).includes('Service Amount 62,074.00'), 'p2 Service Amount is the rounded gross 62,074.00');
chk(flat(p2text).includes('Rounding Off -0.03'), 'p2 Rounding Off -0.03 shown transparently');
chk(flat(p2text).includes('Total Discount 3,063.10'), 'p2 Total Discount 3,063.10');
chk(flat(p2text).includes('Service Amount After Discount (Bill of Supply) 59,010.90'), 'p2 final after discount 59,010.90');
chk(flat(p2text).includes('Authorization Amount(1)') && flat(p2text).includes('68,872.00'), 'p2 Authorization Amount 68,872.00 preserved');
chk(rowAmt(p2text, 'To Pay') === '0.00' && rowAmt(p2text, 'To be Refunded') === '9,861.10' && rowAmt(p2text, 'Net Payable') === '59,010.90',
  'p2 To Pay/Refunded/Net Payable split from preserved Authorization');
chk(flat(p2text).includes(words(59010.90)), 'p2 amount-in-words matches the final amount');
chk(F.includes('Grand Total : 59,010.90'), 'Grand Total equals p2 final 59,010.90');
chk(!F.includes('59,010.93'), 'the old +0.03 Grand Total defect is gone');
chk(F.includes('Payer Payable Total : 68,871.00'), 'Rev 1 Payer Payable Total preserved independently (68,871.00)');
chk(F.includes('Pharmacy Amount (Gross) 30,631.03') && F.includes('Net Amount 27,567.93'), 'DRGU100 pharmacy gross/net (discount 10%)');
chk(F.includes('(PMIS405013176 )') && F.includes('(PMIS405013178 )') && F.includes('(PMIN404937907 )'), 'PMIS once / bare prefixed / PMIN preserved in pharmacy particulars');
chk(!F.includes('PMISPMIS'), 'no doubled PMIS prefix anywhere in the PDF');
chk(F.includes('17/08/2026') && F.includes('11:52'), 'pharmacy source Date/Time rendered');
chk(F.includes('SYNTHETIC MEDICINE 0 ') && F.includes('SYNTHETIC MEDICINE 49 '), 'all 51 pharmacy entries kept separate (no auto-merge at PDF time)');
chk(!F.includes('PATIENT PAYABLE ITEM'), 'Patient Payable rows excluded');
chk(baseData.items[4].pmis === 'PMISPMIS405013177' && baseData.items[5].pmis === '405013178', 'stored raw identifiers untouched by rendering');

/* --- supplied-fin and fallback paths agree --- */
{
  const r = gen({ noFin: true });
  chk(r.flat.includes('Grand Total : 59,010.90'), 'fallback fin derivation also yields Grand Total 59,010.90');
}

/* --- Rev 2: Payer Payable Total follows the computed final --- */
{
  const r = gen({ revN: 2 });
  chk(r.flat.includes('Revised Bill - Rev 2') && r.flat.includes('Payer Payable Total : 59,010.90'), 'Rev 2 Payer Payable Total = computed final');
}

/* --- no source Date/Time: columns omitted, never fabricated --- */
{
  const r = gen({ billOpts: { withDt: false } });
  chk(!r.flat.includes('17/08/2026') && !/(^| )Time( |$)/.test(r.flat), 'no source pharmacy Date/Time -> no Date/Time columns');
  const r2 = gen({ fmt: { show: { pmisDt: false } } });
  chk(!r2.flat.includes('17/08/2026'), 'show.pmisDt=false omits the columns even when source values exist');
}

/* --- present optional fields print normally --- */
{
  const r = gen({ billOpts: { p: { sex: 'Male', guardian: 'GUARDIAN NAME', refNo: 'REF47198', billDateTime: '05/12/2026 02:36 PM', bed: '637C(Semi Private)' } } });
  const rp1 = flat(r.pages[0] || '');
  chk(rp1.includes('Sex :') && rp1.includes('Male'), 'present Sex prints');
  chk(rp1.includes('Guardian') && rp1.includes('GUARDIAN NAME'), 'present Guardian prints');
  chk(rp1.includes('Reference No : REF47198'), 'present Reference No prints');
  chk(rp1.includes('Date : 05/12/2026') && rp1.includes('Time : 02:36 PM'), 'present Date/Time prints as Date + Time');
  chk(rp1.includes('637C(Semi Private)'), 'spaced Bed No prints in full');
}

console.log(fails ? ('\n' + fails + ' HOSPITAL281 PDF CHECK(S) FAILED') : '\nALL HOSPITAL281 PDF CHECKS PASSED');
process.exit(fails ? 1 : 0);
