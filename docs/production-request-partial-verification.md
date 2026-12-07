# Partial Production Request delivery

Target: Supabase MCP project `ihmhxacmvvsqtnylnwrs`. No SDK/direct SQL credentials used; no commits/pushes. Existing dirty work preserved. Sampling source files untouched.

## Delivered
- Applied tracked migrations `production_request_partial_drafts` and `production_request_draft_invalidation`; artifacts in `supabase/migrations/2026-11-13-production-request-*.sql`.
- Existing variation UUID remains storage identity; color/size and derived variation/work identifiers can be null before completion. UUID FKs remain unchanged; work_code unique index permits null. No new business table.
- Zero variations and no prices accepted; no price/Register Harga row created. Missing pricing projection is null. Client reference accepts empty/null and preserves entered whitespace exactly.
- Form omits cosmetic empty rows, preserves saved row IDs and unknown plans, starts blank prices as null rather than zero. Existing Sample confirmed-approved snapshot gate and exact actor receipt chain retained. Saving does not Pull.
- Prepare refuses incomplete identity/plans, server and UI. Legacy Pull and direct Work Order insert cannot start sample-backed execution before readiness. Editable-draft plan/identity/membership changes invalidate preparation marker/readiness; started identities remain immutable.
- `productionPreparation` strict parser accepts nullable color/size for partial readback. Request board intake query already includes parent-only DRAFT records using LEFT JOIN aggregation.

## Actual evidence
- Candidate + self-seeding transactional SQL rehearsal through MCP returned 12 checks true: blank_ref, board_list, changed_key_denied, complete_flow, denied_roles, empty_variations, exact_replay, legacy_pull_denied, partial_identity, prepare_denied, stable_uuid, unknown_price. Fixture: `tests/production-request-partial.rollback.sql` (run after migration in same transaction, then rollback).
- Follow-up trigger invalidation rehearsed with a newly seeded temporary order and real variation insert; returned `draft invalidation tested` and rolled back before application.
- Exact installed helper/trigger definitions, nullable columns, and grants read back. Supabase default anon/authenticated helper grants discovered and revoked in follow-up; final helper ACL postgres/service_role only.
- Rollback readback: sample_fixtures=0, order_fixtures=0 for initial rehearsals. No preexisting final business records rewritten.
- Final full serial suite: 1311/1311 pass, zero failures. Log `/home/ubuntu/.hermes/profiles/zippy/cache/scratch/partial-request-suite-final.log`.
- Final app TypeScript exit 0. Scoped ESLint exit 0 before final parser/lock ordering adjustments; full lint not claimed.

## Explicit remaining verification/review limits
- No authenticated browser/PostgREST workflow or concurrency race verification; MCP JWT-claim transaction tests are not browser login coverage.
- Tests currently cover no components or all eight complete components. Partially supplied pricing remains rejected, as before; negative values remain rejected by existing server validator.
- Existing broad legacy `production_orders` PUBLIC insert/read policies and authenticated update remain preexisting exposure; not broadened here. Existing legacy `order_entry_save` authorization remains unchanged. Parent should review scope before wider security remediation.
- Existing receipt/deletion/tombstone functions were not replaced; dedicated deletion/tombstone regression not rerun in this slice.
- Existing POS quantity stays legacy 0 on newly created variation; planned_quantity stays null. No manual POS quantity or pricing facts fabricated.
- Parent final integration review requested, particularly lifecycle entry path after new legacy Pull preparation gate and read-side nullable totals; no production bundle deployment performed.
