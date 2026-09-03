# Sunaar – Bullion extension

Manifest V3 Chrome/Edge extension for Goldybike's Arihant vendor-attempt capture. Version **0.3.0** removes entered Vendor ID/PIN credentials: the popup loads the active vendor directory from the approved collector, lets the user select a vendor name, and pairs that browser's P-256 device key to the selected internal vendor ID.

## What v0.3.0 does

- Loads a sheet-backed active-vendor list and displays vendor **names** in a dropdown.
- Pairs by internal `vendorId`, device ID and public key; no Sunaar PIN or typed Vendor ID.
- With collector v10, a new key-derived device self-enrolls to the selected active Sheet vendor; no pre-created approval row is required.
- Blocks ambiguous duplicate active vendor names, invalid/non-future session expiry, and corrupt persisted pairing state.
- Stores the collector-confirmed vendor name in the local paired session.
- Emits signed lifecycle rows for every approved Arihant BUY flow:
  - `ATTEMPTED` when the BUY button is pressed;
  - `ERROR` when Arihant's alert rejects it;
  - `CONFIRMED` only after Arihant's success alert and matching Trades/Pending row.
- Gives each lifecycle row a unique `Event_ID`; related rows share one `Attempt_ID`.
- Keeps the per-device monotonic sequence, ECDSA P-256 signature, offline outbox and ordered retry policy.
- Includes `vendorName` for local display. The collector must resolve the authoritative `Vendor_Name` from the paired vendor ID before writing `Vendor_Attempts`.
- Removes the production Secure Test/Test_Orders path so real tracking emits only `Vendor_Attempts` lifecycle events.

## Collector contract

All calls are `POST` requests to the exact configured Hostinger endpoints.

Vendor directory:

```json
{
  "kind": "LIST_VENDORS",
  "client": "CHROME_EXTENSION",
  "extensionVersion": "0.3.0"
}
```

Expected response: `{ "vendors": [{ "vendor_id": "…", "vendor_name": "…", "active": true }] }`. CamelCase/legacy field aliases are accepted. The extension drops inactive or malformed rows, blocks duplicate IDs/names, and sorts the safe names.

Device pairing:

```json
{
  "kind": "PAIR_DEVICE",
  "vendorId": "vendor_…",
  "deviceId": "dev_…",
  "publicKeyJwk": {},
  "client": "CHROME_EXTENSION",
  "extensionVersion": "0.3.0"
}
```

No PIN or user-entered vendor code is sent. Expected response: `{ "token": "…", "vendor": { "id": "…", "name": "…" }, "expiresAt": "…", "lastSequence": 0 }`.

The collector must return a valid future `expiresAt`/`expires_at`; otherwise nothing is saved. Collector v10 validates that `deviceId` is derived from the full canonical P-256 public JWK, vendor-locks that identity, hashes and expires the token, and assigns a unique `Binding_ID`. A malformed saved session remains a blocking secure-storage error.

Lifecycle events use `source: "ARIHANT_CHROME_BUY_ATTEMPT"` and an `attempt` object with `attemptId`, product fields, mode, `status`, optional error and confirmed-ledger metadata. The collector acknowledges the exact event with `{ "status": "ATTEMPT_REPORTED", "eventId": "…" }`. Delivery deduplication is by unique `Event_ID`, never by `Attempt_ID`.

## Privacy boundary

The extension does not request cookies, web request, debugger, history, broad tab or `<all_urls>` permissions. It never reads Arihant login fields, OTP/password, browser storage, request URLs, response bodies, full HTML or row handlers. It reads only allowlisted BUY controls, Arihant alert text for the active attempt, and allowlisted confirmation-ledger cells.

## Build and local test

```powershell
cd E:\Codex\2026-06-20\sunaar-bullion-extension
npm install
npm test
npm run build
```

Load `E:\Codex\2026-06-20\sunaar-bullion-extension\dist` with **Load unpacked** only after the matching collector is published. Reload already-open Arihant pages after installing a new build.

Default collector host:

`https://n8n-a1nf.srv1541408.hstgr.cloud`

Endpoints:

- `POST /webhook/sunaar-bullion-auth`
- `POST /webhook/sunaar-bullion-events`

## Security and behavior notes

- Zero-touch pairing means possession of the extension/APK permits enrolling a new key-derived device into any active vendor shown by the Sheet. Deactivate the vendor to stop all of its devices, or revoke every binding row for one Device_ID.
- Collector v10 derives the internal vendor ID from `Vendor_Name` (`Lovepreet Chains` → `vendor_lovepreet_chains_001`), so the live `Vendors` tab needs only name, active status and created time.
- Pending outbox rows stay owned by their original vendor. The user cannot switch vendors until those rows sync; an expired session must be paired to the same vendor first.
- Active vendor display names must be unique; duplicates block the dropdown so a user cannot select an ambiguous name.
- Delivery is strictly sequence-ordered. A failed earlier lifecycle event blocks later events until retry/acknowledgement.
- A success alert alone is not the final confirmation row: a matching same-tab Arihant ledger row is still required.
- Attempts performed in another browser/profile, with the extension disabled, or in a separate mobile app are outside this extension's visibility.
- Controlled internal deployment should use a private/unlisted Web Store listing or managed company profiles for production.
