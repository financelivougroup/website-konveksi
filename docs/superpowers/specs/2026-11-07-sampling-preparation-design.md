# Sampling → Production Preparation → Cutting

**Date:** 2026-11-07
**Status:** Business workflow approved in chat; implementation contract with explicit decision gates below. Not an implementation/deployment claim.
**Scope:** Sampling requests and attempts, confirmed per-garment BOM, production-order snapshot and planned quantities, physical preparation, marker measurements and photo-backed cutting.
**Design gate:** User explicitly waived Figma for this feature only. Reuse installed shadcn/ReUI primitives; waiver is not permission to replace business rules or bypass database/security review.

## 1. Authority, evidence and supersession

Read with [project overview/latest progress](../../../project.md), [CONTEXT](../../../CONTEXT.md), [GLOSSARY](../../../GLOSSARY.md), [documentation index](../../README.md) and [domain instructions](../../agents/domain.md). This spec records the newly approved model; existing behavior described below comes from the dirty working tree, not a clean HEAD.

- [ADR-0001](../../adr/0001-persistent-data-through-supabase-services.md): persistent IO stays behind services.
- [ADR-0002](../../adr/0002-order-variation-and-production-code-identity.md): preserve order/variation/work-order identities.
- [ADR-0003](../../adr/0003-kanban-follows-least-advanced-variation.md): production groups follow their least-advanced variation; do not restore the historical highest-status rule.
- [ADR-0005](../../adr/0005-durable-media-cleanup-after-business-deletion.md): media cleanup must survive partial failure.
- The historical five-status Kanban spec is superseded by the existing four statuses. Production's UI label Completed maps to `FINISHED`; it is not a new database enum.
- This scope adds manual **planned quantity**, not manual POS/client-received quantity. It does not reverse the prior removal of manual `quantity` from Order Entry.
- This scope replaces cutting-positive-only entry into Progress **for the new preparation-enabled workflow**: preparation starts inside Progress and all readiness items automatically select Cutting. It does not redefine physical production completion, invoicing, or downstream quantity calculations.

**Database boundary:** No live database inspection/query/write was performed for this documentation task. Local services/types are evidence of application contracts only. No SQL, table/column names for new storage, constraints or RLS implementation are authorized by this spec. Parent must inspect configured Supabase target and relevant live objects using Supabase MCP before choosing schema or migrations. If unavailable, stop the database slice. Parent retains architecture, migrations, permissions and financial integration ownership.

## 2. Goals and non-goals

Deliver an internal Sampling workflow, reusable approved BOM handoff, auditable manual preparation and real cutting results without adding production board columns. Sampling approval, billing and physical readiness are separate axes.

Not included: client portal/login/approval links, stock reservation or automatic stock sufficiency, purchasing, pattern generation/nesting, inferred cutting quantities, automatic sample retries, arbitrary sampling prices/tax/discounts, changes to salary/KPI/settlement, bypassing month-final guards, dependency installation, commit or deploy.

## 3. Domain contract

Terms here extend the glossary for this feature; parent can promote settled definitions separately (this task writes this spec only).

| Term | Meaning / invariant |
|---|---|
| Sampling Request | Client's request with one stable sample code; contains a history of manually created attempts. Not a production order or invoice classification. |
| Sample Code | Identifier allocated on successful request creation; preview is not an allocated identity. Exact format/sequence is a parent decision, not copied from production codes by assumption. |
| Sample Attempt | One execution/revision under the request, individually decisioned and billable. Retry creates a new attempt; rejection never overwrites/deletes the old attempt. |
| Client Decision | Approved or Rejected, recorded internally by authorized Owner/admin with actor and decision time; not proof that client logged in. |
| Confirmed BOM | Versioned materials/quantities/units for **one garment**, explicitly confirmed for an approved attempt. Not eight monetary price components. |
| Production BOM Snapshot | Copy of the selected confirmed revision owned by one production order. Later sample edits cannot mutate it. |
| Planned Quantity | Manually entered units per color/size for manufacture and material planning. Distinct from client/POS received quantity. |
| Preparation Readiness | Manual fabric/material/marker readiness, each with PIC, date and evidence. Not stock balance or cutting completion. |
| Marker | Operator's measured layout with dimensions, layers, size/color composition and explicit allowance/waste inputs. No automatic nesting. |
| Actual Cutting Quantity | Photo-backed result for a variation, persisted through existing cutting records; not planned quantity or marker theoretical output. |

