# Excel testing import — recovered source and staging gates

## Outcome and evidence boundary

The original workbook and the prior read-only audit were recovered. Read-only OOXML inspection was repeated only to verify the original hash, exact sheet names and populated row counts against the recovered audit. No database/API/environment access, schema inspection, SQL, import, reset, deletion or deployment was performed. No workbook was saved, recalculated or modified. Candidate destinations in the old mapping remain **repository-only historical evidence**, not live schema contracts.

- Original: `/home/ubuntu/.hermes/profiles/zippy/attachments/Konveksi _ Production & Finance _ ⭐️livougroup⭐️ (1).xlsx`
- SHA-256, previous audit and current before/after read: `6db510f8e3749473d905c86c3e62ac8c903406abde5a7b332d2b883d4a451d5f`
- Prior audit: `/home/ubuntu/.hermes/profiles/zippy/cache/scratch/konveksi-test-import/`
- Durable metadata: [staging-manifest.json](staging-manifest.json). It contains exact sheet names and one-based populated source row indexes, counts, classification and hashes of reused audit artifacts; **no raw personal rows or write payloads**.
- Reused evidence: `REPORT.md`, `analysis.json`, `checks.json`, `mapping.json`, `inventory.json`, `verification.json`, `audit.py` in the prior audit directory. Do not copy their potentially personal samples into Git. Scratch is temporary; the original remains outside the repository and must be retained through the user's approved private backup process.

## What is ready, and what is not

19 sheets contain 2,836 populated rows after header row 1. These are **not 2,836 import records**. The manifest lists actual source rows, avoiding worksheet dimension assumptions.

| Classification | Sheets | Populated body rows | Meaning |
|---|---:|---:|---|
| `ready_offline` | 5 | 403 | Source facts can be retained offline: client register, holidays, master products, raw stock snapshot and master imports. Destination mapping, constraints and isolation remain unverified. |
| `blocked` | 9 | 2,116 | Central/POS, client requests, finishing/sewing, employee register, Expense, Procurement and Income require source/domain decisions and/or parent dependencies. |
| `reference_only` | 5 | 317 | Target/configuration/category/transfer/P&L displays are not independent event ledgers. Separate any later supported inputs from derived snapshots first. |

**No sheet is approved for live import.** These are sheet-level classifications, not a claim that every row in a candidate sheet satisfies all destination constraints. Partial subsets require an explicit row-level allowlist and revalidation, not silent filtering.

## Validated relationships and source blockers

1. **Overlap and order identity.** Central and POS share 258 unique IDs, matching 258/258 in both directions; retain one variation graph and references to both exports, not 516 variations. POS import/product/variant keys and Raw-to-Master keys all exact-match. The 258 variations have 52 client production codes but 50 internal codes. Central rows **98–101** and **120–123** are two collisions, each internal code spanning two client codes. Income rows **18–19** and **22–23** repeat the internal codes. Do not collapse orders by internal code, generate replacement codes, or assume a composite source grouping is an approved destination identity. Workbook “Product note” means client code; current app `product_note` means internal Konveksi code.
2. **Quantity and stage history.** All 710 sewing and 578 finishing work-label references exact-match Central, and detail totals reconcile per label without mismatch. Central/POS qty **7,908**, sewing **7,927**, finishing **7,908**, cutting **11,035**, remaining cutting **3,108** are separate measures. Global sewing exceeds qty; do not clamp or combine stage totals. There are no cutting-event or kancing-event sheets and no complete eight-component prices or established historical rates. Do not manufacture upstream events to pass application guards. Source reconciliation does not prove the current pipeline accepts this historical state.
3. **People.** Sewing PIC has **134 exact-match-unmatched rows** against employee column B; this is not proof that people do not exist. B contains six names and C thirteen, independent lists rather than row-wise aliases. All 77 target names match C. An approved historical identity/alias crosswalk is required; no account, role or salary assignment is inferred. The stored analysis contains only a sample of unmatched row indexes; its first 30 indexes must not be misrepresented as the complete 134-row resolution list.
4. **Incomplete requests.** Client-request rows **2–3** both lack quantity and their brand does not match the client register. Keep blocked; blank quantity is not zero and cannot authorize production.
5. **Billing.** Income has **52** rows, **34** unique nonblank invoice codes, **18** blank codes at rows **36–53**, and **34** populated payment amounts. Tagihan and payment snapshots both total **Rp301,785,000**, outstanding zero. Classify placeholders, invoices and payment events separately; equality does not prove 52 issued invoices or establish payment-event chronology. Parent code collisions and missing price components also block loading.
6. **Finance.** Expense payment **Rp335,862,000**, Procurement payment **Rp73,892,411**; P&L monthly expense **Rp397,401,227** differs from their sum by **Rp12,353,184**. Top-up **Rp6,933,973** is not additional expense/revenue. Procurement equation mismatches occur at rows **48, 89, 98, 99, 106, 116, 141, 162, 165, 176**. Expense equations match only where all numeric operands exist. Require approved vendor/category/PIC and person-level salary mapping; salary expense is not automatically an employee payroll ledger.
7. **Snapshots, dates and attachments.** P&L has 17 monthly summary amounts inside 128 mixed body rows; Target mixes target/actual/salary/rate/team/accumulation. Use these as reconciliation references, not additional transactions. Dates mix Excel 1900 serials (`date1904=false`), date strings, English month-year and timestamps. Work dates differ from submitted/created dates. There are 154 HYPERLINK formulas with caches and no Excel error cells; they were not recalculated or fetched. Filenames/URLs are not evidence attachment objects exist.
8. **Replay.** No exact duplicate full rows were found in sewing, finishing, Expense, Procurement or Income, but identical person/date/qty values can be legitimate repeated events. Preserve `(workbook SHA-256, exact sheet name, one-based source row)` for every staged fact and rejected row. Do not deduplicate on personal/business fields. A changed workbook hash is a different source and needs deliberate revision/replay policy, not automatic duplicate insertion.

