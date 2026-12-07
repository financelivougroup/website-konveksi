# Same-main testing import — isolation gate

## Approved destination

The user explicitly selected the existing Supabase main branch; do not create a branch or switch projects. The earlier requirement to separate testing from final data and support safe reset remains in force. This is not authorization to overwrite final business rows or weaken production prerequisites.

## Verified live context through Supabase MCP

- Project reference: `ihmhxacmvvsqtnylnwrs`.
- Public application columns inspected for batch/test/dataset ownership have no implemented ownership field; `finishing_records.tgl_import` is a date, not isolation.
- `master_products` currently has seven fields: numeric sequence `id`, required `brand`, `product_id`, `product`, nullable `category`, `status_product`, `warning_stock`. Only its ID is constrained unique. The inspected table was empty.
- Existing master read policy permits public SELECT without a scope condition.
- Its AFTER INSERT/UPDATE trigger `permanent_delete_restore_master` removes matching product tombstones from `deleted_business_references`. Consequently even a small test insertion can affect final deletion semantics; do not insert test masters before scoping this side effect.
- These observations are point-in-time evidence, not proof all dependent objects are safe.

## Smallest candidate vertical slice

Use a row-allowlisted Master Data Product import into existing `master_products`, with authoritative batch ownership and source provenance. Default application readers must exclude testing before data enters computations. A deliberate testing view must read one authorized batch. Do not change original product identifiers to manufacture separation or upsert final rows by matching product ID.

Before any insertion:

1. Establish server-controlled batch ownership, replay metadata and source hash/sheet/row uniqueness.
2. Enforce default-final read isolation and cross-scope relationship rejection; UI filters alone are insufficient.
3. Scope the master restore/tombstone trigger so testing cannot clear final deletion protection.
4. Inspect text-key dependencies in production orders, work orders, raw monitoring, imports and pricing; reject cross-scope use.
5. Implement a reset preview which checks exact ownership and concurrent dependency changes. Retain terminal replay metadata after reset; never rewind shared ID counters.
6. Exercise rollback tests for final invisibility, replay, tombstone preservation and reset blockers before actual allowlisted import/readback.

## Expanded import gates

Raw stock requires scoped low-stock calculations. Operational production requires scope inheritance through order/variation/prices/work orders/logs and an explicit historical-import contract. Auto-invoice/backfill and finance/KPI/settlement calculations must exclude testing at their authoritative boundaries. The workbook lacks complete historical sample/BOM, prices and upstream cutting/kancing evidence: do not fabricate those facts to pass ordinary creation guards.

## Current evidence boundary

No Excel rows have been inserted. Offline extraction/staging is being made repeatable and must be reported separately from a database import. Existing source blockers are listed in `RECOVERY.md`. Main-only isolation is an implementation requirement, not a completed capability.