Relationships: one request → many attempts; an approved attempt → confirmed BOM revisions; a production order selects one eligible sample/approved attempt/revision → its own snapshot; one production order → many color/size variations → existing Work Orders. One sampling invoice can include several attempt charge lines. Sampling must not manufacture a fake Work Order solely to satisfy legacy invoice APIs.

## 4. Sampling lifecycle and actions

Visible lanes: **Request → Progress → Waiting Confirmation → Completed**. Decision badge is independent of lane.

| Current state | Explicit action / guard | Result |
|---|---|---|
| No request | Create valid request for a Client | Save request and allocate sample code once; Request lane. Double-submit/retry must return the same request for the same operation identity. |
| Request | Manually create/start attempt | Progress with attempt identity/sequence; preserve sample code. |
| Progress, undecided attempt | Owner/admin records Rejected, decision date and reason/evidence reference | Attempt stays Progress with Rejected badge; remains billable; no automatic next attempt. |
| Progress, rejected attempt | User explicitly creates next attempt | New Progress attempt under same code; rejected row remains readable and billable. |
| Progress, undecided attempt | Owner/admin records Approved | Attempt moves Waiting Confirmation; approval alone is not eligibility for production. |
| Waiting Confirmation | Save BOM draft for one garment | Remains Waiting Confirmation; saving is not confirmation. |
| Waiting Confirmation | Owner/admin records confirmation of exact BOM revision after validation | Approved + confirmed BOM permits Completed. Atomic transition must recheck both prerequisites. |
| Any other state | Force Completed, confirm stale revision, or use Rejected attempt | Reject server-side, no partial state change. |

Request overview must show the active attempt and attempt history, not hide rejection when a newer attempt exists. Initial proposal: header lane follows its explicitly active attempt; historical attempts retain their own lane/decision. Confirm selection policy before exposing multiple simultaneously active attempts (gate D2). No implicit transition back from Completed or decision overwrite: correction/revision needs explicit versioned action, audit and concurrency guard; previously consumed production snapshots stay unchanged.

### Internal decision capture and permissions

Capture authenticated recorder identity/time separately from client-reported decision/confirmation date, decision value, reason/note and evidence reference. UI says “Recorded client decision” rather than implying client authentication. Server derives recorder identity, never trusts submitted display name/actor for authorization.

“Admin” is business language, **not an existing `AppRole`**: current roles are `owner`, `finance`, `inventory`, `supervisor`, `staff` in `src/types/pipeline.ts`. Owner is explicitly eligible; parent must resolve the exact existing account/role mapping for admin before enabling further approval writers (D1). Do not silently grant all Finance or all authenticated users approval rights. Request/attempt/BOM draft and readiness writers require a reviewed explicit matrix; existing ability to input production logs is not proof of approval rights. Billing/payment permissions remain their existing separate gates.

## 5. Billing contract (independent from approval)

