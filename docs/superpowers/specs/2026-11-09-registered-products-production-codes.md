# Registered Products and New Production Codes

Date: 2026-11-09  
Status: accepted business specification; implementation and historical application gated by live discovery and migration-map approval.  
Scope: Register Produk, shared Sampling/Production product identity, new internal production-code allocation, and safe historical recoding.

## 1. Authority and delivery boundaries

This document records the approved decisions supplied for this task. It does not claim that the required schema, constraints, RPCs, permissions, data mappings, or UI already exist. Repository migrations and TypeScript contracts are evidence of intended/checked-in behavior, not live database state.

The parent implementation owner retains database architecture, exact schema, security decisions, Supabase MCP discovery, and migration application. This documentation task performs no code or database writes, installation, environment change, commit, or deployment. `project.md` updates belong to the parent.

Before database design or application, inspect the configured target and relevant live objects through Supabase MCP, as required by `AGENTS.md`. Do not substitute ad-hoc SQL clients. Resolve permission-filtered metadata before interpreting an empty result as object absence.

Reading context: [domain rules](../../agents/domain.md), [CONTEXT](../../../CONTEXT.md), [GLOSSARY](../../../GLOSSARY.md), [identity ADR](../../adr/0002-order-variation-and-production-code-identity.md), and [Sampling design](2026-11-07-sampling-preparation-design.md). This specification governs the newly approved registered-product and internal-code rules; it does not replace unrelated lifecycle, billing, readiness, or settlement rules in those documents.

Discovery evidence supplied by the parent: `deleg_37a58562/task-0.log` (profile cache delegation transcript). Its output is abbreviated; use the source paths below and parent live inspection rather than treating truncated transcript fragments as complete evidence.

## 2. Accepted domain decisions

### 2.1 Registered product

A **Registered Product / Produk Terdaftar** is a reusable product identity belonging to one Client, identified within that Client by the existing **Product ID** business value. It is not an Order Produksi, a sample attempt, a BOM revision, or a color/size variation.

- Product identity is Client + existing Product ID. Do not derive identity from product name, selected sample, or a production-code string.
- Product ID is distinct from the generated `P` sequence. Preserve existing Product IDs; registration is not permission to renumber them.
- The same Product ID belonging to different Clients represents different registered products.
- A registered product may have multiple sample requests/attempts and multiple BOMs/revisions. It must not be constrained to exactly one sample or BOM.
- Sampling and Production select the same registered-product identity. A sample choice is not a second independent source of product identity.
- Reuse `master_products` after parent live inspection of its suitability, ownership, keys, constraints, consumers, and policies. Do not introduce a parallel product master on an assumption that the existing one is absent or unsuitable.
- Existing master fields and records must be preserved. Exact new fields/relationships are a parent-owned contract, not invented by this specification.

### 2.2 Register Produk workflow and permissions

Add **Register Produk** as a reachable sidebar module. Owner, Inventory, and Finance may create and edit registered products. This approval does not grant permanent deletion, billing, production advancement, or unrelated master-data permissions. Other roles receive no new create/edit rights; existing authorized reads elsewhere must not be accidentally revoked.

Use the existing application shell, table/form conventions, and shadcn primitives. The user explicitly approved direct implementation without Figma for this Register Produk feature. This waiver does not extend to unrelated UI work.

The registration workflow must identify the Client and existing Product ID, show the automatically assigned product sequence, and support selecting the saved product in both Sampling and Production. Duplicate registration for the same Client + Product ID must not create competing identities or allocate another `P`. Concurrent creation must enforce this at the authoritative boundary, not only through a picker filter.

Edits to descriptive product data must not renumber the product or rewrite historical snapshots. The permitted behavior for changing Client or Product ID after references exist must be resolved in the persistence contract; do not silently merge, split, or reassign referenced products.

## 3. Approved code contract

Canonical example: **`PO/02-CSC/2610/P001/B01/G0001`**. The user subsequently corrected P to a minimum of three digits; earlier P01 examples below are superseded by P001.

