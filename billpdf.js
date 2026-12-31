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
  /* 2.8.1: single authoritative hospital financial summary. Rounding to
   * whole rupees is applied EXACTLY ONCE here: final = rounded(exact
   * gross) - discount. Exact gross, the rounding adjustment and the
   * final claim amount are returned together so the Service Summary,
   * Financial Summary, department totals, pharmacy discounted total,
   * Grand Total, amount-in-words, the saved bill and the live preview
   * all reconcile to the same paise. Source rows are never modified. */
  function hospFinSummary(exactGrossC, discC) {
    var exactC = Math.round(+exactGrossC || 0), dC = Math.round(+discC || 0);
    var roundedGrossC = Math.round(exactC / 100) * 100;
    var roundOffC = roundedGrossC - exactC;
    var afterC = roundedGrossC - dC;
    return { exactGrossC: exactC, roundedGrossC: roundedGrossC, roundOffC: roundOffC, discC: dC, afterC: afterC, finalC: afterC };
  }
  /* 2.8.1 display-only PMIS/PMIN normalization. The stored raw
   * identifier is never altered: an existing PMIS prefix is printed
   * once (repeated prefixes collapse), a bare all-digit PMIS value
   * gains the prefix for display only, and PMIN (or any other prefix)
   * is preserved exactly as stored. */
  function pmisDispOf(v) {
    var raw = String(v == null ? '' : v).replace(/\s+/g, '').replace(/^\(+/, '').replace(/\)+$/, '');
    if (!raw) return '';
    var m = raw.match(/^PMIN(.+)$/i);
    if (m) return 'PMIN' + m[1];
    while (/^PMISPMIS/i.test(raw)) raw = raw.slice(4);
    m = raw.match(/^PMIS(.+)$/i);
    if (m) return 'PMIS' + m[1];
    if (/^\d+$/.test(raw)) return 'PMIS' + raw;
    return raw;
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
  /* 2.8.0 hospital format model (single source of truth, consumed by
     createHospitalPdf and mirrored by the right-side Format panel). */
  var HOSP_FMT_DEFAULTS = {
    paper: 'Letter', orient: 'portrait',
    margin: { top: 12, bottom: 14, left: 10, right: 10 },
    border: true, borderW: 0.22,
    fonts: { title: 13, dept: 10.5, table: 8.2, small: 7.4 },
    spacing: { row: 1.06, section: 1 },
    show: { barcode: true, cghs: true, doctor: true, start: true, end: true, order: true, hsn: true, pmis: true, pmisDt: true, bed: true },
    deptOrder: null,
    deptHide: {}
  };
  function resolveHospFmt(f) {
    var out = JSON.parse(JSON.stringify(HOSP_FMT_DEFAULTS));
    if (f && typeof f === 'object') {
      ['paper', 'orient', 'border', 'borderW'].forEach(function (k) { if (f[k] != null) out[k] = f[k]; });
      ['margin', 'fonts', 'spacing', 'show'].forEach(function (sec) {
        if (f[sec] && typeof f[sec] === 'object') Object.keys(f[sec]).forEach(function (k) { if (f[sec][k] != null) out[sec][k] = f[sec][k]; });
      });
      if (Array.isArray(f.deptOrder)) out.deptOrder = f.deptOrder.slice();
      if (f.deptHide && typeof f.deptHide === 'object') { out.deptHide = {}; Object.keys(f.deptHide).forEach(function (k) { if (f.deptHide[k]) out.deptHide[k] = 1; }); }
    }
    return out;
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
    var hFmtRes = resolveHospFmt(input.fmt);
    var hPaper = hFmtRes.paper;
    var hOrient = hFmtRes.orient;
    var fmt = formats[hPaper] || formats.A4;
    var doc = new JsPDF({ orientation: hOrient === 'landscape' ? 'landscape' : 'portrait', unit: 'mm', format: fmt });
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
    /* 2.8.0 HOSPITAL RENDERER (Letter HIS Bill-of-Supply layout):
       p1 boxed patient header + Code39 barcodes + Service Summary,
       p2 financial summary (rounded Service Amount with Rounding Off
       memo, Authorization/Deposit chain), then department detail pages
       (Payer Payable pill, HIS columns - no Alias column; assigned CGHS
       code as second line under Service Code when enabled), DRGU100
       block, Grand Total, Bed Details + Payer Payable Total, Profile
       Breakup annexure. One decoration pass (border + running header +
       Page X of Y) after all content. Amounts are the SAME approved
       claims (hospClaims per-entry cents when supplied). */
    var FMT = resolveHospFmt(input.fmt);
    var mT = +FMT.margin.top || 12, mB = +FMT.margin.bottom || 14, mL = +FMT.margin.left || 10, mR = +FMT.margin.right || 10;
    var L = mL, Rr = pageW - mR, TOP = mT, BOTLIM = pageH - mB, contentW = Rr - L;
    var bIn = FMT.border ? Math.max(3, Math.min(mL, mR, mT, mB) - 3) : 0;
    var fTitle = +FMT.fonts.title || 13, fDept = +FMT.fonts.dept || 10.5, fTab = +FMT.fonts.table || 8.2, fSmall = +FMT.fonts.small || 7.4;
    var rowPad = 1.52 * (+FMT.spacing.row || 1), secGap = +FMT.spacing.section || 1;
    var hdrY = Math.max(bIn + 7, TOP - 3.5);
    var DETAILTOP = Math.max(TOP, hdrY + 5.5);
    function moneyC(c) { return money(c / 100); }
    function signedC(c) { return (c < 0 ? '-' : '+') + moneyC(Math.abs(c)); }
    function claimCOf(i) { return claimOf.has(i) ? claimOf.get(i) : cents(i.amt); }
    function amtDisp(i) {
      if (unresSet[i._uid]) return 'Ward Rate Unavailable \u2014 Review Required';
      return moneyC(claimCOf(i));
    }
    function nameDisp(i) {
      var nm = String(i.editedName || i.name || '');
      if (!FMT.show.order) { var m = nm.match(/^(.*\S)\s+\(\s*\d+\s*\)\s*$/); if (m) nm = m[1]; }
      return nm;
    }
    var tableStyles = {
      styles: { font: fontName, fontSize: fTab, cellPadding: { top: rowPad, bottom: rowPad, left: 1.4, right: 1.4 }, lineWidth: 0.12, lineColor: [0, 0, 0], textColor: [0, 0, 0] },
      headStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], font: fontName, fontStyle: 'bold', fontSize: Math.max(6.4, fTab - 0.7), cellPadding: { top: rowPad * 0.9, bottom: rowPad * 0.9, left: 1.4, right: 1.4 } },
      rowPageBreak: 'avoid'
    };
    var tblMargin = { top: DETAILTOP, right: mR, bottom: mB, left: L };
    var gridStyles = Object.assign({}, tableStyles, { theme: 'plain', styles: Object.assign({}, tableStyles.styles, { lineWidth: 0.18 }) });
    var plainStyles = Object.assign({}, tableStyles, { theme: 'plain', styles: Object.assign({}, tableStyles.styles, { lineWidth: 0 }) });
    function hline(yy, thick, x0, x1) { doc.setDrawColor(0, 0, 0); doc.setLineWidth(thick); doc.line(x0 == null ? L : x0, yy, x1 == null ? Rr : x1, yy); }
    /* ---- Code39 barcodes (identifiers only; never invented) ---- */
    var C39 = { '*': '100010111011101', '0': '101000111011101', '1': '111010001010111', '2': '101110001010111', '3': '111011100010101', '4': '101000111010111', '5': '111010001110101', '6': '101110001110101', '7': '101000101110111', '8': '111010001011101', '9': '101110001011101', 'A': '111010100010111', 'B': '101110100010111', 'C': '111011101000101', 'D': '101011100010111', 'E': '111010111000101', 'F': '101110111000101', 'G': '101010001110111', 'H': '111010100011101', 'I': '101110100011101', 'J': '101011100011101', 'K': '111010101000111', 'L': '101110101000111', 'M': '111011101010001', 'N': '101011101000111', 'O': '111010111010001', 'P': '101110111010001', 'Q': '101010111000111', 'R': '111010101110001', 'S': '101110101110001', 'T': '101011101110001', 'U': '111000101010111', 'V': '100011101010111', 'W': '111000111010101', 'X': '100010111010111', 'Y': '111000101110101', 'Z': '100011101110101', '-': '100010101110111', '.': '111000101011101', ' ': '100011101011101', '$': '100010001000101', '/': '100010001010001', '+': '100010100010001', '%': '101000100010001' };
    function drawBarcode(str, x, yTop, wMax, hgt) {
      var s = String(str == null ? '' : str).toUpperCase().trim();
      if (!FMT.show.barcode || !s || s.length > 24) return 0;
      for (var k = 0; k < s.length; k++) if (!C39[s[k]]) return 0;
      var mod = C39['*'];
      for (var k2 = 0; k2 < s.length; k2++) mod += '0' + C39[s[k2]];
      mod += '0' + C39['*'];
      var u = Math.min(wMax / mod.length, 0.34);
      if (u < 0.12) return 0;
      doc.setFillColor(0, 0, 0); doc.setDrawColor(0, 0, 0);
      var run = 0, runStart = 0;
      for (var m2 = 0; m2 <= mod.length; m2++) {
        var bit = m2 < mod.length ? mod[m2] : '0';
        if (bit === '1') { if (!run) runStart = m2; run++; }
        else if (run) { doc.rect(x + runStart * u, yTop, run * u, hgt, 'F'); run = 0; }
      }
      return mod.length * u;
    }
    /* ---- department grouping / order / labels ---- */
    var deptOrder = [], byDept = {};
    var displayItems = kept;
    displayItemsForLayout(displayItems);
    function displayItemsForLayout(list) {
      list.forEach(function (i) { if (!byDept[i.dept]) { byDept[i.dept] = []; deptOrder.push(i.dept); } byDept[i.dept].push(i); });
    }
    if (FMT.deptOrder && FMT.deptOrder.length) {
      var ord2 = [], seenD = {};
      FMT.deptOrder.forEach(function (dn) { if (byDept[dn] && !seenD[dn]) { ord2.push(dn); seenD[dn] = 1; } });
      deptOrder.forEach(function (dn) { if (!seenD[dn]) ord2.push(dn); });
      deptOrder = ord2;
    }
    function deptLabel(dept) {
      if (d.sumLabel && d.sumLabel[dept]) return String(d.sumLabel[dept]);
      var list = byDept[dept] || [], dc = '';
      for (var q2 = 0; q2 < list.length; q2++) { if (list[q2].deptCode) { dc = String(list[q2].deptCode); break; } }
      return String(dept) + (dc ? '(' + dc + ' )' : '');
    }
    var deptTotalC = {};
    deptOrder.forEach(function (dept) {
      deptTotalC[dept] = byDept[dept].reduce(function (n, i) { return n + claimCOf(i); }, 0);
    });
    var grossC = deptOrder.reduce(function (n, dpt) { return n + deptTotalC[dpt]; }, 0) + leftoverC;
    var discC2 = grossC - totalC;
    /* 2.8.1: one authoritative summary - hospSummary (index) may supply
       fin via hospClaims; otherwise derive identically here. Rounding
       is applied exactly once inside hospFinSummary. */
    var finSum = (HC && HC.fin && HC.fin.finalC != null) ? HC.fin : hospFinSummary(grossC, discC2);
    discC2 = finSum.discC;
    var roundedGrossC = finSum.roundedGrossC;
    var roundOffC = finSum.roundOffC;
    var afterC = finSum.afterC;
    var finalClaimC = finSum.finalC;
    var authAmtC = (p.authAmt !== '' && p.authAmt != null) ? Math.round((+p.authAmt || 0) * 100) : null;
    var depositC = (p.deposit !== '' && p.deposit != null) ? Math.round((+p.deposit || 0) * 100) : null;
    var taxInvC = (p.taxInvAmt !== '' && p.taxInvAmt != null) ? Math.round((+p.taxInvAmt || 0) * 100) : 0;
    var toPayC = authAmtC != null ? Math.max(0, afterC - authAmtC) : null;
    var refundedC = authAmtC != null ? Math.max(0, authAmtC - afterC) : null;
    var netPayC = authAmtC != null ? Math.min(authAmtC, afterC) : afterC;
    var payerTotalC = (p.payerTotal !== '' && p.payerTotal != null) ? Math.round((+p.payerTotal || 0) * 100) : null;
    var lineStep = fSmall * 0.42 + 1.7;
    function boxRect(x, yTop, w, h) { doc.setDrawColor(0, 0, 0); doc.setLineWidth(0.2); doc.rect(x, yTop, w, h); }
    /* 2.8.1: optional fields print their label ONLY when a source value
       exists (optEmpty). Values always wrap: within a safe minimum the
       font shrinks first, then any still-overflowing token hard-wraps.
       Patient information is never truncated; the returned line count
       grows the surrounding box so alignment is kept. */
    function kv(label, value, x, yBase, labelW, valW, optEmpty) {
      var has = value != null && String(value).trim() !== '';
      if (optEmpty && !has) return 0;
      doc.setFont(fontName, 'normal'); doc.setFontSize(fSmall);
      doc.text(label, x, yBase);
      if (!has) return 1;
      var txt = String(value), availW = Math.max(12, valW);
      var minFs = Math.max(5.2, fSmall - 2.4), fs = fSmall, ls = null, ok = false;
      while (fs >= minFs - 0.01) {
        doc.setFont(fontName, 'bold'); doc.setFontSize(fs);
        ls = doc.splitTextToSize(txt, availW);
        ok = ls.every(function (ln) { return doc.getTextWidth(ln) <= availW + 0.6; });
        if (ok && ls.length <= 4) break;
        if (fs <= minFs + 0.01) break;
        fs = Math.max(minFs, fs - 0.4);
      }
      var out = [];
      (ls || [txt]).forEach(function (ln) {
        var cur = ln;
        while (cur.length > 1 && doc.getTextWidth(cur) > availW + 0.6) {
          var k = cur.length;
          while (k > 1 && doc.getTextWidth(cur.slice(0, k)) > availW + 0.6) k--;
          out.push(cur.slice(0, k)); cur = cur.slice(k);
        }
        out.push(cur);
      });
      doc.setFont(fontName, 'bold'); doc.setFontSize(fs);
      out.forEach(function (ln, li) { doc.text(ln, x + labelW, yBase + li * lineStep); });
      return out.length;
    }
    function kvPair(l1, v1, l2, v2, x, yBase, midX, wEnd, optEmpty) {
      var n1 = kv(l1, v1, x, yBase, 30, midX - x - 32, optEmpty);
      var n2 = kv(l2, v2, midX, yBase, 30, wEnd - midX - 32, optEmpty);
      return Math.max(n1, n2);
    }
    /* ---------- PAGE 1: Bill of Supply ---------- */
    var y = TOP;
    var stripH = 9.5 * secGap;
    boxRect(L, y, contentW, stripH);
    doc.setFont(fontName, 'normal'); doc.setFontSize(fSmall + 0.4); doc.setTextColor(0, 0, 0);
    if (p.gstin) doc.text('GSTIN : ' + p.gstin, L + 2.5, y + stripH / 2 + (fSmall + 0.4) * 0.3528 * 0.35);
    doc.setFont(fontName, 'bold'); doc.setFontSize(fTitle);
    doc.text('In Patient Bill - Bill of Supply', pageW / 2, y + stripH / 2 + fTitle * 0.3528 * 0.35, { align: 'center' });
    doc.setFont(fontName, 'normal'); doc.setFontSize(fSmall + 0.4);
    if (p.refNo) doc.text('Reference No : ' + p.refNo, Rr - 2.5, y + stripH / 2 + (fSmall + 0.4) * 0.3528 * 0.35, { align: 'right' });
    y += stripH;
    doc.setFont(fontName, 'italic'); doc.setFontSize(Math.max(6.5, fSmall - 0.6));
    doc.text('Revised Bill - Rev ' + (input.revN || 1), Rr, y + 4.4 * secGap, { align: 'right' });
    y += 6 * secGap;
    /* patient identity box (left) + identifiers box (right) */
    var boxY = y, midX1 = L + contentW * 0.44, leftW = contentW * 0.565;
    var ly = boxY + lineStep;
    ly += kv('Bill To(1) :', p.billTo, L + 2.5, ly, 26, leftW - 30) * lineStep;
    ly += kv('Name :', p.name, L + 2.5, ly, 26, leftW - 30) * lineStep;
    var ageSexBase = ly;
    var ageSexLines = 0;
    if (p.age) ageSexLines = Math.max(ageSexLines, kv('Age :', p.age, L + 2.5, ly, 16, 34));
    if (p.sex) ageSexLines = Math.max(ageSexLines, kv('Sex :', p.sex, L + 52, ly, 16, leftW - 70));
    if (ageSexLines) ly += Math.max(1, ageSexLines) * lineStep;
    ly += kv('Guardian :', p.guardian, L + 2.5, ly, 26, leftW - 30, true) * lineStep;
    var addrVal = String(p.address || '');
    if (p.cell && addrVal.indexOf(String(p.cell)) < 0) addrVal = addrVal ? (addrVal.replace(/,\s*$/, '') + ', Cell No:\u00A0' + p.cell) : '';
    ly += kv('Address :', addrVal, L + 2.5, ly, 26, leftW - 30, true) * lineStep;
    if (p.cell && !p.address) ly += kv('Cell No :', p.cell, L + 2.5, ly, 26, leftW - 30, true) * lineStep;
    ly += kv('Pan Number :', p.pan, L + 2.5, ly, 26, leftW - 30, true) * lineStep;
    var leftBoxH = (ly - boxY) + 2.2;
    boxRect(L, boxY, leftW, leftBoxH);
    var idX = L + leftW + 3, idW = Rr - idX;
    var iy = boxY + lineStep;
    kv('UHID :', p.uhid, idX + 2.5, iy, 17, idW - 22); iy += lineStep;
    var bw1 = drawBarcode(p.uhid, idX + 4, iy - fSmall * 0.3, idW - 8, 5.6 * secGap);
    if (bw1) iy += 5.6 * secGap + 1.6;
    kv('IP Number:', p.ip, idX + 2.5, iy, 22, idW - 27); iy += lineStep;
    var bw2 = drawBarcode(p.ip, idX + 4, iy - fSmall * 0.3, idW - 8, 5.6 * secGap);
    if (bw2) iy += 5.6 * secGap + 1.6;
    boxRect(idX, boxY, idW, Math.max(leftBoxH, iy - boxY + 2.2));
    y = boxY + Math.max(leftBoxH, iy - boxY + 2.2) + 3.2 * secGap;
    /* doctor block (left) + bill no block (right) */
    boxY = y; midX1 = L + contentW * 0.475;
    ly = boxY + lineStep;
    ly += kv('Doctor Name :', p.doctor, L + 2.5, ly, 30, midX1 - L - 34, true) * lineStep;
    ly += kv('Speciality :', p.speciality, L + 2.5, ly, 30, midX1 - L - 34, true) * lineStep;
    ly += kv('Ward Name :', p.ward, L + 2.5, ly, 30, midX1 - L - 34, true) * lineStep;
    ly += kv('Bed No :', p.bed, L + 2.5, ly, 30, midX1 - L - 34, true) * lineStep;
    var midBoxH = (ly - boxY) + 2.2;
    boxRect(L, boxY, midX1 - L, midBoxH);
    var bNoX = midX1 + 3, bNoW = Rr - bNoX;
    iy = boxY + lineStep;
    kv('Bill No :', p.bill, bNoX + 2.5, iy, 20, bNoW - 25); iy += lineStep;
    var bw3 = drawBarcode(p.bill, bNoX + 4, iy - fSmall * 0.3, bNoW - 8, 5.6 * secGap);
    if (bw3) iy += 5.6 * secGap + 1.6;
    var dtVal = String(p.billDateTime || ''), dtDate = dtVal, dtTime = '';
    var dtm = dtVal.match(/^(.*?)\s+(\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm|AM|PM)?)$/);
    if (dtm) { dtDate = dtm[1]; dtTime = dtm[2]; }
    /* 2.8.1: Date/Time prints ONLY when a source value exists */
    if (String(dtDate).trim()) {
      if (dtTime) { kv('Date :', dtDate, bNoX + 2.5, iy, 15, 44); kv('Time :', dtTime, bNoX + 62, iy, 15, bNoW - 80); }
      else kv('Date Time :', dtDate, bNoX + 2.5, iy, 24, bNoW - 29);
      iy += lineStep;
    }
    boxRect(bNoX, boxY, bNoW, Math.max(midBoxH, iy - boxY + 2.2));
    y = boxY + Math.max(midBoxH, iy - boxY + 2.2) + 3.2 * secGap;
    /* bottom strip: billing type / authorization / dates / TPA / employer */
    boxY = y; ly = boxY + lineStep;
    var stripMid = L + contentW * 0.52;
    ly += kvPair('Billing Type :', p.billingType, 'Authorization No:', p.authNo, L + 2.5, ly, stripMid, Rr - 2.5, true) * lineStep;
    ly += kvPair('Admission Date :', p.doa, 'Discharge Date :', p.dod, L + 2.5, ly, stripMid, Rr - 2.5, true) * lineStep;
    ly += kv('TPA/Corporate(1) :', p.tpa, L + 2.5, ly, 38, contentW - 44, true) * lineStep;
    ly += kv('Employer Name:', p.employer, L + 2.5, ly, 38, contentW - 44, true) * lineStep;
    boxRect(L, boxY, contentW, (ly - boxY) + 2.2);
    y = ly + 2.2 + 4 * secGap;
    /* Service Summary */
    var sumHead = ['SL. No.', 'Service', 'Amount(\u20B9)'];
    var sumBody = deptOrder.map(function (dept, idx) { return [String(idx + 1), deptLabel(dept), moneyC(deptTotalC[dept])]; });
    doc.autoTable(Object.assign({}, gridStyles, {
      margin: tblMargin, startY: y, head: [sumHead], body: sumBody,
      columnStyles: { 0: { cellWidth: 14, halign: 'right' }, 1: { cellWidth: contentW - 46 }, 2: { cellWidth: 32, halign: 'right', fontStyle: 'bold' } }
    }));
    y = doc.lastAutoTable.finalY;
    /* ---------- PAGE 2: Financial Summary ---------- */
    doc.addPage(); y = DETAILTOP + 2;
    var finRows = [];
    function frow(label, centsVal, bold) { finRows.push([{ content: label, styles: bold ? { fontStyle: 'bold' } : {} }, centsVal == null ? '' : moneyC(centsVal)]); }
    function fblank() { finRows.push(['', '']); }
    frow('Service Amount', roundedGrossC, true);
    if (roundOffC !== 0) finRows.push(['Rounding Off', signedC(roundOffC)]);
    frow('Total Discount', discC2, true);
    fblank();
    frow('Service Amount After Discount (Bill of Supply)', afterC, true);
    finRows.push([{ content: 'Other Information :', styles: { fontStyle: 'bold' } }, '']);
    finRows.push(['Bill of Supply :    ' + (p.bill || ''), moneyC(afterC)]);
    frow('Tax Invoice :', taxInvC, false);
    frow('Total Payable Amount', afterC, true);
    frow('Authorization Amount(1)' + (p.tpa ? '    ' + p.tpa : ''), authAmtC, false);
    fblank();
    frow('Deposit', depositC, false);
    frow('To Pay', toPayC, false);
    frow('To be Refunded', refundedC, false);
    frow('Net Payable', netPayC, true);
    var wordsTxt0 = '';
    try { wordsTxt0 = input.wordsFn ? String(input.wordsFn(netPayC / 100) || '') : ''; } catch (e0) { wordsTxt0 = ''; }
    var unresCount0 = Object.keys(unresSet).length;
    var estNoteLines0 = 0;
    if (unresCount0) estNoteLines0 = doc.splitTextToSize('Ward Rate Unavailable \u2014 Review Required: ' + unresCount0 + ' item(s) are not priced at workbook rates (see flagged rows in the detail pages).', contentW).length;
    var estRowH = fTab * 0.42 + 2 * rowPad + 0.5;
    var estWordsExtra = wordsTxt0 ? Math.max(0, doc.splitTextToSize(wordsTxt0, Math.max(40, contentW - 48)).length - 1) * (fTab * 0.42 + 1.4) : 0;
    var estH = finRows.length * estRowH + 4.5 * secGap + 5.5 * secGap + 6 * secGap + estWordsExtra + (p.taxNote ? 6.5 * secGap : 0) + (estNoteLines0 ? estNoteLines0 * (fTab * 0.42 + 1.4) + 3 * secGap : 0) + 17 * secGap + 4 * secGap + (p.hospName ? 5.5 * secGap : 0) + 3;
    var finY = Math.max(y, BOTLIM - 2 - estH);
    doc.autoTable(Object.assign({}, gridStyles, {
      margin: tblMargin, startY: finY, body: finRows,
      columnStyles: { 0: { cellWidth: contentW * 0.68 }, 1: { cellWidth: contentW * 0.32, halign: 'right' } }
    }));
    y = doc.lastAutoTable.finalY + 4.5 * secGap;
    doc.setFont(fontName, 'bold'); doc.setFontSize(fTab); doc.setTextColor(0, 0, 0);
    doc.text('Payment Details:', L, y + 3); y += 5.5 * secGap;
    var wordsTxt = '';
    try { wordsTxt = input.wordsFn ? String(input.wordsFn(netPayC / 100) || '') : ''; } catch (e) { wordsTxt = ''; }
    doc.setFont(fontName, 'normal'); doc.setFontSize(fTab);
    if (wordsTxt) { doc.setFont(fontName, 'bold'); doc.setTextColor(190, 0, 0); }
    var wordsPrefixW = doc.getTextWidth('Amount in words :   ');
    doc.text('Amount in words :', L, y + 3);
    var wordsExtraLines = 0;
    if (wordsTxt) {
      var wLines = doc.splitTextToSize(wordsTxt, Math.max(40, contentW - wordsPrefixW));
      wLines.forEach(function (wl, wi2) { doc.text(wl, wi2 === 0 ? L + wordsPrefixW : L, y + 3 + wi2 * (fTab * 0.42 + 1.4)); });
      wordsExtraLines = Math.max(0, wLines.length - 1);
      doc.setTextColor(0, 0, 0);
    }
    y += 6 * secGap + wordsExtraLines * (fTab * 0.42 + 1.4);
    if (p.taxNote) {
      doc.setFont(fontName, 'bold'); doc.setFontSize(fTab);
      doc.text('No Tax is Payable on Reverse Charge Basis', L, y + 3);
      y += 6.5 * secGap;
    }
    var unresCount = Object.keys(unresSet).length;
    if (unresCount) {
      doc.setFont(fontName, 'bold'); doc.setFontSize(fTab); doc.setTextColor(190, 0, 0);
      var noteTxt = 'Ward Rate Unavailable \u2014 Review Required: ' + unresCount + ' item(s) are not priced at workbook rates (see flagged rows in the detail pages).';
      var noteLines = doc.splitTextToSize(noteTxt, contentW);
      noteLines.forEach(function (ln, li) { doc.text(ln, L, y + 3 + li * (fTab * 0.42 + 1.4)); });
      doc.setTextColor(0, 0, 0);
      y += noteLines.length * (fTab * 0.42 + 1.4) + 3 * secGap;
    }
    var sigH = 17 * secGap;
    boxRect(L, y, contentW, sigH);
    doc.setFont(fontName, 'bold'); doc.setFontSize(fSmall);
    doc.text('Signature Of Patient/Attendant', L + 3, y + sigH - 3.5);
    doc.text('Generated By', pageW / 2, y + sigH - 3.5, { align: 'center' });
    doc.text('Cashier/Manager', Rr - 3, y + sigH - 3.5, { align: 'right' });
    y += sigH + 4 * secGap;
    if (p.hospName) {
      doc.setFont(fontName, 'italic'); doc.setFontSize(fSmall);
      doc.text('GST rate reduction benefits passed on to the patients as applicable.' + (p.hospName ? ' ' + p.hospName : ''), pageW / 2, y + 3, { align: 'center' });
      y += 5.5 * secGap;
    }
    /* ---------- DETAIL PAGES ---------- */
    doc.addPage(); y = DETAILTOP;
    function ensureSpace(h) { if (y > BOTLIM - h) { doc.addPage(); y = DETAILTOP; } }
    function subtotalRow(label, centsVal, ncols) {
      var cells = [{ content: label, colSpan: ncols - 1, styles: { halign: 'right', fontStyle: 'bold' } },
        { content: moneyC(centsVal), styles: { halign: 'right', fontStyle: 'bold' } }];
      return cells;
    }
    function svcCols() {
      var cols = [
        { h: 'SL. No.', w: 10 },
        { h: 'Service Code', w: 24 },
        { h: 'Service Name (Order No.)', w: 33 }
      ];
      if (FMT.show.doctor) cols.push({ h: 'Dr Name', w: 20 });
      if (FMT.show.start) cols.push({ h: 'Start Date', w: 16 });
      if (FMT.show.end) cols.push({ h: 'End Date', w: 16 });
      cols.push({ h: 'Qty/Duration', w: 22 });
      cols.push({ h: 'Reference Tariff', w: 20 });
      cols.push({ h: 'Dis (%)', w: 10 });
      cols.push({ h: 'Amount(\u20B9)', w: 25 });
      return cols;
    }
    function normStyles(cols) {
      var tot = cols.reduce(function (n, c) { return n + c.w; }, 0);
      var styles = {};
      cols.forEach(function (c, ci) {
        var right = ci >= cols.length - 5 || /(Qty|Reference|Dis|Amount)/.test(c.h);
        styles[ci] = { cellWidth: c.w * contentW / tot, halign: right ? 'right' : 'left' };
      });
      styles[0] = { cellWidth: cols[0].w * contentW / tot, halign: 'right' };
      styles[cols.length - 1] = { cellWidth: cols[cols.length - 1].w * contentW / tot, halign: 'right', fontStyle: 'bold' };
      return styles;
    }
    function serviceTable(list, startY) {
      var cols = svcCols();
      var head = cols.map(function (c) { return c.h; });
      var styles = normStyles(cols);
      var body = [], prevSub = null, groupC = 0;
      function flushGroup() {
        if (prevSub !== null) body.push(subtotalRow('Dept Sub Total :', groupC, head.length));
        groupC = 0;
      }
      list.forEach(function (i, idx) {
        var sg = i.subDept || '';
        if (prevSub === null) prevSub = sg;
        if (sg !== prevSub) { flushGroup(); prevSub = sg; }
        if (sg && (body.length === 0 || body[body.length - 1].length !== 1)) body.push([{ content: String(sg), colSpan: head.length, styles: { halign: 'center', fontStyle: 'bold' } }]);
        groupC += claimCOf(i);
        var codeCell = String(i.pcode || i.codeStr || codesOf(i).join('+') || '');
        if (FMT.show.cghs && i.al) codeCell += '\n' + String(i.al);
        var row = [String(i.serial || (idx + 1)), codeCell, nameDisp(i)];
        if (FMT.show.doctor) row.push(i.doc ? (i.doc + (i.docSpl ? ' ( ' + i.docSpl + ' )' : '')) : '');
        if (FMT.show.start) row.push(i.d1 || '');
        if (FMT.show.end) row.push(i.d2 || '');
        row.push(qtyFmt(i.qty), money(dispRate(i)), i.discPct == null ? '0' : String(+i.discPct), amtDisp(i));
        body.push(row);
      });
      flushGroup();
      body.push(subtotalRow('Dept Total :', list.reduce(function (n, i) { return n + claimCOf(i); }, 0), head.length));
      doc.autoTable(Object.assign({}, plainStyles, {
        margin: tblMargin, startY: startY, head: [head], body: body, columnStyles: styles
      }));
      return doc.lastAutoTable.finalY;
    }
    function pharmacyTable(list, startY) {
      /* 2.8.1: source Date/Time (when imported) renders in Date/Time
         columns between Particulars and Qty - their relative position
         in the hospital bill. When no entry in the section carries a
         source date/time the columns are omitted entirely; values are
         never fabricated. Merged rows fall back to the first source
         record that carries the value (all sources stay in audit). */
      var srcOf = function (i, fld) {
        if (i[fld]) return i[fld];
        var srcs = i.sources || i.mergedSources || [];
        for (var q3 = 0; q3 < srcs.length; q3++) if (srcs[q3][fld]) return srcs[q3][fld];
        return '';
      };
      var hasDt = FMT.show.pmisDt !== false && list.some(function (i) { return srcOf(i, 'pharmDt') || srcOf(i, 'pharmTm'); });
      var head = ['SL. No.', 'Item Code', 'Particulars / Item Name'];
      var fixedW = [11, 22, 76];
      if (hasDt) { head.push('Date', 'Time'); fixedW.push(21, 17); fixedW[2] = 44; }
      head.push('Qty', 'Rate (\u20B9)', 'Dis (%)', 'Amount(\u20B9)');
      fixedW.push(13, 22, 13, 30);
      var wTot2 = fixedW.reduce(function (a, b) { return a + b; }, 0), wAvail2 = contentW;
      if (wTot2 !== wAvail2) fixedW = fixedW.map(function (wv) { return wv * wAvail2 / wTot2; });
      var styles = {}, lastCi = fixedW.length - 1;
      fixedW.forEach(function (wv, ci2) { styles[ci2] = { cellWidth: wv, halign: (ci2 >= lastCi - 3) ? 'right' : 'left' }; });
      styles[0] = { cellWidth: fixedW[0], halign: 'right' };
      styles[lastCi] = { cellWidth: fixedW[lastCi], halign: 'right', fontStyle: 'bold' };
      var body = [], prevSub = null, groupC = 0;
      function flushGroup() {
        if (prevSub !== null) body.push(subtotalRow('Dept Sub Total :', groupC, head.length));
        groupC = 0;
      }
      list.forEach(function (i, idx) {
        var sg = i.subDept || '';
        if (prevSub === null) prevSub = sg;
        if (sg !== prevSub) { flushGroup(); prevSub = sg; }
        if (sg && (body.length === 0 || body[body.length - 1].length !== 1)) body.push([{ content: String(sg), colSpan: head.length, styles: { halign: 'center', fontStyle: 'bold' } }]);
        groupC += claimCOf(i);
        var pcodes = (i.pcodes && i.pcodes.length) ? i.pcodes : (i.pcode ? [i.pcode] : []);
        var hsns = (i.hsns && i.hsns.length) ? i.hsns : (i.hsn ? [i.hsn] : []);
        var pmiss = (i.pmisList && i.pmisList.length) ? i.pmisList : (i.pmis ? [i.pmis] : []);
        var pmins = (i.pminList && i.pminList.length) ? i.pminList : (i.pmin ? [i.pmin] : []);
        var desc = nameDisp(i);
        if (FMT.show.hsn && hsns.length) desc += ' ( HSN:' + hsns.join(', ') + ' )';
        /* 2.8.1: PMIS prints with exactly one prefix (display-only);
           PMIN/other raw prefixes are preserved untouched. */
        if (FMT.show.pmis) {
          pmiss.forEach(function (pm) { var dv = pmisDispOf(pm); if (dv) desc += '\n(' + dv + ' )'; });
          pmins.forEach(function (pn) { var dv = pmisDispOf(pn); if (dv) desc += '\n(' + dv + ' )'; });
        }
        var row = [String(i.serial || (idx + 1)), pcodes.join(', '), desc];
        if (hasDt) row.push(String(srcOf(i, 'pharmDt') || ''), String(srcOf(i, 'pharmTm') || ''));
        row.push(qtyFmt(i.qty), money(dispRate(i)), i.discPct == null ? '0' : String(+i.discPct), amtDisp(i));
        body.push(row);
      });
      flushGroup();
      body.push(subtotalRow('Dept Total :', list.reduce(function (n, i) { return n + claimCOf(i); }, 0), head.length));
      doc.autoTable(Object.assign({}, plainStyles, {
        margin: tblMargin, startY: startY, head: [head], body: body, columnStyles: styles
      }));
      return doc.lastAutoTable.finalY;
    }
    function drguBlock(yy) {
      var by = yy + 3;
      function dline(label, centsVal, bold) {
        if (by > BOTLIM - 14) { doc.addPage(); by = DETAILTOP; }
        doc.setFont(fontName, bold ? 'bold' : 'normal'); doc.setFontSize((bold ? fDept - 0.9 : fTab + 0.6)); doc.setTextColor(0, 0, 0);
        doc.text(label, L, by + 3.4);
        if (centsVal != null) doc.text(moneyC(centsVal), Rr, by + 3.4, { align: 'right' });
        by += 5.6 * secGap;
      }
      doc.setFont(fontName, 'bold'); doc.setFontSize(fDept);
      doc.text('IP Pharmacy + IP Consumables (DRGU100)', L, by + 4);
      by += 6.6 * secGap;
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
    /* Payer Payable pill heading (once, at detail start) */
    if (deptOrder.length) {
      doc.setFont(fontName, 'bold'); doc.setFontSize(fDept);
      var pillW = doc.getTextWidth('Payer Payable') + 18;
      doc.setLineWidth(0.35); doc.setDrawColor(0, 0, 0);
      doc.roundedRect(pageW / 2 - pillW / 2, y, pillW, 7 * secGap, 3.2, 3.2);
      doc.text('Payer Payable', pageW / 2, y + 5 * secGap, { align: 'center' });
      y += 7 * secGap + 5 * secGap;
    }
    var pcDeptIdx = deptOrder.map(function (dpt) { return (isPhFn(byDept[dpt][0]) || isCnFn(byDept[dpt][0])) ? 1 : 0; });
    var lastPcIdx = -1; pcDeptIdx.forEach(function (v, ix) { if (v) lastPcIdx = ix; });
    var drguDone280 = false;
    deptOrder.forEach(function (dept, deptIdx) {
      var list = byDept[dept];
      /* 2.8.0: a format-hidden department is omitted from the printed
         detail pages only. Its rows, the Service Summary, all financial
         totals and the claim calculation are unchanged. */
      if (FMT.deptHide && FMT.deptHide[dept]) {
        if (deptIdx === lastPcIdx && rc && !drguDone280) { y = drguBlock(y) + 2 * secGap; drguDone280 = true; }
        return;
      }
      ensureSpace(34 * secGap);
      doc.setFont(fontName, 'bold'); doc.setFontSize(fDept); doc.setTextColor(0, 0, 0);
      doc.text(deptLabel(dept), L, y + 4.4);
      y += 6.4 * secGap;
      var isPC = isPhFn(list[0]) || isCnFn(list[0]);
      y = (isPC ? pharmacyTable(list, y) : serviceTable(list, y)) + 3.4 * secGap;
      if (deptIdx === lastPcIdx && rc && !drguDone280) { y = drguBlock(y) + 2 * secGap; drguDone280 = true; }
    });
    if (leftoverRows.length) {
      ensureSpace(30 * secGap);
      doc.setFont(fontName, 'bold'); doc.setFontSize(fDept);
      doc.text('ADDED CODES', L, y + 4.4);
      y += 6.4 * secGap;
      var lhead = ['SL. No.', 'Service Code', 'Service Name (Order No.)', 'Qty/Duration', 'Reference Tariff', 'Dis (%)', 'Amount(\u20B9)'];
      var lfixed = [11, 30, 46, 16, 20, 11, 24];
      var ltot = lfixed.reduce(function (a, b) { return a + b; }, 0);
      var lstyles = {};
      lfixed.forEach(function (wv, ci2) { lstyles[ci2] = { cellWidth: wv * contentW / ltot, halign: ci2 >= 3 ? 'right' : 'left' }; });
      lstyles[0] = { cellWidth: lfixed[0] * contentW / ltot, halign: 'right' };
      lstyles[6] = { cellWidth: lfixed[6] * contentW / ltot, halign: 'right', fontStyle: 'bold' };
      doc.autoTable(Object.assign({}, plainStyles, {
        margin: tblMargin, startY: y, head: [lhead],
        body: leftoverRows.map(function (r, rIdx) {
          var xd = R[r.code];
          return [String(rIdx + 1), String(r.code || ''), String(r.descOverride || (xd ? xd[0] : '') || ''), qtyFmt(r.qty), money(rowRate(r)), '', moneyC(rowAmtC(r))];
        }),
        columnStyles: lstyles
      }));
      y = doc.lastAutoTable.finalY + 3.4 * secGap;
    }
    ensureSpace(16);
    doc.setFont(fontName, 'bold'); doc.setFontSize(fDept); doc.setTextColor(0, 0, 0);
    doc.text('Grand Total :  ' + moneyC(finalClaimC), Rr, y + 4, { align: 'right' });
    y += 8 * secGap;
    /* ---------- Bed Details + Payer Payable Total ---------- */
    if (FMT.show.bed && d.bed && d.bed.length) {
      ensureSpace(36 * secGap);
      doc.setFont(fontName, 'bold'); doc.setFontSize(fDept);
      doc.text('Bed Details', L, y + 4.4);
      y += 6.8 * secGap;
      var bedHead = ['Sl.No', 'From Date', 'To Date', 'Duration', 'Bed No', 'Bed Category'];
      var bedW = [12, 42, 42, 20, 28, 52];
      var bedTot = bedW.reduce(function (a, b) { return a + b; }, 0);
      var bedStyles = {};
      bedW.forEach(function (wv, ci2) { bedStyles[ci2] = { cellWidth: wv * contentW / bedTot }; });
      doc.autoTable(Object.assign({}, gridStyles, {
        margin: tblMargin, startY: y, head: [bedHead],
        body: d.bed.map(function (b) { return [String(b.sl != null ? b.sl : ''), String(b.from || ''), String(b.to || ''), String(b.dur != null ? b.dur : ''), String(b.bed || ''), String(b.cat || '')]; }),
        columnStyles: bedStyles
      }));
      y = doc.lastAutoTable.finalY + 6 * secGap;
      doc.setFont(fontName, 'bold'); doc.setFontSize(fDept);
      doc.text('Payer Payable Total :', Rr - 38, y + 4, { align: 'right' });
      doc.text(moneyC(((input.revN || 1) > 1 || payerTotalC == null) ? finalClaimC : payerTotalC), Rr, y + 4, { align: 'right' });
      y += 8 * secGap;
    }
    /* ---------- Profile Breakup annexure ---------- */
    var combinedItems = displayItems.filter(function (i) { return codesOf(i).length > 1; });
    if (combinedItems.length) {
      doc.addPage(); y = DETAILTOP;
      doc.setFont(fontName, 'bold'); doc.setFontSize(fDept);
      doc.text('Profile Breakup', pageW / 2, y + 4.4, { align: 'center' });
      y += 7 * secGap;
      var bBody = [];
      combinedItems.forEach(function (i, pkgIdx) {
        var cs = codesOf(i);
        var pkgName = (R[cs[0]] && R[cs[0]][0]) ? String(R[cs[0]][0]).toUpperCase() : String(i.editedName || i.name || '').toUpperCase();
        bBody.push([String(pkgIdx + 1), { content: pkgName + ' (PACKAGE)', styles: { fontStyle: 'bold' } }, '']);
        cs.forEach(function (cd, cIdx) {
          var cname = (R[cd] && R[cd][0]) ? String(R[cd][0]) : cd;
          bBody.push([String(cIdx + 1), cname, String(i.subDept || i.dept || '')]);
        });
      });
      doc.autoTable(Object.assign({}, tableStyles, {
        margin: tblMargin, startY: y,
        head: [['S.No.', 'Service Type', 'Department']],
        body: bBody,
        columnStyles: {
          0: { cellWidth: 14, halign: 'right' },
          1: { cellWidth: contentW - 58 },
          2: { cellWidth: 44 }
        }
      }));
      y = doc.lastAutoTable.finalY;
    }
    /* ---------- single decoration pass: border + running header + footer ---------- */
    var pages = doc.getNumberOfPages();
    doc.setTextColor(0, 0, 0);
    for (var pi = 1; pi <= pages; pi++) {
      doc.setPage(pi);
      if (FMT.border) { doc.setDrawColor(0, 0, 0); doc.setLineWidth(+FMT.borderW || 0.22); doc.rect(bIn, bIn, pageW - 2 * bIn, pageH - 2 * bIn); }
      if (pi >= 2) {
        doc.setFont(fontName, 'normal'); doc.setFontSize(fSmall);
        doc.text('Name : ' + (p.name || ''), L, hdrY);
        var rightH = [];
        if (p.ip) rightH.push('IP No : ' + p.ip);
        if (p.bill) rightH.push('Bill No : ' + p.bill);
        if (rightH.length) doc.text(rightH.join('    '), Rr, hdrY, { align: 'right' });
        hline(hdrY + 2.2, 0.18);
      }
      doc.setFont(fontName, 'normal'); doc.setFontSize(Math.max(6.6, fSmall - 0.6));
      doc.text('Page ' + pi + ' of ' + pages, Rr, pageH - bIn - 3.5, { align: 'right' });
    }
    doc.setTextColor(0, 0, 0);
    return doc;
  }

  return { createPdf: createPdf, createHospitalPdf: createHospitalPdf, layoutFor: layoutFor, HOSP_FMT_DEFAULTS: HOSP_FMT_DEFAULTS, resolveHospFmt: resolveHospFmt, _railwayPharmCents: railwayPharmCents, _railwayCombinedCents: railwayCombinedCents, _railwayDiscDesc: railwayDiscDesc, suggestFilename: suggestFilename, savePdf: savePdf, loadFonts: loadFonts, _hospFinSummary: hospFinSummary, _pmisDispOf: pmisDispOf, _money: money, _groupedMerge: groupedMerge, _cents: cents };
});
