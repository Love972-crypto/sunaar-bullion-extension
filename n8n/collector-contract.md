# Sunaar Bullion collector v10 contract

The Chrome extension and Android app share two POST endpoints. Arihant credentials, vendor display names, product labels, and prices are never trusted from a quote client.

## Storage

The workflow uses only four Google Sheet tabs:

- `Vendors`: active vendor directory.
- `_Device_Bindings`: hashed, expiring and revocable device sessions.
- `Live_Rates`: read-only quote source.
- `Vendor_Attempts`: unified quote, attempt, error and confirmed BUY ledger.

Headers:

```text
Vendors:
Vendor_Name,Active,Created_At_IST

_Device_Bindings (A:J):
Token_Hash,Vendor_ID,Device_ID,Public_Key_JWK,Expires_At,Active,Last_Sequence,Paired_At,Last_Seen_At,Binding_ID

Vendor_Attempts (A:Z):
Event_Time_IST,Vendor_Name,Product,Side,Quantity,Rate,Total,Outcome,Error_Message,Received_At_IST,Event_Type,Mode,Order_ID,Event_ID,Attempt_ID,Device_ID,Sequence,Vendor_ID,Source,Page_Path,Signature_Status,Sync_Status,Quoted_At_IST,Scrip_Code,Quantity_Unit,Binding_ID
```

`Quantity` is numeric grams whenever present. `Quantity_Unit` is `GM`. Y/Z and `_Device_Bindings` J are technical columns and may be hidden, but must not be deleted. Existing A:X positions remain unchanged.

## Vendor directory and zero-touch pairing

`POST /webhook/sunaar-bullion-auth`

`LIST_VENDORS` is public and reads `Vendors` on every request. It derives the stable internal ID as `vendor_<lowercase_name_slug>_001`, returns only active uniquely named vendors, and sorts by display name. For example, `Lovepreet Chains` becomes `vendor_lovepreet_chains_001`. Adding an active valid name row therefore adds it to the next app refresh without rebuilding the APK or asking the user to create an ID.

```json
{ "kind": "LIST_VENDORS", "client": "ANDROID-1.5.0" }
```

```json
{
  "vendors": [
    { "vendor_id": "vendor_024", "vendor_name": "Lovepreet Chains", "active": true }
  ]
}
```

`PAIR_DEVICE` requires a valid P-256 public JWK. The client `Device_ID` must equal `dev_` plus the first 24 base64url SHA-256 characters of canonical JSON for `{kty,crv,x,y,ext:true,key_ops:["verify"]}`.

```json
{
  "kind": "PAIR_DEVICE",
  "vendor_id": "vendor_024",
  "device_id": "dev_keyderivedidentity1234",
  "public_key_jwk": {
    "kty": "EC", "crv": "P-256", "x": "...", "y": "...",
    "ext": true, "key_ops": ["verify"]
  },
  "client": "ANDROID-1.5.0"
}
```

No PIN and no pre-created approval row are required. An unknown key-derived Device_ID may enroll to exactly one selected active vendor. Once a Device_ID exists, it is vendor-locked. An explicitly inactive row for the same vendor and Device_ID is a revocation tombstone and pairing fails. An exact active binding renews by rotating its token while preserving its `Binding_ID`, sequence and original pair time. A reinstall creates a new P-256 key, hence a new derived Device_ID and unique `Binding_ID`.

Tokens are returned only in plaintext to the pairing client. The Sheet stores SHA-256 only. Tokens expire after seven days and bind to one active vendor, Device_ID, public key and Binding_ID. GET/event calls require exactly one matching active, non-expired row.

Trust boundary: anyone possessing the APK can select any active vendor when enrolling a new key-derived device. Zero-touch pairing authenticates the device key after enrollment; it does not prove the human operator's identity. Deactivate the vendor to stop all of its devices, or set an exact binding inactive to revoke that key/device session. A reinstall creates a new identity and can enroll again while the vendor remains active; this is inherent in the requested approval-free model.

Google Sheets read-plus-upsert is not atomic. Keep production workflow concurrency at one.

## Live products

`GET_LIVE_PRODUCTS` requires `Authorization: Bearer <device token>`.

The response uses only the globally newest `Live_Rates.Timestamp_IST` batch, preserves Sheet order, excludes `GOLD`, `USD INR`, and `GOLD COST`, and uses positive server `Sell_Rate` as the BUY quote. Stale, future, conflicting or ambiguous batches fail closed.

```json
{
  "serverTime": "2026-08-24T06:00:02.123Z",
  "products": [
    {
      "productKey": "ARIHANT:2710:AbCdEf123456",
      "scripCode": "2710",
      "productName": "GOLD 995 (1kg) IND-BIS T+0",
      "productSizeGrams": 1000,
      "latestPrice": "161333",
      "quotedAt": "2026-08-24T05:56:56.000Z"
    }
  ]
}
```

