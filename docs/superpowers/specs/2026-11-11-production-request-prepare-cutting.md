# Production lifecycle: Request → Prepare → Cutting → Progress → Completed

## User-approved behavior

This supersedes the earlier four-step Production stepper and the intermediate proposal which omitted Prepare. This concerns Production Order, not Sampling. API-local work is paused.

- Request renames New; retain existing request fields and permit saving with missing Qty Planning. Persist missing as null, not zero. Existing selected approved-sample/BOM provenance is retained.
- Prepare shows the production variations at the top, permits filling Qty Planning per variation, contains Marker Production, and shows required material = frozen sample BOM per piece × total Qty Planning. Do not re-enter or mutate the source sample BOM.
- Prepare can be completed only when all variation plans, marker and BOM are complete. Existing technical readiness guards must not silently be removed; reconcile them with the visible completion action during implementation.
- Cutting shows variations, Qty Planning, total actual Qty Cutting and signed difference (actual minus plan). Below: cutting evidence, execution PIC, execution date, and a Cutting Note for shortfall explanation. No second numerical difference field below the table.
- All variations must have actual Cutting recorded before advancing to Progress. Under-plan output is allowed with a nonblank reason. Actual is a per-variation total, not an incremental write.
- Progress retains existing downstream production behavior.
- Completed signals eligibility for invoicing; invoiced state remains separate financial information, not another Production stepper step. Do not fabricate an invoice or change billing completion baselines merely because under-plan Cutting can advance.
- Viewing current/previous stages does not mutate lifecycle; future stages locked, historical content read-only. Preserve unresolved-write dismissal/navigation locks.

## Storage and safety

Reuse existing production order/variation/work-order/cutting storage; do not add a parallel Cutting table. Execution PIC and authenticated recorder are separate facts. Do not conflate planned production quantities with client/POS received quantities.

The application currently uses cloud Supabase. Standalone local PostgreSQL contains only imported Excel staging and master products, not the operational application schema/API/Auth. Do not silently switch targets or apply changes to that database expecting the frontend to use them. Cloud discovery must use Supabase MCP; local-only direct PostgreSQL exception remains task-scoped to local testing.

## Initial verified persistence gap

Read-only Supabase MCP inspection found `production_order_variations.planned_quantity` already nullable, but `order_entry_save_with_sample` rejects all missing/nonpositive planned quantities. The Request change therefore needs both frontend validation and a reviewed server change, preserving wrapper/idempotency contracts. Existing preparation save consumes current stored plans and validates marker composition against them; it does not currently accept variation-plan edits in its input. Five-stage lifecycle persistence/transition design must be integrated rather than adding presentation labels alone.

## Acceptance evidence required

1. Request save/replay/readback with null plans; malformed/negative plans rejected.
2. Prepare plan edits, immutable BOM requirements and marker coverage; incomplete prepare cannot advance.
3. Cutting exact variation coverage, shortfall reason, separate execution/recorder facts, retry safety and atomic transition; forbidden alternate writes denied.
4. Completed/invoice and existing downstream totals regressions preserved.
5. Five-stage navigation with correct content/history and pending-operation locks.
6. Focused tests, full suite, scoped lint/typecheck/build; server rollback evidence and authenticated browser/upload evidence reported separately.

Implementation and runtime verification are pending; this specification is not a completion claim.