- An attempt is the billable unit, including a Rejected attempt. Request lane, Completed status and approval must not erase its charge eligibility.
- Allow selection of several eligible attempts into one invoice; show sample code, attempt reference and each explicit charge. Server verifies all lines belong to the same bill-to Client and have not already been actively billed.
- Use stable request IDs and atomic invoice/attempt-link persistence so concurrent submissions or timeout retries cannot bill the same attempt twice. Voids/corrections preserve audit; parent must decide rebilling/credit semantics before implementation.
- Do **not** route this through the existing quantity threshold: `src/lib/autoInvoice.ts::deriveBillingType` classifies `quantity <= 10` as `sample_production`; `src/lib/invoiceGrouping.ts` also derives type from total PCS. Those labels do not implement request/attempt billing.
- Existing `InvoiceRow`, `src/services/invoices.ts::createInvoiceAuto`, and production auto-invoice assume a production/representative Work Order identity and scalar pricing. They are not a drop-in many-attempt invoice API. Parent must inspect live constraints and choose an explicit compatible financial integration; preserve old invoices, grouping and payment behavior.
- Charge amount entry/derivation, invoice numbering/type, tax, discounts, income attribution, void/credit/rebill and whether grouping can cross sample codes are unresolved finance details (D6). No invented rate multiplier, flat fee, per-piece rule, or automatic invoice-on-approval. This blocks billing release, not the nonfinancial request UI.

## 6. Production selection and snapshot boundary

In the existing Create New Order / embedded Order Entry flow:

1. Select Client through existing client data. Load only that Client's Completed samples with Approved selected attempt and confirmed BOM revision. Show code, product, attempt and BOM revision, not ambiguous product-name matching.
2. Select an eligible sample; preview its confirmed per-garment BOM, source revision and units. Server checks client ownership and eligibility again on save; foreign-client/stale/rejected/unconfirmed selections fail, even with hand-crafted payloads.
3. Save the production order and copy the confirmed BOM into its production-owned snapshot at the same authoritative handoff. Return saved identity, selected source identity and snapshot revision. Do not lazily resolve “latest sample BOM” while rendering an old order.
4. Enter planned quantity separately for each color/size variation. It has its own explicit contract; never write it to `ProductionOrderVariation.quantity`, `WorkOrder.quantity` or POS fields. Preserve stable variation IDs through retries/Pull and reject duplicate color/size combinations consistently with existing validation.
5. Continue existing save → start/Pull flow. If start fails after save, retry the saved order ID, not request creation or snapshot creation. Failed uploads cannot create phantom readiness or actual cutting evidence.

Reuse `canEdit`, `structureLocked`, progress/invoice locks and eight-price-component checks. A new planned field/snapshot is not an escape hatch for edits currently prohibited. Sample reselection after persisted use requires explicit reviewed revision/lock behavior; default is reject unsupported changes rather than silently swapping historical requirements. Legacy orders have no invented sample, plan or readiness; parent defines a reviewed adoption path (D7).

Changing Client clears incompatible unsaved sample selection/BOM preview; delayed fetch responses from the previous Client cannot repopulate it. Existing saved orders always show their stored snapshot even if the source sample is revised or no longer selectable for new orders.

## 7. Preparation and four-status production board

Keep board/lifecycle **New → Progress → Completed → Invoiced**, internal `NEW → PROGRESS → FINISHED → INVOICED`. Preparation and Cutting are operational substeps **inside Progress**, not new board enums. Existing sewing/kancing/finishing reporting remains.

For preparation-enabled orders, explicit start after successful order save enters Progress / Preparation (even with no actual cutting). Fabric/material/marker each display manual ready/not-ready, PIC, readiness date and evidence. Each ready item must have all required metadata persisted. All three ready → server selects Progress / Cutting automatically in the same logical state update. Partial readiness remains Preparation. This does not set actual-cut quantities, execution dates, photo, physical completion or invoice readiness.

Server must validate readiness at every cutting-result mutation, not only when showing the button or entering the lane. If a ready flag is cleared before cutting, return to Preparation. After cutting evidence exists, do not silently unready/rewrite prior facts; correction requires parent-reviewed guarded revision behavior (D5). PIC is an accountable selected identity; server recorder is separate.