| Segment | Meaning and source | Scope / rule |
|---|---|---|
| `PO` | Internal production-order prefix | Preserve literal prefix. |
| `02-CSC` | Existing Client code represented in the production code | Pad the numeric prefix to at least two digits; preserve the nonnumeric identity/suffix and leave the Client master value unchanged. |
| `2610` | Period in `YYMM` order | October 2026, not `MMYY`. Historical period rule is in section 6. |
| `P01` | Automatically assigned registered-product sequence | Per Client, attached to Client + existing Product ID; minimum three numeric digits. |
| `B01` | Internal production batch/order sequence for that registered product | Starts at 1 per registered product; minimum two numeric digits; never resets by month/year. |
| `G0001` | Overall production-order sequence for the Client | Starts at 1 per Client; minimum four numeric digits; never resets by month/year or product. |

Widths are minimums, not fixed field lengths. `P100`, `B100`, and `G10000` expand naturally; never truncate, wrap, or reset to satisfy display width. Only the displayed/embedded numeric prefix of the Client code is padded. Do not overwrite `register_client.code`, normalize unrelated identifiers, guess malformed Client tokens, or silently collapse distinct Client codes. Live invalid/ambiguous prefixes require an audit finding and explicit resolution.

`P` is assigned automatically for the registered-product identity, not manually typed on an order and not reallocated on sample/BOM creation. It remains stable when the same registered product is reused. Existing-master backfill order, any historical `P` assignments, and handling of missing/ambiguous product identities must be recorded and approved in the migration map; do not claim the B/G chronology rule alone resolves those questions.

### 3.1 Allocation boundary and invariants

- Allocate `B` and `G` atomically at the **first successful order save**, not at preview, dialog open, sample selection, Pull, production start, invoice generation, or registration.
- A preview reserves nothing and is not authoritative. The committed save response is authoritative.
- A rejected/rolled-back first save must not leave a committed allocation. A committed save whose response is lost already owns its allocation; retry recovers the same order/code.
- Edits and retries must not increment `P`, `B`, or `G`. Retrying start/Pull after the parent order was saved is not another order save.
- Deleting or cancelling a successfully saved order never makes its numbers reusable. Retain enough allocation/tombstone history to enforce non-reuse without resurrecting deleted business data.
- Concurrent saves for one product get distinct B values and distinct Client G values. Different products for the same Client have independent B sequences but share the Client G sequence.
- A period change does not reset P/B/G. An ordinary edit must not recode an existing saved order when time advances.
- Allocation and uniqueness must be enforced by the authoritative server transaction, including legacy/direct write paths capable of bypassing a new RPC. Do not implement sequence allocation by client-side `max + 1`.

For a new order, YYMM follows its production date. The production date defaults to today in Asia/Jakarta and may be backdated before the first successful save. After the code is issued, the production date is immutable. It is not necessarily the first-save timestamp. The accepted historical fallback remains Asia/Jakarta.

The user approved the two audited historical mappings, with the corrected three-digit product sequence: `PO-25991f3c` (Mira Top) → `PO/01-LVU/2610/P001/B01/G0001`; `PO-21ef3e1d` (Ble Pants) → `PO/02-CSC/2610/P001/B01/G0001`. Dependency verification and safe transactional application remain required; approval does not mean the rows were changed.

### 3.2 Distinct external code

**Kode Produksi Client** remains an independent external reference. Its existing first-batch `00` / next-batch `01` meaning is not changed by internal `B01` / `B02`. Do not derive, synchronize, validate, or rewrite the external Client batch number using the new internal B sequence. Work Code remains variation-level identity, not the new order code.

## 4. Sampling and Production integration

1. Registration yields one reusable registered-product identity.
2. Sampling selects the Client and that registered product; repeat samples and BOM revisions remain attached to that product without allocating a new P, B, or G.
3. Production selects the same registered product and, where required by the current workflow, an eligible Completed sample and its exact confirmed source revision.
4. Revalidate Client/product/sample agreement and source eligibility at the authoritative save boundary. A stale picker, renamed product, changed BOM, or concurrent sample revision must not bypass the guard.
5. Preserve the existing sample-derived order snapshot, source IDs/revisions, nested values, readiness checks, and deletion blockers. A product reference supplements provenance; it does not replace the immutable selected-source snapshot or imply all samples are eligible.
6. Preserve the existing split between saved parent order and start/Pull. If save succeeds and start fails, recover the saved ID/code and retry only the outstanding action.
7. Historical order and sample records lacking an unambiguous registered-product link must be reported for review, not linked by approximate name or silently assigned the first matching product.

