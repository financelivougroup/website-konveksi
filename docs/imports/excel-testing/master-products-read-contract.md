# Master product scoped read contract

Implementation contract for the first same-main testing slice. This document approves a service interface, not a claim that the RPC is deployed or that any workbook row is import-ready.

## RPC

`master_products_read(p_scope, p_batch_id, p_after_id, p_limit)`

- `p_scope`: explicit `final` or `testing`; omitted service scope resolves to final, never all records.
- `p_batch_id`: null for final, UUID for testing. Unknown, unauthorized or reset batches fail closed.
- `p_after_id`: null or positive safe integer, exclusive cursor.
- `p_limit`: 200 in the client; authoritative server maximum 200.
- Response: `{scope, rows, nextCursor}`. Scope is `{kind:'final'}` or `{kind:'testing',batchId:UUID}`.
- Rows contain exactly the existing seven business fields: positive integer `id`; string `brand`, `product_id`, `product`; nullable string `category`, `status_product`, `warning_stock`. The nullable status reflects live schema rather than the older service type.
- IDs ascend strictly. Non-null continuation equals the last row ID and must advance.

`fetchAll` collects sequential pages privately and returns no partial data if a page fails. No direct-table fallback, unscoped retry or automatic widening is permitted.

## Persistence prerequisites

Authoritative ownership and exact source provenance belong to the database boundary. Public/direct reads must exclude test masters; a security-definer testing read must authorize the exact batch. All product-ID consumer writes must reject references to test masters unless their own scope is explicitly supported. The master restore trigger must not remove final tombstones for test writes. Generic deletion must not become a batch reset or create final tombstones from test records.

A batch remains immutable while active readers collect it, and reset must invalidate it rather than return a partial successful collection. Import/reset operations must lock the same parent batch and relevant dependency graph; delayed replay must not recreate reset rows. These requirements still need implementation and rollback verification through Supabase MCP before insertion.

## Application integration boundary

Both initial and refresh master reads in `src/App.tsx` must use the scoped service. No testing selection UI is introduced by the service slice. Default-final loading remains the production presentation. Testing browsing needs an explicit reachable interface, authorized scope and separate design approval or waiver before UI implementation.

## Evidence boundary

The real workbook has been extracted privately; those rows remain non-runnable raw staging, not normalized application write payloads. Existing source blockers and classifications remain unchanged. This first slice does not import production, stock movement, finance, KPI, photos or accounts.
