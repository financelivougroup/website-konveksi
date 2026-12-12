"""Synthetic OOXML fixtures only; no private workbook values."""
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
import zipfile

SPEC = importlib.util.spec_from_file_location(
    "excel_stage", Path(__file__).resolve().parents[1] / "scripts/stage-excel-offline.py")
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class StagingTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.source = self.root / "synthetic.xlsx"
        ns = MODULE.NS['s']
        with zipfile.ZipFile(self.source, 'w') as z:
            z.writestr('xl/workbook.xml', f'<workbook xmlns="{ns}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr date1904="1"/><sheets><sheet name=" Exact Ω " sheetId="1" r:id="x"/></sheets></workbook>')
            z.writestr('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="x" Target="/xl/worksheets/sheet1.xml"/></Relationships>')
            z.writestr('xl/sharedStrings.xml', f'<sst xmlns="{ns}"><si><r><t>Head</t></r><r><t>er</t></r><rPh><t>not text</t></rPh></si></sst>')
            z.writestr('xl/worksheets/sheet1.xml', f'''<worksheet xmlns="{ns}"><dimension ref="A1:Z999"/><sheetData>
<row r="1"><c r="A1" t="s"><v>0</v></c></row>
<row r="3"><c r="A3" s="2"><v>0045222.000</v></c><c r="C3" t="str"><f>HYPERLINK("https://invalid.test","x")</f><v>x</v></c><c r="D3" t="inlineStr"><is><t xml:space="preserve"> keep </t></is></c><c r="E3" t="b"><v>1</v></c><c r="F3" t="e"><v>#N/A</v></c></row>
<row r="7"><c r="B7"><f t="shared" si="0"/><v/></c><c r="G7" s="1"/></row>
<row r="9"><c r="A9" s="1"/></row></sheetData></worksheet>''')
        self.manifest = self.root / 'manifest.json'
        self.plan = {'original_path': str(self.source), 'source_sha256': hashlib.sha256(self.source.read_bytes()).hexdigest(), 'sheet_count': 1, 'body_row_count': 2,
                     'sheets': [{'sheet': ' Exact Ω ', 'header_row': 1, 'populated_source_rows': [3, 7], 'body_row_count': 2, 'classification': 'reference_only', 'grain': 'mixed_snapshot', 'conditions': ['ambiguous_identity']}]}
        self.save_plan()
        self.output = self.root / 'output'

    def save_plan(self):
        self.manifest.write_text(json.dumps(self.plan))

    def test_preservation_readback_and_private_permissions(self):
        result = MODULE.stage(self.manifest, self.output)
        rows = [json.loads(line) for line in (self.output / 'rows.jsonl').read_text().splitlines()]
        self.assertEqual(result['body_row_count'], 2)
        self.assertEqual(result['header_row_count'], 1)
        self.assertTrue(result['unique_provenance'])
        self.assertEqual(rows[0]['cells'][0]['value'], 'Header')
        cells = rows[1]['cells']
        self.assertEqual(cells[0]['raw_value'], '0045222.000')
        self.assertEqual(cells[1]['formula']['text'], 'HYPERLINK("https://invalid.test","x")')
        self.assertEqual(cells[1]['cached_value'], 'x')
        self.assertEqual(cells[2]['value'], ' keep ')
        self.assertEqual(cells[3]['value'], '1')
        self.assertEqual(cells[4]['value'], '#N/A')
        self.assertEqual(rows[2]['cells'][0]['formula']['attributes'], {'t': 'shared', 'si': '0'})
        self.assertIsNone(rows[2]['cells'][0]['cached_value'])
        self.assertEqual(rows[1]['unresolved_flags'], ['ambiguous_identity'])
        self.assertTrue(all(not r['runnable_transaction'] for r in rows))
        self.assertTrue(json.loads((self.output / 'workbook.json').read_text())['date1904'])
        self.assertEqual(self.output.stat().st_mode & 0o777, 0o700)
        self.assertTrue(all(p.stat().st_mode & 0o777 == 0o600 for p in self.output.iterdir()))
        self.assertEqual(hashlib.sha256(self.source.read_bytes()).hexdigest(), self.plan['source_sha256'])

    def test_hash_guard_no_output(self):
        self.source.write_bytes(self.source.read_bytes() + b'changed')
        with self.assertRaisesRegex(ValueError, 'SHA-256 mismatch'):
            MODULE.stage(self.manifest, self.output)
        self.assertFalse(self.output.exists())

    def test_manifest_rows_must_match(self):
        self.plan['sheets'][0]['populated_source_rows'] = [3, 9]
        self.save_plan()
        with self.assertRaisesRegex(ValueError, 'body row mismatch'):
            MODULE.stage(self.manifest, self.output)
        self.assertFalse(self.output.exists())

    def test_duplicate_sheet_and_unknown_classification_rejected(self):
        self.plan['sheets'].append(self.plan['sheets'][0])
        self.save_plan()
        with self.assertRaisesRegex(ValueError, 'sheet coverage'):
            MODULE.stage(self.manifest, self.output)
        self.plan['sheets'].pop()
        self.plan['sheets'][0]['classification'] = 'import_ready'
        self.save_plan()
        with self.assertRaisesRegex(ValueError, 'unknown classification'):
            MODULE.stage(self.manifest, self.output)

    def test_no_repository_output_or_overwrite(self):
        with self.assertRaisesRegex(ValueError, 'outside repository'):
            MODULE.stage(self.manifest, MODULE.REPO / 'private-rows')
        MODULE.stage(self.manifest, self.output)
        with self.assertRaisesRegex(ValueError, 'already exists'):
            MODULE.stage(self.manifest, self.output)

    def test_repeatable_byte_identical_artifacts(self):
        MODULE.stage(self.manifest, self.output)
        other = self.root / 'again'
        MODULE.stage(self.manifest, other)
        self.assertEqual({p.name: p.read_bytes() for p in self.output.iterdir()},
                         {p.name: p.read_bytes() for p in other.iterdir()})


if __name__ == '__main__':
    unittest.main()