Do not use registration to expand Sampling permissions, auto-complete attempts, approve BOMs, fabricate quantities, or create finance records. Existing stage, role, and invoice guards remain in force.

## 5. Known repository integration seams

These are discovery pointers, not assurances about live objects:

| Seam | Required implementation review |
|---|---|
| `src/services/masterProducts.ts`, `src/App.tsx` | Existing `master_products` IO, existing master views and deletion consumers; reuse rather than create a competing catalog. |
| `src/components/Layout/AppSidebar.tsx`, `src/App.tsx` | Reachable Register Produk navigation, route composition, explicit role gates. |
| `src/components/OrderEntry/OrderEntryDialog.tsx` | Current Product ID input/last-price lookup and eligible sample selection must become one consistent registered-product workflow. |
| `src/services/productionOrders.ts` | `production_code_preview`, save/readback, actor-scoped action lookup and ambiguous-write recovery. |
| `src/services/sampling.ts`, `src/types/sampling.ts` | Registered-product relationship without collapsing requests, attempts, BOMs or revisions. |
| `src/lib/kanban.ts`, `src/lib/poJump.ts` | String-keyed grouping/navigation and potential historical duplicate-code ambiguity. |
| `src/services/productionDiscussions.ts` | Thread identity currently tied to `product_note`; mapping must preserve thread ownership and attachments. |
| `src/services/planningProduksi.ts`, `src/services/targetJahitDetail.ts` | Copied production-code fields and ID links; no orphaned assignments, targets, history or settlement reads. |
| `src/pages/RegisterHargaPage.tsx`, `src/services/staffDebt.ts` | Product/code-keyed prices and lookups; preserve per-order prices and do not merge prices through ambiguous old codes. |
| `src/services/autoInvoice.ts`, invoice rendering/payment services | Invoice grouping and historical code presentation must remain stable. |
| `supabase/migrations/2026-11-08-sample-order-idempotency.sql` | Historical receipt payload/result snapshots and replay semantics. Inspect live definitions before migration design. |

Search all code-string and stable-ID consumers, including JSON provenance, deletion previews/tombstones, exports, search/filter caches and media metadata. A foreign-key-only audit is insufficient.

## 6. Historical migration: audit mapping before application

All historical orders are in scope, **including invoiced orders**. This is not authorization to apply an automatic rewrite before ambiguity is resolved.

### 6.1 Read-only inventory and mapping artifact

Using the approved database interface, the parent must produce a complete, reviewable old-to-new map keyed by stable order ID, never by old code alone. Include:

- Order ID, exact old code, Client ID and exact master code, proposed display-normalized Client segment.
- Existing Product ID and proposed registered-product/master identity; proposed P and its assignment evidence.
- `created_at`, chronological sort key, lifecycle/cancellation/deletion evidence where retained, and dependent work-order/variation IDs.
- Chosen period, source (`valid old code period` or `created_at Asia/Jakarta`), parse status, and any disagreement with creation date.
- Proposed B, G, full new code, collision results, and ambiguity/blocker status.
- Referencing rows/JSON/receipts and proposed treatment; invoice IDs, issuance state, and exact historically issued code.
- Alias records needed, resolution/approval notes, and mapping/version fingerprint for apply and readback reconciliation.

Do not include invented live counts or rows in this document. Account for every inventoried order, every duplicate/collision, and every unresolved identity. Missing Client/product/date, malformed period, duplicate master identity, old-code collision, and missing deletion history are explicit blockers, not default values.

### 6.2 Deterministic historical rules

- Sort historical orders chronologically by `created_at`, then stable order ID as tie-breaker; pin the exact ordering semantics in the reviewed mapping.
- Assign B in that order within each resolved registered product, starting at 1; assign G within each Client, starting at 1. Include cancelled and invoiced retained orders; lifecycle status is not permission to recycle an allocated number.
- Recover retained deleted-order allocation/tombstone history before seeding future counters. Missing history is an unresolved non-reuse risk, not proof that a number is free.
- Choose YYMM from a **valid old-code period** when available; otherwise derive it from valid `created_at` in **Asia/Jakarta**. Record which rule was used. Preserve the original token and explicit parser/format evidence; do not reinterpret a malformed token merely because it resembles a date.
- Missing/invalid creation timestamps block chronological allocation and require explicit resolution. Do not silently use migration time.
- Historical P identity/allocation must be reviewed separately where existing master identities are incomplete or collide.
- Seed future allocation from the approved historical allocations and retained non-reusable history, not from the number of currently visible active rows.