**Critical integration conflict:** Current `deriveStatus` returns NEW when cutting is zero; `monitoringProductionStatus` recomputes from totals, overriding stored PROGRESS. Merely writing PROGRESS will not work. Add an explicit preparation-aware status input/projection for the new workflow across service, board and list, retaining terminal invoice dominance and existing completion rules. The legacy `deriveVariasiStatuses` labels no-sewing variations Cutting even with zero cuts; preparation-enabled display must reflect real Preparation readiness without rewriting downstream totals. No synthetic CuttingRecord may be used to satisfy old derivation.

`buildKanbanGroups` still applies the least-advanced rule over the correct per-variation projection. Tests must include mixed readiness across variations/order scope. Initial readiness is order-scoped for the selected production snapshot; if marker batches cover only subsets, gate D3 must define coverage before the global ready flag can authorize those variations.

## 8. Marker inputs and consumption finalization

### Required measurement contract

Record operator/PIC, measurement date, evidence, fabric/material reference from production snapshot, marker length and unit, usable width and unit, positive integer layer count, and size/color **pieces per layer** composition with stable variation references. Distinguish pieces-per-layer from whole-lay total in labels and payload. Capture explicit allowance/waste values **with mode and unit**; a missing value is not silently zero. Validate finite positive dimensions/layers/composition, compatible units, known variations and nonempty output. Explicit entered zero allowance/waste is distinguishable from missing.

### Dimensional relationships, not an approved allocation formula

For one repeated layout with composition `c[v]` pieces per layer and `n` layers, theoretical output is `n × sum(c[v])`. Base laid fabric length is `markerLength × n`; base area is `markerLength × usableWidth × n`, after explicit unit normalization. These measured relationships do not prove actual cut output or determine size-specific consumption by themselves.

Before implementing a calculator, resolve D3/D4: whether marker composition repeats for every layer, multiple fabric/colors/layouts, whether length includes waste already, additive length versus percentage waste, percentage basis, allowance placement, units/precision/rounding and allocation to mixed sizes. Uniform average length divided by pieces is only an optional **average**; it is not an approved size-specific rule. Do not infer fabric mass without density/GSM or invent area weights/nesting. Never double-count operator-included waste.

### Estimated versus finalized values

- Before marker: confirmed per-garment BOM quantities × manually planned units produce **estimated** needs, with dimensions/units visible. Missing quantity/unsupported conversion shows incomplete, not zero.
- Measured marker data is a draft calculation until explicitly finalized by an authorized actor against the expected production snapshot/marker revision.
- Finalization affects only the relevant production-owned snapshot and covered variations/materials. Keep confirmed source sample BOM untouched; no global material/template overwrite.
- Preserve estimated and finalized provenance, input revision and calculation-policy version. Stale revision finalize fails; parallel attempts cannot overwrite each other. Reopening produces a new version with reason; it never mutates old production orders or financial snapshots.
- Finalized consumption does not automatically reprice order components, register prices, invoices, wages, expense, stock ledger or KPI. Any future financial effect needs separately approved rules and existing final-month protections.

## 9. Cutting results and adjacent quantity columns

Extend the existing `cutting_records` path; **do not add a second cutting-results table**. Existing code reads at most one CuttingRecord per Work Order (`maybeSingle`, `.find`, upstream aggregation mode `first`). Preserve that cardinality for this scope unless parent explicitly approves and migrates every consumer. Marker theoretical counts are not actual result records.

For each variation display adjacent **Planned Qty | Actual Cutting Qty | Delta (Actual − Planned)** columns, plus evidence/PIC/date as appropriate. Delta is derived from those exact measures, signed and not clamped. “Not yet recorded” is not actual zero; missing plan gives unknown delta, not subtraction from POS quantity. Preserve existing received-Client/POS and Sisa Cutting columns as distinct concepts; existing `sisaCutting = totalCutting - wo.quantity` cannot be relabeled as planned delta.

