# Repeatable raw offline staging

This is extraction, **not an application import payload or import-ready dataset**.
Same-main isolation and reset design remain the coordinating parent's responsibility.
No database, API, credential/environment file, frontend or workbook writes are used.

Run from the repository with Python 3.10+ (stdlib only):

```sh
python -m unittest discover -s tests -p 'test_excel_offline_staging.py' -v
python scripts/stage-excel-offline.py \
  --manifest docs/imports/excel-testing/staging-manifest.json \
  --output-dir /absolute/private/scratch/new-staging-directory
```

The original source path comes from the manifest; `--source` can point to an exact
byte copy, but a different SHA-256 is rejected before output is created. The output
must be a new directory outside the repository; existing output is never overwritten.
The private directory is mode 0700 and its files mode 0600. Do not copy these files
into Git. Retain the original separately; temporary scratch is not durable backup.

## Outputs

- `rows.jsonl`: one header plus every populated body row per sheet, exact Unicode
  sheet name, one-based Excel row, source SHA, manifest classification/grain and
  unresolved sheet-level conditions. These conditions are **not a row-level diagnosis
  or allowlist**. Every record is explicitly non-runnable and not live-import-ready.
- `workbook.json`: date1904 flag, workbook XML, styles XML, dimensions, merges,
  worksheet identifiers and per-sheet source row indexes. Dimensions do not determine
  populated counts. Source header cells are separate JSONL records, never renamed
  object keys that could collapse duplicate/empty headings.
- `verification.json`: source before/after hash, output hashes, exact per-sheet body
  counts, total/header counts, manifest match and JSONL readback/provenance checks.

Cells retain OOXML type/attributes/style, source cell XML, raw `<v>` lexeme,
resolved shared/inline string text, shared-string XML, formula text/attributes and
separate cache presence/value. Numeric/date/boolean lexemes deliberately remain
strings; there is no float rounding, date conversion, formula recalculation,
attachment fetch or reference correction. Shared formulas remain raw shared-formula
entries rather than invented expanded formulas. Formatting-only cells are retained
within emitted rows but do not create populated body rows.

Identical business fields on different rows remain distinct provenance. Central/POS
overlap, snapshots, derived reports and ambiguous person/order references are not
converted into transactions or silently deduplicated. Source sheet/order/row coverage
must match the frozen manifest exactly. A changed workbook requires a deliberately
reviewed new manifest and replay policy, not bypassing the hash guard.

## Verified extraction

The recovered original generated 2,836 body records and 19 header records across
all 19 sheets. Source SHA-256 remained
`6db510f8e3749473d905c86c3e62ac8c903406abde5a7b332d2b883d4a451d5f`.
Private run evidence is under
`/home/ubuntu/.hermes/profiles/zippy/cache/scratch/konveksi-test-import/staged-offline/`.
All six synthetic unittest cases passed. This verifies raw preservation and staging
coverage only, not destination compatibility, permissions, isolation, financial
reconciliation, import readiness or reset safety. No database writes occurred.
