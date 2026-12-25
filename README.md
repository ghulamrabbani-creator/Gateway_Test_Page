# Geidea UAE Test Shop — Phase 1 (Geidea PGW route) + Phase 2 (MPGS direct) + Phase 3 (CYBS direct)

A test merchant for the Geidea payment gateway (UAE: Test, Staging, Production). Modelled on BESO Shop, plus a **request inspector** with **key insights** on every API call.

## What's in Phase 1
| Area | What it does |
|---|---|
| Login | `demo` runs transactions; `admin` also manages credentials. Production is admin-only unless an admin allows demo users. |
| Shop + settings | Environment, checkout mode (modal / drop-in / redirect), HPP style, language, wallet buttons, Sale or Pre-auth, 3DS or MOTO, save card (CIT / MIT / CIT+MIT, Unscheduled / Recurring), currency, pay with token (CIT), HPP appearance. |
| Checkout | Create Session (v2; v1 for drop-in) signed server-side, then the Geidea checkout SDK or a redirect. Custom amount for decline testing. |
| Return page | Fetches the order from Geidea and shows key insights. |
| Orders | Capture, void, refund (partial or full), fetch order. Request inspector with masked request, raw response and key insights per call. |
| Saved cards | Stand-alone save card, tokens captured at payment, "use at checkout (CIT)", MIT charge (session + pay/token). |
| Callbacks | Receiver answers 200 straight away, stores each distinct payload once, counts repeats, keeps orders in sync. |
| Admin | Credentials per environment (password encrypted, never shown again), endpoints, MOTO switch and extra JSON, currencies, merchant name, public base URL, demo/admin passwords. |

## Key insights (lib/insights.js)
Outcome · decline reason in plain words with retry advice (DE 39, Geidea codes, Merchant Advice Codes) · 3DS result (transStatus, ECI, version) · fraud liability by brand and ECI · processed as card / Geidea token / network token / wallet · CIT/MIT/MOTO and agreement · card details · processor (CYBS / MPGS) with RRN, auth code, NTID · Visa CAVV result and ACI when present · amounts · known oddities. Rules come from the Geidea notes (3DS & liability, decline codes, HPP session lifecycle, order model). Run `npm run test:insights` after changing them.

## One-time setup
1. **GitHub**: create a private repo (e.g. `geidea-uae-test-shop`). On the repo page choose *Add file → Upload files*, drag in **everything inside this folder** (not the folder itself), commit.
2. **Vercel**: *Add New → Project*, import the repo (framework: Next.js). Before deploying add these environment variables:
   | Name | Value |
   |---|---|
   | `SUPABASE_URL` | `https://yyjuhrtglygwuwcmdjck.supabase.co` |
   | `SUPABASE_SERVICE_ROLE_KEY` | Supabase → project *geidea-test-shop* → Project Settings → API Keys → `service_role` (secret) |
   | `APP_SECRET` | any long random string (32+ characters). Encrypts API passwords. **Changing it later makes saved passwords unreadable.** |
   | `ADMIN_INITIAL_PASSWORD` | first admin password; change it in Admin → Users after first sign-in |
3. Deploy, sign in as `admin`, then Admin → Credentials: add the merchant public key + API password for Test (and Staging / Production when ready). Save.
4. Sign in as `demo` / `demo` to use the shop.

Database tables already exist in Supabase (`supabase/schema.sql` is the copy). `vercel.json` pins functions to Mumbai (`bom1`), next to the Supabase project.

## To confirm with PGW engineering
- Staging SDK and HPP hosts (`payments.staging.geidea.ae` is a guess; edit in Admin → Endpoints).
- Signature timestamp zone: the shop sends UTC in `MM/DD/YYYY hh:mm:ss AM/PM`. If Create Session rejects the signature, this is the first thing to check.
- Stand-alone save card path: the Postman collection uses v1 (`/payment-intent/api/v1/direct/session/saveCard`); BESO shows v2.

## Next phases
2. MPGS direct (REST v80, Hosted Session so the PAN never touches this server). 3. CYBS direct (REST HTTP Signature, Microform, TMS). 4. Extras: network token / Click to Pay scenarios, Apple / Google / Samsung Pay via HPP, fee program indicator. Non-card methods are out of scope for now.