Cutting submit requires authorized user, current preparation ready, relevant finalized/valid marker coverage policy, valid planned variation reference, actual integer quantity under existing positive-cut policy, PIC/date and at least one successfully uploaded photo linked to this result. Never accept an arbitrary external URL as proof of a successful upload. Validate allowed media type/size/object ownership and confirmed attachment reference server-side using the reviewed media contract. Photo upload failure blocks cutting submission (unlike optional product-photo warnings). Existing historical results without photos remain readable; do not fabricate evidence/backfill readiness.

Persist result + evidence association + status effects atomically or through a reviewed recoverable transaction boundary. Disable double submit; exact operation/readback after timeout resumes the same result, not duplicate records. If media upload succeeds but DB save fails, expose retry and use durable cleanup for abandoned media. After success refresh exact result/snapshot and derive real status; do not claim success based only on upload or optimistically increment totals. Existing month-final, invoice, locked-record and role protections apply to create/update/delete as relevant.

## 10. Exact integration map (existing seams, not new schema promises)

| Concern | Current path / symbols | Required bounded change / preserve |
|---|---|---|
| Navigation | `src/data/mockData.ts::navGroups`, `src/components/Layout/NavMain.tsx`, `AppSidebar.tsx`, `src/types/index.ts::ModuleId`, `src/App.tsx::currentViewState` / view rendering | Add Sampling module through state-driven navigation, proposed ID `sampling` (new, not existing route). Do not invent `/sampling` router semantics; current production selection is `production-monitoring`. Add specialized render exclusion from generic DataTable. |
| Production entry point | `src/pages/ProductionMonitoring.tsx`, `src/components/Production/CreateOrderDetail.tsx` | Keep ALL → Kanban → New → Create New Order shell and draft discussion; do not resurrect standalone Order Entry navigation. |
| Saved detail | `src/components/Production/KanbanCardDetail.tsx`, `LifecycleStepper.tsx`, `OrderLifecycleResult.tsx`, `src/lib/kanbanLifecycle.ts` | Add Preparation/Cutting details inside Progress; retain opt-in discussion, future-stage disabled navigation and current-data refresh. Stepper clicks remain view navigation, not mutations. |
| Shared guarded form | `src/components/OrderEntry/OrderEntryDialog.tsx` (React Hook Form/Zod, `readOnly`, `structureLocked`, `pendingStart`) | Add client-filtered sample selector, snapshot preview and separate plan inputs in shared create/saved form; preserve existing canEdit/structure locks and eight component validation. |
| Order IO / contract | `src/services/productionOrders.ts::save/fetchById/fetchAll`, RPC names `order_entry_save/get/list`; `src/types/pipeline.ts::OrderEntrySaveInput`, `OrderEntryDetail`, `ProductionOrderVariation` | Parent designs verified authoritative snapshot/plan handoff; update read/write contracts together, never stuff plan into quantity. |
| Save/start retry | `src/lib/startSavedProductionOrder.ts::startSavedProductionOrder`, `src/services/workOrders.ts::pullFromProductionOrder` → `pull_production_order_to_konveksi` | Preserve saved-ID retry/idempotency, stable source order/variation mapping; no duplicate snapshots on Pull retry. |
| Status and grouping | `src/lib/productionStatus.ts::deriveStatus/monitoringProductionStatus/deriveVariasiStatuses/validateStatusTransition`, `src/lib/kanban.ts::buildKanbanGroups`; `ProductionMonitoring.tsx::decoratedWO` and drag handlers | Preparation-aware projection is required; review every transition and list/board consumer. Preserve invoice terminal state, least-advanced grouping, existing POS-based finish guards. |
| Cutting UI | `ProductionMonitoring.tsx::cuttingQueueWO/cuttingQueueColumns/cuttingHistoryRows/cuttingHistoryColumns/handleInputCutting` | Current queue is `derivedStatus === 'NEW'`; replace eligibility for preparation-enabled Cutting inside Progress. Replace bare numeric-save bypass with guarded photo-backed form. Preserve legacy visibility separately. |
| Cutting IO / consumers | `src/services/cuttingRecords.ts::create/fetchAll/fetchByWorkOrder/remove`, `src/types/pipeline.ts::CuttingRecord`; `src/pages/SewingEntryForm.tsx` | Extend existing record contract and authorization boundary; preserve downstream upstream-quantity meaning/cardinality. Do not duplicate results. |
| Client/PIC lists | `src/services/registerClient.ts`, `src/services/registerPenjahit.ts` | Reuse identities; do not authorize by matching labels or assume all PICs are Penjahit. |
| Media | `src/services/r2Storage.ts::uploadToR2/publicUrlFor`, `src/lib/r2.ts`, `worker/src/`, `src/services/permanentDeletion.ts` | Reuse authenticated Worker `/sign/upload` flow; parent reviews bucket/path allowlists and proof association, not public URL presence. Do not overwrite product-photo semantics for cutting evidence. |
| Existing finance | `src/services/autoInvoice.ts::syncWorkOrderStatus/ensureInvoiceForProductionOrder`, `src/services/invoices.ts`, `src/pages/InvoicingPage.tsx`, `src/components/Invoice/InvoiceImage.tsx`, `src/components/Modals/PaymentModal.tsx` | Preserve mass-production invoice and payment lifecycle; add explicitly designed attempt lines only after parent finance/schema review. |
| New logical modules | Proposed `src/services/sampling.ts`, `src/services/productionPreparation.ts`; pure helpers under `src/lib/`, Sampling page/components using existing Dialog/DataTable/Badge/inputs | Names are proposed implementation seams, not evidence of files/RPCs already existing. Keep UI → services → reviewed backend boundary and pure derivation separately testable. |

