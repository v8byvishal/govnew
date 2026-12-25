/* GovClaim Studio — direct PDF generation for the final hospital bill.
 *
 * Renders the SAME computed bill state the on-screen/print view uses
 * (same rows, factors, totals, merge behaviour) into a real PDF file —
 * no browser print dialog, no browser headers/footers, no network.
 * Patient Payable items are never read by this generator.
 *
 * API:
 *   GovClaimPdf.createPdf(input) -> jsPDF document
 *   GovClaimPdf.suggestFilename(patient) -> "BPLIP..._NAME_..._DD-MM-YYYY.pdf"
 *   GovClaimPdf.savePdf(doc, filename) -> Promise<{saved, cancelled, filename, location}>
 *
 * input: {scheme, ward, merge, breakupPos ('page'|'after'|'inline'),
 *         settings {paper, orient, top, right, bottom, left, font},
 *         data (bill state), R, CR (active owner custom codes, optional), wordsFn, isPh, isCn, isAn, isProc,
 *         fonts {regular, bold} (base64 TTF, optional), jsPDF (optional class)}
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GovClaimPdf = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var money = function (v) {
    return (+v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };
  var qtyFmt = function (x) { return String(+ (+x).toFixed(2)); };
  var rankOf = function (r) { return r.code === 'CC001' ? 0 : r.code === 'WC001' ? 1 : /^CN/.test(r.code) ? 2 : r.f < 1 ? 3 : 4; };

  function cleanPart(s) {
    return String(s == null ? '' : s)
      .replace(/[<>:\"/\\|?*\x00-\x1f]/g, '')
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '');
  }
  function pdfDate(p, today) {
    var raw = String((p && p.date) || '');
    var m = raw.match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/) || raw.match(/(\d{4})\-(\d{1,2})\-(\d{1,2})/);
    var z = function (n) { return String(n).padStart(2, '0'); };
    if (m) {
      var d, mo, y;
      if (m[1].length === 4) { y = m[1]; mo = m[2]; d = m[3]; }
      else { d = m[1]; mo = m[2]; y = m[3]; }
      if (+d >= 1 && +d <= 31 && +mo >= 1 && +mo <= 12) return z(+d) + '-' + z(+mo) + '-' + y;
    }
    var t = today || new Date();
    return z(t.getDate()) + '-' + z(t.getMonth() + 1) + '-' + t.getFullYear();
  }
  function suggestFilename(p, today) {
    p = p || {};
    var name = cleanPart(String(p.name || '').toUpperCase()) || 'PATIENT';
    var ip = cleanPart(p.ip) || cleanPart(p.bill) || 'NO-IP';
    var bill = cleanPart(p.bill) || ip;
    return ip + '_' + name + '_' + bill + '_' + pdfDate(p, today) + '.pdf';
  }

  function cents(v) { return Math.round((+v || 0) * 100); }
  function qtyUnits(v) { return Math.round((+v || 0) * 1e6); }
  function sourceRateCents(i) {
    var q = qtyUnits(i.qty);
    return q ? Math.round(cents(i.amt) * 1e6 / q) : cents(i.rate);
  }
  function normKey(name) { return String(name || '').toUpperCase().replace(/[^A-Z0-9%.]/g, ''); }
  function manualSetOf(mm) {
    var s = {};
    if (Array.isArray(mm)) mm.forEach(function (x) { s[normKey(x)] = true; });
    else if (mm && typeof mm === 'object') Object.keys(mm).forEach(function (x) { if (mm[x]) s[normKey(x)] = true; });
    return s;
  }
  function groupedMerge(list, merge, isPharmacy, manualMerges) {
    if (!merge) return list.slice();
    var man = manualSetOf(manualMerges);
    var m = {}, order = [];
    list.forEach(function (src) {
      var full = normKey(src.name);
      var k = isPharmacy ? (man[full] ? full : full + '|' + cents(src.rate)) : full + '|' + cents(src.rate);
      var o = m[k];
      if (!o) {
        o = m[k] = Object.assign({}, src, { qtyU: 0, amtC: 0, c: 0, sources: [], rateCents: {} });
        order.push(o);
      }
      o.sources.push({ name: src.name, qty: +src.qty || 0, rate: +src.rate || 0, amt: +src.amt || 0 });
      o.qtyU += qtyUnits(src.qty);
      o.amtC += cents(src.amt);
      o.c++;
      o.rateCents[sourceRateCents(src)] = true;
    });
    return order.map(function (o) {
      o.qty = o.qtyU / 1e6;
      o.amt = o.amtC / 100;
      o.rate = o.qtyU ? o.amtC * 10000 / o.qtyU : 0;
      o.diffRates = Object.keys(o.rateCents).length > 1;
      o.manualMerged = !!man[normKey(o.name)];
      return o;
    }).sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
  }

  function createPdf(input) {
    var R = input.R, CR = input.CR || {}, data = input.data, scheme = input.scheme, w = input.ward || 0;
    var st = Object.assign({ paper: 'A4', orient: 'portrait', top: 12, right: 12, bottom: 12, left: 12, font: 11 }, input.settings || {});
    var breakupPos = st.breakupPos || input.breakupPos || 'page';
    var merge = !!input.merge;
    var manualMerges = input.manualMerges || (data && data.manualMerges) || {};
    var JsPDF = input.jsPDF || (root.jspdf && root.jspdf.jsPDF) || (typeof window !== 'undefined' && window.jspdf && window.jspdf.jsPDF);
    if (!JsPDF) throw new Error('PDF library not loaded');
    var formats = { A4: [210, 297], Letter: [215.9, 279.4], Legal: [215.9, 355.6] };
    var fmt = formats[st.paper] || formats.A4;
    var doc = new JsPDF({ orientation: st.orient === 'landscape' ? 'landscape' : 'portrait', unit: 'mm', format: fmt });
    if (typeof doc.autoTable !== 'function') throw new Error('PDF table plugin not loaded');
    try { doc.setProperties({ title: '', creator: '', producer: '' }); } catch (e) { /* metadata is optional */ }
    var pageW = doc.internal.pageSize.getWidth(), pageH = doc.internal.pageSize.getHeight();
    var M = { top: +st.top || 12, right: +st.right || 12, bottom: +st.bottom || 12, left: +st.left || 12 };
    var fontName = 'helvetica';
    if (input.fonts && input.fonts.regular) {
      try {
        doc.addFileToVFS('GovClaimSans.ttf', input.fonts.regular);
        doc.addFont('GovClaimSans.ttf', 'GovClaimSans', 'normal');
        if (input.fonts.bold) {
          doc.addFileToVFS('GovClaimSans-Bold.ttf', input.fonts.bold);
          doc.addFont('GovClaimSans-Bold.ttf', 'GovClaimSans', 'bold');
        }
        fontName = 'GovClaimSans';
      } catch (e) { fontName = 'helvetica'; }
    }
    var sf = Math.min(1.15, Math.max(0.85, (+st.font || 11) / 11));
    var d = data, p = d.p || {};

    /* --- replicate the bill calculation exactly (same as paper()) --- */
    var rows = (d.rows || []).map(function (r) { return Object.assign({}, r); });
    if (scheme === 'Railway') {
      rows.filter(function (r) { return input.isProc(r.code) && !r.fix; })
        .sort(function (a, b) { return R[b.code][w + 1] - R[a.code][w + 1]; })
        .forEach(function (r, i) { r.f = !d.auto || i === 0 ? 1 : i === 1 ? .5 : .25; });
    }
    rows.sort(function (a, b) { return rankOf(a) - rankOf(b); });

    var allItems = (d.items || []).concat(d.ex || []);
    var total = 0;
    var sourceItems = (d.items || []).concat(d.ex || []);
    var body = rows.map(function (r) {
      var x = R[r.code], sn = r.customSnapshot || null, cu = !sn && CR[r.code] ? CR[r.code] : null;
      var rate;
      if (r.manualRate != null && r.manualRate !== '') rate = +r.manualRate || 0;
      else if (sn) rate = sn.rates && sn.rates[w] != null ? +sn.rates[w] : 0;
      else if (cu) { var cr = cu.rates || [cu.general_rate, cu.semi_rate, cu.private_rate]; rate = cr[w] == null ? 0 : +cr[w]; }
      else rate = x ? x[w + 1] : 0;
      var amt = Math.round(rate * r.qty * r.f * 100) / 100;
      total += amt;
      var src = null;
      for (var si = 0; si < sourceItems.length; si++) {
        if (String(sourceItems[si].code || '').toUpperCase() === String(r.code || '').toUpperCase()) { src = sourceItems[si].name; break; }
      }
      var desc = sn ? sn.description : x ? x[0] : cu ? cu.description : (src || 'Code rate list me nahi');
      return [r.code, desc, money(rate), qtyFmt(r.qty * r.f), money(amt)];
    });
    var annexGroups = {}, groupOrder = [];
    allItems.filter(input.isAn).forEach(function (i) {
      if (!annexGroups[i.dept]) { annexGroups[i.dept] = []; groupOrder.push(i.dept); }
      annexGroups[i.dept].push(i);
    });
    [['DRGU100', 'IP Pharmacy / Drug Bill (breakup attached)', input.isPh],
     ['CNSU100', 'IP Consumables (breakup attached)', input.isCn]].forEach(function (cfg) {
      var a = allItems.filter(cfg[2]).reduce(function (n, i) { return n + i.amt; }, 0);
      if (a && !(d.off || {})[cfg[0]]) {
        total += a;
        body.push([cfg[0], cfg[1], money(a), '1', money(a)]);
      }
    });
    var otherItems = (d.items || []).filter(function (i) { return !i.code && !input.isAn(i) && i.dept !== 'Room Rent'; });

    /* --- layout: hospital Final-Bill reference structure ---
     * Centered heading, patient-info block, horizontal divider, main bill
     * directly underneath, divider after the main bill, total + amount in
     * words, credit/signatory, then separate PHARMACY and CONSUMABLES
     * breakup annexures. No internal labels or metadata are printed. */
    var y = M.top;
    var endY = function () { return pageH - M.bottom; };
    function divider(yy) {
      if (yy > endY() - 10) { doc.addPage(); yy = M.top; }
      doc.setDrawColor(0, 0, 0); doc.setLineWidth(0.5);
      doc.line(M.left, yy, pageW - M.right, yy);
      return yy + 4;
    }
    doc.setFont(fontName, 'bold'); doc.setFontSize(16 * sf); doc.setTextColor(0, 0, 0);
    doc.text('Final - Bill', pageW / 2, y + 5, { align: 'center' });
    y += 12;
    doc.setFont(fontName, 'normal'); doc.setFontSize(9.5 * sf);
    var midX = pageW / 2 + 4;
    var metaL = [['BILL NO-', p.bill], ['Patient Name:-', p.name], ['D.O.A -', p.doa]];
    var metaR = [['DATE:-', p.date], ['AGE/SEX :-', p.age],
                 ['D.O.D -', p.dod]];
    metaL.forEach(function (kv, i) { doc.text(kv[0] + ' ' + (kv[1] || ''), M.left, y + i * 5.2); });
    metaR.forEach(function (kv, i) { doc.text(kv[0] + ' ' + (kv[1] || ''), midX, y + i * 5.2); });
    y += metaL.length * 5.2 + 2;
    y = divider(y);

    var tableStyles = {
      styles: {
        font: fontName, fontSize: 9.5 * sf, cellPadding: { top: 1.5, bottom: 1.5, left: 1.8, right: 1.8 },
        lineWidth: 0.12, lineColor: [130, 130, 130], textColor: [0, 0, 0]
      },
      headStyles: { fillColor: [232, 232, 232], textColor: [0, 0, 0], font: fontName, fontStyle: 'bold', fontSize: 9.5 * sf },
      rowPageBreak: 'avoid'
    };
    function mainTable(rowsArr, startY, head) {
      doc.autoTable(Object.assign({}, tableStyles, {
        margin: { top: M.top, right: M.right, bottom: M.bottom, left: M.left },
        startY: startY,
        head: head ? [['Package Code', 'Particulars', 'Rate (₹)', 'Qty', 'Total Amount (₹)']] : [],
        body: rowsArr,
        columnStyles: {
          0: { cellWidth: 24, fontStyle: 'bold' },
          1: { cellWidth: 'auto' },
          2: { halign: 'right', cellWidth: 27 },
          3: { halign: 'right', cellWidth: 13 },
          4: { halign: 'right', cellWidth: 31 }
        }
      }));
      return doc.lastAutoTable.finalY;
    }
    function annexTable(titleText, list, startY, headingAbove, isPharmacySection) {
      if (headingAbove && startY > endY() - 24) { doc.addPage(); startY = M.top; }
      var hy = startY;
      doc.setFont(fontName, 'bold'); doc.setFontSize(11.5 * sf); doc.setTextColor(0, 0, 0);
      doc.text(titleText, M.left, hy + 4);
      doc.setTextColor(0, 0, 0);
      var merged = groupedMerge(list, merge, !!isPharmacySection, manualMerges);
      var rowsA = merged.map(function (i) { return [i.name, money(i.rate), qtyFmt(i.qty), money(i.amt)]; });
      rowsA.push(['', '', 'Total', money(list.reduce(function (n, i) { return n + cents(i.amt); }, 0) / 100)]);
      doc.autoTable(Object.assign({}, tableStyles, {
        margin: { top: M.top, right: M.right, bottom: M.bottom, left: M.left },
        startY: hy + 6,
        head: [['Particulars', 'Rate (₹)', 'Qty', 'Amount (₹)']],
        body: rowsA,
        columnStyles: {
          0: { cellWidth: 'auto' },
          1: { halign: 'right', cellWidth: 27 },
          2: { halign: 'right', cellWidth: 13 },
          3: { halign: 'right', cellWidth: 31 }
        },
        footStyles: { fontStyle: 'bold' }
      }));
      return doc.lastAutoTable.finalY;
    }
    var pharmItems = allItems.filter(input.isPh);
    var consItems = allItems.filter(input.isCn);
    var otherDepts = groupOrder.filter(function (dept) { return !input.isPh({ dept: dept }) && !input.isCn({ dept: dept }); });
    var drguIdx = body.findIndex(function (r) { return r[0] === 'DRGU100'; });
    var inlinePharm = breakupPos === 'inline' && drguIdx >= 0 && pharmItems.length > 0;

    if (inlinePharm) {
      y = mainTable(body.slice(0, drguIdx + 1), y, true);
      y = annexTable('PHARMACY BREAKUP', pharmItems, y + 4, true, true) + 3;
      if (body.length > drguIdx + 1) y = mainTable(body.slice(drguIdx + 1), y + 2, false);
    } else {
      y = mainTable(body, y, true);
    }

    y = divider(y + 2);
    doc.setFont(fontName, 'bold'); doc.setFontSize(12 * sf); doc.setTextColor(0, 0, 0);
    doc.text('TOTAL AMOUNT: ₹' + money(total), pageW - M.right, y + 5, { align: 'right' });
    y += 10;
    doc.setFont(fontName, 'normal'); doc.setFontSize(9.5 * sf);
    doc.text('In Words- ' + input.wordsFn(total), M.left, y + 4);
    y += 12;
    if (y > endY() - 22) { doc.addPage(); y = M.top; }
    doc.setFontSize(9.5 * sf);
    doc.text('Credit : C/O NHA, Dated:- ' + (p.date || ''), M.left, y + 4);
    var signX = pageW - M.right;
    doc.text('For: Apollo Sage Hospital', signX, y + 4, { align: 'right' });
    doc.setLineWidth(0.3); doc.setDrawColor(0, 0, 0);
    doc.line(signX - 42, y + 13, signX, y + 13);
    doc.text('Authorised Signatory', signX, y + 18, { align: 'right' });
    y += 22;

    var hasRestAnnex = consItems.length || otherDepts.length || otherItems.length || (!inlinePharm && pharmItems.length);
    if (hasRestAnnex) {
      if (breakupPos === 'page' && !inlinePharm) { doc.addPage(); y = M.top; }
      if (!inlinePharm && pharmItems.length) y = annexTable('PHARMACY BREAKUP', pharmItems, y + 4, true, true) + 4;
      if (consItems.length) y = annexTable('CONSUMABLES BREAKUP', consItems, y + 6, true, false) + 4;
      otherDepts.forEach(function (dept) {
        y = annexTable(String(dept).toUpperCase(), annexGroups[dept], y + 6, true, false) + 4;
      });
      if (otherItems.length) y = annexTable('OTHER ITEMS', otherItems, y + 6, true, false);
    }

    var pages = doc.getNumberOfPages();
    var footerY = pageH - Math.max(6, M.bottom * 0.55);
    var ipRaw = String(p.ip || '');
    var ipRef = ipRaw.replace(/^([A-Za-z]+)(\d)/, '$1 $2');
    var billRaw = String(p.billRef || p.creditNo || p.bill || '');
    var billRef = billRaw;
    if (/^\d+$/.test(billRaw)) {
      var ipPre = (ipRaw.match(/^[A-Za-z]+/) || [''])[0].replace(/IP$/i, '');
      if (ipPre) billRef = ipPre + '-ICR-' + billRaw;
    }
    doc.setFont(fontName, 'normal'); doc.setFontSize(8 * sf); doc.setTextColor(70, 70, 70);
    for (var i = 1; i <= pages; i++) {
      doc.setPage(i);
      var footerText = ['Page ' + i + ' of ' + pages, billRef, ipRef].filter(Boolean).join(' - ');
      doc.text(footerText, M.left, footerY);
    }
    doc.setTextColor(0, 0, 0);
    return doc;
  }

  async function savePdf(doc, filename) {
    var blob = doc.output('blob');
    if (typeof window !== 'undefined' && window.showSaveFilePicker) {
      var handle;
      try {
        handle = await window.showSaveFilePicker({
          suggestedName: filename,
          types: [{ description: 'PDF file', accept: { 'application/pdf': ['.pdf'] } }]
        });
      } catch (e) {
        if (e && e.name === 'AbortError') return { saved: false, cancelled: true, filename: filename };
        throw e;
      }
      var writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return { saved: true, cancelled: false, filename: handle.name || filename, location: 'selected folder' };
    }
    doc.save(filename);
    return { saved: true, cancelled: false, filename: filename, location: 'Downloads folder' };
  }

  async function loadFonts(fetchFn) {
    fetchFn = fetchFn || function (u) { return fetch(u); };
    async function b64(url) {
      var r = await fetchFn(url);
      if (!r.ok) throw new Error('font load failed: ' + url);
      var buf = new Uint8Array(await r.arrayBuffer()), s = '';
      for (var i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
      return btoa(s);
    }
    return { regular: await b64('/fonts/DejaVuSans.ttf'), bold: await b64('/fonts/DejaVuSans-Bold.ttf') };
  }

  return { createPdf: createPdf, suggestFilename: suggestFilename, savePdf: savePdf, loadFonts: loadFonts, _money: money, _groupedMerge: groupedMerge, _cents: cents };
});
