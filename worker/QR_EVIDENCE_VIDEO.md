# Private QR video Worker contract

This is an upload-only boundary, disabled by default. There is no release, playback, signed read URL, or direct delete. The QR category is deliberately **not** a legacy logical bucket: `/media/*`, `/sign/*`, and legacy cleanup manifests cannot access it. No existing R2 bucket or limit changes.

## Browser upload

`POST /qr-evidence/video/{reservationId}` with a Supabase `Authorization: Bearer <operator session>` and raw `Content-Type: video/mp4` or `video/webm` bytes. Use a canonical lowercase UUID issued by the server. Browser MIME parameters (e.g. `codecs`) are accepted; compressed transfer via `Content-Encoding` is not. Reserve the exact base MIME and file length (1–20,971,520 bytes) before calling the Worker. The Worker ignores any caller bucket, key, path, actor ID, checksum or storage receipt. It counts the body stream independently of `Content-Length`, validates MP4/WebM container structure and a video track marker (not codec decoding, duration, or proof of what was filmed), computes SHA-256, and performs a conditional single-object write. The response is `200` with `{ "reservationId": "…", "verified": true, "contentType": "video/mp4", "sizeBytes": 123 }` only after the database confirms the exact attestation. There is no key/URL in the browser response. Replay an ambiguous response using the *same* reservation and bytes. A conflict requires reconciliation or a newly authorized reservation; it never overwrites the object.

## Required database RPCs (not included)

Use `POST /rest/v1/rpc/<name>` with JSON named arguments and the **Worker-only** server credential as both `apikey` and Bearer. SQL grants must permit execution only to `service_role`, including explicit revocation from `PUBLIC`, `anon`, and `authenticated`. The browser must not be able to write an attestation via a table, alternate RPC, or reservation mutation. The actor argument is the verified Supabase JWT subject, passed by the Worker, not by the browser.

| RPC | Exact named arguments | JSON result |
| --- | --- | --- |
| `qr_evidence_video_authorize_upload` | `p_actor_id uuid, p_reservation_id uuid` | JSON `null` when missing/denied, otherwise the reservation object below. |
| `qr_evidence_video_attest` | `p_actor_id uuid, p_reservation_id uuid, p_object_key text, p_content_type text, p_size_bytes integer, p_etag text, p_sha256 text` | The exact reservation object below with `state: "attested"` after commit, including on exact replay. No bare boolean, SQL row array, or unrelated receipt. |

```json
{
  "actorId": "22222222-2222-4222-8222-222222222222",
  "reservationId": "11111111-1111-4111-8111-111111111111",
  "objectKey": "qr-evidence-video/v1/11111111-1111-4111-8111-111111111111.mp4",
  "contentType": "video/mp4",
  "sizeBytes": 123,
  "state": "pending",
  "etag": null,
  "sha256": null
}
```

Canonical key `qr-evidence-video/v1/<reservationId>.<mp4|webm>`; the Worker rejects any other key, type, identity or out-of-bounds size. `pending` requires null ETag/hash. `attested` requires the raw unquoted R2 `etag` (1–128 alphanumeric/underscore/hyphen characters) and lowercase 64-hex SHA-256. Authorization must confirm actor ownership, eligible operator and intended production operation/QC target, and enforce revocation, a fixed 15-minute pending expiry from issuance, and immutable target/type/size/key. A pending retry requires the same operator (a refreshed JWT is fine), reservation and complete byte-identical video, and must still be within that window. An already-attested retry is read-only at storage and may recover after pending expiry only if SQL still authorizes exact replay for that operator and the object still matches. Issue fresh never-reused reservation UUIDs. Attestation must lock/recheck the reservation and relevant eligibility atomically before changing pending to attested; it rejects changes or cross-target association and permits only exact authorized replay of an attested tuple. A short pending authorization window and live eligibility recheck bound an in-flight authorization/revocation race: an unassociated private object may remain, but it is not evidence. QC must consume an authoritative attestation bound to the same business operation; a frontend flag, response copy, or raw path cannot prove evidence.

The [R2 Workers API reference](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/#checksums) documents `put` integrity checking and returned stored checksums; `head` returns an `R2Object` with the same metadata shape. The local Miniflare R2 test verifies checksum rejection, successful conditional create, duplicate refusal, and SHA-256 on recovery HEAD. The Worker requires R2's returned checksum, ETag, object size, MIME and reservation/actor metadata to match. If the create condition loses, HEAD recovers only that exact object. Already-attested reservations only HEAD/reconfirm and never recreate a missing object. Database failure after put leaves a private, unassociated object recoverable by exact retry during the authorization window.

## Before enabling

- Use the existing Cloudflare R2 service, but configure a **separate private bucket**, never the legacy bucket. Disable the bucket's `r2.dev` public URL and all public custom domains; do not grant browsers broad access, presigns, or S3 credentials. Limit writers to the Worker and controlled infrastructure. Bind it as `QR_EVIDENCE_VIDEO_BUCKET`; `wrangler.toml` intentionally ships with the binding commented out and `QR_EVIDENCE_VIDEO_ENABLED = "false"`.
- Add an R2 object expiration rule for prefix `qr-evidence-video/v1/` at **91 days** from object creation (strictly more than 90 days), with no competing shorter rule. This collects both attested objects and private orphans; actual removal is asynchronous. No immediate cleanup is exposed, so failed SQL calls, a racing retry, or a guessed path cannot delete valid evidence. Keep reservation tombstones/non-reuse and treat expired/missing bytes as unavailable. A future early cleanup requires a server-issued terminal tombstone, no in-flight writer/retry window, an immutable exact manifest key, and durable confirmation; do not extend caller-path legacy delete for this.
- Deploy and independently verify the above SQL / grants and exact response shape before setting the enable value to `"true"`. Install `SUPABASE_SERVICE_ROLE_KEY` as a Worker secret and use the matching HTTPS `SUPABASE_URL`; never place keys in Vite or frontend config. Ensure the actual app origin is in `ALLOWED_ORIGINS` and verify JWT, wrong-actor denial, conditional retry, checksum round trip, cleanup lifecycle and public-route denial on the target deployment. Missing bindings/credential, an absent authorization RPC or malformed/mismatched authorization fails closed. A missing attestation RPC cannot return success; the possibly stored orphan is handled by lifecycle.
- Do not expose playback until a separate release/read path verifies the exact target's published QC state and explicitly authorizes access. Upload attestation is not publication.