### Parent-owned backend discovery checklist (before schema proposals)

Inspect live relevant order/variation/work-order, price, cutting and invoice objects, exact RPC definitions/return shapes, triggers/status synchronization, access policies/grants, final-month locks and media authorization via Supabase MCP. Resolve existing cutting cardinality and invoice foreign-key/uniqueness assumptions rather than trusting comments. Review all direct-write/import/delete routes that could bypass readiness/evidence or invoice-attempt uniqueness. Require server-derived actor, explicit allowlists, revision checks, idempotency, transactional handoffs and audited correction. Migration order/rollback/backfill and legacy rollout policy are parent deliverables; this document contains no guessed SQL.

## 11. Decision gates (do not silently choose business rules)

| Gate | Needed answer / safe boundary |
|---|---|
| D1 Authorization | Map “admin” to actual existing role/accounts; define request/draft/plan/readiness/marker/finalize/billing permission matrix. Owner decision recording is approved; no automatic expansion. |
| D2 Attempts/revisions | Confirm single active attempt policy, request header projection, decision corrections and completed BOM supersession semantics. Preserve history and existing snapshots regardless. |
| D3 Marker coverage | Single/multiple lays, repeated composition, color/fabric segregation, partial coverage and what makes marker readiness/finalization sufficient for each variation. No global checkbox may authorize uncovered cutting. |
| D4 Consumption policy | Exact waste/allowance basis, included/excluded length, units/conversions, mixed-size allocation, precision/rounding and which estimate lines are replaced at finalization. Calculator/finalize blocked pending answer; measurement drafts can be built. |
| D5 Corrections | Who can unready/reopen marker or correct actual cuts after downstream use, and required audit/reason/version behavior. Reject unsupported edits instead of silently mutating. |
| D6 Finance | Sampling charge model, invoice kind/numbering, cross-code grouping, tax/discount/income rules, void/credit/rebill and permissions. Attempt billing must not reuse <=10 PCS classification automatically. |
| D7 Legacy rollout | Which existing orders adopt mandatory sample/preparation, treatment of missing plans/photos, start eligibility and staged deployment. Existing records remain readable; do not infer historical approval/evidence. |

The feature is implementable in bounded slices, but calculator, billing and security-sensitive mutations are not release-ready until their respective gates and MCP inspection are resolved. Do not claim the whole feature ready solely because an early UI slice passes.

