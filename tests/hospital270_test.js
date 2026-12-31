'use strict';
/* v2.7.0 golden-master template harness.
 * 1) parse() captures the Apollo HIS Bill-of-Supply page-1 header block
 *    (GSTIN, UHID, doctor, speciality, ward, bed, billing type, TPA,
 *    employer, reference/authorization numbers, PAN, bill-to, guardian,
 *    address, bill date-time) - additive only, blank when absent.
 * 2) Per-item doctor/speciality/dates captured from the source row.
 * 3) Patient Payable rows are split out of the claim items (preserved
 *    separately) and never enter hospSummary totals.
 * 4) Mandated merge prompt wording.
 * Run: node tests/hospital270_test.js
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const R = JSON.parse(html.match(/const R=(\{.*?\});\n/s)[1]);
const CR = {};
const codeBlock = html.slice(html.indexOf('/*CODEEXTRACT_START*/'), html.indexOf('/*CODEEXTRACT_END*/'));
const portalBlock = html.slice(html.indexOf('/*PORTALPARSE_START*/'), html.indexOf('/*PORTALPARSE_END*/'));
const hospBlock = html.slice(html.indexOf('/*HOSP240_START*/'), html.indexOf('/*HOSP240_END*/'));
const parseSeg = html.slice(html.indexOf('function parse(pages)'), html.indexOf('const UI=', html.indexOf('function parse(pages)')));
const isPh = (i) => /pharmacy/i.test(i.dept);
const isCn = (i) => /consumable/i.test(i.dept);
const money = (v) => (+v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const e = (s) => String(s == null ? '' : s);
const words = () => 'TEST WORDS';
const pctOf = (v) => { const x = +v; return v == null || isNaN(x) ? 10 : Math.min(100, Math.max(0, Math.round(x * 100) / 100)); };
const fmtPct = (v) => String(+pctOf(v).toFixed(2));
function pharmMoney(d) {
  const items = (d.items || []).concat(d.ex || []).filter(i => !i.hospRm && !((d.hospHidden || {})[i.dept]));
  const pc = items.filter(isPh).reduce((n, i) => n + Math.round((+i.amt || 0) * 100), 0);
  const cc = items.filter(isCn).reduce((n, i) => n + Math.round((+i.amt || 0) * 100), 0);
  const pp = pctOf(d.pharmDisc), cp = pctOf(d.consDisc);
  const pd = Math.floor(pc * pp / 100 + 0.5), cd = Math.floor(cc * cp / 100 + 0.5);
  return { pharmC: pc, consC: cc, combinedC: pc + cc, pharmPct: pp, consPct: cp, pharmDiscC: pd, consDiscC: cd, discC: pd + cd, netC: pc + cc - pd - cd };
}
const api = new Function('R', 'CR', 'isPh', 'isCn', 'ccConcept', 'extractPackageCodes', 'isAn', 'pharmMoney', 'fmtPct', 'words', 'money', 'e', 'w', 'doc',
  codeBlock + '\n' + portalBlock + '\n' + hospBlock + '\n' + parseSeg + '\nreturn {ccConcept, extractPackageCodes, deriveCodedRows, hospSummary, hospEnsureMeta, hospRederive, hospitalWorkspaceHtml, hospCodesOf, parse};')
  (R, CR, isPh, isCn, undefined, undefined, (i) => isPh(i) || isCn(i) || /cath|\bOT\b/i.test(i.dept) && !i.code, pharmMoney, fmtPct, words, money, e, 0, null);
const { deriveCodedRows, hospSummary, hospEnsureMeta, hospitalWorkspaceHtml, parse } = api;

let fails = 0;
function check(name, cond, extra) {
  if (cond) console.log('PASS ' + name);
  else { fails++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); }
}