## Phase 2: MPGS direct (R8)
- Admin → Credentials: per environment MPGS gateway URL, API version (UAE: 80), merchant ID and API password (encrypted).
- Shop settings → Route "MPGS direct". Card capture with MPGS Hosted Session (`session.js`), so the PAN never reaches this server.
- Flow: Create session → card form → `INITIATE_AUTHENTICATION` → ACS method HTML → `AUTHENTICATE_PAYER` → challenge (ends at `/api/mpgs/3ds-return`) → `/mpgs/complete` → PAY or AUTHORIZE with `authentication.transactionId` → retrieve order.
- Save card: first CIT sent with `storedOnFile TO_BE_STORED` (+ `agreement` for MIT), card tokenized from the session after approval. Repeat CIT: token + CVV-only session, `STORED`. MIT: token, `transaction.source MERCHANT`, `STORED`, agreement, no CVV.
- Saved cards → "Check network token on MPGS": `GET /token/{value}` (Geidea tokens: tokenId without dashes, upper case) shows `schemeToken.provider`.
- MPGS orders have no PGW order and no PGW → APEX federation.

- Admin → MPGS "Token value": merchant-supplied (PUT /token/{value}, like PGW; default) or MPGS-generated (POST /token). Must match the MID's token repository.
- Order lookup: Geidea order (import), MPGS order (view only: GET /order/{id}; for PGW orders the MPGS order ID is the Geidea orderId), CYBS transaction (view only: GET /tss/v2/transactions/{id}).

## Phase 3: CYBS direct (R10)
- Admin → Credentials: CYBS REST host, merchant ID, REST key ID, shared secret (Base64, encrypted). HTTP Signature as in the 11-Nov POC.
- Card capture with Microform v2 (`POST /microform/v2/sessions` capture context → hosted number/CVV fields → transient token).
- 3DS: `POST /risk/v1/authentication-setups` → Cardinal device data collection → `POST /pts/v2/payments` with `actionList CONSUMER_AUTHENTICATION` (frictionless authorizes) → challenge (step-up iframe, returns to `/api/cybs/3ds-return`) → payments with `VALIDATE_CONSUMER_AUTHENTICATION`.
- Save card: `TOKEN_CREATE` + `actionTokenTypes [instrumentIdentifier]` on the authorizing call; first CIT `credentialStoredOnFile true`. Repeat CIT: instrument identifier + expiry, `storedCredentialUsed`, `networkTokenOption prefer`, no CVV. MIT: initiator merchant, `previousTransactionId` = first CIT NTID, optional `DECISION_SKIP`.
- Capture `/pts/v2/payments/{id}/captures`, refund `/payments|captures/{id}/refunds`, void `/{payments|captures|refunds}/{id}/voids`, auth reversal `/payments/{id}/reversals`. CYBS has no order object, so the shop keeps a ledger in `orders.options.cybs.txns`.

## PayGlocal UAT (R34)
- Home page (`/`) has a tile per integration; the header switcher moves between Cards (`/transaction`, unchanged) and PayGlocal (`/payglocal`).
- Admin → PayGlocal: API host and prefix (guide v1.1.0: `https://api.uat.payglocal.com` + `/gl/v1/inreach`), parent and child MIDs, private key ID, certificate key ID, private key (encrypted), PayGlocal certificate, optional Webhook JWS key. Table `partner_credentials`.
- Signing as PayGlocal's PHP SDK: body JWE (RSA-OAEP-256, A128CBC-HS256) with the certificate; header `x-gl-token-external` JWS (RS256) over Base64(SHA-256(JWE)); `Content-Type: text/plain`. Get Status signs the path by default (undocumented; switch per call on the order page).
- Callback `/api/payglocal/callback` (open): verifies `x-gl-token` with the certificate, then calls Get Status. Webhook `/api/payglocal/webhook` (open): logs headers and body, checks any JWS it finds.
- `npm run test:payglocal` checks the crypto against a simulated PayGlocal server.