`productSizeGrams` is optional metadata parsed only when the label has exactly one unambiguous gram/kg size. It never restricts entered grams. Products without an explicit size remain selectable. `productKey` versions the normalized label so a rolled contract cannot reuse an old selection.

## Signed Android quote in grams

`POST /webhook/sunaar-bullion-events`, with the body minus `signature` canonical-JSON signed using ECDSA P-256/SHA-256:

```json
{
  "schemaVersion": 1,
  "eventId": "evt_quote_550e8400-e29b-41d4-a716-446655440000",
  "deviceId": "dev_keyderivedidentity1234",
  "vendorId": "vendor_024",
  "vendorCode": "vendor_024",
  "sequence": 43,
  "source": "SUNAAR_ANDROID_QUOTE",
  "capturedAt": "2026-08-24T06:00:01.000Z",
  "attemptedAt": "2026-08-24T06:00:01.000Z",
  "parserVersion": "android-quote-2",
  "extensionVersion": "android-app-1.5.0",
  "attempt": {
    "attemptId": "att_quote_550e8400-e29b-41d4-a716-446655440000",
    "status": "QUOTE_SUBMITTED",
    "mode": "INTENT",
    "side": "BUY",
    "productKey": "ARIHANT:2710:AbCdEf123456",
    "scripCode": "2710",
    "quantity": "500",
    "quantityGrams": "500",
    "quantityUnit": "GM"
  },
  "signature": "base64url-raw-p256-signature"
}
```

For v10, `quantity` and `quantityGrams` must be identical canonical whole grams from 1 through 1,000,000 and `quantityUnit` must be exactly `GM`. Grams are independent of the product label size: for example, 500 GM is valid for a product whose label contains 1kg. The collector ignores client product name and price, resolves the signed product key in the newest batch, and stores authoritative vendor name, product, Sell_Rate, quote time, numeric grams and `GM`. `Total` remains blank.

Success:

```json
{
  "status": "QUOTE_RECORDED",
  "eventId": "evt_quote_550e8400-e29b-41d4-a716-446655440000",
  "attemptId": "att_quote_550e8400-e29b-41d4-a716-446655440000",
  "productKey": "ARIHANT:2710:AbCdEf123456",
  "productName": "GOLD 995 (1kg) IND-BIS T+0",
  "quantity": "500",
  "quantityGrams": "500",
  "quantityUnit": "GM",
  "quotedPrice": "161333",
  "quotedAt": "2026-08-24T05:56:56.000Z",
  "serverTime": "2026-08-24T06:00:02.123Z"
}
```

Both signed timestamps are mandatory RFC3339 UTC. New events must be at most five minutes old and at most 60 seconds in the future. Live quotes may be at most three minutes old. Token, signature, vendor, device, Binding_ID, product, sequence and Event_ID checks all fail closed before a write.

### Legacy v9 quote compatibility

A `SUNAAR_ANDROID_QUOTE` payload with neither `quantityUnit` nor `quantityGrams` is a v9 lots payload. It is converted to grams only when the authoritative resolved/stored product label contains exactly one explicit size. Ambiguous labels fail closed. The Sheet stores derived grams and `GM`. The ACK keeps legacy `quantity` as the original lot count so Android 1.4.1 can verify it, and also returns `quantityGrams` plus `quantityUnit` for upgraded clients.

Actual Arihant attempt/pending/trade quantities are already raw grams, even when they differ from a product label size. They are never multiplied by label size. New actual-event payloads may add matching `quantityGrams` and `quantityUnit=GM`; legacy actual-event quantity is retained directly as grams.

### Exact idempotent retry

After token, identity, signature and basic shape checks—but before freshness/current-live resolution—the collector checks exactly one stored Event_ID. A retry must match vendor, device, Binding_ID when present, sequence, source, attempt, event instant, product key/scrip and business fields. New v10 retries compare signed grams directly. For a legacy quote retry after Sheet migration, signed lots are converted from the stored product label and compared to stored grams. The response is `200 QUOTE_RECORDED` with `duplicate:true` and no second write. A legacy ACK still echoes legacy lots in `quantity`.

Stored Google dates may be canonical `YYYY-MM-DD HH:mm:ss` or the production Sheet's US `M/D/YYYY` with optional AM/PM. Duplicate matching compares parsed instants. Other date shapes fail closed.

## Retained BUY lifecycle and operations

Accepted actual sources remain:

- `ARIHANT_ANDROID_BUY_ATTEMPT`
- `ARIHANT_CHROME_BUY_ATTEMPT`
- `ARIHANT_ANDROID_PENDING_DOM`
- `ARIHANT_ANDROID_TRADES_DOM`
- `ARIHANT_PENDING_DOM`
- `ARIHANT_TRADES_DOM`
- `SUNAAR_PHONE_MANUAL`

All rows use `Vendor_Attempts`. Server vendor resolution, formula-prefix escaping, bounded text, exact Event_ID replay checks, monotonic per-Binding_ID sequence, active-vendor checks and P-256 signature verification remain mandatory. Keep n8n execution-data retention disabled/minimal.