## 12. Bounded implementation slices and ownership

1. **Parent: discovery/contract checkpoint.** MCP inspect and record authoritative objects, permission matrix and D1–D7 decisions; choose migration and backwards-compatible service contracts. Acceptance: reviewed invariants, transaction/revision/idempotency boundaries and rollout plan. No giant “implement everything” delegation.
2. **Sampling domain + read/draft UI.** One bounded worker owns Sampling types/pure lifecycle helpers/page/service adapter against parent contracts. Request code, manual attempts and history; approval/confirmation mutations only after parent guards exist. Acceptance A1–A6; finance excluded.
3. **Parent-owned BOM handoff; bounded form worker.** Parent owns authoritative snapshot operation; worker wires selector/preview and separate variation plans into existing shared form and retry flow. Acceptance A7–A11; no status/finance rewrite.
4. **Preparation/status integration.** One bounded worker owns pure readiness/projection helper plus existing Progress/queue composition; parent owns server readiness guards and transaction. Acceptance A12–A16 and regression on least-advanced/invoiced behavior. No cutting results fabricated.
5. **Marker measurement first; calculator after D3/D4.** Implement explicit measurements/coverage drafts and tests. Separate reviewed calculation/versioned-finalize slice; no automatic price/stock effects. Acceptance A17–A20.
6. **Photo-backed cutting.** Extend existing CuttingRecord UI/service path and media association under parent-reviewed server contract; migrate all read consumers compatibly. Acceptance A21–A25. No parallel cutting table or multi-event rewrite.
7. **Parent-owned finance contract; bounded invoice presentation.** Implement attempt charges and atomic invoice links only after D6/live inspection; delegate line selection/rendering tests separately. Acceptance A26–A29 plus legacy finance regression.
8. **Parent integration/release verification.** Verify cross-module contracts, migrated permissions, authenticated transactions/concurrency and existing final-month/invoice protections. Promote glossary/context/project updates separately; this documentation task intentionally leaves those files untouched.

## 13. Acceptance tests

Each backend invariant needs real API/permission testing in a parent-approved environment, not just a disabled UI control. Fixture success is not live persistence proof.

