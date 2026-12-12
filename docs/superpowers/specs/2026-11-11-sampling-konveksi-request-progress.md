# Sampling konveksi — richer Request and Progress

## Approval

User approved the supplied screenshot adaptation, one material source per Request, Progress drafts with notes/evidence required before Waiting Confirmation, and direct implementation with installed dashboard primitives without a Figma gate for this task. This supersedes copying the reference's seven-stage internal-client workflow. Production lifecycle and local API work are separate.

## Visible contract

Four stages: Request → Progress → Waiting Confirmation → Completed.

Use existing wide two-panel overlay: reference attachment/identity left, stage form and stepper right, bounded internal scroll and stable save footer. Request: product, sample size, request date, system sample code and attempt identity, Client selection and derived Kode Client, material source, material information/quantity/unit, extra-item details. Vendor becomes Client; Brand becomes Kode Client. No Perusahaan or Nama Penerima. Preserve existing issued identifiers; do not copy reference SMPL generation or invent a second automatic version counter.

One source for the whole Request: KONVEKSI uses actual active material catalog dropdown and snapshots category/unit; CLIENT uses manual material name/identity, category and unit. Requested fabric quantity is not a per-piece BOM quantity. Preserve original unit; do not silently label YARD values as meters or convert without a specified rule. Request material source must not silently reinterpret existing BOM revisions or rewrite historical snapshots.

Progress shows earlier attempt review context, Catatan Pengerjaan, and Bukti Pengerjaan Sampel (Foto/Video). No Status Item field. Allow incomplete saved drafts. Sending to Waiting Confirmation requires nonblank work notes and at least one successfully persisted photo/video reference. Failed uploads must not advance stage. Preserve authenticated recorder separately from execution facts, stable mutation keys and held-intent retry/navigation guards.

## Confirmation semantics

Live MCP inspection found that current decision(APPROVED) moves PROGRESS to WAITING_CONFIRMATION and BOM confirm moves it to COMPLETED. This conflicts with the approved submit-before-client-decision requirement. Add an explicit submit-progress boundary; client decision belongs after submission. Rejected attempts remain stored and billable, retry stays manual under the same request code. Completed must continue requiring approved attempt and confirmed BOM; do not silently remove existing production eligibility prerequisites. Prior legacy attempts without work evidence must remain readable and must not receive fabricated evidence or inferred dates.

## Persistence and verification

Current live requests persist only client/product identity and lifecycle; attempts persist lifecycle/decision but no work note/media. Extend real database contracts, strict projections/receipt validators and services together. Use Supabase MCP for cloud operations. Standalone local Excel PostgreSQL is not the application's backend; do not switch frontend or seed production data there as a substitute.

Required verification: Request save/readback with real material choice/manual input; source/category/unit snapshots; Progress draft replay; incomplete submit rejection; successful media save then submit; client approve/reject and manual retry; BOM confirmation and production eligibility unchanged; Finance permissions and denied-role tests; delete tombstones and old receipts preserved; previous/current navigation without mutation; focused tests/lint/typecheck/build. Label mocked browser, transaction-local auth tests and real authenticated media E2E separately. No deployment or completion is claimed by this specification.
