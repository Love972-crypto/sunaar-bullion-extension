# Sunaar – Bullion (Chrome / Edge extension)

A Manifest V3 browser extension that watches Sunaar vendors' BUY actions on the Arihant Spot website and reports each **attempt**, **error** and **confirmed order** to Sunaar's secure collector as signed events. The repo also contains the **n8n collector workflow** (backed by Google Sheets) that the extension and the Android app both send to.

![Chrome MV3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?logo=googlechrome&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)
![esbuild](https://img.shields.io/badge/esbuild-0.28-FFCF00?logo=esbuild&logoColor=black)
![n8n](https://img.shields.io/badge/n8n-collector%20v10-EA4B71?logo=n8n&logoColor=white)
![Google Sheets](https://img.shields.io/badge/Google%20Sheets-storage-34A853?logo=googlesheets&logoColor=white)
![Version](https://img.shields.io/badge/extension-0.3.0-gold)

---

## What problem it solves

Sunaar's partner vendors buy bullion on the Arihant Spot website. Sunaar needs a reliable, tamper-resistant log of every BUY a vendor tries, whether Arihant rejected it, and which orders were really confirmed — without asking vendors to type anything and without touching their Arihant password, OTP or cookies.

The extension sits in the vendor's desktop browser, notices only the BUY flow on approved Arihant pages, signs each event with a per-browser private key, and delivers it in order to an n8n webhook that writes one row per event into a Google Sheet.

## Features

| Feature | What it does |
| --- | --- |
| Vendor dropdown | Popup loads the active vendor list from the collector and shows vendor **names**. No vendor ID or PIN is typed. Duplicate active names block the list so nobody can pick the wrong one. |
| Zero-touch pairing | Pairs this browser's P-256 device key to the selected vendor (`PAIR_DEVICE`). The collector returns a token with a future expiry; anything else is not saved. |
| Device identity | A P-256 key pair is created with WebCrypto. The private key is stored non-extractable in IndexedDB. The device ID is derived from the public key. |
| BUY attempt capture | On the Arihant BuySell page, pressing BUY creates an `ATTEMPTED` event with product, scrip code, quantity, quoted price and mode (Market / Pending). |
| Error capture | If Arihant's alert rejects the order, an `ERROR` event is sent with the same attempt ID. |
| Confirmed order capture | `CONFIRMED` is sent only after Arihant's success alert **and** a matching row on the Trades (market) or Orders (pending) ledger page in the same tab. |
| Signed events | Every event is canonical JSON signed with ECDSA P-256 / SHA-256, with a per-device increasing sequence number and a unique event ID. Related events share one attempt ID. |
| Ordered offline outbox | Events wait in `chrome.storage.local`. A 1-minute alarm (and **Sync now**) sends them strictly in sequence; a failed earlier event blocks later ones until it is acknowledged. |
| Tracking toggle | Vendor can turn tracking on or off from the popup. |
| Activity view | Popup shows attempts today, confirmed today and recent activity with filters. |
| Open Arihant | Opens Arihant Live Rates (with automatic retry if the page fails to load) or the Trades page. |
| Admin options page | Shows the collector endpoints and a **Test connection** button. Only the approved collector host is accepted. |
| Preview mode | Running the popup outside an installed extension (`npm run dev`) uses fake demo data and never contacts the collector. |
| n8n collector (in `n8n/`) | Ready-to-import n8n workflow that handles vendor list, pairing, live products, signed quotes and BUY lifecycle events, writing to Google Sheets. |

## How it works

```mermaid
flowchart LR
    V["Vendor"] --> POP["Extension popup<br/>React"]
    POP --> BG["Service worker<br/>background.js"]
    BG -->|"LIST_VENDORS, PAIR_DEVICE"| AUTH["n8n auth webhook"]
    V --> ARI["Arihant BuySell page"]
    ARI --> PROBE["Success probe<br/>main world, alert hook"]
    ARI --> CS["Content script<br/>BUY fields and ledger rows"]
    PROBE -->|"result event"| CS
    CS -->|"PURCHASE_INTENT, PURCHASE_RESULT,<br/>ORDER_CANDIDATES"| BG
    BG --> OB["Signed outbox<br/>chrome.storage.local"]
    OB -->|"in sequence order"| EVT["n8n events webhook"]
    AUTH --> GS["Google Sheet<br/>Vendors, _Device_Bindings"]
    EVT --> GS2["Google Sheet<br/>Vendor_Attempts"]
    APP["Sunaar Android app"] --> AUTH
    APP --> EVT
```

Step by step:

1. **Install and start.** On install the service worker (`src/background/index.js`) sets default config, locks storage to trusted contexts, creates the device key (`device-identity.js`) and schedules a 1-minute sync alarm.
2. **Select vendor.** The popup asks the worker for `LIST_VENDORS`. The worker POSTs to the auth webhook, cleans the list (`vendor-directory.js`) and returns sorted names.
3. **Pair.** The worker sends `PAIR_DEVICE` with vendor ID, device ID and public key JWK. The collector checks that the device ID matches the key, locks the device to that vendor, and returns a hashed-on-server, expiring token. The session is saved locally.
4. **Watch Arihant.** Three content scripts run only on exact Arihant pages:
   - `arihant-success-probe.js` (main page world, BuySell page) wraps `window.alert` and turns Arihant's order alert into a success/error signal;
   - `content.js` (BuySell, Trades, Orders pages) reads only allowlisted BUY fields and ledger cells;
   - `navigation-ready.js` (Live Rates page) only tells the worker the page loaded, so retries stop.
5. **BUY pressed.** `content.js` sends `PURCHASE_INTENT`. The worker creates an attempt ID, signs an `ATTEMPTED` event and queues it.
6. **Alert shown.** The probe's signal makes `content.js` send `PURCHASE_RESULT`. An error queues a signed `ERROR` event. A success waits for the ledger.
7. **Ledger row.** On the Trades or Orders page, `content.js` parses rows (`order-parser.js`) and sends `ORDER_CANDIDATES`. `verification-policy.js` accepts only a row that matches the active attempt within 3 minutes; then a signed `CONFIRMED` event is queued.
8. **Deliver.** The worker POSTs outbox items in sequence order to the events webhook with the bearer token. `delivery-protocol.js` decides: exact `ATTEMPT_REPORTED`/`REPORTED` ACK for that event ID, or `409 EVENT_DUPLICATE` for that event ID → done; 401/403 → session expired; 400/404/422 → rejected; anything else → retry later.
9. **Collector writes.** The n8n workflow verifies token, device, signature, sequence and event ID, resolves the real vendor name from the paired vendor ID, and upserts one row in `Vendor_Attempts`.

## The n8n collector (shared with Android)

The folder `n8n/` holds the server side used by **both** this extension and the `sunaar-bullion-android` app.

| File | Purpose |
| --- | --- |
| `n8n/collector-contract.md` | Full contract: Sheet tabs and headers, every request and response, signing rules, retry and legacy rules. |
| `n8n/sunaar-bullion-secure-collector.workflow.json` | Importable n8n workflow ("Minimal Secure Vendor Collector v10"). Checked in **inactive** and **without** a credential binding. |
| `scripts/generate-n8n-collector.mjs` | Generates the workflow JSON above. |
| `scripts/n8n-runtime-crypto.mjs` | Dependency-free SHA-256 and P-256 signature verification code embedded into the workflow. |

Two webhooks:

| Webhook path | Requests it handles |
| --- | --- |
| `POST /webhook/sunaar-bullion-auth` | `LIST_VENDORS` (public), `PAIR_DEVICE`, `GET_LIVE_PRODUCTS` (needs token; used by Android) |
| `POST /webhook/sunaar-bullion-events` | Signed events: Android quotes (`SUNAAR_ANDROID_QUOTE`), Chrome and Android BUY attempts, pending/trade ledger confirmations |

Google Sheet tabs it uses: `Vendors`, `_Device_Bindings` (hashed tokens, device keys, sequence), `Live_Rates` (read-only product rates), `Vendor_Attempts` (one row per event).

## Tech stack

| Layer | Technology |
| --- | --- |
| Extension platform | Chrome / Edge Manifest V3 (service worker, content scripts, `storage` + `alarms` permissions only) |
| Popup and options UI | React 19, `lucide-react` icons, Inter and Playfair Display fonts |
| Build | Vite 8 (popup/options pages) + esbuild (service worker and content scripts), target Chrome 120 |
| Crypto | WebCrypto ECDSA P-256 / SHA-256, IndexedDB for the private key |
| Collector | n8n workflow with Code nodes + Google Sheets nodes |
| Tests | Node.js built-in test runner (`node --test`) |

## Build and install

**Prerequisites:** Node.js (a version that supports `import.meta.dirname`, for example Node 20.11+ or 22) and npm.

```bash
npm install
npm test
npm run build
```

`npm run build` builds the popup and options pages with Vite, then bundles `background.js`, `content.js`, `arihant-success-probe.js` and `navigation-ready.js` with esbuild into `dist/`. `public/manifest.json` and `public/INSTALL-HINDI.txt` are copied into `dist/`.

Load in the browser:

1. Open `chrome://extensions` (or `edge://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select the `dist` folder (the one with `manifest.json`).
4. Pin **Sunaar – Bullion** to the toolbar.
5. Reload any Arihant tabs that were already open.

Load a new build only after the matching collector workflow is published.

UI preview without installing:

```bash
npm run dev       # open the shown address; add ?dashboard to see a demo signed-in view
```

## Configuration

There is no `.env` file for the extension. Settings are in code:

| Setting | Where | Meaning |
| --- | --- | --- |
| `COLLECTOR_ORIGIN` | `src/core/collector-config.js` | The only allowed collector host. |
| `AUTH_WEBHOOK_PATH` / `EVENT_WEBHOOK_PATH` | same file | Webhook paths for auth and events. |
| `arihantUrl`, `tradesUrl` | same file | Arihant pages opened from the popup. |
| `host_permissions` | `public/manifest.json` | Must match `COLLECTOR_ORIGIN`. |
| `content_scripts.matches` | `public/manifest.json` | Exact Arihant pages the scripts run on. |

To move to a new collector host, change `COLLECTOR_ORIGIN` **and** `host_permissions` together, then rebuild. The options page only accepts endpoints on the approved host.

Collector generator (`scripts/generate-n8n-collector.mjs`) environment names:

| Name | Meaning |
| --- | --- |
| `SUNAAR_GOOGLE_SHEETS_CREDENTIAL_ID` | Optional n8n Google Sheets credential ID to bind into the generated workflow. Leave empty for the checked-in file. |
| `SUNAAR_GOOGLE_SHEETS_CREDENTIAL_NAME` | Optional display name for that credential. |

Regenerate the workflow with:

```bash
node scripts/generate-n8n-collector.mjs
```

## Tests

```bash
npm test
```

Tests in `tests/` cover: async mutex, collector config and legacy migration, the full collector workflow policy (signature checks, sequence, duplicates, quotes, legacy conversion), delivery protocol, manifest permissions (no broad permissions), navigation retry, order-row parsing, preview mode, event protocol, runtime messages, session/vendor ownership rules, success-alert classification, vendor directory cleaning, pairing contract, verification policy, and that the checked-in workflow is inactive and has no credential ID.

## Folder map

```text
.
├── index.html, options.html      # Popup and options page entry HTML
├── public/
│   ├── manifest.json             # MV3 manifest: permissions, content scripts, CSP
│   └── INSTALL-HINDI.txt         # Install guide for vendors (Hindi)
├── src/
│   ├── background/
│   │   ├── index.js              # Service worker: messages, pairing, signing, outbox, sync alarm
│   │   ├── device-identity.js    # P-256 key in IndexedDB, device ID, signing
│   │   └── navigation-retry.js   # Retries opening Arihant Live Rates
│   ├── content/
│   │   ├── index.js              # Reads BUY fields and ledger rows on Arihant pages
│   │   ├── arihant-success-probe.js  # Hooks window.alert to detect order result
│   │   ├── success-signal.js     # Classifies Arihant alert text
│   │   ├── navigation-ready.js   # Signals Live Rates page loaded
│   │   └── runtime-message.js    # Safe message response unwrapping
│   ├── core/                     # Shared logic: protocol, attempt events, delivery rules,
│   │                             # order parser, vendor directory, session and verification policy
│   ├── lib/extension.js          # Popup/options API wrapper + preview mode data
│   ├── popup/                    # React popup (vendor select, tracking, activity)
│   └── options/                  # React admin options page
├── n8n/                          # Collector contract + importable n8n workflow
├── scripts/
│   ├── build-extension.mjs       # esbuild bundles for worker and content scripts
│   ├── generate-n8n-collector.mjs # Builds the n8n workflow JSON
│   └── n8n-runtime-crypto.mjs    # Signature verification code used inside n8n
├── tests/                        # node --test suites
└── vite.config.js                # Vite build for popup and options pages
```

## Good to know

- **Collector first.** Import the workflow into n8n, attach your own Google Sheets credential, create the four Sheet tabs with the headers from `n8n/collector-contract.md`, then activate it. Keep workflow concurrency at **1**, because Google Sheets read-then-write is not atomic. Keep n8n execution data saving off (the generated workflow already sets this).
- **Vendor IDs come from names.** The collector builds the internal vendor ID from the vendor name in the `Vendors` tab, so that tab needs only name, active flag and created time. Active names must be unique.
- **Anyone with the extension can enroll a new device** to any active vendor. To stop a vendor, mark it inactive; to stop one device, set its binding row inactive.
- **Pending events belong to one vendor.** You cannot switch vendor until they sync.
- **Only this browser profile is visible.** BUYs in another browser, profile, with the extension off, or in the mobile app are not captured here (the Android app reports its own).
- **What it never reads:** Arihant login fields, OTP, password, cookies, browser history, request URLs or response bodies. The manifest asks only for `storage` and `alarms` plus the collector host.
- **`INSTALL-HINDI.txt` mentions an admin approval step**; with collector v10 pairing is zero-touch and no approval row is needed.
- **For company-wide rollout,** use a private/unlisted Web Store listing or managed browser profiles instead of "Load unpacked".