### 6.3 Dependency and immutability policy

Internal historical recoding may proceed only after the complete map and dependency actions are approved. **Issued invoices retain their old production codes immutably**. Use aliases to connect old issued codes to the canonical order/new code; never regenerate an issued invoice using a mutable current-code join that silently changes its displayed business reference. Preserve invoice numbers, amounts, payment references/evidence, exports and issuance snapshots.

Aliases must be anchored to stable identities and preserve ambiguity when one old string historically identified multiple orders; do not declare an old-code-only lookup globally unique without evidence. Canonical code search and historical reference search must reach the correct order without merging orders or invoice lines.

Required migration dependency coverage:

- Parent order and child Work Orders: consistent canonical identity while retaining stable IDs and variation membership.
- Discussion threads: no lost comments, merged threads, or leaked cross-order discussion through a shared old string.
- Planning and Target Jahit: stable assignments and targets, correct copied/display codes, unchanged quantities and settlement sources.
- Register Harga and pricing: explicit handling of code/Product-ID keyed records, no unintended tariff merge or monetary change.
- Invoices: immutable issued references via snapshots/aliases; any historical invoice lacking a reliable snapshot must be investigated before application.
- Create/action receipts: preserve exact actor/key/input replay validation. Decide whether recovery returns the original receipt representation plus alias or current canonical aggregate; never invalidate identical retries, create a second order, or increment counters because an old response contains an old code.
- Deletion tombstones: preserve terminal deleted state and non-reusable numbers; delayed replay must not recreate a deleted order.
- Sampling snapshots: preserve selected source IDs/revisions and immutable nested payloads; product/code changes must not disable snapshot guards or rewrite provenance silently.

Do not edit signed/issued historical artifacts merely to make string joins agree. Any necessary internal dependency rewrite must be explicitly listed in the map and verified against the exact target after application.

### 6.4 Application gate and cutover

Before applying: resolve all ambiguity, obtain mapping approval, verify exact live constraints/functions/RLS/grants/triggers and all bypass paths, define rollback/reconciliation, and coordinate writes during cutover. New allocations racing a historical rewrite must not reuse numbers or invalidate the approved map. Exact locking/transaction design belongs to the parent.

After application: read back each mapped target and dependency, reconcile inventory and mapping totals programmatically, verify collision absence, immutable issued-invoice codes and receipt/snapshot behavior, and only then enable new allocation/UI. An RPC success message alone is not readback evidence. Preserve an audit artifact tying applied rows to the approved mapping version.

## 7. Acceptance tests

These are required future checks, **not tests executed by this documentation task**.