/* ---------- HIS page-1 style fixture (pdf.js text items) ---------- */
const cell = (s, x, y) => ({ s, x, y, h: 10 });
let Y = 900;
const row = (...cells) => { Y -= 22; return cells.map(([s, x]) => cell(s, x, Y)); };
const page = [
  ...row(['APOLLO SAGE HOSPITAL', 80]),
  ...row(['GSTIN :', 80], ['23ADEFS5580L1ZQG', 150]),
  ...row(['Name :', 80], ['Mr. KAMTA PRASAD TIWARI', 140], ['IP No :', 400], ['BPLIP39538', 460]),
  ...row(['Address HOSHANGABAD, RAJA MOHALLA Bhopal Madhya Pradesh India, Cell No:91-9993037085', 80]),
  ...row(['Age : 79Yr 8Mth 7Days', 80], ['Sex :', 400], ['Male', 460]),
  ...row(['UHID :', 80], ['*ASHB.0000138360*', 140]),
  ...row(['IP Number:', 80], ['*BPLIP39538*', 200], ['Bill No :', 400], ['BPL-ICR-29191', 480]),
  ...row(['Date Time ::', 80], ['08-Sep-2026 14:36:21', 200]),
  ...row(['Doctor Name', 80], ['Dr. JUSTIN THOMAS', 200], ['Speciality        :', 400], ['NEUROLOGY', 560]),
  ...row(['Admission Date', 80], ['10-Aug-2026 14:37:20 pm', 200]),
  ...row(['Discharge Date', 80], ['08-Sep-2026 12:10:45 pm', 200]),
  ...row(['Billing Type', 80], ['CREDIT', 200], ['Ward Name', 400], ['MICU', 500]),
  ...row(['Bed No', 80], ['MI12(ICU )', 200], ['Authorization No:', 400], ['AUTH6789', 560]),
  ...row(['TPA/Corporate(1): CENTRAL GOVERNMENT HEALTH SCHEME(CGHS)', 80]),
  ...row(['Employer Name: APOLLO BHOPAL GENERAL', 80], ['Pan Number :', 400], ['ABCDE1234F', 500]),
  ...row(['Reference No :', 80], ['REF12345', 200]),
  ...row(['Bill To(1) :', 80], ['CENTRAL GOVERNMENT HEALTH SCHEME(CGHS)', 200]),
  ...row(['Guardian Name', 80]),
  ...row(['SASHANK', 80]),
  ...row(['1', 10], ['Blood Bank Procedure (999311 )', 80], ['9,450.00', 600]),
  ...row(['2', 10], ['Consultation (999311 )', 80], ['29,750.00', 600]),
  ...row(['Blood Bank Procedure(999311 )', 80]),
  ...row(['1', 10], ['1056185', 50], ['BLOOD TRANSFUSION CHARGE', 80], ['CGHS-CC008-2025', 220], ['1.00', 400], ['3,150.00', 470], ['3,150.00', 560]),
  ...row(['Consultation(999311 )', 80]),
  ...row(['1', 10], ['2117', 50], ['IP CONSULTATION CHARGES', 80], ['CGHS-CN002-2025', 220], ['1.00', 400], ['350.00', 470], ['350.00', 560], ['Dr. JUSTIN THOMAS ( NEUROLOGY )', 720], ['10-Aug-2026', 800], ['11-Aug-2026', 880]),
  ...row(['Patient Payable', 80]),
  ...row(['1', 10], ['9999', 50], ['PATIENT PAYABLE SPECIMEN', 80], ['1.00', 400], ['500.00', 470], ['500.00', 560]),
];
const r = parse([page]);
const p = r.p || {};
check('GSTIN captured', p.gstin === '23ADEFS5580L1ZQ', p.gstin);
check('UHID captured', p.uhid === 'ASHB.0000138360', p.uhid);
check('Doctor Name captured', /JUSTIN THOMAS/.test(p.doctor || ''), p.doctor);
check('Speciality captured', p.speciality === 'NEUROLOGY', p.speciality);
check('Ward Name captured', p.ward === 'MICU', p.ward);
check('Bed No captured', /MI12/.test(p.bed || ''), p.bed);
check('Billing Type captured', p.billingType === 'CREDIT', p.billingType);
check('TPA/Corporate captured', /CENTRAL GOVERNMENT HEALTH SCHEME/.test(p.tpa || ''), p.tpa);
check('Employer captured', /APOLLO BHOPAL/.test(p.employer || ''), p.employer);
check('Reference No captured', p.refNo === 'REF12345', p.refNo);
check('Authorization No captured', p.authNo === 'AUTH6789', p.authNo);
check('PAN captured', p.pan === 'ABCDE1234F', p.pan);
check('Bill To captured', /CENTRAL GOVERNMENT/.test(p.billTo || ''), p.billTo);
check('Guardian captured', p.guardian === 'SASHANK', p.guardian);
check('Address captured (cell no stripped)', /HOSHANGABAD/.test(p.address || '') && !/Cell/.test(p.address || ''), p.address);
check('Bill Date Time captured', /08-Sep-2026/.test(p.billDateTime || ''), p.billDateTime);
check('existing fields still captured', p.bill === 'BPL-ICR-29191' && p.ip === 'BPLIP39538' && /KAMTA/.test(p.name || '') && p.sex === 'Male' && !!p.doa && !!p.dod, JSON.stringify([p.bill, p.ip, p.name, p.sex, p.doa, p.dod]));
const consult = (r.items || []).find(i => /CONSULTATION CHARGES/.test(i.name || ''));
check('consultation item parsed with code CN002', !!consult && consult.code === 'CN002', consult && consult.code);
check('item doctor captured', !!consult && /JUSTIN THOMAS/.test(consult.doc || ''), consult && consult.doc);
check('item doctor speciality captured', !!consult && consult.docSpl === 'NEUROLOGY', consult && consult.docSpl);
check('item start/end dates captured', !!consult && consult.d1 === '10-Aug-2026' && consult.d2 === '11-Aug-2026', consult && JSON.stringify([consult.d1, consult.d2]));
check('service summary captured', r.sum && r.sum['Blood Bank Procedure'] === 9450, JSON.stringify(r.sum));
const ppItems = (r.items || []).filter(i => i.pp);
check('Patient Payable rows flagged pp', ppItems.length === 1 && /PATIENT PAYABLE SPECIMEN/.test(ppItems[0].name), ppItems.map(i => i.name).join('|'));