## Dependency load order — conditional plan, not executable import

The coordinating parent owns architecture, Supabase MCP validation, authorization and all destination writes. Stop at any unmet gate.

0. **Isolation first:** parent verifies the exact disposable project/branch or other approved boundary, schema/auth/RLS, triggers/RPCs/views/aggregate readers, storage and Worker targets through the required interfaces. Local Vite is not a local DB. Prefixes, UI filters and a batch ID are not sufficient isolation. If a shared DB is considered, prove every relevant read/write/aggregate/reset path is scoped before any insertion.
1. **Freeze and stage:** check the source hash; privately stage row provenance, source values and separate accepted/blocked/reference classifications. Preserve original numeric/date representations alongside deliberate parsed values. No raw staging payloads belong in this repo. This manifest is a metadata plan, not a completed row extraction.
2. **Reference identities:** approved Client/product and employee crosswalks, holiday/configuration inputs where supported, then approved category/vendor/unit references. Do not derive accounts or roles. Respect actual destination foreign keys after MCP inspection; this is a conceptual partial order, not table SQL.
3. **Source inventory references:** Master Product → Raw variant snapshot; Master Import and its required supplier/product references before POS references. Keep stock snapshots distinct from movement ledgers and prevent double-counting purchases across inventory/finance exports.
4. **Production graph:** approved collision resolution → parent orders → variations → work-order linkage. Use Central/POS jointly as one source graph. Preserve source codes separately from approved generated/current identity. Missing prices, quantities or histories may require excluding a graph, not bypassing production guards or creating fictional rates.
5. **Operational events:** only after work/person mapping and supported historical-stage handling are approved: cutting if independently supplied, sewing, kancing if independently supplied, finishing. Their actual dates must remain historical; no event sheets currently supply cutting or kancing. Triggered status/auto-invoice effects must be understood before attempting any replay.
6. **KPI and finance:** separately classified target/configuration inputs and salary/expense/procurement events after identities/categories/rates are approved; approved invoices after order/pricing/auto-invoice conflict handling, then actual payment events. Never import snapshot actuals on top of underlying production. Hold top-up until a destination and transfer semantics are approved.
7. **Readback and reconciliation:** exact batch parent/child counts, provenance uniqueness, orphans, per-work-label quantities, invoices/payments, financial totals and period/person aggregates. Compare P&L/Target only as reference oracles at matched grain and date basis. Account for expected rejected rows explicitly. A successful write response is insufficient.
8. **Reset proof:** parent demonstrates reset/rebuild of only the isolated test environment or proven batch graph, including linked ledgers, generated invoices, audit/cleanup/storage effects. Reverse dependency order is only a planning principle; no safe deletion SQL or reset implementation is supplied here. Never delete production by names, dates or code prefixes.

## Smallest decisions needed to advance

- Approve a genuinely isolated destination; parent must verify it before writes. Until then remain offline.
- Resolve the two internal-code collisions explicitly, with an approved source-to-order crosswalk.
- Supply approved historical PIC/employee aliases; choose whether unmatched rows remain excluded rather than inventing people.
- Supply missing client/quantity facts for request rows 2–3, or explicitly exclude them.
- Decide supported treatment of historical over-quantity/stage gaps and missing price components/rates. Preserve unresolved facts; do not fabricate quantities or zero prices.
- Classify the 18 blank-invoice rows/payment chronology, resolve procurement arithmetic and the P&L difference, and approve vendor/category/salary mappings before financial import.

## Reverification

The recovery run loaded `audit.py` without executing its write-producing `__main__`, called its read-only `read()`, and compared before/after source SHA, exact per-sheet counts and total against `verification.json` / `analysis.json`. Result: same hash, **19 sheets**, **2,836 body rows**, all per-sheet counts match. The durable JSON is parseable and its classifications cover every source sheet once. This verifies source recovery and staging-plan metadata only, **not live import, schema compatibility, permissions, reset safety or end-to-end application behavior**.