| ID | Scenario | Expected result |
|---|---|---|
| RP-01 | Owner, Inventory and Finance each create/edit a registered product | Allowed by both reachable UI and server; unauthorized roles cannot write by calling the boundary directly. No new deletion/billing rights. |
| RP-02 | Register the same Client + existing Product ID twice, including concurrent requests | One registered-product identity and stable P; no competing product or second P allocation. |
| RP-03 | Same Product ID under different Clients | Independent product identities and per-Client P sequences. |
| RP-04 | Multiple samples/attempts/BOM revisions for one registered product | All valid relationships retained; product P unchanged. No B/G consumed. |
| RP-05 | Select product in Sampling and Production | Same saved identity; mismatched Client/product/sample or stale source revision is rejected server-side. |
| PC-01 | Valid Client code with one-digit numeric prefix | Internal code pads prefix to two digits; master value and suffix unchanged. Malformed/ambiguous tokens are not silently repaired. |
| PC-02 | First successful save for first product/order of a Client in the approved example period | Canonical shape `PO/02-CSC/2610/P01/B01/G0001`; source values agree with authoritative records. |
| PC-03 | Repeat product, then another product, then cross month/year | Repeat increments B and shared Client G; new product has its own B starting at 1; no temporal reset. |
| PC-04 | Allocate beyond displayed minimum widths | P/B/G expand; no truncation, wrap or collision. |
| PC-05 | Preview/cancel dialog, validation denial and rolled-back save | No committed B/G allocation. Preview is explicitly non-reserving. |
| PC-06 | Concurrent successful saves for one product and for different products of one Client | Unique codes and correctly scoped atomic B/G allocations. |
| PC-07 | Edit, exact retry, lost response, successful save followed by failed start/Pull | Same order ID/code; no increment or duplicate. Changed actor/key/input follows existing authoritative retry rules. |
| PC-08 | Cancel/delete a saved order, then save another; replay deleted create key | No allocation reuse and no resurrection. |
| PC-09 | External Client first batch `00`, internal first batch `B01` | Both remain distinct; no external-code rewrite. |
| HM-01 | Historical orders across products/Clients with equal creation timestamps | B/G match reviewed `created_at`, then ID ordering in their separate scopes. |
| HM-02 | Valid old period differs from creation month; old period absent/invalid; Jakarta month boundary | Valid old period wins; valid fallback uses Asia/Jakarta; source recorded; unresolved dates block mapping. |
| HM-03 | Legacy duplicate old codes, missing product identity or ambiguous master records | Audit flags blockers; no apply and no accidental identity/thread/price merge. |
| HM-04 | All historical statuses, including invoiced/cancelled, plus retained tombstones | Complete accounted inventory, reviewed assignments and safe future counter seed. |
| HM-05 | Issued invoice read/render/export after canonical internal recoding | Exact issued old code remains; alias resolves correct order; monetary/payment data unchanged. |
| HM-06 | Discussion, Planning, Target Jahit and Register Harga after mapping | Exact relationships, quantities, comments and tariffs preserved with correct identity resolution. |
| HM-07 | Replay pre-migration receipt; reopen sample-derived saved order | Same logical order or terminal deleted result; no increments; immutable sample snapshot/source revision and guards preserved. |
| HM-08 | Apply/retry approved mapping and reconcile readback | No second renumbering, duplicate alias, lost dependency or count mismatch; every target accounted for. |

## 8. Implementation dependency frontier

1. **Parent live discovery and audit contract:** verify existing master suitability, role vocabulary, allocation/write paths, invoice snapshots, receipts and dependency inventory. Resolve unknown business fields/date rules.
2. **Read-only historical mapping:** enumerate all orders, candidate product links, period derivation, P/B/G and dependency actions. Stop for ambiguity resolution and approval before historical apply.
3. **Authoritative persistence/security:** implement the inspected master extension/reuse contract, product links, uniqueness, atomic allocation, idempotency and aliases without weakening existing snapshot or deletion guards.
4. **Service boundary and reachable UI:** align exact field names/units/nullability with the verified persistence contract; Register Produk and common selectors; preserve recovery of saved orders.
5. **Verified cutover and cross-module behavior:** approved mapping application/readback, counter seed, immutable invoices, receipt recovery, dependency regression checks and authenticated role-specific browser save/readback.

Independent read-only discovery and test planning may run in parallel. Database ownership and final integration stay with the parent. Do not report a callback-only panel, pure formatter tests, or an unapplied migration as delivered functionality.

## 9. Remaining unknowns / evidence limits

- Exact current `master_products` schema, Client ownership fields, Product ID uniqueness and completeness, referenced-row edit rules, policies/grants and whether suitable live objects already exist.
- Full live order count/status distribution, malformed/duplicate codes, missing Client/product identities, and deleted-order allocation history.
- Historical P mapping/backfill for unresolved products and exact accepted new-order YYMM source.
- Live invoice snapshot coverage, old-code alias ambiguity and every string/JSON-based dependency.
- Current receipt return-shape behavior, retention and compatibility after recoding; all legacy/direct mutation bypass paths.
- Actual migration locking/cutover/rollback strategy and verified readback reconciliation.
- UI design approval/waiver and authenticated browser evidence.

These unknowns gate implementation/application where relevant. They do not reopen the approved code format, per-product B/per-Client G scopes, no-reset/non-reuse rules, shared registered-product identity, or immutable issued-invoice references.
