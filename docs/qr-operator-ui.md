# QR operator UI — off by default in production

The authenticated **Stasiun QR** route (`/qr-operator`) is available in Vite development. Production builds require `VITE_QR_OPERATOR_READY=true`. The flag does not grant operator authorization. Use the existing Supabase public URL/key and session; Selesai Jahit also needs the HTTPS Worker origin in `VITE_R2_SIGN_ENDPOINT`. The demo and manual forms remain separate.

Both stations use the camera to scan the product, then the tailor sticker. **Only Selesai Jahit records video.** Finishing starts with PIC selection. Camera access requires a secure origin and permission; the scanner loads `jsqr` when native `BarcodeDetector` cannot read QR.

- The station reads `/scan/<uuid>` links using the current step to determine the expected kind. It also recognizes legacy `KONVEKSI:QR:1:PRODUCT:<UPPERCASE_UUID>` and `KONVEKSI:QR:1:TAILOR:<UPPERCASE_UUID>` payloads and configured customer fragment links. It never navigates to a scanned URL. `qr_operator_product_check` checks the piece before the tailor scan.
- `qr_operator_pair` takes `p_station`, `p_product_token`, `p_tailor_token`, `p_finishing_pic_id`. Sewing supplies null for PIC; Finishing supplies the separately selected active Finishing employee ID; the existing authenticated `register_penjahit` read supplies choices, not authorization. SQL verifies station, batch, piece and employee eligibility. The pair response identifies `{stage, orderId, workOrderId, variationId, serial, tailorId, tailorCode, finishingPicId}` and may include display names, color and size.

## Finishing — no recording

After verifying the pair, the camera closes. **Simpan Finishing** calls `qr_operator_finish({ p_product_token, p_tailor_token, p_finishing_pic_id })` with the verified values. No video reservation, recorder, upload or finalize call is involved. The RPC requires Selesai Jahit for the same piece and tailor, and a distinct eligible Finishing PIC.

The receipt contains the matching identity above (`stage: 'finishing'`), `actorId`, `recordedAt` with time zone, `projectionId: QR-FINISHING-<uuid>` and `quantity: 1`, without `reservationId`. A second click while saving shares the request. If the response is lost, the same button retries with the same arguments and recovers the same receipt. **Scan produk berikutnya** clears the two scans but keeps the station and PIC.

Saving Finishing triggers automatic publication of the Sewing video, not a separate operator action. Publication failures go to the Owner alert. New Finishing rows have no video button in Riwayat Laporan. Older Finishing recordings remain playable when authorized.

## Selesai Jahit — video evidence

- `qr_operator_reserve_video` takes the four `qr_operator_pair` arguments plus `p_content_type` and `p_size_bytes`. Receipt: `{reservationId, contentType, sizeBytes, expiresAt, state}`. The browser accepts a nonempty MP4/WebM clip of at most 20 MiB, then posts raw bytes with the actor’s Bearer JWT and base MIME to `POST /qr-evidence/video/{reservationId}`. It only accepts a matching HTTP 200 `{reservationId, verified: true, contentType, sizeBytes}`. Worker performs authoritative container validation, byte count and R2 attestation; there is no playback URL.
- Only after validating the Worker receipt, the service calls `qr_operator_finalize({ p_reservation_id })`. It validates the JSONB receipt's reservation, actor, order/work order/variation, serial, stage, tailor, `finishingPicId: null`, `recordedAt`, `projectionId: QR-<reservationId>`, and `quantity: 1` before displaying `Pcs #N tersimpan`. The same finalize RPC on the same reservation reconciles an ambiguous response without reserving or uploading again.
- The draft Blob stays in tab memory, including the preview during retry. Retry reserve only while an unknown pending slot can still be recovered; once known, reuse the same reservation. The app blocks sidebar navigation and voluntary logout, restores the operator route on in-app history navigation while work is unresolved, and asks the browser to warn on unload. A forced logout, account change or completed reload can still destroy the tab-only draft; no private video is stored on disk or in browser storage.

## Verification and launch blockers

`node --test tests/qrOperator.test.ts` checks the adapter. With Playwright installed or `PLAYWRIGHT_MODULE` pointing to its entry, run `CHROME_PATH=/path/to/chrome node tests/qrOperator.browser.ts`. The isolated fixture exercises camera decoding, Sewing recording and upload recovery, and a lost Finishing response followed by retry and the next scan. It does not verify a physical camera, live database grants, R2 or production persistence.

Before enabling production, verify operator grants, the station RPCs including `qr_operator_finish` (`20261228234500_qr_finishing_without_video.sql`), SQL release gates and the private Worker/R2 configuration on the intended target. Upload attestation alone is neither a saved production report nor customer publication.