/* PP split (upload-handler behaviour) keeps PP out of claim totals */
{
  const d = { p, items: r.items.filter(i => !i.pp), pp: ppItems, ex: [], rows: [], hr: {}, off: {}, pharmDisc: 10, consDisc: 10, outputFormat: 'hospital', hospHidden: {} };
  const drv = deriveCodedRows(d, 'Railway', 0); d.rows = drv.rows; d.hr = drv.hr;
  hospEnsureMeta(d);
  const hs = hospSummary(d, 0);
  check('PP amount excluded from claim total', hs.totalC === (315000 + 35000), 'totalC=' + hs.totalC);
  check('PP source records preserved separately', d.pp.length === 1 && Math.round(d.pp[0].amt * 100) === 50000);
}

/* ---------- workspace: prompt wording + header fields ---------- */
{
  const d = { p, items: r.items.filter(i => !i.pp), pp: ppItems, ex: [], rows: [], hr: {}, off: {}, pharmDisc: 10, consDisc: 10, outputFormat: 'hospital', hospHidden: {} };
  const mk2 = (o) => Object.assign({ serial: '', pcode: '', deptCode: '', hsn: '', pmis: '', discPct: null, pg: 1 }, o);
  d.items = d.items.concat([
    mk2({ dept: 'IP Pharmacy', name: 'MALIDENS I.V. 100ML', pcode: '594381', hsn: '300490', pmis: 'PMIS404810101', qty: 1, rate: 320, amt: 320 }),
    mk2({ dept: 'IP Pharmacy', name: 'MALIDENS I.V. 100ML', pcode: '594381', hsn: '300490', pmis: 'PMIS404810102', qty: 1, rate: 320, amt: 320 }),
  ]);
  hospEnsureMeta(d);
  const drv = deriveCodedRows(d, 'Railway', 0); d.rows = drv.rows; d.hr = drv.hr;
  const ws = hospitalWorkspaceHtml(d, hospSummary(d, 0));
  check('merge prompt uses mandated wording', ws.includes('Duplicate entries found. Would you like to merge them?'));
  check('workspace header shows captured doctor/ward/TPA', ws.includes('JUSTIN THOMAS') && ws.includes('MICU') && ws.includes('CENTRAL GOVERNMENT'));
}

console.log(fails ? ('\n' + fails + ' CHECK(S) FAILED') : '\nALL HOSPITAL270 CHECKS PASSED');
process.exit(fails ? 1 : 0);
