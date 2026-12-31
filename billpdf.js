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
  /* 1.5.0 CGHS portal ordering (must match index.html sortCghsPortalRows
     exactly): CC001, WC001, CN002 pinned first in that order, then all
     remaining rows by Adjustment Factor descending (100, 50, 25, other
     percentages in descending order). Stable within each group so
     source order and repeated codes are preserved. */
  var CGHS_PIN = { 'CC001': 0, 'WC001': 1, 'CN002': 2 };
  function cghsAdjOf(r) { if (r.portal) { var a = portalAdjOf(r.portal); return a != null ? a : 100; } return r.f != null ? r.f * 100 : 100; }
  function sortCghsPortalRows(list) {
    return list.map(function (r, i) { return [r, i]; }).sort(function (a, b) {
      var pa = CGHS_PIN[a[0].code] != null ? CGHS_PIN[a[0].code] : 3;
      var pb = CGHS_PIN[b[0].code] != null ? CGHS_PIN[b[0].code] : 3;
      return pa - pb || cghsAdjOf(b[0]) - cghsAdjOf(a[0]) || a[1] - b[1];
    }).map(function (x) { return x[0]; });
  }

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
  function fmtAdjPct(v) { return v == null ? '\u2014' : String(+((+v).toFixed(2))) + '%'; }
  /* 1.4.0: portal rows carry the snake_case source model; 1.3.0 saved
   * bills use camelCase. Accept both so old bills render identically. */
  function portalTotalOf(p) { return p ? (p.final_total_amount != null ? p.final_total_amount : p.total) : null; }
  function portalAdjOf(p) { return p ? (p.adjustment_factor != null ? p.adjustment_factor : p.adjPct) : null; }
  /* Railway Pharmacy 10% discount (1.2.0). Decimal-safe integer-cent
   * arithmetic: gross = sum of source item cents; discount = 10% of
   * gross rounded half-up to the nearest cent; net = gross - discount.
   * Derived from source items on every render, so saving/reopening a
   * bill can never apply the discount twice. Railway scheme only --
   * CGHS amounts are never touched by this helper. */
  /* 1.2.2 (Railway only): Pharmacy and Consumables discounts are now
   * separately controllable percentages stored with the bill
   * (d.pharmDisc / d.consDisc, default 10 each). Each category net =
   * gross - round-half-up(gross * pct / 100), in integer cents, from
   * original undiscounted source amounts. Derived at render time, so
   * save/reopen/revise/regenerate never re-applies a discount. */
  function normPct(pct) {
    var v = +pct;
    if (!(v >= 0)) v = 10;
    if (v > 100) v = 100;
    return Math.round(v * 100) / 100;
  }
  function fmtPct(pct) { return String(+normPct(pct).toFixed(2)); }
  function discCentsOf(grossC, pct) { return Math.floor(grossC * normPct(pct) / 100 + 0.5); }
  function railwayPharmCents(list, pct) {
    var grossC = (list || []).reduce(function (n, i) { return n + cents(i.amt); }, 0);
    var discC = discCentsOf(grossC, pct === undefined ? 10 : pct);
    return { grossC: grossC, discC: discC, netC: grossC - discC };
  }
  function railwayCombinedCents(pharmC, consC, pharmPct, consPct) {
    var pd = discCentsOf(pharmC, pharmPct), cd = discCentsOf(consC, consPct);
    return {
      pharmGrossC: pharmC, consGrossC: consC, grossC: pharmC + consC,
      pharmDiscC: pd, consDiscC: cd, discC: pd + cd,
      netC: pharmC - pd + consC - cd,
      pharmPct: normPct(pharmPct), consPct: normPct(consPct)
    };
  }
  function railwayDiscDesc(rc) {
    if (rc.pharmPct === rc.consPct) return 'Discount ' + fmtPct(rc.pharmPct) + '% Applied';
    return 'Pharmacy Discount ' + fmtPct(rc.pharmPct) + '% | Consumables Discount ' + fmtPct(rc.consPct) + '%';
  }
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
      var k = isPharmacy ? (man[full] ? full : full + '|' + cents(src.rate) + '|' + String(src.hsn || '').trim()) : full + '|' + cents(src.rate) + '|' + String(src.hsn || '').trim();
      var o = m[k];
      if (!o) {
        o = m[k] = Object.assign({}, src, { qtyU: 0, amtC: 0, c: 0, sources: [], rateCents: {}, pcodes: [], hsns: [], pmisList: [], serials: [], discPcts: [] });
        order.push(o);
      }
      o.sources.push({ serial: src.serial || '', pcode: src.pcode || '', name: src.name, qty: +src.qty || 0, rate: +src.rate || 0, amt: +src.amt || 0, hsn: src.hsn || '', pmis: src.pmis || '', discPct: src.discPct == null ? null : src.discPct, pg: src.pg || '' });
      var pushU = function (arr, v) { if (v != null && v !== '' && arr.indexOf(v) < 0) arr.push(v); };
      pushU(o.pcodes, src.pcode); pushU(o.hsns, src.hsn); pushU(o.pmisList, src.pmis); pushU(o.serials, src.serial);
      if (src.discPct != null) pushU(o.discPcts, +src.discPct);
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
    }); /* 2.1.0: first-occurrence (original source) order is preserved in
        * the order array — merged lists are NEVER alphabetically sorted. */
  }

  /* Shared page geometry: the PDF renderer AND the on-screen live paper
   * preview both use layoutFor(), so the preview is the exact geometry
   * that will be written to the PDF. Unset margins reproduce the golden
   * reference exactly (content x 12..199mm, top edge 44.2mm, content
   * bottom limit 228mm on A4 portrait). All values in mm. */
  function layoutFor(st, pageW, pageH) {
    st = st || {};
    var sx0 = pageW / 210, sy0 = pageH / 297;
    function num(v) { return (v === null || v === undefined || v === '' || isNaN(+v)) ? null : +v; }
    var left = num(st.left), right = num(st.right), top = num(st.top), bottom = num(st.bottom);
    var L = left === null ? 12 * sx0 : left;
    var Rr = right === null ? 199 * sx0 : pageW - right;
    var TOP = top === null ? 44.2 * sy0 : top;
    var BOTLIM = bottom === null ? 228 * sy0 : pageH - bottom;
    L = Math.max(4, Math.min(L, pageW - 90));
    Rr = Math.max(L + 70, Math.min(Rr, pageW - 4));
    TOP = Math.max(6, Math.min(TOP, pageH - 70));
    BOTLIM = Math.max(TOP + 40, Math.min(BOTLIM, pageH - 8));
    var contentW = Rr - L;
    var footerY = Math.min(BOTLIM + 0.58 * (pageH - BOTLIM), pageH - 4);
    var scale = contentW / 187;
    return {
      L: L, Rr: Rr, TOP: TOP, BOTLIM: BOTLIM, footerY: footerY,
      contentW: contentW, ux: scale, uy: sy0,
      cols: [25.25, 85.08, 25.25, 14.02, 8.42, 28.98].map(function (x) { return x * scale; }),
      annexCols: [110.33, 25.25, 14.02, 8.42, 28.98].map(function (x) { return x * scale; })
    };
  }

  function createPdf(input) {
    var R = input.R, CR = input.CR || {}, data = input.data, scheme = input.scheme, w = input.ward || 0;
    var st = Object.assign({ paper: 'A4', orient: 'portrait', font: 11 }, input.settings || {});
    var breakupPos = st.breakupPos || input.breakupPos || 'page';
    var merge = !!input.merge;
    var manualMerges = input.manualMerges || (data && data.manualMerges) || {};
    var JsPDF = input.jsPDF
      || (typeof globalThis !== 'undefined' && globalThis.jspdf && globalThis.jspdf.jsPDF)
      || (typeof window !== 'undefined' && window.jspdf && window.jspdf.jsPDF)
      || (typeof self !== 'undefined' && self.jspdf && self.jspdf.jsPDF);
    if (!JsPDF) throw new Error('PDF library not loaded');
    var formats = { A4: [210, 297], Letter: [215.9, 279.4], Legal: [215.9, 355.6] };
    var fmt = formats[st.paper] || formats.A4;
    var doc = new JsPDF({ orientation: st.orient === 'landscape' ? 'landscape' : 'portrait', unit: 'mm', format: fmt });
    if (typeof doc.autoTable !== 'function') throw new Error('PDF table plugin not loaded');
    try { doc.setProperties({ title: '', creator: '', producer: '' }); } catch (e) { /* metadata is optional */ }
    var pageW = doc.internal.pageSize.getWidth(), pageH = doc.internal.pageSize.getHeight();
    var fontName = 'helvetica';
    var needsUnicode = /[^\x00-\xFF]/.test(JSON.stringify(data || {}));
    if (needsUnicode && input.fonts && input.fonts.regular) {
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
    var rows = (d.rows || []).filter(function (r) { return !r.holdout; })
      .map(function (r) { return Object.assign({}, r); });
    /* 1.8.0: holdout rows are source records kept for inspection only
     * (hospital row superseded by a portal row, or vice versa). They are
     * excluded from the claim total and the PDF, exactly as on screen. */
    /* 1.7.0: the legacy automatic Railway 100/50/25 assignment was
     * removed (screen and PDF). Stored row factors are authoritative;
     * the optional supplied-workbook procedure rule is the only path
     * that sets new Railway procedure factors, after user confirmation. */
    /* 1.5.0 (CGHS only): portal bills are ordered CC001, WC001, CN002,
     * then by Adjustment Factor descending; amounts are the exact portal
     * finals and the Adjustment Factor is shown in the narrow currency
     * column. Non-portal CGHS bills and every Railway bill unchanged. */
    var portalMode = scheme === 'CGHS' && rows.some(function (r) { return !!r.portal; });
    if (!portalMode) rows.sort(function (a, b) { return rankOf(a) - rankOf(b); });
    else rows = sortCghsPortalRows(rows);

    var allItems = (d.items || []).concat(d.ex || []).filter(function (i) { return !i.hospRm && !((d.hospHidden || {})[i.dept]); }); /* 2.4.0: hospital-workspace removals/hidden sections excluded in both formats */
    var total = 0;
    var sourceItems = (d.items || []).concat(d.ex || []);
    var body = rows.map(function (r) {
      var x = R[r.code], sn = r.customSnapshot || null, cu = !sn && CR[r.code] ? CR[r.code] : null;
      var rate;
      if (r.manualRate != null && r.manualRate !== '') rate = +r.manualRate || 0;
      else if (sn) rate = sn.rates && sn.rates[w] != null ? +sn.rates[w] : 0;
      else if (cu) { var cr = cu.rates || [cu.general_rate, cu.semi_rate, cu.private_rate]; rate = cr[w] == null ? 0 : +cr[w]; }
      else rate = x ? x[w + 1] : 0;
      var amt = (scheme === 'CGHS' && r.portal && portalTotalOf(r.portal) != null) ? +portalTotalOf(r.portal) : Math.round(rate * r.qty * r.f * 100) / 100;
      /* 2.3.0: a manual ward change materialises r.wardCalc on screen
       * (workbook rate x original quantity x original adjustment,
       * applied once; unmatched codes keep portal values). The PDF
       * uses exactly those stored values for the bill's ward, so
       * screen, saved bill and PDF always agree. Rows without
       * wardCalc keep the legacy portal amounts byte-for-byte. */
      if (scheme === 'CGHS' && r.portal && r.wardCalc && r.wardCalc.ward === w && r.wardCalc.finalAmount != null) { rate = +r.wardCalc.rate; amt = +r.wardCalc.finalAmount; }
      total += amt;
      var src = null;
      for (var si = 0; si < sourceItems.length; si++) {
        if (String(sourceItems[si].code || '').toUpperCase() === String(r.code || '').toUpperCase()) { src = sourceItems[si].name; break; }
      }
      var descO = r.descOverride ? String(r.descOverride).trim() : '';
      var codeU = String(r.code || '').trim().toUpperCase();
      var inventedDesc = !!descO && (descO.toUpperCase() === codeU ||
        (descO.toUpperCase().indexOf(codeU + ' (') === 0 && descO.charAt(descO.length - 1) === ')'));
      var desc = (!inventedDesc && descO) ? descO : sn ? sn.description : x ? x[0] : cu ? cu.description
        : (scheme === 'CGHS' && r.portal ? (src || '') : (src || 'Code not in rate list'));
      /* 1.8.0 portal rows without any description print BLANK particulars
       * (the app-only "Description Required" indicator never reaches the
       * PDF; a manually entered particular above is printed instead). */
      var curCol = (scheme === 'CGHS' && r.portal)
        ? { content: fmtAdjPct(portalAdjOf(r.portal)), styles: { fontSize: 7 * sf, halign: 'right', cellPadding: { top: 1.96, bottom: 1.96, left: 0.4, right: 0.4 } } } : 'RS';
      var qtyShow = (scheme === 'CGHS' && r.portal) ? r.qty : r.qty * r.f; /* portal Qty is verbatim */
      return [r.code, desc, money(rate), qtyFmt(qtyShow), curCol, money(amt)];
    });
    var annexGroups = {}, groupOrder = [];
    allItems.filter(input.isAn).forEach(function (i) {
      if (!annexGroups[i.dept]) { annexGroups[i.dept] = []; groupOrder.push(i.dept); }
      annexGroups[i.dept].push(i);
    });
    /* 1.2.1 correction (Railway only): Pharmacy + Consumables are
     * combined into ONE DRGU100 entry. The 10% Railway discount applies
     * once to the combined gross (pharmacy + consumables, both at
     * original undiscounted source amounts); there is no separate
     * CNSU100 row in a Railway main bill. CGHS keeps DRGU100/CNSU100
     * exactly as before. Derived from source items every render, so
     * reopening/revising never re-applies the discount. */
    var pharmGrossC = allItems.filter(input.isPh).reduce(function (n, i) { return n + cents(i.amt); }, 0);
    var consGrossC = allItems.filter(input.isCn).reduce(function (n, i) { return n + cents(i.amt); }, 0);
    var railwayCombined = null;
    if (scheme === 'Railway' && (pharmGrossC || consGrossC)) {
      railwayCombined = railwayCombinedCents(pharmGrossC, consGrossC, d.pharmDisc, d.consDisc);
    }
    [['DRGU100', railwayCombined ? 'IP Pharmacy / Drug Bill (Including Consumables \u2014 breakup attached)\n' + railwayDiscDesc(railwayCombined) : 'IP Pharmacy / Drug Bill (breakup attached)', input.isPh],
     ['CNSU100', 'IP Consumables (breakup attached)', input.isCn]].forEach(function (cfg) {
      if (railwayCombined && cfg[0] === 'CNSU100') return; // combined into DRGU100
      var a;
      if (railwayCombined && cfg[0] === 'DRGU100') a = railwayCombined.netC / 100;
      else a = allItems.filter(cfg[2]).reduce(function (n, i) { return n + i.amt; }, 0);
      if ((a || (railwayCombined && cfg[0] === 'DRGU100')) && !(d.off || {})[cfg[0]]) {
        total += a;
        body.push([cfg[0], cfg[1], money(a), '1', 'RS', money(a)]);
      }
    });
    /* 2.2.0 (CGHS only): codeless items carry a placement choice —
     * 'main' items appear once as blank-code main-bill rows (via their
     * linked rows[] entry), 'exclude'/'rm' items are omitted entirely
     * (source records retained in the saved bill). Default/absent
     * placement keeps the pre-2.2.0 Other Items annexure behaviour.
     * Railway is explicitly untouched by this filter. */
    var otherItems = (d.items || []).filter(function (i) { return !i.hospRm && !((d.hospHidden || {})[i.dept]) && !i.code && !input.isAn(i) && i.dept !== 'Room Rent' && (scheme === 'Railway' || (!i.rm && i.place !== 'main' && i.place !== 'exclude')); });
    /* 1.2.2 (Railway only): unrecognized-code entries are normal
     * main-bill rows with a BLANK Package Code (no code invented, source
     * identifiers in descriptions stay plain text), included in the
     * main total and amount-in-words exactly once. No OTHER ITEMS
     * section for Railway. CGHS keeps the annexure exactly as before. */
    if (scheme === 'Railway') {
      otherItems.forEach(function (i) {
        var amtC = cents(i.amt);
        total += amtC / 100;
        body.push(['', i.name, money(i.rate), qtyFmt(i.qty), 'RS', money(amtC / 100)]);
      });
    }
    var otherAnnexItems = scheme === 'Railway' ? [] : otherItems;

    /* --- layout: exact reproduction of the hospital Final-Bill golden
     * reference (measured from BPLIP44061_MR._SANTOSH_KUMAR_SHARMA_33538_
     * 05-12-2026.pdf, A4 portrait, all values in mm):
     * content x 12..199, top edge 44.2, table bottom limit 228,
     * title 13.5pt bold + centred rule, patient block 8.4/9.0pt,
     * thick divider, 6-column table (Package Code | Particular | Rate |
     * Qty | RS | Total Amt), thick divider + bordered TOTAL box,
     * italic amount-in-words, credit/signatory, footer at y=268. --- */
    var G = layoutFor(st, pageW, pageH);
    var sx = G.ux, sy = pageH / 297;
    var L = G.L, Rr = G.Rr, TOP = G.TOP, BOTLIM = G.BOTLIM;
    var y = TOP;
    var endY = function () { return BOTLIM; };
    function hline(yy, thick, x0, x1) {
      doc.setDrawColor(0, 0, 0); doc.setLineWidth(thick);
      doc.line(x0 == null ? L : x0, yy, x1 == null ? Rr : x1, yy);
    }
    doc.setFont(fontName, 'bold'); doc.setFontSize(13.5 * sf); doc.setTextColor(0, 0, 0);
    doc.text('Final - Bill', pageW / 2, y + 4.4 * sy, { align: 'center' });
    hline(y + 7.5 * sy, 0.22 * sx, pageW / 2 - 16.65 * sx, pageW / 2 + 16.65 * sx);
    var metaL = [['BILL NO- ', p.bill], ['Patient Name:- ', p.name], ['D.O.A - ', p.doa]];
    var metaR = [['DATE:- ', p.date], ['AGE/SEX :- ', p.age], ['D.O.D - ', p.dod]];
    metaL.forEach(function (kv, i) {
      var by = y + 11.8 * sy + i * 5.1 * sy;
      doc.setFont(fontName, 'normal'); doc.setFontSize(8.4 * sf);
      doc.text(kv[0], L, by);
      doc.setFont(fontName, 'bold'); doc.setFontSize(9 * sf);
      doc.text(String(kv[1] || ''), L + 21.9 * sx, by);
      doc.setFont(fontName, 'normal'); doc.setFontSize(8.4 * sf);
      doc.text(metaR[i][0], L + 96.7 * sx, by);
      doc.setFont(fontName, 'bold'); doc.setFontSize(9 * sf);
      doc.text(String(metaR[i][1] || ''), L + 114.5 * sx, by);
    });
    y += 30 * sy;
    hline(y, 0.39 * sx);
    y += 4.8 * sy;

    var tableStyles = {
      styles: {
        font: fontName, fontSize: 8.6 * sf,
        cellPadding: { top: 1.96, bottom: 1.96, left: 1.8, right: 1.8 },
        lineWidth: 0.21, lineColor: [0, 0, 0], textColor: [0, 0, 0]
      },
      headStyles: {
        fillColor: [255, 255, 255], textColor: [0, 0, 0], font: fontName, fontStyle: 'bold',
        fontSize: 7.4 * sf, cellPadding: { top: 1.82, bottom: 1.82, left: 1.8, right: 1.8 }
      },
      rowPageBreak: 'avoid'
    };
    var tblMargin = { top: TOP, right: pageW - Rr, bottom: pageH - BOTLIM, left: L };
    function mainTable(rowsArr, startY, head) {
      doc.autoTable(Object.assign({}, tableStyles, {
        margin: tblMargin,
        startY: startY,
        head: head ? [['PACKAGE CODE', 'PARTICULAR', 'RATE', 'QTY', portalMode ? { content: 'ADJ%', styles: { fontSize: 7 * sf, cellPadding: { top: 1.82, bottom: 1.82, left: 0.4, right: 0.4 } } } : '', 'TOTAL AMT']] : [],
        body: rowsArr,
        columnStyles: {
          0: { cellWidth: 25.25 * sx, fontStyle: 'bold' },
          1: { cellWidth: 85.08 * sx },
          2: { cellWidth: 25.25 * sx, halign: 'right' },
          3: { cellWidth: 14.02 * sx, halign: 'right' },
          4: { cellWidth: 8.42 * sx },
          5: { cellWidth: 28.98 * sx, halign: 'right', fontStyle: 'bold' }
        }
      }));
      return doc.lastAutoTable.finalY;
    }
    function annexTable(titleText, list, startY, headingAbove, isPharmacySection, preMerged) {
      var hy = startY;
      if (headingAbove) {
        if (hy > endY() - 24 * sy) { doc.addPage(); hy = TOP; }
        doc.setFont(fontName, 'bold'); doc.setFontSize(11 * sf); doc.setTextColor(0, 0, 0);
        doc.text(titleText, L, hy + 4.2 * sy);
        hy += 6 * sy;
      }
      var merged = preMerged || groupedMerge(list, merge, !!isPharmacySection, manualMerges);
      var rowsA = merged.map(function (i) { return [i.name, money(i.rate), qtyFmt(i.qty), 'RS', money(i.amt)]; });
      rowsA.push([{ content: 'Total', styles: { halign: 'right', fontStyle: 'bold' } }, '', '', '', money(list.reduce(function (n, i) { return n + cents(i.amt); }, 0) / 100)]);
      doc.autoTable(Object.assign({}, tableStyles, {
        margin: tblMargin,
        startY: hy,
        head: [['PARTICULAR', 'RATE', 'QTY', '', 'TOTAL AMT']],
        body: rowsA,
        columnStyles: {
          0: { cellWidth: 110.33 * sx },
          1: { cellWidth: 25.25 * sx, halign: 'right' },
          2: { cellWidth: 14.02 * sx, halign: 'right' },
          3: { cellWidth: 8.42 * sx },
          4: { cellWidth: 28.98 * sx, halign: 'right', fontStyle: 'bold' }
        }
      }));
      return doc.lastAutoTable.finalY;
    }
    /* 1.9.0 (Railway only): professional PHARMACY FINANCIAL SUMMARY
     * directly beneath the single continuous Pharmacy Breakup. All
     * values are derived in integer cents from the ORIGINAL
     * undiscounted source amounts with half-up rounding to the nearest
     * cent (documented method), so the final combined net total always
     * equals the DRGU100 amount in the main bill exactly. Railway only;
     * CGHS never shows this summary. */
    function pharmFinancialSummary(startY, rc) {
      var hy = startY;
      if (!rc) return hy;
      if (hy > endY() - 34 * sy) { doc.addPage(); hy = TOP; }
      doc.setFont(fontName, 'bold'); doc.setFontSize(11 * sf); doc.setTextColor(0, 0, 0);
      doc.text('PHARMACY FINANCIAL SUMMARY', L, hy + 4.2 * sy);
      hy += 6 * sy;
      var row = function (label, centsVal, bold) {
        return [{ content: label, styles: { fontStyle: bold ? 'bold' : 'normal', halign: 'left', cellPadding: { top: 1.96, bottom: 1.96, left: 0.4, right: 0.4 } } },
                { content: money(centsVal / 100), styles: { fontStyle: bold ? 'bold' : 'normal', halign: 'right', cellPadding: { top: 1.96, bottom: 1.96, left: 0.4, right: 0.4 } } }];
      };
      var bodyS = [
        row('Pharmacy Gross Total', rc.pharmGrossC),
        row('Less: Pharmacy Discount (' + fmtPct(rc.pharmPct) + '%)', -rc.pharmDiscC),
        row('Pharmacy Net Total', rc.pharmGrossC - rc.pharmDiscC),
        row('Consumables Gross Total', rc.consGrossC),
        row('Less: Consumables Discount (' + fmtPct(rc.consPct) + '%)', -rc.consDiscC),
        row('Consumables Net Total', rc.consGrossC - rc.consDiscC),
        row('Final Combined DRGU100 Net Total', rc.netC, true)
      ];
      doc.autoTable(Object.assign({}, tableStyles, {
        margin: tblMargin,
        startY: hy,
        head: [[{ content: 'Particulars', styles: { halign: 'left' } }, { content: 'Amount (\u20B9)', styles: { halign: 'right' } }]],
        body: bodyS,
        columnStyles: {
          0: { cellWidth: 130 * sx },
          1: { cellWidth: 57 * sx, halign: 'right', fontStyle: 'bold' }
        }
      }));
      return doc.lastAutoTable.finalY;
    }
    /* 2.0.0 hospital-format Pharmacy annexure: heading from the source
     * department (e.g. "IP Pharmacy (999311)" when the department code
     * was captured during extraction; never invented otherwise), with
     * SL. No. | Item Code | Particulars (name + HSN/PMIS line) | Qty |
     * Rate | Discount (%) | Amount. Every preserved source identifier
     * is shown; missing identifiers stay blank. */
    function pharmHeadingFor(items, fallback) {
      var list = items || [];
      for (var q = 0; q < list.length; q++) {
        if (list[q].deptCode) return String(list[q].dept || fallback) + ' (' + list[q].deptCode + ')';
      }
      return fallback;
    }
    function pharmIdentLine(i) {
      var hs = (i.hsns && i.hsns.length) ? i.hsns : (i.hsn ? [i.hsn] : []);
      var pm = (i.pmisList && i.pmisList.length) ? i.pmisList : (i.pmis ? [i.pmis] : []);
      var parts = [];
      if (hs.length) parts.push('HSN: ' + hs.join(', '));
      if (pm.length) parts.push('PMIS: ' + pm.join(', '));
      return parts.join(' | ');
    }
    function pharmAnnexTable(headingText, merged, startY) {
      var hy = startY;
      if (hy > endY() - 24 * sy) { doc.addPage(); hy = TOP; }
      doc.setFont(fontName, 'bold'); doc.setFontSize(11 * sf); doc.setTextColor(0, 0, 0);
      doc.text(headingText, L, hy + 4.2 * sy);
      hy += 6 * sy;
      var rowsA = (merged || []).map(function (i, idx) {
        var ids = pharmIdentLine(i);
        var codes = (i.pcodes && i.pcodes.length) ? i.pcodes : (i.pcode ? [i.pcode] : []);
        var discs = (i.discPcts && i.discPcts.length) ? i.discPcts : (i.discPct != null ? [i.discPct] : []);
        /* 2.1.0: fresh sequential serial matching final display order
         * (continues across pages); original source serials remain
         * stored on the item (serials[]/sources[]) for audit only. */
        return [String(idx + 1), codes.join(', '),
          { content: ids ? i.name + '\n' + ids : i.name, styles: { halign: 'left', cellPadding: { top: 1.96, bottom: 1.96, left: 0.4, right: 0.4 } } },
          qtyFmt(i.qty), money(i.rate), discs.join(', '), money(i.amt)];
      });
      rowsA.push(['', '', { content: 'Total', styles: { halign: 'right', fontStyle: 'bold', cellPadding: { top: 1.96, bottom: 1.96, left: 0.4, right: 0.4 } } }, '', '', '', money((merged || []).reduce(function (n, i) { return n + cents(i.amt); }, 0) / 100)]);
      doc.autoTable(Object.assign({}, tableStyles, {
        margin: tblMargin,
        startY: hy,
        head: [['SL. No.', 'Item Code', 'Particulars / Item Name', 'Qty', 'Rate (₹)', 'Discount (%)', 'Amount (₹)']],
        body: rowsA,
        columnStyles: {
          0: { cellWidth: 12 * sx, halign: 'right' },
          1: { cellWidth: 19 * sx },
          2: { cellWidth: 76 * sx },
          3: { cellWidth: 13 * sx, halign: 'right' },
          4: { cellWidth: 21 * sx, halign: 'right' },
          5: { cellWidth: 19 * sx, halign: 'right' },
          6: { cellWidth: 27 * sx, halign: 'right', fontStyle: 'bold' }
        }
      }));
      return doc.lastAutoTable.finalY;
    }
    /* Authoritative merged presentation (2.0.0): index.html computes
     * the merged Pharmacy/Consumables lists with its single merge
     * engine and passes them in input.mergedLists. The renderer uses
     * them verbatim — it never re-derives a competing merge. The
     * groupedMerge fallback serves direct/legacy callers only. */
    var pharmMergedL = (input.mergedLists && input.mergedLists.pharm) ? input.mergedLists.pharm : null;
    var consMergedL = (input.mergedLists && input.mergedLists.cons) ? input.mergedLists.cons : null;
    var pharmItems = allItems.filter(input.isPh);
    var consItems = allItems.filter(input.isCn);
    /* 1.2.2 (Railway only): ONE continuous PHARMACY BREAKUP — pharmacy
     * rows immediately followed by consumables rows in a single table
     * (each category merged with its own previous rules; category
     * identity stays in app source records, never printed). */
    var railwayAnnex = scheme === 'Railway' && (pharmItems.length > 0 || consItems.length > 0);
    function combinedAnnexList() { return pharmItems.concat(consItems); }
    function combinedAnnexMerged() {
      var ph = pharmMergedL || groupedMerge(pharmItems, merge, true, manualMerges);
      var cn = consMergedL || groupedMerge(consItems, merge, false, manualMerges);
      return ph.concat(cn);
    }
    function pharmMergedRows() { return pharmMergedL || groupedMerge(pharmItems, merge, true, manualMerges); }
    function consMergedRows() { return consMergedL || groupedMerge(consItems, merge, false, manualMerges); }
    var otherDepts = groupOrder.filter(function (dept) { return !input.isPh({ dept: dept }) && !input.isCn({ dept: dept }); });
    var drguIdx = body.findIndex(function (r) { return r[0] === 'DRGU100'; });
    var inlinePharm = breakupPos === 'inline' && drguIdx >= 0 && pharmItems.length > 0;

    if (inlinePharm) {
      y = mainTable(body.slice(0, drguIdx + 1), y, true);
      if (railwayAnnex) y = pharmAnnexTable(pharmHeadingFor(pharmItems.concat(consItems), 'PHARMACY BREAKUP'), combinedAnnexMerged(), y + 3) + 3;
      if (railwayAnnex) y = pharmFinancialSummary(y + 3, railwayCombined) + 3;
      else y = pharmAnnexTable(pharmHeadingFor(pharmItems, 'PHARMACY BREAKUP'), pharmMergedRows(), y + 3) + 3;
      if (body.length > drguIdx + 1) y = mainTable(body.slice(drguIdx + 1), y + 2, false);
    } else {
      y = mainTable(body, y, true);
    }

    /* final main-bill page: thick divider, bordered TOTAL box, words,
     * credit/hospital, signature line (golden geometry) */
    if (y + 30 * sy > BOTLIM + 24 * sy) { doc.addPage(); y = TOP; }
    var divY = y + 3.2 * sy;
    hline(divY + 0.2 * sy, 0.39 * sx);
    var boxL = L + 98.81 * sx, boxTop = divY + 0.39 * sy, boxBot = boxTop + 8.47 * sy;
    doc.setDrawColor(0, 0, 0); doc.setLineWidth(0.21 * sx);
    doc.line(boxL, boxTop, boxL, boxBot);
    doc.line(Rr, boxTop, Rr, boxBot);
    hline(boxBot, 0.21 * sx, boxL, Rr);
    hline(boxBot + 0.85 * sy, 0.21 * sx, boxL, Rr);
    doc.setFont(fontName, 'bold'); doc.setFontSize(11 * sf); doc.setTextColor(0, 0, 0);
    doc.text('TOTAL', boxL + 2.1 * sx, boxTop + 6.2 * sy);
    doc.setFontSize(12 * sf);
    doc.text(money(total), Rr - 2.1 * sx, boxTop + 6.2 * sy, { align: 'right' });
    y = boxBot + 1.06 * sy;
    /* 1.9.0: the main bill shows ONLY the concise discount-percentage
     * line on the DRGU100 row. Detailed gross/discount/net amounts are
     * printed solely in the PHARMACY FINANCIAL SUMMARY beneath the
     * Pharmacy Breakup annexure (rendered below), never here. */
    doc.setFont(fontName, 'italic'); doc.setFontSize(8.6 * sf);
    doc.text('In Words- ' + input.wordsFn(total), L, y + 4.4 * sy);
    y += 16.3 * sy;
    if (y > pageH - 30 * sy) { doc.addPage(); y = TOP + 6 * sy; }
    doc.setFont(fontName, 'normal'); doc.setFontSize(8.6 * sf);
    doc.text('Credit : C/O NHA, Dated:- ' + (p.date || ''), L, y);
    doc.setFont(fontName, 'bold'); doc.setFontSize(9.4 * sf);
    doc.text('For: Apollo Sage Hospital', Rr, y, { align: 'right' });
    y += 11 * sy;
    hline(y, 0.21 * sx, Rr - 60 * sx, Rr);
    doc.setFont(fontName, 'normal'); doc.setFontSize(8 * sf);
    doc.text('Authorised Signatory', Rr, y + 3.3 * sy, { align: 'right' });
    y += 6 * sy;

    var hasRestAnnex = consItems.length || otherDepts.length || otherAnnexItems.length || (!inlinePharm && pharmItems.length);
    if (hasRestAnnex) {
      if (breakupPos === 'page' && !inlinePharm) { doc.addPage(); y = TOP; }
      if (railwayAnnex) {
        if (!inlinePharm) y = pharmAnnexTable(pharmHeadingFor(pharmItems.concat(consItems), 'PHARMACY BREAKUP'), combinedAnnexMerged(), y + 3) + 4;
        if (!inlinePharm && railwayAnnex) y = pharmFinancialSummary(y + 4, railwayCombined) + 4;
      } else {
        if (!inlinePharm && pharmItems.length) y = pharmAnnexTable(pharmHeadingFor(pharmItems, 'PHARMACY BREAKUP'), pharmMergedRows(), y + 3) + 4;
        if (consItems.length) y = pharmAnnexTable(pharmHeadingFor(consItems, 'CONSUMABLES BREAKUP'), consMergedRows(), y + 6) + 4;
      }
      otherDepts.forEach(function (dept) {
        y = annexTable(String(dept).toUpperCase(), annexGroups[dept], y + 6, true, false) + 4;
      });
      if (otherAnnexItems.length) y = annexTable('OTHER ITEMS', otherAnnexItems, y + 6, true, false);
    }

    var pages = doc.getNumberOfPages();
    var footerBase = G.footerY;
    var ipRaw = String(p.ip || '');
    var ipRef = ipRaw.replace(/^([A-Za-z]+)(\d)/, '$1 $2');
    var billRaw = String(p.billRef || p.creditNo || p.bill || '');
    var billRef = billRaw;
    if (/^\d+$/.test(billRaw)) {
      var ipPre = (ipRaw.match(/^[A-Za-z]+/) || [''])[0].replace(/IP$/i, '');
      if (ipPre) billRef = ipPre + '-ICR-' + billRaw;
    }
    doc.setFont(fontName, 'normal'); doc.setFontSize(6.6 * sf); doc.setTextColor(0, 0, 0);
    for (var i = 1; i <= pages; i++) {
      doc.setPage(i);
      var footerText = ['Page ' + i + ' of ' + pages, billRef, ipRef].filter(Boolean).join('   -   ');
      doc.text(footerText, Rr, footerBase, { align: 'right' });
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


  /* 2.5.0 Railway Hospital Original Format renderer (document-first editor).
   * Rebuilds the bill from the editable structured source data in the
   * uploaded hospital bill's original section structure (never an
   * overlay on the original PDF). The authoritative TOTAL is computed
   * exactly as createPdf computes the Standard main-bill total
   * (-coded rows + codeless Railway items + single combined DRGU100;
   * Patient Payable never read), so identical data totals identically
   * in both formats. Per-entry claim amounts allocate the stored
   * coded rows back to their source entries (queue consumption), with
   * an explicit reconciliation line if allocation rounding differs.
   * Railway only; CGHS never calls this. */
  function hospCcConcept(text) {
    var t = String(text || '').toUpperCase();
    if (/VENTILATOR/.test(t)) return { code: 'CC003', qty: 1 };
    if (/OXYGEN|COMPRESSED AIR|PIPED OXYGEN/.test(t)) {
      var hm = t.match(/(\d+(?:\.\d+)?)\s*(?:HOURS?|HRS?)\b/);
      if (hm) return { code: 'CC002', qty: +hm[1] };
      if (/FULL DAY/.test(t)) return { code: 'CC002', qty: 24 };
      if (/HALF DAY/.test(t)) return { code: 'CC002', qty: 12 };
      return { code: 'CC002', qty: null };
    }
    return null;
  }
  function createHospitalPdf(input) {
    var R = input.R, CR = input.CR || {}, data = input.data, scheme = input.scheme || 'Railway', w = input.ward || 0;
    var st = Object.assign({ paper: 'A4', orient: 'portrait', font: 11 }, input.settings || {});
    var isPhFn = input.isPh || function (i) { return /pharmacy/i.test(i.dept || ''); };
    var isCnFn = input.isCn || function (i) { return /consumable/i.test(i.dept || ''); };
    var ccConceptFn = input.ccConcept || hospCcConcept;
    var isAnFn = input.isAn || function (i) { return isPhFn(i) || isCnFn(i) || /cath|\bOT\b/i.test(i.dept || '') && !i.code; };
    var stdCodeless = function (i) { return !i.code && !isAnFn(i) && i.dept !== 'Room Rent'; };
    var JsPDF = input.jsPDF
      || (typeof globalThis !== 'undefined' && globalThis.jspdf && globalThis.jspdf.jsPDF)
      || (typeof window !== 'undefined' && window.jspdf && window.jspdf.jsPDF)
      || (typeof self !== 'undefined' && self.jspdf && self.jspdf.jsPDF);
    if (!JsPDF) throw new Error('PDF library not loaded');
    var formats = { A4: [210, 297], Letter: [215.9, 279.4], Legal: [215.9, 355.6] };
    var fmt = formats[st.paper] || formats.A4;
    var doc = new JsPDF({ orientation: st.orient === 'landscape' ? 'landscape' : 'portrait', unit: 'mm', format: fmt });
    if (typeof doc.autoTable !== 'function') throw new Error('PDF table plugin not loaded');
    try { doc.setProperties({ title: '', creator: '', producer: '' }); } catch (e) { /* metadata is optional */ }
    var pageW = doc.internal.pageSize.getWidth(), pageH = doc.internal.pageSize.getHeight();
    var fontName = 'helvetica';
    var needsUnicode = true; /* 2.4.0 hospital headings print \u20B9; embedded font whenever supplied */
    if (needsUnicode && input.fonts && input.fonts.regular) {
      try {
        doc.addFileToVFS('GovClaimSans.ttf', input.fonts.regular);
        doc.addFont('GovClaimSans.ttf', 'GovClaimSans', 'normal');
        if (input.fonts.bold) { doc.addFileToVFS('GovClaimSans-Bold.ttf', input.fonts.bold); doc.addFont('GovClaimSans-Bold.ttf', 'GovClaimSans', 'bold'); }
        fontName = 'GovClaimSans';
      } catch (e) { fontName = 'helvetica'; }
    }
    var sf = Math.min(1.15, Math.max(0.85, (+st.font || 11) / 11));
    var d = data, p = d.p || {};
    var hidden = d.hospHidden || {};
    var allSrc = (d.items || []).concat((d.ex || []).filter(function (i) { return i.hospAdded; }));
    var kept = allSrc.filter(function (i) { return !i.hospRm && !hidden[i.dept] && !i.pp; });
    /* 2.7.0: PP source records are never printed in the claim document */
    var excludedCount = allSrc.length - kept.length;
    function codesOf(i) { var cs = (i.codes && i.codes.length) ? i.codes : (i.code ? [i.code] : []); return cs.map(function (c) { return String(c).toUpperCase(); }); }
    /* 2.5.0: displayed rate mirrors the hospital document — workbook ward
       rate for coded/concept entries, source rate for pharmacy/consumables
       and codeless entries. Presentation only; totals are unaffected. */
    function dispRate(i) {
      if (isPhFn(i) || isCnFn(i)) return +i.rate || 0;
      if (i.manualRate != null && i.manualRate !== '') return +i.manualRate;
      var wardRate = function (code) { var x = R[code]; return x && x[w + 1] != null ? +x[w + 1] : 0; };
      var cc = ccConceptFn(i.editedName || i.srcName || i.name);
      if (cc) { var r1 = wardRate(cc.code); return r1 > 0 ? r1 : (+i.rate || 0); }
      if (i.dept === 'Room Rent') { var r2 = wardRate(/ICU|HDU|CCU/i.test(i.name) ? 'CC001' : 'WC001'); return r2 > 0 ? r2 : (+i.rate || 0); }
      var cs = codesOf(i);
      if (cs.length === 1) { var r3 = wardRate(cs[0]); return r3 > 0 ? r3 : (+i.rate || 0); }
      return +i.rate || 0;
    }
    function rowRate(r) {
      var x = R[r.code], sn = r.customSnapshot || null, cu = !sn && CR[r.code] ? CR[r.code] : null;
      if (r.manualRate != null && r.manualRate !== '') return +r.manualRate || 0;
      if (sn) return sn.rates && sn.rates[w] != null ? +sn.rates[w] : 0;
      if (cu) { var cr = cu.rates || [cu.general_rate, cu.semi_rate, cu.private_rate]; return cr[w] == null ? 0 : +cr[w]; }
      return x ? (x[w + 1] == null ? 0 : +x[w + 1]) : 0;
    }
    function rowAmtC(r) { return Math.round(rowRate(r) * (+r.qty || 0) * (r.f == null ? 1 : +r.f) * 100); }
    var allRows = (d.rows || []).filter(function (r) { return !r.holdout && !r.portal; });
    /* authoritative total — identical computation to createPdf */
    var rowsC = allRows.reduce(function (n, r) { return n + rowAmtC(r); }, 0);
    var pharmGrossC = kept.filter(isPhFn).reduce(function (n, i) { return n + cents(i.amt); }, 0);
    var consGrossC = kept.filter(isCnFn).reduce(function (n, i) { return n + cents(i.amt); }, 0);
    var rc = (pharmGrossC || consGrossC) ? railwayCombinedCents(pharmGrossC, consGrossC, d.pharmDisc, d.consDisc) : null;
    var drguC = (rc && !(d.off || {}).DRGU100) ? rc.netC : 0;
    var codelessC = 0;
    kept.forEach(function (i) { if (stdCodeless(i)) codelessC += cents(i.amt); });
    var totalC = rowsC + codelessC + drguC;
    /* 2.6.1: when the caller supplies hospClaims (hospSummary result),
       the PDF uses the exact application claims by source-row uid —
       per-entry factors and approved rate resolutions included — so
       screen and PDF totals can never diverge. */
    var HC = input.hospClaims || null;
    var unresSet = {};
    if (HC && HC.unresolved) HC.unresolved.forEach(function (u) { unresSet[u] = 1; });
    /* per-entry claim allocation by consuming stored coded rows */
    var queue = {};
    allRows.forEach(function (r) {
      var code = String(r.code || '').toUpperCase(); if (!code) return;
      (queue[code] = queue[code] || []).push({ rate: rowRate(r), f: r.f == null ? 1 : +r.f, left: +r.qty || 0, row: r });
    });
    var usedRows = {};
    function consume(code, qty) {
      var list = queue[code] || [], need = +qty || 0, gotC = 0;
      for (var k = 0; k < list.length && need > 0; k++) {
        var e = list[k]; if (e.left <= 0) continue;
        var take = Math.min(e.left, need);
        gotC += Math.round(e.rate * take * e.f * 100);
        e.left = Math.round((e.left - take) * 1e6) / 1e6; need = Math.round((need - take) * 1e6) / 1e6;
        usedRows[code + '|' + allRows.indexOf(e.row)] = 1;
      }
      return gotC;
    }
    var cc003Done = false, claimOf = new Map(), pharmConsC = 0, codedOtherC = 0;
    if (HC) {
      totalC = +HC.totalC || totalC;
      kept.forEach(function (i) {
        var c = (HC.perItem && i._uid && HC.perItem[i._uid] != null) ? +HC.perItem[i._uid] : cents(i.amt);
        claimOf.set(i, c);
        if (isPhFn(i) || isCnFn(i)) pharmConsC += c; else codedOtherC += c;
      });
    } else {
    kept.forEach(function (i) {
      if (isPhFn(i) || isCnFn(i)) { claimOf.set(i, cents(i.amt)); pharmConsC += cents(i.amt); return; }
      var cc = ccConceptFn(i.editedName || i.srcName || i.name);
      var claimC = 0;
      if (cc && cc.code === 'CC003') { claimC = cc003Done ? 0 : consume('CC003', 1); cc003Done = true; }
      else if (cc && cc.code === 'CC002') {
        var q = cc.qty != null ? cc.qty : (R.CC002 && R.CC002[w + 1] ? (+i.amt || 0) / R.CC002[w + 1] : 0);
        claimC = consume('CC002', q);
      } else if (i.dept === 'Room Rent') {
        claimC = consume(/ICU|HDU|CCU/i.test(i.name) ? 'CC001' : 'WC001', +i.qty || 0);
      } else {
        var cs = codesOf(i);
        if (cs.length) {
          cs.forEach(function (cd) {
            var q;
            if (cd === 'CC003') { q = cc003Done ? 0 : 1; cc003Done = true; }
            else if (cd === 'CC002') q = (R.CC002 && R.CC002[w + 1] ? (+i.amt || 0) / R.CC002[w + 1] : (+i.qty || 0));
            else q = (+i.qty || 0) * (/HALF DAY/i.test(i.name) ? 0.5 : 1);
            claimC += consume(cd, q);
          });
        } else claimC = 0; /* source amount added below iff Standard codeless predicate holds */
      }
      if (stdCodeless(i)) claimC += cents(i.amt); /* 2.4.0: mirror the Standard codeless main-bill rows exactly, so both formats total identically for any source data */
      claimOf.set(i, claimC); codedOtherC += claimC;
    });
    }
    var leftoverRows = HC ? allRows.filter(function (r) { return r.nw; }) : allRows.filter(function (r, idx) { return !usedRows[String(r.code || '').toUpperCase() + '|' + idx]; });
    var leftoverC = leftoverRows.reduce(function (n, r) { return n + rowAmtC(r); }, 0);

    /* 2.7.0 GOLDEN-MASTER RENDERER: reproduces the Apollo HIS hospital
       bill structure from the Library reference bill (39538.pdf):
       p1 Bill of Supply header + patient block + Service Summary,
       p2 Financial Summary, then department-wise detail pages, then
       Profile Breakup. Amounts are the SAME approved Railway claims
       (hospClaims per-entry cents when supplied); only the document
       presentation changes. PP items never reach this
       renderer (kept excludes i.pp). CGHS createPdf is untouched. */
    var G = layoutFor(st, pageW, pageH);
    var sx = G.ux, sy = pageH / 297;
    var L = G.L, Rr = G.Rr, BOTLIM = G.BOTLIM;
    var TOP = Math.min(G.TOP, 15 * sy);
    var contentW = Rr - L;
    function hline(yy, thick, x0, x1) { doc.setDrawColor(0, 0, 0); doc.setLineWidth(thick); doc.line(x0 == null ? L : x0, yy, x1 == null ? Rr : x1, yy); }
    function moneyC(c) { return money(c / 100); }
    function claimCOf(i) { return claimOf.has(i) ? claimOf.get(i) : cents(i.amt); }
    function amtDisp(i) {
      if (unresSet[i._uid]) return 'Ward Rate Unavailable \u2014 Review Required';
      return moneyC(claimCOf(i));
    }
    var tableStyles = {
      styles: { font: fontName, fontSize: 8.2 * sf, cellPadding: { top: 1.6, bottom: 1.6, left: 1.4, right: 1.4 }, lineWidth: 0.21, lineColor: [0, 0, 0], textColor: [0, 0, 0] },
      headStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], font: fontName, fontStyle: 'bold', fontSize: 7.4 * sf, cellPadding: { top: 1.5, bottom: 1.5, left: 1.4, right: 1.4 } },
      rowPageBreak: 'avoid'
    };
    var tblMargin = { top: TOP, right: pageW - Rr, bottom: pageH - BOTLIM, left: L };
    /* department order / grouping + section-code display rule (2.6.0 \u00a76:
       a code captured for several sections is shown only on Pharmacy) */
    var deptOrder = [], byDept = {};
    var displayItems = kept;
    var codeSecs = {};
    displayItems.forEach(function (i) { if (i.deptCode) { (codeSecs[i.deptCode] = codeSecs[i.deptCode] || {})[i.dept] = 1; } });
    var sharedCodes = {};
    Object.keys(codeSecs).forEach(function (c) { if (Object.keys(codeSecs[c]).length > 1) sharedCodes[c] = 1; });
    displayItems.forEach(function (i) { if (!byDept[i.dept]) { byDept[i.dept] = []; deptOrder.push(i.dept); } byDept[i.dept].push(i); });
    function deptDispName(dept) {
      var dc = '';
      var list = byDept[dept] || [];
      for (var q2 = 0; q2 < list.length; q2++) { if (list[q2].deptCode) { dc = ' (' + list[q2].deptCode + ')'; break; } }
      if (dc && sharedCodes[dc.replace(/[()]/g, '').trim()] && !/pharmacy/i.test(dept)) dc = '';
      return String(dept).toUpperCase() + dc;
    }
    var deptTotalC = {};
    deptOrder.forEach(function (dept) {
      deptTotalC[dept] = byDept[dept].reduce(function (n, i) { return n + claimCOf(i); }, 0);
    });
    var serviceC = deptOrder.reduce(function (n, dpt) { return n + deptTotalC[dpt]; }, 0) + leftoverC;
    var discC2 = serviceC - totalC;
    /* ---------- PAGE 1: Bill of Supply header + patient block ---------- */
    var y = TOP;
    doc.setFont(fontName, 'normal'); doc.setFontSize(8.4 * sf); doc.setTextColor(0, 0, 0);
    if (p.gstin) doc.text('GSTIN : ' + p.gstin, L, y + 3 * sy);
    if (p.refNo) doc.text('Reference No : ' + p.refNo, Rr, y + 3 * sy, { align: 'right' });
    doc.setFont(fontName, 'italic'); doc.setFontSize(7.4 * sf);
    doc.text('Edited Working Copy', Rr, y + 6.6 * sy, { align: 'right' });
    y += 9.4 * sy;
    var hospName = String(p.hosp || p.hospital || '');
    if (hospName) {
      doc.setFont(fontName, 'bold'); doc.setFontSize(11.5 * sf);
      doc.text(hospName, pageW / 2, y + 4 * sy, { align: 'center' });
      y += 6.4 * sy;
    }
    doc.setFont(fontName, 'bold'); doc.setFontSize(15 * sf);
    doc.text('In Patient Bill - Bill of Supply', pageW / 2, y + 5 * sy, { align: 'center' });
    y += 9 * sy;
    hline(y, 0.35 * sx); y += 2.2 * sy;
    function metaPair(l1, v1, l2, v2) {
      /* 2.7.0: values wrap inside their own column (long TPA/Bill-To
         strings must never collide with the neighbouring label). */
      var lines = 1;
      doc.setFont(fontName, 'normal'); doc.setFontSize(8.4 * sf);
      doc.text(l1 + ' :', L, y + 3.2 * sy);
      var vx1 = L + doc.getTextWidth(l1 + ' :') + 2 * sx;
      var lx2 = L + 98 * sx;
      doc.setFont(fontName, 'bold'); doc.setFontSize(9 * sf);
      if (v1) {
        var ls1 = doc.splitTextToSize(String(v1), Math.max(20 * sx, lx2 - vx1 - 3 * sx));
        lines = Math.max(lines, ls1.length);
        ls1.forEach(function (ln, li) { doc.text(ln, vx1, y + 3.2 * sy + li * 4.3 * sy); });
      }
      if (l2) {
        doc.setFont(fontName, 'normal'); doc.setFontSize(8.4 * sf);
        doc.text(l2 + ' :', lx2, y + 3.2 * sy);
        var vx2 = lx2 + doc.getTextWidth(l2 + ' :') + 2 * sx;
        doc.setFont(fontName, 'bold'); doc.setFontSize(9 * sf);
        if (v2) {
          var ls2 = doc.splitTextToSize(String(v2), Math.max(20 * sx, Rr - vx2 - 2 * sx));
          lines = Math.max(lines, ls2.length);
          ls2.forEach(function (ln, li) { doc.text(ln, vx2, y + 3.2 * sy + li * 4.3 * sy); });
        }
      }
      y += lines * 4.9 * sy;
    }
    metaPair('Name', p.name, 'UHID', p.uhid);
    if (p.address) {
      doc.setFont(fontName, 'normal'); doc.setFontSize(8.4 * sf);
      doc.text('Address :', L, y + 3.2 * sy);
      var ax = L + doc.getTextWidth('Address :') + 2 * sx;
      doc.setFont(fontName, 'bold'); doc.setFontSize(9 * sf);
      var addrLines = doc.splitTextToSize(String(p.address), Math.max(40 * sx, Rr - ax - 2 * sx)).slice(0, 2);
      addrLines.forEach(function (ln, li2) { doc.text(ln, ax, y + 3.2 * sy + li2 * 4 * sy); });
      y += (addrLines.length > 1 ? 2 : 1) * 4.9 * sy;
    }
    metaPair('Age', p.age, 'IP Number', p.ip);
    metaPair('Sex', p.sex, 'Bill No', p.bill);
    metaPair('Guardian Name', p.guardian, 'Date Time', p.billDateTime || p.date);
    metaPair('Reference No', p.refNo, 'Doctor Name', p.doctor);
    metaPair('Bill To', p.billTo, 'Speciality', p.speciality);
    metaPair('TPA / Corporate', p.tpa, 'Admission Date', p.doa);
    metaPair('Employer Name', p.employer, 'Discharge Date', p.dod);
    metaPair('Pan Number', p.pan, 'Billing Type', p.billingType);
    metaPair('Bed No', p.bed, 'Authorization No', p.authNo);
    metaPair('Ward Name', p.ward, '', '');
    y += 1.6 * sy;
    hline(y, 0.35 * sx); y += 3.4 * sy;
    doc.setFont(fontName, 'bold'); doc.setFontSize(10.5 * sf);
    doc.text('Service Summary', L, y + 3.4 * sy);
    y += 6 * sy;
    var sumBody = deptOrder.map(function (dept, idx) {
      return [String(idx + 1), deptDispName(dept), moneyC(deptTotalC[dept])];
    });
    if (leftoverRows.length) sumBody.push([String(deptOrder.length + 1), 'Added Codes', moneyC(leftoverC)]);
    doc.autoTable(Object.assign({}, tableStyles, {
      margin: tblMargin, startY: y,
      head: [['SL. No.', 'Service', 'Amount (\u20B9)']],
      body: sumBody,
      columnStyles: {
        0: { cellWidth: 16 * sx, halign: 'right' },
        1: { cellWidth: contentW - 64 * sx },
        2: { cellWidth: 48 * sx, halign: 'right', fontStyle: 'bold' }
      }
    }));
    y = doc.lastAutoTable.finalY;
    /* ---------- PAGE 2: Financial summary ---------- */
    doc.addPage(); y = TOP;
    function finLine(label, valTxt, bold) {
      doc.setFont(fontName, bold ? 'bold' : 'normal'); doc.setFontSize((bold ? 9.4 : 9) * sf); doc.setTextColor(0, 0, 0);
      doc.text(label, L, y + 3.4 * sy);
      if (valTxt != null && valTxt !== '') doc.text(String(valTxt), Rr, y + 3.4 * sy, { align: 'right' });
      y += 5.6 * sy;
    }
    finLine('Service Amount', moneyC(serviceC), false);
    finLine('Total Discount', moneyC(discC2), false);
    finLine('Service Amount After Discount (Bill of Supply)', moneyC(totalC), true);
    y += 1.4 * sy; hline(y, 0.21 * sx); y += 4.2 * sy;
    finLine('Other Information :', '', true);
    doc.setFont(fontName, 'normal'); doc.setFontSize(9 * sf);
    doc.text('Bill of Supply :', L, y + 3.4 * sy);
    doc.setFont(fontName, 'bold');
    var billRefTxt = String(p.bill || '');
    if (billRefTxt) doc.text(billRefTxt, L + doc.getTextWidth('Bill of Supply :') + 3 * sx, y + 3.4 * sy);
    doc.text(moneyC(totalC), Rr, y + 3.4 * sy, { align: 'right' });
    y += 5.6 * sy;
    finLine('Tax Invoice :', moneyC(totalC), false);
    finLine('Total Payable Amount', moneyC(totalC), true);
    finLine('Authorization Amount', '', false);
    finLine('Deposit', '', false);
    finLine('To Pay', '', false);
    finLine('To be Refunded', '', false);
    finLine('Net Payable', moneyC(totalC), true);
    y += 1.4 * sy; hline(y, 0.21 * sx); y += 4.2 * sy;
    doc.setFont(fontName, 'normal'); doc.setFontSize(9 * sf);
    doc.text('Amount in words :', L, y + 3.4 * sy);
    var wordsTxt = input.wordsFn ? input.wordsFn(totalC / 100) : '';
    if (wordsTxt) {
      doc.setFont(fontName, 'bold'); doc.setFontSize(9.2 * sf);
      var wLines = doc.splitTextToSize(wordsTxt, contentW - 38 * sx).slice(0, 2);
      wLines.forEach(function (ln, li2) { doc.text(ln, L + 36 * sx, y + 3.4 * sy + li2 * 4.2 * sy); });
      y += wLines.length * 5.6 * sy;
    } else y += 5.6 * sy;
    finLine('Payment Details:', '', true);
    finLine('Cashier/Manager :', '', false);
    doc.setFont(fontName, 'normal'); doc.setFontSize(9 * sf);
    doc.text('Signature Of Patient/Attendant :', L, y + 3.4 * sy);
    hline(y + 4.4 * sy, 0.18 * sx, L + 62 * sx, L + 118 * sx);
    y += 8.4 * sy;
    finLine('Generated By :', '', false);
    doc.setFont(fontName, 'normal'); doc.setFontSize(9 * sf);
    doc.text('Cashier/Manager :', L, y + 3.4 * sy);
    hline(y + 4.4 * sy, 0.18 * sx, L + 62 * sx, L + 118 * sx);
    y += 9 * sy;
    if (HC && HC.unresolved && HC.unresolved.length) {
      doc.setFont(fontName, 'bold'); doc.setFontSize(9 * sf); doc.setTextColor(176, 0, 32);
      var unLines = doc.splitTextToSize('Ward Rate Unavailable \u2014 Review Required: ' + HC.unresolved.length + ' item(s) are not priced at workbook rates (see flagged rows in the detail pages).', contentW);
      unLines.forEach(function (ln, li2) { doc.text(ln, L, y + 3.4 * sy + li2 * 4.4 * sy); });
      doc.setTextColor(0, 0, 0); y += (unLines.length + 1) * 5.4 * sy;
    }
    y += 3 * sy;
    doc.setFont(fontName, 'normal'); doc.setFontSize(8.2 * sf);
    doc.text('No Tax is Payable on Reverse Charge Basis', L, y + 3 * sy); y += 4.4 * sy;
    doc.text('GST rate reduction benefits passed on to the patients as applicable.', L, y + 3 * sy); y += 5.4 * sy;
    doc.setFont(fontName, 'bold'); doc.setFontSize(10 * sf);
    doc.text(String(hospName || 'Apollo Sage Hospital').toUpperCase(), L, y + 3 * sy);
    y += 6 * sy;
    /* ---------- DETAIL PAGES: department-wise sections ---------- */
    doc.addPage(); y = TOP;
    function subtotalRow(label, centsVal, ncols) {
      var cells = [{ content: label, colSpan: ncols - 1, styles: { halign: 'right', fontStyle: 'bold' } }, { content: moneyC(centsVal), styles: { halign: 'right', fontStyle: 'bold' } }];
      return cells;
    }
    function serviceTable(list, startY) {
      var hy = startY;
      var hasDoc = list.some(function (i) { return !!i.doc; });
      var hasDates = list.some(function (i) { return !!(i.d1 || i.d2); });
      var head = ['SL. No.', 'Service Code', 'Alias Code', 'Service Name (Order No.)', 'Qty/Duration', 'Reference Tariff', 'Dis (%)', 'Amount (\u20B9)'];
      if (hasDoc) head.push('Dr Name');
      if (hasDates) head.push('Start Date', 'End Date');
      var fixedW = [12, 20, 30, 49, 20, 20, 11, 25];
      if (hasDoc) fixedW.push(34);
      if (hasDates) fixedW.push(24, 24);
      var wTot = fixedW.reduce(function (a, b) { return a + b; }, 0), wAvail = contentW / sx;
      if (wTot > wAvail) fixedW = fixedW.map(function (wv) { return wv * wAvail / wTot; });
      var styles = {};
      fixedW.forEach(function (wv, ci2) { styles[ci2] = { cellWidth: wv * sx, halign: (ci2 === 4 || ci2 === 5 || ci2 === 6 || ci2 === 7) ? 'right' : 'left' }; });
      styles[0] = { cellWidth: fixedW[0] * sx, halign: 'right' };
      styles[7] = { cellWidth: fixedW[7] * sx, halign: 'right', fontStyle: 'bold' };
      var body = [], prevSub = null, groupC = 0;
      function flushGroup() {
        if (prevSub !== null) body.push(subtotalRow('Dept Sub Total :', groupC, head.length));
        groupC = 0;
      }
      list.forEach(function (i, idx) {
        var sg = i.subDept || '';
        if (prevSub === null) prevSub = sg;
        if (sg !== prevSub) { flushGroup(); prevSub = sg; }
        if (sg && (body.length === 0 || body[body.length - 1].length !== 1)) body.push([{ content: String(sg).toUpperCase(), colSpan: head.length, styles: { fontStyle: 'bold', fillColor: [238, 242, 242] } }]);
        groupC += claimCOf(i);
        var cs = codesOf(i);
        var alias = String(i.al || '').replace(/\s+/g, ' ').trim();
        if (!alias || alias.length > 34) alias = cs.join('+');
        var row = [String(i.serial || (idx + 1)), String(i.pcode || ''), alias,
          String(i.editedName || i.name || ''), qtyFmt(i.qty), money(dispRate(i)),
          i.discPct == null ? '' : String(+i.discPct), amtDisp(i)];
        if (hasDoc) row.push(i.doc ? (i.doc + (i.docSpl ? ' (' + i.docSpl + ')' : '')) : '');
        if (hasDates) row.push(i.d1 || '', i.d2 || '');
        body.push(row);
      });
      flushGroup();
      body.push(subtotalRow('Dept Total :', list.reduce(function (n, i) { return n + claimCOf(i); }, 0), head.length));
      doc.autoTable(Object.assign({}, tableStyles, {
        margin: tblMargin, startY: hy, head: [head], body: body, columnStyles: styles
      }));
      return doc.lastAutoTable.finalY;
    }
    function pharmacyTable(list, startY) {
      var hy = startY;
      var head = ['SL. No.', 'Item Code', 'Particulars / Item Name', 'Qty', 'Rate (\u20B9)', 'Dis (%)', 'Amount (\u20B9)'];
      var fixedW = [11, 22, 76, 13, 22, 13, 30];
      var wTot2 = fixedW.reduce(function (a, b) { return a + b; }, 0), wAvail2 = contentW / sx;
      if (wTot2 !== wAvail2) fixedW = fixedW.map(function (wv) { return wv * wAvail2 / wTot2; });
      var styles = {};
      fixedW.forEach(function (wv, ci2) { styles[ci2] = { cellWidth: wv * sx, halign: (ci2 >= 3) ? 'right' : 'left' }; });
      styles[0] = { cellWidth: fixedW[0] * sx, halign: 'right' };
      styles[6] = { cellWidth: fixedW[6] * sx, halign: 'right', fontStyle: 'bold' };
      var body = [], prevSub = null, groupC = 0;
      function flushGroup() {
        if (prevSub !== null) body.push(subtotalRow('Dept Sub Total :', groupC, head.length));
        groupC = 0;
      }
      list.forEach(function (i, idx) {
        var sg = i.subDept || '';
        if (prevSub === null) prevSub = sg;
        if (sg !== prevSub) { flushGroup(); prevSub = sg; }
        if (sg && (body.length === 0 || body[body.length - 1].length !== 1)) body.push([{ content: String(sg).toUpperCase(), colSpan: head.length, styles: { fontStyle: 'bold', fillColor: [238, 242, 242] } }]);
        groupC += claimCOf(i);
        var pcodes = (i.pcodes && i.pcodes.length) ? i.pcodes : (i.pcode ? [i.pcode] : []);
        var hsns = (i.hsns && i.hsns.length) ? i.hsns : (i.hsn ? [i.hsn] : []);
        var pmiss = (i.pmisList && i.pmisList.length) ? i.pmisList : (i.pmis ? [i.pmis] : []);
        var desc = String(i.editedName || i.name || '');
        if (hsns.length) desc += ' (HSN:' + hsns.join(', ') + ')';
        pmiss.forEach(function (pm) { desc += '\n(' + pm + ' )'; });
        body.push([String(i.serial || (idx + 1)), pcodes.join(', '), { content: desc, styles: { halign: 'left', cellPadding: { top: 1.96, bottom: 1.96, left: 0.4, right: 0.4 } } },
          qtyFmt(i.qty), money(dispRate(i)), i.discPct == null ? '' : String(+i.discPct), amtDisp(i)]);
      });
      flushGroup();
      body.push(subtotalRow('Dept Total :', list.reduce(function (n, i) { return n + claimCOf(i); }, 0), head.length));
      doc.autoTable(Object.assign({}, tableStyles, {
        margin: tblMargin, startY: hy, head: [head], body: body, columnStyles: styles
      }));
      return doc.lastAutoTable.finalY;
    }
    function drguBlock(yy) {
      var by = yy + 3;
      function dline(label, centsVal, bold) {
        if (by > BOTLIM - 14 * sy) { doc.addPage(); by = TOP; }
        doc.setFont(fontName, bold ? 'bold' : 'normal'); doc.setFontSize((bold ? 9.6 : 9) * sf); doc.setTextColor(0, 0, 0);
        doc.text(label, L, by + 3.4 * sy);
        if (centsVal != null) doc.text(moneyC(centsVal), Rr, by + 3.4 * sy, { align: 'right' });
        by += 5.6 * sy;
      }
      doc.setFont(fontName, 'bold'); doc.setFontSize(10.5 * sf);
      doc.text('IP Pharmacy + IP Consumables (DRGU100)', L, by + 3.8 * sy);
      by += 6.4 * sy;
      if (rc && rc.pharmGrossC > 0) {
        dline('Pharmacy Amount (Gross)', rc.pharmGrossC, false);
        dline('Less: Pharmacy Discount (' + fmtPct(rc.pharmPct) + '%)', -rc.pharmDiscC, false);
      }
      if (rc && rc.consGrossC > 0) {
        dline('Consumables Amount (Gross)', rc.consGrossC, false);
        dline('Less: Consumables Discount (' + fmtPct(rc.consPct) + '%)', -rc.consDiscC, false);
      }
      if (rc) dline('Net Amount', rc.netC, true);
      return by;
    }
    var pcDeptIdx = deptOrder.map(function (dpt) { return (isPhFn(byDept[dpt][0]) || isCnFn(byDept[dpt][0])) ? 1 : 0; });
    var lastPcIdx = -1; pcDeptIdx.forEach(function (v, ix) { if (v) lastPcIdx = ix; });
    deptOrder.forEach(function (dept, deptIdx) {
      var list = byDept[dept];
      if (y > BOTLIM - 26 * sy) { doc.addPage(); y = TOP; }
      doc.setFont(fontName, 'bold'); doc.setFontSize(10.5 * sf); doc.setTextColor(0, 0, 0);
      doc.text(deptDispName(dept), L, y + 4.2 * sy);
      y += 6.2 * sy;
      var isPC = isPhFn(list[0]) || isCnFn(list[0]);
      y = (isPC ? pharmacyTable(list, y) : serviceTable(list, y)) + 3.4 * sy;
      if (deptIdx === lastPcIdx && rc) y = drguBlock(y) + 2 * sy;
    });
    if (leftoverRows.length) {
      if (y > BOTLIM - 26 * sy) { doc.addPage(); y = TOP; }
      doc.setFont(fontName, 'bold'); doc.setFontSize(10.5 * sf);
      doc.text('ADDED CODES', L, y + 4.2 * sy);
      y += 6.2 * sy;
      var lhead = ['SL. No.', 'Service Code', 'Alias Code', 'Service Name (Order No.)', 'Qty/Duration', 'Reference Tariff', 'Dis (%)', 'Amount (\u20B9)'];
      var lfixed = [11, 20, 30, Math.max(28, contentW / sx - (11 + 20 + 30 + 17 + 20 + 11 + 27)), 17, 20, 11, 27];
      var lstyles = {};
      lfixed.forEach(function (wv, ci2) { lstyles[ci2] = { cellWidth: wv * sx, halign: (ci2 >= 4) ? 'right' : 'left' }; });
      lstyles[0] = { cellWidth: 11 * sx, halign: 'right' };
      lstyles[7] = { cellWidth: 27 * sx, halign: 'right', fontStyle: 'bold' };
      doc.autoTable(Object.assign({}, tableStyles, {
        margin: tblMargin, startY: y, head: [lhead],
        body: leftoverRows.map(function (r, rIdx) {
          var xd = R[r.code];
          return [String(rIdx + 1), '', String(r.code || ''), String(r.descOverride || (xd ? xd[0] : '') || ''), qtyFmt(r.qty), money(rowRate(r)), '', moneyC(rowAmtC(r))];
        }),
        columnStyles: lstyles
      }));
      y = doc.lastAutoTable.finalY + 3.4 * sy;
    }
    if (y > BOTLIM - 20 * sy) { doc.addPage(); y = TOP; }
    doc.setFont(fontName, 'normal'); doc.setFontSize(7.6 * sf); doc.setTextColor(0, 0, 0);
    doc.text('(\u00df) indicates bedside service', L, y + 3 * sy); y += 4.2 * sy;
    doc.text('(\u00a7) indicates stat service', L, y + 3 * sy); y += 4.2 * sy;
    doc.text('(E) indicates dead patient', L, y + 3 * sy); y += 4.2 * sy;
    doc.text('* Dual Occupancy', L, y + 3 * sy); y += 5.4 * sy;
    doc.setFont(fontName, 'bold'); doc.setFontSize(10.5 * sf);
    doc.text('Grand Total :  ' + moneyC(totalC), Rr, y + 3.6 * sy, { align: 'right' });
    y += 7 * sy;
    /* Profile Breakup annexure for combined package codes (2.7.0):
       components listed from the workbook names; no amounts duplicated. */
    var combinedItems = displayItems.filter(function (i) { return codesOf(i).length > 1; });
    if (combinedItems.length) {
      doc.addPage(); y = TOP;
      doc.setFont(fontName, 'bold'); doc.setFontSize(12 * sf);
      doc.text('Profile Breakup', L, y + 4.2 * sy);
      y += 7 * sy;
      var bBody = [];
      combinedItems.forEach(function (i, pkgIdx) {
        var cs = codesOf(i);
        var pkgName = (R[cs[0]] && R[cs[0]][0]) ? String(R[cs[0]][0]).toUpperCase() : String(i.editedName || i.name || '').toUpperCase();
        bBody.push([String(i.dept || ''), pkgName, String(pkgIdx + 1), '']);
        cs.forEach(function (cd, cIdx) {
          var cname = (R[cd] && R[cd][0]) ? String(R[cd][0]) : cd;
          bBody.push([String(i.subDept || i.dept || ''), '', String(cIdx + 1), cname]);
        });
      });
      doc.autoTable(Object.assign({}, tableStyles, {
        margin: tblMargin, startY: y,
        head: [['Department', 'Service Type', 'S.No.', 'Particulars']],
        body: bBody,
        columnStyles: {
          0: { cellWidth: 32 * sx }, 1: { cellWidth: 52 * sx },
          2: { cellWidth: 14 * sx, halign: 'right' }, 3: { cellWidth: contentW - 98 * sx }
        }
      }));
      y = doc.lastAutoTable.finalY;
    }
    /* running headers (pages 2+) + footers, reference style */
    var pages = doc.getNumberOfPages();
    var footerBase = G.footerY;
    doc.setFont(fontName, 'normal'); doc.setFontSize(6.6 * sf); doc.setTextColor(0, 0, 0);
    for (var pi = 1; pi <= pages; pi++) {
      doc.setPage(pi);
      doc.text('Page ' + pi + ' of ' + pages, Rr, footerBase, { align: 'right' });
    }
    doc.setFontSize(7.4 * sf);
    var hyy = TOP - 6 * sy;
    for (var pj = 2; pj <= pages; pj++) {
      doc.setPage(pj);
      doc.text('Name : ' + (p.name || ''), L, hyy);
      var rightH = [];
      if (p.ip) rightH.push('IP No : ' + p.ip);
      if (p.bill) rightH.push('Bill No : ' + p.bill);
      if (rightH.length) doc.text(rightH.join('   '), Rr, hyy, { align: 'right' });
      doc.setLineWidth(0.18 * sx); doc.line(L, hyy + 2.2 * sy, Rr, hyy + 2.2 * sy);
    }
    doc.setTextColor(0, 0, 0);
    return doc;
  }

  return { createPdf: createPdf, createHospitalPdf: createHospitalPdf, layoutFor: layoutFor, _railwayPharmCents: railwayPharmCents, _railwayCombinedCents: railwayCombinedCents, _railwayDiscDesc: railwayDiscDesc, suggestFilename: suggestFilename, savePdf: savePdf, loadFonts: loadFonts, _money: money, _groupedMerge: groupedMerge, _cents: cents };
});
