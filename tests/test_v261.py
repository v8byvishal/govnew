"""2.6.1 hospital data-integrity — static invariant tests."""
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
BILLPDF = (ROOT / "billpdf.js").read_text(encoding="utf-8")


class Hospital261StaticTests(unittest.TestCase):
    def test_version_261_everywhere(self):
        self.assertIn("const APP_VERSION='2.6.1'", HTML)
        self.assertIn('VERSION = "2.6.1"', (ROOT / "app.py").read_text(encoding="utf-8"))
        self.assertIn('default="2.6.1"', (ROOT / "tools/make_release.py").read_text(encoding="utf-8"))
        wf = (ROOT / ".github/workflows/build-windows.yml").read_text(encoding="utf-8")
        self.assertIn("GovClaim-Studio-2.6.1-windows.zip", wf)
        self.assertIn("APP_VERSION='2\\.6\\.1'", wf)

    def test_extracted_quantity_never_overwritten(self):
        # the unsafe 2.6.0 derivation is gone; validation + flagged derivation only
        self.assertNotIn("if(i.rate)i.qty=+(i.amt/i.rate).toFixed(2)", HTML)
        self.assertIn("i.srcQty=+i.qty||0", HTML)
        self.assertIn("i.qtyDerived=1", HTML)
        self.assertIn("Source amount differs from rate x qty", HTML)

    def test_missing_ward_rate_never_silent_zero(self):
        self.assertIn("Ward Rate Unavailable — Review Required", HTML)
        self.assertIn("hospunresbanner", HTML)
        self.assertIn('id="hosp-manrate"', HTML)
        self.assertIn("Use Hospital Bill Amount", HTML)
        self.assertIn("unresolved.push", HTML)
        self.assertIn("hospMissingCodes", HTML)

    def test_per_entry_factors_by_uid(self):
        self.assertIn("srcUids", HTML)
        self.assertIn("fOfIt", HTML)
        self.assertIn("i.hospF!=null?+i.hospF:fOf(code)", HTML)
        self.assertIn("fByUid", HTML)

    def test_portal_pipe_rows(self):
        self.assertIn("raw.includes('|')", HTML)
        self.assertIn("cells.every(c=>/^:?-{2,}:?$/.test(c))", HTML)

    def test_pdf_uses_application_claims(self):
        self.assertIn("hospClaims", HTML)
        self.assertIn("input.hospClaims", BILLPDF)
        self.assertIn("Ward Rate Unavailable", BILLPDF)

    def test_source_fidelity_surfaces(self):
        # sub-department headings + original serials preserved and shown
        self.assertIn("curSub", HTML)
        self.assertIn("hospsubrow", HTML)
        self.assertIn("'SL '+i.serial", HTML)


if __name__ == "__main__":
    unittest.main()
