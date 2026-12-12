# Master-product source-fact mapping (offline only)

This mapping records source facts, not a database import or a schema proposal. Destination field names and requiredness were supplied by the coordinating agent from its MCP inspection; this offline task did not independently access a database, API, credentials, or environment configuration.

Workbook SHA-256: `6db510f8e3749473d905c86c3e62ac8c903406abde5a7b332d2b883d4a451d5f`.
Exact sheet: `📦Master Data Product`; header row 1; 39 body rows, source rows 2–40.

| Source column | Exact header | Payload field | Policy |
|---|---|---|---|
| A | ID | omitted | Source identity only; never assign destination serial `id`. |
| B | Brand | `brand` | Required nonblank source string. |
| C | Low-stock warning quantity | `warning_stock` | Nullable text; preserve text literally, or explicitly map a numeric OOXML lexeme to text without floating-point conversion. |
| D | Product ID | `product_id` | Required nonblank source string. |
| E | Products | `product` | Required nonblank source string. |
| F | Category | `category` | Nullable source text. |
| G | Status Product | `status_product` | Nullable source text. |

Preserve strings exactly, including whitespace, case, Unicode and punctuation. Whitespace inspection is only an eligibility check; it does not trim the payload. An absent/empty-value cell becomes null, whereas an actual empty string remains an empty string. Required missing, blank or nontext cells block the row. Unsupported optional nontext values and formulas also block rather than being silently coerced. Do not fill down brands, invent identities/defaults, normalize identifiers or merge duplicate keys.

## Verified source-level allowlist

- Eligible source rows: **2–35 inclusive (34 rows)**.
- Blocked source rows: **36, 37, 38, 39, 40**; each is missing Brand in column B.
- Missing/invalid Product ID rows: **none**. Missing/invalid Products rows: **none**.
- Exact literal Product ID duplicates across all 39 rows: **0 duplicate groups / 0 participating rows**. No case-folding or whitespace-normalization equivalence is asserted.
- Column C has numeric lexeme `0` on all 39 rows. Explicit source-numeric-to-text conversion produces string `"0"` on the 34 eligible payload rows; it is not a fabricated stock default. Conversion flags retain source cell and lexeme.

Decision required: supply verified Brand values for blocked rows, or explicitly leave those five rows excluded. Do not infer Brand from neighbors or another sheet without a separate verified decision.

This allowlist means supported source facts only; it is **not database-write approval**, not evidence of operational isolation, not a uniqueness check against destination records and not a completed migration.

## Private evidence and reproducibility

Detailed payloads remain outside Git, under the active Hermes profile at `cache/scratch/konveksi-test-import/master-product-normalized/`:

- `normalize.py`: pure-stdlib offline generator and source integrity checks.
- `test_normalize.py`: synthetic edge cases and independent actual-row mapping assertions.
- `normalized-all-private.json`: all 39 normalized candidates with blockers and conversion provenance.
- `payload-private.json`: only the 34 eligible six-field payloads; no source A/id assignment.
- `allowlist.json`: exact source hash/sheet/row and payload for each eligible candidate.
- `blocked-rows.json`: exact row-level reasons, without invented replacements.
- `verification.json`: counts, duplicate summary and before/after source hashes.

Run generator, then tests using Python from that private directory. Generation verifies the original workbook hash before/after, unchanged staged JSONL hash, exact staged-cell XML equality against the original OOXML, original headers, body-row provenance, disjoint/full eligibility partition and exact payload JSON readback. No workbook is saved. Private scratch evidence is not a permanent backup; preserve it securely if needed beyond scratch retention.
