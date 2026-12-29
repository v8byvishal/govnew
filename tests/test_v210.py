# -*- coding: utf-8 -*-
"""v2.1.0 Pharmacy original-sequence merging + sequential serials.

Mandate: merged pharmacy entries stay at their FIRST original occurrence
(position in the hospital bill), the final list is NEVER alphabetically
sorted, and displayed serial numbers are fresh sequential 1..N matching
display order (continuing across pages); original source serials are
retained internally (serials[]/sources[]) for audit. One authoritative
merged list drives screen, saved bill and PDF.

Node-backed order checks live in tests/pharm200_test.js
('2.1 merged list preserves original source order', KARE at index 0).
The actual-bill financial verification (39 -> 30, Rs 22,256.46) runs
through tools/pharmacy_reconcile.py once 45953.pdf is present in the
workspace; docs/V210_RECONCILIATION_FIXTURE.csv covers the fixture.
"""
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
PDFJS = (ROOT / "billpdf.js").read_text(encoding="utf-8")
NODE = shutil.which("node")


def run_node(args, timeout=300):
    return subprocess.run([NODE] + args, cwd=str(ROOT), capture_output=True,
                          text=True, timeout=timeout)


class Pharm210StaticTests(unittest.TestCase):
    def test_no_alphabetical_sort_anywhere_in_merge_paths(self):
        # index.html mergePharmList segment
        seg = HTML[HTML.index("function mergePharmList("):HTML.index("function annexTbl(")]
        self.assertNotIn("localeCompare", seg)
        self.assertNotIn(".sort(", seg)
        # billpdf.js groupedMerge segment
        seg2 = PDFJS[PDFJS.index("function groupedMerge("):PDFJS.index("layoutFor")]
        self.assertNotIn("localeCompare", seg2)
        self.assertNotIn(".sort(", seg2)

    def test_sequential_display_serials(self):
        # screen: ri+1 in the hospital SL cell
        self.assertIn("rows.map((i,ri)=>{", HTML)
        self.assertIn('<td class="n">${ri+1}', HTML)
        # PDF: idx+1 in pharmAnnexTable
        self.assertIn("map(function (i, idx)", PDFJS)
        self.assertIn("String(idx + 1)", PDFJS)
        # original source serials are NOT used as display serials
        self.assertNotIn("i.serials[0]:(i.serial", HTML)
        self.assertNotIn("i.serials[0] : (i.serial", PDFJS)

    def test_version_210_everywhere(self):
        self.assertIn('VERSION = "2.3.0"', (ROOT / "app.py").read_text(encoding="utf-8"))
        self.assertIn("const APP_VERSION='2.3.0'", HTML)
        self.assertIn('default="2.3.0"', (ROOT / "tools/make_release.py").read_text(encoding="utf-8"))
        wf = (ROOT / ".github/workflows/build-windows.yml").read_text(encoding="utf-8")
        self.assertIn("GovClaim-Studio-2.3.0-windows.zip", wf)
        self.assertNotIn("GovClaim-Studio-2.1.0-windows.zip", wf)


@unittest.skipUnless(NODE, "node not available")
class Pharm210SamplePdfTests(unittest.TestCase):
    """Sample PDF (real app merge + PDF path): source order + serials."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix="govclaim-pharm210-"))
        cls.items_json = cls.tmp / "items.json"
        r = run_node(["tests/pharm200_test.js", str(cls.items_json)])
        assert r.returncode == 0, r.stdout[-2000:]
        cls.out_pdf = cls.tmp / "sample.pdf"
        r2 = run_node(["tests/pharm200_pdf.js", str(cls.items_json), str(cls.out_pdf)])
        assert r2.returncode == 0, (r2.stdout + r2.stderr)[-2000:]

    def test_order_and_sequential_serials_in_pdf(self):
        from pypdf import PdfReader
        text = "\n".join((p.extract_text() or "") for p in PdfReader(str(self.out_pdf)).pages)
        flat = " ".join(text.split())
        # KARE (first hospital occurrence) leads the pharmacy section
        self.assertLess(flat.index("KARE JET"), flat.index("MEDICINE A TAB 10MG 5"))
        self.assertLess(flat.index("MEDICINE A TAB 10MG 5"), flat.index("MEDICINE A TAB 10MG 3"))
        self.assertLess(flat.index("PRIVAMED"), flat.index("CETIRIZINE"))
        # fresh sequential serials 1..6 as printed first column
        for frag in ("1 100438 KARE JET", "2 200111 MEDICINE A", "3 200111 MEDICINE A",
                     "4 300222 PRIVAMED", "5 300222 PRIVAMED", "6 400001 CETIRIZINE"):
            self.assertIn(frag, flat)
        # old source serials are NOT displayed (CETIRIZINE source serial was 8)
        self.assertNotIn("8 400001", flat)
        # subtotal unchanged
        self.assertIn("1,552.45", flat)


if __name__ == "__main__":
    unittest.main()
