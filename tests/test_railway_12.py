"""Railway 1.2.0 regression tests: pharmacy discount data flow, Smart
Search editable suggestions + approved mappings, UI invariants.

The generated-PDF side (DRGU100 net, CGHS untouched, reopen-safe) lives
in test_pdf_output.py; code extraction + CC002/CC003 recognition are
exercised in tests/pdf_test.js (node harness over index.html).
"""
import tempfile
import unittest
from pathlib import Path

from govclaim_store import Store
from govclaim_rag import Rag

ROOT = Path(__file__).resolve().parent.parent


def make_store():
    return Store(tempfile.mkdtemp(), data_dir=tempfile.mkdtemp())


class SmartSearchTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.store = make_store()
        cls.rag = Rag(cls.store, str(ROOT))

    def test_description_search_finds_code_with_all_ward_rates(self):
        hits = self.rag.search("Plasma Exchange / Plasmapheresis")["hits"]
        nu = [h for h in hits if h.get("code") == "NU117"]
        self.assertTrue(nu, "NU117 not found by description search")
        h = nu[0]
        self.assertEqual(h["kind"], "catalogue")
        self.assertEqual(h["status"], "Official Workbook Match")
        self.assertEqual(h["rates"], [17100.0, 18000.0, 18900.0])
        self.assertTrue(h["confidence"])

    def test_remembered_mapping_roundtrip(self):
        self.store.remember_mapping(
            "Plasma Exchange", "NU117",
            {"description": "Plasma Exchange / Plasmapheresis",
             "manualRate": 16500, "source": "Smart Search add-to-bill"})
        hits = self.rag.search("Plasma Exchange")["hits"]
        maps = [h for h in hits if h["kind"] == "mapping" and h["code"] == "NU117"]
        self.assertTrue(maps, "approved mapping not retrieved")
        h = maps[0]
        self.assertEqual(h["status"], "Approved Name Mapping")
        self.assertEqual(h["description"], "Plasma Exchange / Plasmapheresis")
        self.assertEqual(h["manualRate"], 16500.0)
        # official rates stay official -- the manual rate never replaces them
        self.assertEqual(h["rates"], [17100.0, 18000.0, 18900.0])
        self.assertEqual(h["approvedBy"], "Vishal Chauhan Admin")

    def test_mapping_for_unknown_code_never_invents_rate(self):
        self.store.remember_mapping(
            "Mystery Device X", "ZZ999",
            {"description": "Mystery Device X", "manualRate": 500,
             "source": "Smart Search add-to-bill"})
        hits = self.rag.search("Mystery Device X")["hits"]
        maps = [h for h in hits if h["kind"] == "mapping" and h["code"] == "ZZ999"]
        self.assertTrue(maps)
        h = maps[0]
        self.assertEqual(h["rates"], [None, None, None])  # no invented official rate
        self.assertEqual(h["manualRate"], 500.0)           # override kept separate
        self.assertTrue(h["unlisted"])

    def test_mapping_persists_original_evidence(self):
        self.store.remember_mapping(
            "Oxygen Concentrator Rental", "CC002",
            {"description": "Compressed Air / Piped Oxygen per hour",
             "source": "Smart Search add-to-bill"})
        maps = self.store.list_mappings()
        m = [x for x in maps if x["code"] == "CC002"][0]
        self.assertEqual(m["description"], "Compressed Air / Piped Oxygen per hour")
        self.assertEqual(m["approved_by"], "Vishal Chauhan Admin")
        self.assertTrue(m["at"])


class SaveReopenDataTests(unittest.TestCase):
    def test_saved_railway_data_roundtrips_without_discount_fields(self):
        """The discount is derived from source items at render time; no
        discounted amount is stored, so reopening can never re-apply it."""
        store = make_store()
        data = {
            "p": {"bill": "RW-9", "name": "Test", "ip": "BPLIP9"},
            "rows": [{"code": "CN001", "qty": 1, "f": 1}],
            "items": [
                {"dept": "IP Pharmacy", "name": "MED A", "rate": 5000,
                 "qty": 1, "amt": 5000, "code": ""},
                {"dept": "Ward Consumables", "name": "CONS A", "rate": 2500,
                 "qty": 1, "amt": 2500, "code": ""},
            ],
            "ex": [], "off": {}, "auto": True, "manualMerges": {},
        }
        rev = store.save_claim({"scheme": "Railway", "bill": "RW-9",
                                "name": "Test", "ip": "BPLIP9", "ward": 0,
                                "total": 0, "data": data})
        self.assertEqual(rev, 1)
        claims = store.list_claims("RW-9")
        self.assertEqual(len(claims), 1)
        got = store.get_claim(claims[0]["id"])
        self.assertEqual(got["scheme"], "Railway")
        items = got["data"]["items"]
        self.assertEqual(sum(i["amt"] for i in items if i["dept"] == "IP Pharmacy"), 5000)
        blob = str(got["data"]).lower()
        self.assertNotIn("discount", blob)
        self.assertNotIn("netc", blob)


class RailwayUiInvariantTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = (ROOT / "index.html").read_text(encoding="utf-8")
        cls.pdf = (ROOT / "billpdf.js").read_text(encoding="utf-8")

    def test_category_badges_and_filter(self):
        self.assertIn('badge cons', self.html)
        self.assertIn('>Consumable<', self.html)
        self.assertIn('data-pharmfilter', self.html)
        self.assertIn('pharmListHtml', self.html)

    def test_railway_discount_ui(self):
        # 1.2.2: separate editable Pharmacy/Consumables discount controls,
        # saved with the bill; 1.9.0: main bill shows only the % line,
        # detailed PHARMACY FINANCIAL SUMMARY prints under the breakup.
        self.assertIn('pharmMoney', self.html)
        self.assertIn('Pharmacy Discount (%)', self.html)
        self.assertIn('Consumables Discount (%)', self.html)
        self.assertIn('data-pharmdisc', self.html)
        self.assertIn('data-consdisc', self.html)
        self.assertIn('pharmDisc:10,consDisc:10', self.html)
        self.assertNotIn('Internal review (not printed', self.html)
        self.assertIn('Railway Discount Settings', self.html)
        self.assertIn('PHARMACY FINANCIAL SUMMARY', self.html)
        self.assertIn('Final Combined DRGU100 Net Total', self.html)
        self.assertIn('Including Consumables', self.html + self.pdf)
        self.assertIn('railwayCombinedCents', self.pdf)
        self.assertIn('Pharmacy Discount ', self.pdf)
        self.assertIn('Consumables Discount ', self.pdf)
        self.assertIn('PHARMACY FINANCIAL SUMMARY', self.pdf)
        self.assertNotIn('Combined Pharmacy & Consumables', self.pdf)

    def test_cghs_portal_paste_ui(self):
        # 1.3.0 CGHS-only portal paste: header-aware parser, preview with
        # counts, explicit confirm; PDF shows Adj% and portal totals.
        for needle in ('parsePortalPaste', 'PORTALPARSE_START', 'Load into Bill',
                       'sortCghsPortalRows', 'portalEditApply', 'data-pundo',
                       "portalMode=s=='CGHS'"):
            self.assertIn(needle, self.html)
        self.assertNotIn('portalPreviewHtml', self.html)
        self.assertNotIn('id="portalAdd"', self.html)
        self.assertNotIn('Parse &amp; Preview', self.html)
        self.assertIn("portalMode ? { content: 'ADJ%'", self.pdf)
        self.assertIn("portalTotalOf(r.portal)", self.pdf)
        self.assertIn('source_serial_number', self.html)
        self.assertIn('Catalogue Match Unverified', self.html)
        self.assertIn('overflow-y:auto', self.html)
        self.assertNotIn('codes loaded', self.html)

    def test_code_extraction_service(self):
        self.assertIn('/*CODEEXTRACT_START*/', self.html)
        self.assertIn('function extractPackageCodes', self.html)
        self.assertIn('function ccConcept', self.html)
        self.assertIn('CC003', self.html)

    def test_smart_search_editable_suggestions(self):
        for needle in ('rg-code-', 'rg-desc-', 'rg-rate-', 'rg-qty-',
                       'data-ragadd2', 'Remember Approved Mapping for This Name',
                       'Add to Bill', 'descOverride', 'srcNote',
                       'Owner Manual Rate Override', 'Approved Name Mapping',
                       'Official Workbook Match'):
            self.assertIn(needle, self.html)

    def test_no_hinglish_leftovers(self):
        for token in ('padhe gaye', 'Bill me jodein', 'Khaali search', 'nahi bana'):
            self.assertNotIn(token, self.html)
            self.assertNotIn(token, (ROOT / "govclaim_rag.py").read_text(encoding="utf-8"))

    def test_cghs_protection_in_code(self):
        # discount helpers must be gated on the Railway scheme in both engines;
        # CNSU100 suppression must be Railway-only (combined entry)
        self.assertIn("scheme === 'Railway' && (pharmGrossC || consGrossC)", self.pdf)
        self.assertIn("cfg[0] === 'CNSU100') return", self.pdf)
        self.assertIn("s=='Railway'&&c=='CNSU100')continue", self.html.replace(" ", ""))


if __name__ == "__main__":
    unittest.main()