| ID | Given / when | Required result |
|---|---|---|
| A1 | Create request, double-submit and retry ambiguous response | One stable code/request; Request lane; no duplicated numbering/allocation. |
| A2 | Request exists, no attempt action | No automatic attempt created. |
| A3 | Start attempt, record rejection | Progress + Rejected badge, history retained, billable eligibility retained. |
| A4 | After rejection explicitly create next attempt | Same sample code, distinct attempt; old rejection unchanged. |
| A5 | Approve attempt, save BOM without confirming | Waiting Confirmation, not selectable for production. |
| A6 | Confirm exact valid BOM / try stale BOM, rejected attempt or unauthorized caller | Valid approved revision Completed; others fail without state mutation. |
| A7 | Select Client then query samples | Only eligible matching-client samples shown; crafted cross-client/stale selection denied server-side. |
| A8 | Switch Client while previous list is loading | Old selection cleared; late response cannot restore incompatible selection. |
| A9 | Create order from confirmed BOM, then revise sample | Order snapshot remains unchanged; new order can explicitly choose new eligible revision. |
| A10 | Enter planned qty while POS qty absent or later changes | Plan persists independently; POS received value/Need Up POS/completion rules unchanged. |
| A11 | Save succeeds, Pull/start fails, then retry | Same saved order/variation/snapshot identities; no duplicate create or missing plan mapping; existing price/structure guards remain. |
| A12 | Start preparation-enabled order with no cuts | Progress / Preparation in board, list and detail; no fake cutting record. |
| A13 | Set 1–2 readiness items or omit PIC/date/evidence | Still Preparation or validation error; cutting API denies execution. |
| A14 | Persist all three valid ready items | Automatically Progress / Cutting; actual qty/photo/execution date remain absent. |
| A15 | Bypass UI via direct cutting write/import when unready | Server denies; no result/status partial mutation. |
| A16 | Mixed variants, legacy order, Invoiced order | Least-advanced grouping preserved; no stale fallback NEW for enabled readiness; no downgrade of Invoiced or invention of legacy readiness. |
| A17 | Invalid dimensions/layers/composition, unknown variation or incompatible units | Clear error; no numeric consumption/finalization. |
| A18 | Approved D4 examples for mixed-size marker and explicit zero/nonzero waste | Independently computed expected results match exact approved policy; no waste double counting or nesting claim. |
| A19 | Concurrent/stale marker finalization | Expected-version guard rejects loser; one authoritative revision with provenance. |
| A20 | Finalize consumption for order A then reopen/revise | Only A's relevant snapshot version affected; source sample, order B, prices/invoices/KPI untouched. |
| A21 | Ready variation, actual quantity entered but photo fails/missing | Cutting submit fails; no actual record/status update. |
| A22 | Photo-backed valid cutting submit | Existing CuttingRecord extended; adjacent plan/actual/signed delta; readback confirms exact target/evidence. |
| A23 | Timeout/retry/concurrent cutting submit | No duplicate result; existing single-result readers/downstream Sewing total remain correct. |
| A24 | No actual result or missing historical plan | Display unknown actual/delta; no fake zero or POS-derived planned delta. |
| A25 | Locked/invoiced/final-month/unauthorized correction or delete | Existing applicable server protections still deny; media cleanup does not erase active evidence. |
| A26 | Rejected and approved attempts selected for same-client invoice | Both eligible billable units; explicit lines retained, no approval-based discount/removal. |
| A27 | Same attempt billed concurrently or retried | One active invoice link/charge only; consistent totals and exact-ID readback. |
| A28 | Mixed-client selection or unsupported credit/rebill request | Denied rather than applying guessed finance rules. |
| A29 | Existing <=10 PCS production order and normal mass order invoice/payment | Existing classification/grouping/code/payment behavior preserved; neither auto-creates Sampling Request/Attempt. |

### Verification plan

- Node tests use the repository's native TypeScript runner: `node --test --test-concurrency=1 tests/*.test.ts`; no Vitest or invented `npm test`. Add focused pure tests for sampling transitions, eligibility, snapshot immutability, readiness projection, marker policy and planned/actual delta; use relative `.ts` runtime imports where required by existing tests.
- Extend/regress existing `tests/productionStatus.test.ts`, `tests/kanban.test.ts`, `tests/kanbanLifecycle.test.ts`, `tests/productionOrderSaveFlow.test.ts`, `tests/startSavedProductionOrder.test.ts`, `tests/productionOrderNavigation.test.ts`; locate relevant invoice/media/permission tests before touching those slices.
- Run focused tests after each slice; record build (`npm run build`), TypeScript (`npx tsc -b`), scoped ESLint and full-suite exit statuses separately. Dirty baseline failures must be distinguished from introduced failures, not erased.
- Browser fixture of real components with mocked services: Sampling lanes/manual attempt, stale Client response, embedded plan fields/locks, Preparation→Cutting with no result, required photo failure, adjacent columns, pending/error/retry, narrow viewport/keyboard. Do not use marketing reference data in operational views.
- Parent-approved authenticated/API verification: role matrix, direct-write/import bypasses, final-month/invoice locks, double submit/concurrent approval/snapshot/finalize/invoice, upload + DB failure recovery and exact readbacks. Never use guessed credentials or write live data as an incidental smoke test.

## 14. Documentation task completion boundary

This artifact is a source-grounded spec/integration map only. Application code, database state, migrations, dependencies, glossary/context/project files and existing dirty edits are untouched by this task. Implementation tests/build/browser/live permissions have not been executed for a feature that is not yet implemented. Parent must resolve marked decisions and inspect MCP before declaring those slices ready.
