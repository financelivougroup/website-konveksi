#!/usr/bin/env python3
"""Read-only OOXML staging, never application payloads. Python stdlib only.

Usage: python scripts/stage-excel-offline.py --manifest PATH --output-dir PRIVATE_PATH
Source defaults to manifest.original_path. Output directory must not exist and must
be outside this repository. No formula evaluation, reference resolution, coercion,
network, environment credentials, database access, or workbook save is performed.
"""

import argparse
from collections import Counter
import hashlib
import io
import json
import os
from pathlib import Path
import posixpath
import re
import tempfile
import xml.etree.ElementTree as ET
import zipfile

NS = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
REPO = Path(__file__).resolve().parents[1]


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def text_runs(element):
    # Do not accidentally include phonetic annotations in a rich string.
    if element is None:
        return None
    return "".join(t.text or "" for t in element.findall("s:t", NS) +
                   element.findall("s:r/s:t", NS))


def xml_text(element):
    return ET.tostring(element, encoding="unicode") if element is not None else None


def parse_workbook(data):
    """Keep numeric lexemes (including dates), formulas/caches and source XML."""
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        book = ET.fromstring(archive.read("xl/workbook.xml"))
        rels = {r.attrib["Id"]: r.attrib for r in ET.fromstring(
            archive.read("xl/_rels/workbook.xml.rels"))}
        shared = []
        if "xl/sharedStrings.xml" in archive.namelist():
            shared = ET.fromstring(archive.read("xl/sharedStrings.xml")).findall("s:si", NS)
        styles = archive.read("xl/styles.xml").decode("utf-8") if "xl/styles.xml" in archive.namelist() else None
        sheets = []
        for sheet in book.findall("s:sheets/s:sheet", NS):
            rel = rels[sheet.attrib[REL]]
            if rel.get("TargetMode") == "External":
                raise ValueError("external worksheet relationship is not supported")
            target = rel["Target"]
            part = posixpath.normpath(target.lstrip("/") if target.startswith("/") else posixpath.join("xl", target))
            if not part.startswith("xl/") or ".." in part.split("/"):
                raise ValueError("invalid worksheet part")
            root = ET.fromstring(archive.read(part))
            rows = {}
            populated = []
            for row in root.findall("s:sheetData/s:row", NS):
                number = int(row.attrib["r"])
                if number in rows:
                    raise ValueError("duplicate source row")
                cells = []
                occupied = False
                addresses = set()
                for cell in row.findall("s:c", NS):
                    address = cell.attrib["r"]
                    if not re.fullmatch(r"[A-Z]+[1-9][0-9]*", address) or int(re.search(r"[0-9]+", address)[0]) != number or address in addresses:
                        raise ValueError("invalid or duplicate source cell")
                    addresses.add(address)
                    value = cell.find("s:v", NS)
                    formula = cell.find("s:f", NS)
                    inline = cell.find("s:is", NS)
                    kind = cell.get("t", "n")
                    raw = value.text if value is not None else None
                    decoded = raw
                    shared_xml = None
                    if kind == "s" and raw is not None:
                        index = int(raw)
                        if index < 0 or index >= len(shared):
                            raise ValueError("invalid shared string index")
                        decoded = text_runs(shared[index])
                        shared_xml = xml_text(shared[index])
                    elif kind == "inlineStr":
                        decoded = text_runs(inline)
                    occupied |= decoded is not None or formula is not None
                    cells.append({"address": address, "type": kind,
                                  "attributes": dict(cell.attrib), "raw_value": raw,
                                  "value": decoded, "value_present": value is not None,
                                  "formula": None if formula is None else {
                                      "text": formula.text or "", "attributes": dict(formula.attrib)},
                                  "cached_value": decoded if formula is not None else None,
                                  "cached_value_present": formula is not None and value is not None,
                                  "shared_string_xml": shared_xml, "source_cell_xml": xml_text(cell)})
                rows[number] = {"source_row": number, "row_attributes": dict(row.attrib), "cells": cells}
                if occupied:
                    populated.append(number)
            sheets.append({"name": sheet.attrib["name"], "attributes": dict(sheet.attrib),
                           "part": part, "rows": rows, "populated": sorted(populated),
                           "dimension": xml_text(root.find("s:dimension", NS)),
                           "merged_ranges": [x.attrib["ref"] for x in root.findall("s:mergeCells/s:mergeCell", NS)]})
        props = book.find("s:workbookPr", NS)
        return {"date1904": props is not None and props.get("date1904", "0").lower() in ("1", "true"),
                "workbook_xml": archive.read("xl/workbook.xml").decode("utf-8"),
                "styles_xml": styles, "sheets": sheets}


