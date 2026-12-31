"""2.7.0 golden-master hospital template — static invariant tests."""
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
BILLPDF = (ROOT / "billpdf.js").read_text(encoding="utf-8")


class Hospital261StaticTests(unittest.TestCase):
    def test_version_261_everywhere(self):
        self.assertIn("const APP_VERSION='2.7.0'", HTML)
        self.assertIn('VERSION = "2.7.0"', (ROOT / "app.py").read_text(encoding="utf-8"))
        self.assertIn('default="2.7.0"', (ROOT / "tools/make_release.py").read_text(encoding="utf-8"))
        wf = (ROOT / ".github/workflows/build-windows.yml").read_text(encoding="utf-8")
        self.assertIn("GovClaim-Studio-2.7.0-windows.zip", wf)
        self.assertIn("APP_VERSION='2\\.7\\.0'", wf)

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


HOSPSEG = BILLPDF[BILLPDF.index("createHospitalPdf"):]


class TestV270GoldenMasterTemplate(unittest.TestCase):
    def test_title_is_bill_of_supply(self):
        self.assertIn("In Patient Bill - Bill of Supply", HOSPSEG)
        self.assertNotIn("'Final - Bill'", HOSPSEG)
        self.assertNotIn("Hospital Original Format", HOSPSEG)

    def test_patient_payable_never_printed(self):
        self.assertIn("!i.pp", BILLPDF)

    def test_golden_master_page_structure_markers(self):
        for needle in ("Service Summary", "Amount in words", "Profile Breakup",
                       "DRGU100", "Dept Sub Total", "Reference Tariff",
                       "Service Amount After Discount (Bill of Supply)", "Edited Working Copy",
                       "Payment Details"):
            self.assertIn(needle, HOSPSEG, needle)

    def test_hosp_pdf_uses_summary_amounts(self):
        self.assertIn("hospClaims", BILLPDF)
        self.assertIn("input.hospClaims", BILLPDF)
        self.assertIn("hospClaims", HTML)
        self.assertIn("perItem", HOSPSEG)

    def test_header_capture_fields(self):
        for needle in ("gstin", "uhid", "doctor:", "speciality", "ward:", "bed:",
                       "billingType", "tpa", "employer", "refNo", "authNo", "pan",
                       "billTo", "guardian", "address", "billDateTime"):
            self.assertIn(needle, HTML, needle)

    def test_per_item_doctor_dates_captured(self):
        for needle in ("docSpl", "d1", "d2"):
            self.assertIn(needle, HTML, needle)

    def test_merge_prompt_wording(self):
        self.assertIn("Duplicate entries found. Would you like to merge them?", HTML)


if __name__ == "__main__":
    unittest.main()