def stage(manifest_path, output_dir, source=None):
    manifest = json.loads(Path(manifest_path).read_text(encoding="utf-8"))
    expected = manifest["source_sha256"]
    if not re.fullmatch(r"[0-9a-f]{64}", expected):
        raise ValueError("invalid manifest source hash")
    source = Path(source or manifest["original_path"])
    output = Path(output_dir).resolve()
    if output == REPO or REPO in output.parents:
        raise ValueError("private output must be outside repository")
    if output.exists():
        raise ValueError("output directory already exists; refusing overwrite")
    data = source.read_bytes()
    if sha256(data) != expected:
        raise ValueError("source SHA-256 mismatch; no output written")
    parsed = parse_workbook(data)
    plans = manifest["sheets"]
    names = [s["sheet"] for s in plans]
    if len(set(names)) != len(names) or names != [s["name"] for s in parsed["sheets"]] or len(names) != manifest["sheet_count"]:
        raise ValueError("sheet coverage/order mismatch")
    records = []
    summaries = []
    for plan, sheet in zip(plans, parsed["sheets"]):
        if plan["classification"] not in ("ready_offline", "blocked", "reference_only"):
            raise ValueError("unknown classification")
        header = plan["header_row"]
        body = [r for r in sheet["populated"] if r != header]
        if body != plan["populated_source_rows"] or len(body) != plan["body_row_count"]:
            raise ValueError("populated body row mismatch")
        if header not in sheet["rows"]:
            raise ValueError("missing header")
        for row_number in [header] + body:
            records.append({"record_kind": "header" if row_number == header else "body",
                            "source_sha256": expected, "exact_sheet_name": sheet["name"],
                            "classification": plan["classification"], "grain": plan["grain"],
                            "unresolved_flags": list(plan["conditions"]),
                            "reference_resolution": "not_attempted_no_autocorrection",
                            "runnable_transaction": False, "live_import_ready": False,
                            **sheet["rows"][row_number]})
        summaries.append({"sheet": sheet["name"], "body_row_count": len(body),
                          "classification": plan["classification"], "grain": plan["grain"],
                          "header_row": header, "populated_source_rows": body,
                          "sheet_attributes": sheet["attributes"], "worksheet_part": sheet["part"],
                          "dimension": sheet["dimension"], "merged_ranges": sheet["merged_ranges"]})
    if sum(s["body_row_count"] for s in summaries) != manifest["body_row_count"]:
        raise ValueError("total body count mismatch")
    if sha256(source.read_bytes()) != expected:
        raise ValueError("source changed while reading")
    output.parent.mkdir(parents=True, exist_ok=True)
    # Write into a private temporary sibling; publish only after readback checks.
    with tempfile.TemporaryDirectory(prefix=".excel-stage-", dir=output.parent) as temporary:
        private = Path(temporary)
        rows_path = private / "rows.jsonl"
        rows_path.write_text("".join(json.dumps(r, ensure_ascii=False, sort_keys=True) + "\n" for r in records), encoding="utf-8")
        metadata = {"source_sha256": expected, "date1904": parsed["date1904"],
                    "workbook_xml": parsed["workbook_xml"], "styles_xml": parsed["styles_xml"],
                    "scope": "raw offline staging only, not application write payloads", "sheets": summaries}
        (private / "workbook.json").write_text(json.dumps(metadata, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        restored = [json.loads(line) for line in rows_path.read_text(encoding="utf-8").splitlines()]
        provenance = {(r["source_sha256"], r["exact_sheet_name"], r["source_row"]) for r in restored}
        if restored != records or len(provenance) != len(records):
            raise ValueError("record readback/provenance verification failed")
        counts = Counter(r["exact_sheet_name"] for r in restored if r["record_kind"] == "body")
        if counts != Counter({s["sheet"]: s["body_row_count"] for s in summaries if s["body_row_count"]}):
            raise ValueError("readback sheet count mismatch")
        after = sha256(source.read_bytes())
        if after != expected:
            raise ValueError("source changed before publishing")
        verification = {"source_sha256": expected, "source_sha256_after_read": after,
                        "source_unchanged": True, "sheet_count": len(summaries),
                        "body_row_count": sum(counts.values()), "header_row_count": len(summaries),
                        "record_count": len(restored), "unique_provenance": True,
                        "manifest_counts_match": True, "readback_matches": True,
                        "live_import_ready": False, "database_writes": False,
                        "rows_sha256": sha256(rows_path.read_bytes()),
                        "workbook_metadata_sha256": sha256((private / "workbook.json").read_bytes()),
                        "manifest_sha256": sha256(Path(manifest_path).read_bytes()),
                        "sheets": [{k: s[k] for k in ("sheet", "classification", "grain", "body_row_count")} for s in summaries]}
        (private / "verification.json").write_text(json.dumps(verification, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        for path in private.iterdir():
            path.chmod(0o600)
        os.rename(private, output)
    return verification


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--output-dir", required=True)
    parser.add_argument("--source", help="optional source override; same strict manifest hash required")
    args = parser.parse_args()
    try:
        result = stage(args.manifest, args.output_dir, args.source)
    except (ValueError, KeyError, OSError, ET.ParseError, zipfile.BadZipFile) as error:
        parser.exit(1, f"Staging rejected: {error}\n")
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
