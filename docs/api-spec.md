# OpenTable Web API — Read-Only Search Spec (Reverse-Engineered)

> Scope: anonymous (not logged in) restaurant discovery and availability.
> Source: HTTP flows captured in Proxyman, opentable.com, build `/static/cfe/15/`.
> Captured: 2026-05 (search date used in examples: `2026-05-31`).
> Out of scope: booking, slot-lock, account/profile mutations.

---

## Overview

- **Base URL:** `https://www.opentable.com`
- **GraphQL endpoint:** `POST /dapi/fe/gql?optype=query&opname=<OperationName>`
  - All read operations are **Apollo persisted queries** (APQ). The body sends
    `operationName`, `variables`, and `extensions.persistedQuery.sha256Hash` — NOT the query text.
  - The `sha256Hash` is tied to the JS bundle build id (`/static/cfe/15/`). See Feasibility B.
- **REST endpoints:** `POST /dapi/v1/session`, `POST /dapi/v1/mix`, plus the SSR search page `GET /s?...`.
- **Auth model (anonymous):**
  - A session is bootstrapped via `POST /dapi/v1/session` which sets cookies (`OT-SessionId`,
    `OT-Interactive-SessionId`) and returns a CSRF token.
  - Subsequent gql calls send `x-csrf-token`. See Feasibility A.
  - Akamai bot-protection cookies (`_abck`, `bm_*`, `ak_bmsc`) are present and refreshed via the
    `/Cgu6ii5vr/...` sensor endpoint. See Feasibility C.

---

## Operations

### Autocomplete  (flow 707)

Free-text / location search suggestions ("one box"). Returns neighborhoods, cuisines,
cities, and restaurants matching a term near a lat/long.

- **Method / URL:** `POST /dapi/fe/gql?optype=query&opname=Autocomplete`
- **Persisted query sha256Hash:** `fe1d118abd4c227750693027c2414d43014c2493f64f49bcef5a65274ce9c3c3`

**Request body**
```json
{
  "operationName": "Autocomplete",
  "variables": {
    "term": "alameda",        // search text; "" returns nearby default suggestions
    "latitude": 37.77725,      // search center
    "longitude": -122.2757064,
    "useNewVersion": true
  },
  "extensions": {
    "persistedQuery": {
      "version": 1,
      "sha256Hash": "fe1d118abd4c227750693027c2414d43014c2493f64f49bcef5a65274ce9c3c3"
    }
  }
}
```

**Required headers**
| Header | Value (example) | Notes |
|---|---|---|
| `Content-Type` | `application/json` | required |
| `x-csrf-token` | `caee190a-3b43-4abe-9b6d-a5ecc776666a` | required (UUID; see Feasibility A) |
| `ot-page-group` | `search` | sent; likely validated loosely |
| `ot-page-type` | `multi-search` | sent |
| `x-query-timeout` | `1500` | client-side timeout hint (ms) |
| `Origin` | `https://www.opentable.com` | required (CORS) |
| `Referer` | `https://www.opentable.com/s?...` | sent |
| `User-Agent` | Safari UA string | sent |
| `Cookie` | full session+akamai cookie jar | see Feasibility C/D |

**Response (trimmed)**
```json
{
  "data": {
    "autocomplete": {
      "autocompleteResults": [
        {
          "id": "YnlfbmVpZ2hib3Job29kLjEwMTYuMQ==",   // base64 opaque id
          "type": "SuggestedSearch",
          "name": "Alameda",
          "latitude": 37.7655, "longitude": -122.2433,
          "query": {
            "metroId": null,
            "originalTerm": "alameda",
            "term": null,
            "latitude": "37.765589", "longitude": "-122.243328",
            "areaId": "geohash:9q9nf710"      // geohash used as area filter in search
          }
        },
        {
          "id": "...", "type": "SuggestedSearch", "name": "French / Indian",
          "query": { "metroId": "4", "term": "French / Indian", "areaId": null }
        }
      ],
      "correlationId": "8e8c956e-2ad1-4257-abd4-191aee6f30e3"
    }
  }
}
```
Each result's `query` object is what you feed forward into a search: it gives you
either an `areaId` (geohash) for a location, or a `metroId` + `term` for a cuisine/keyword.

### RestaurantsAvailability  (flow 871)

Batch availability for a list of restaurants on one date/time/party size. This is the
core "do these restaurants have tables" call used on search results and profile pages.

- **Method / URL:** `POST /dapi/fe/gql?optype=query&opname=RestaurantsAvailability`
- **Persisted query sha256Hash:** `cbcf4838a9b399f742e3741785df64560a826d8d3cc2828aa01ab09a8455e29e`

**Request body**
```json
{
  "operationName": "RestaurantsAvailability",
  "variables": {
    "onlyPop": false,
    "forwardDays": 0,
    "requireTimes": false,
    "requireTypes": [],
    "useCBR": false,
    "privilegedAccess": ["UberOneDiningProgram","VisaDiningProgram","VisaEventsProgram","ChaseDiningProgram"],
    "restaurantIds": [251134, 1321324, 74752, "..."],   // parallel arrays
    "restaurantAvailabilityTokens": ["eyJ2IjozLCJtIjoxLCJwIjowLCJzIjowLCJuIjowfQ", "..."],
    "date": "2026-06-02",       // YYYY-MM-DD
    "time": "18:30",            // HH:mm 24h, local to restaurant
    "partySize": 11,
    "databaseRegion": "NA"      // North America
  },
  "extensions": { "persistedQuery": { "version": 1,
    "sha256Hash": "cbcf4838a9b399f742e3741785df64560a826d8d3cc2828aa01ab09a8455e29e" } }
}
```
- `restaurantIds` and `restaurantAvailabilityTokens` are positional/parallel arrays
  (token[i] belongs to restaurantId[i]). The token is a base64 blob (decodes to
  `{"v":3,"m":1,"p":0,"s":0,"n":0}` — a versioned availability-context marker); the
  same default token was reused across all restaurants here, so a constant default appears acceptable.

**Required headers**
| Header | Value |
|---|---|
| `Content-Type` | `application/json` |
| `x-csrf-token` | `a0e6c7b4-...` (UUID) |
| `ot-page-group` | `rest-profile` (or `search` on the SERP) |
| `ot-page-type` | `restprofilepage` (or `multi-search`) |
| `x-query-timeout` | `500` |
| `Origin` | `https://www.opentable.com` |
| `Referer` | page URL |
| Cookie jar | session + akamai |

**Response (trimmed)** — `data.availability[]`, one entry per restaurant:
```json
{
  "data": { "availability": [
    {
      "restaurantId": 251134,
      "restaurantAvailabilityToken": "eyJ2Ijoz...",
      "availabilityDays": [
        {
          "dayOffset": 0,
          "noTimesReasons": [],
          "allowNextAvailable": true,
          "slots": [
            {
              "isAvailable": true,
              "timeOffsetMinutes": -30,     // minutes relative to requested time
              "slotHash": "1575378807",
              "slotAvailabilityToken": "eyJ2IjozLCJtIjoxLCJwIjowLCJjIjo2MTI1ODI2...",  // carries restaurant id 'c'
              "type": "Standard",           // Standard | Experience
              "pointsType": "Standard",
              "pointsValue": 100,           // OpenTable loyalty points for booking
              "redemptionTier": "DineAnywhere",
              "attributes": ["default"]
            }
            // ... typically 5 slots around the requested time (-30..+30 @15min)
          ]
        }
      ]
    }
  ]}
}
```
`slotHash` + `slotAvailabilityToken` are what the booking flow consumes (out of scope here,
but they are the handoff to slot-lock).

### RestaurantMultiDayAvailability  (flow 868)

Availability for a single restaurant scanned forward across many days (used by the
"next available date" / calendar widget on a restaurant profile).

- **Method / URL:** `POST /dapi/fe/gql?optype=query&opname=RestaurantMultiDayAvailability`
- **Persisted query sha256Hash:** `e205414868b1d28d99f1f6a97693423f478dc95f5b8d6cdebb185fc0ec4ad0f6`

**Request body**
```json
{
  "operationName": "RestaurantMultiDayAvailability",
  "variables": {
    "onlyPop": false,
    "forwardDays": 95,          // scan window in days
    "noForwardDays": 0,
    "requireTimes": true,
    "notRequireTimes": false,
    "requireTypes": ["Standard","Experience"],
    "privilegedAccess": ["UberOneDiningProgram","VisaDiningProgram","VisaEventsProgram","ChaseDiningProgram"],
    "date": "2026-06-02",
    "time": "00:00",
    "partySize": 11,
    "databaseRegion": "NA",
    "restaurantAvailabilityTokens": ["eyJ2IjowLi..."],
    "loyaltyRedemptionTiers": [],
    "blockDayMessageRestaurantId": 271534,
    "forwardMinutes": 1440,
    "backwardMinutes": 0,
    "backwardTimeslots": 0,
    "correlationId": "242ba655-ee57-4be6-a424-75b0461a3ae5",
    "restaurantIds": [271534],
    "forwardTimeslots": 5
  },
  "extensions": { "persistedQuery": { "version": 1,
    "sha256Hash": "e205414868b1d28d99f1f6a97693423f478dc95f5b8d6cdebb185fc0ec4ad0f6" } }
}
```

**Required headers:** same set as RestaurantsAvailability; `x-query-timeout: 2000` here.

**Response (trimmed)** — note this captured a *no-availability* case (party of 11 too large):
```json
{
  "data": {
    "availability": [null],
    "noAvailability": [
      { "availabilityDays": [ { "noTimesReasons": ["AboveMaxPartySize"] } ] }
    ],
    "restaurantsStandardMessages": [ { /* templated copy, see RestaurantsMessages */ } ],
    "restaurantBlockedDayMessages": []
  }
}
```
When availability exists, `availability[i]` mirrors the `RestaurantsAvailability` shape
(an array of `availabilityDays` each with `slots`). `noTimesReasons` enum observed:
`AboveMaxPartySize` (others implied by message keys: blocked day, lead time, cutoff, etc.).

### NoAvailabilityRestaurants  (flow 867)

"Restaurants you may also like" fallback list, shown when the requested restaurant has no
availability. IMPORTANT for this project: its response carries the **richest restaurant-card
shape** in the whole capture (name, neighborhood, price band, rating, cuisine, coordinates,
phone, photos, profile URL). It is effectively a nearby-restaurant discovery endpoint keyed
by lat/long.

- **Method / URL:** `POST /dapi/fe/gql?optype=query&opname=NoAvailabilityRestaurants`
- **Persisted query sha256Hash:** `63dd75293fa235eb5071dffa0b7d98d4b545726877d81d7935e6925a6be9c085`

**Request body**
```json
{
  "operationName": "NoAvailabilityRestaurants",
  "variables": {
    "tld": "com",
    "latitude": 38.362054,
    "longitude": -122.724313,
    "requestDateTime": "2026-05-28T21:34:00",   // now, local
    "partySize": 11,
    "requestedDate": "2026-06-02",
    "requestedTime": "18:30",
    "restaurants": [ { "rid": 271534, "isListing": false } ],  // the rid to exclude/anchor
    "pageType": "networkUnavailableRestaurantProfile",
    "ridsPerList": 15
  },
  "extensions": { "persistedQuery": { "version": 1,
    "sha256Hash": "63dd75293fa235eb5071dffa0b7d98d4b545726877d81d7935e6925a6be9c085" } }
}
```

**Required headers:** same set; `x-query-timeout: 5000`.

**Response (trimmed)** — `data.lolzLists[].restaurants[]` ("lolz" = lists-of-lists):
```json
{
  "data": { "lolzLists": [ {
    "title": { "titleId": "Restaurants you may also like" },
    "correlationId": "94197f87-...",
    "restaurants": [
      {
        "restaurantId": 251134,
        "name": "Norman Rose Tavern",
        "restaurantAvailabilityToken": "eyJ2Ijoz...",
        "contactInformation": { "formattedPhoneNumber": "(707) 258-1516" },
        "coordinates": { "latitude": 38.2974099, "longitude": -122.2887959 },
        "urls": { "profileLink": { "link": "https://www.opentable.com/r/norman-rose-tavern-napa" } },
        "priceBand": { "priceBandId": 3, "currencySymbol": "$" },   // see enums
        "photos": { "profile": { "medium": { "url": "https://resizer.otstatic.com/v4/photos/79845069-2?width=320&height=320" } } },
        "neighborhood": { "name": "Napa" },
        "statistics": {
          "recentReservationCount": 1,
          "reviews": { "allTimeTextReviewCount": 59, "ratings": { "overall": { "rating": 4.2 } } }
        },
        "primaryCuisine": { "name": "American" },
        "inPremiumMarketplace": false
      }
      // ...up to ridsPerList (15) restaurants
    ]
  } ] }
}
```
This is the cleanest source of restaurant metadata in the capture. If the SERP (`/s`) is
SSR-only (no JSON), this endpoint is a candidate for programmatic nearby discovery.

### RestaurantsMessages  (flow 869)

Fetches the templated "no availability" / cutoff copy strings for a restaurant. Pure
presentation; no real data. Included for completeness — a client can hardcode these.

- **Method / URL:** `POST /dapi/fe/gql?optype=query&opname=RestaurantsMessages`
- **Persisted query sha256Hash:** `9f6f582f1444c0a005c15191cf2a605d8ad96de88a21c55b4869c9a3cf2dd1d1`
- **No `x-query-timeout` header** on this one.

**Request body**
```json
{
  "operationName": "RestaurantsMessages",
  "variables": {
    "restaurantIds": [271534],
    "isSingleRestaurant": true,
    "date": "2026-06-02",
    "blockDayMessageRestaurantId": 271534,
    "time": "18:30"
  },
  "extensions": { "persistedQuery": { "version": 1,
    "sha256Hash": "9f6f582f1444c0a005c15191cf2a605d8ad96de88a21c55b4869c9a3cf2dd1d1" } }
}
```

**Response (trimmed)** — `data.restaurantsStandardMessages[]`, keyed message templates with
`[RestaurantName]`, `[ResoTime]`, `[CutoffTime]`, `[EarlyCutoffDays]` placeholders:
```json
{ "data": { "restaurantsStandardMessages": [ {
  "restaurantId": 271534,
  "noTimes": { "message": "At the moment, there’s no online availability within 3.5 hours of [ResoTime]." },
  "isBlockedDay": { "message": "Please accept our apologies, there is no availability with OpenTable on this date." },
  "partySizeTooBig": { "message": "Unfortunately, your party is too large ... at [RestaurantName]. ..." },
  "partySizeTooSmall": { "message": "..." },
  "leadTimeNotOk": { "message": "..." },
  "earlyCutOff": { "message": "..." },
  "afterCutOff": { "message": "..." },
  "notFarEnoughInAdvance": { "message": "..." },
  "tooFarInAdvance": { "message": "..." },
  "unableToConnect": { "message": "..." }
} ], "restaurantBlockedDayMessages": [] } }
```
These message keys are the human-readable mapping for the `noTimesReasons` enum.

### LocationPicker  (flows 846, 703, 262, 27, 70)

Returns the metro -> macro -> region geography hierarchy for a domain. Used to populate
the location dropdown. Useful for mapping `metroId` / `macroId` / region names to ids.

- **Method / URL:** `POST /dapi/fe/gql?optype=query&opname=LocationPicker`
- **Persisted query sha256Hash:** `0874f3998d8c3bf2a59575a27850342d1326e071cfd1366957bd1caecb2a2fd8`

**Request body**
```json
{
  "operationName": "LocationPicker",
  "variables": { "tld": "com", "metroId": 4, "domainId": 1 },
  "extensions": { "persistedQuery": { "version": 1,
    "sha256Hash": "0874f3998d8c3bf2a59575a27850342d1326e071cfd1366957bd1caecb2a2fd8" } }
}
```

**Response (trimmed)** — `data.featuredMetrosListForDomain[]`:
```json
{ "data": { "featuredMetrosListForDomain": [
  {
    "name": "New York City", "metroId": 8,
    "statistics": { "restaurantCount": 19317 },
    "urls": { "startPageLink": { "link": "https://www.opentable.com/metro/us/new-york-city-restaurants" } },
    "macros": [
      { "name": "Manhattan", "macroId": 16, "active": true,
        "statistics": { "restaurantCount": 11166 },
        "urls": { "startPageLink": { "link": ".../region/us/new-york-city/manhattan-restaurants" } } },
      { "name": "Brooklyn", "macroId": 24, "active": true, "statistics": { "restaurantCount": 4197 } }
    ]
  },
  { "name": "San Francisco Bay Area", "metroId": 4, "statistics": { "restaurantCount": 14638 }, "macros": [ /* ... */ ] }
] } }
```
Confirms: `metroId 8` = New York City, `metroId 4` = San Francisco Bay Area;
macros are sub-regions (Manhattan=16, Brooklyn=24, etc.). `active:false` macros have 0
bookable restaurants. This is a static-ish reference dataset — could be cached client-side.

### Session init  (flows 838, 834, 608)

- **Method / URL:** `POST /dapi/v1/session`
- **Request body:** empty (`Content-Length: 0`).
- **Required headers:** `Origin`, `x-csrf-token` (a UUID — see note), `User-Agent`, `Referer`,
  plus the cookie jar. No `Content-Type` needed (no body).

**Response body (NOT a csrf token):**
```json
{ "facebook": "4a0eeee9...", "sojern": "ce4905be..." }
```
These are hashed tracking identities for the pixel/meta and sojern trackers — NOT auth material.

**Set-Cookie on response:** refreshes `otuvid_f/_p/_t` (tracking UUIDs), `OT-SessionId`,
`OT-Session-Update-Date`, and Akamai `bm_sv`. It does **NOT** set a csrf cookie.

> KEY FINDING: `/dapi/v1/session` does not mint the csrf token. The request itself already
> carries an `x-csrf-token` (e.g. `a0e6c7b4-...`), which differs from the token used by the
> later Autocomplete call (`caee190a-...`). So the csrf token is sourced elsewhere (the SSR
> HTML page / a prior bootstrap), not from this endpoint. See Feasibility A.

### REST search results page  `GET /s`  (flow 653)

The human-facing search results page. This is **server-side rendered HTML, not a JSON API**.

- **Method / URL:** `GET /s?<params>`
- **Content-Type:** `text/html` (~384 KB gzipped response; bundle `/static/cfe/15/...`).
- **No `x-csrf-token`** — it's a top-level navigation (`Sec-Fetch-Mode: navigate`). Only the
  cookie jar is sent.

**Query params observed**
| Param | Example | Meaning |
|---|---|---|
| `dateTime` | `2026-05-31T18:30:00` | requested date+time (local, no TZ) |
| `covers` | `6` | party size (synonym for partySize) |
| `metroId` | `4` | metro to search |
| `regionIds[]` | `39` | region filter (repeatable) |
| `ridsAddons[]` | `271534` | restaurant ids to pin/add |
| `shouldUseLatLongSearch` | `false` | toggle lat/long vs metro/region search |
| `originCorrelationId` | UUID | tracking |

**Response:** full HTML document. The restaurant result set is NOT in a clean JSON endpoint
here — it is embedded in the page's hydration state (a `<script>` blob further down the body,
beyond the captured preview). The page then issues the gql `RestaurantsAvailability` calls
client-side to fill in times.

**Implication:** there is no observed clean "search restaurants in region X" JSON endpoint in
this capture. Programmatic search options are: (a) parse the SSR hydration JSON out of `/s`,
or (b) use `NoAvailabilityRestaurants` (lat/long based) for nearby discovery, or (c) capture
the actual SERP gql operation (likely exists but wasn't in scope of this capture — see Open
Questions).

Notable response header: `Content-Security-Policy` with `connect-src 'self'` — confirms all
XHR/fetch (gql) must be same-origin to `www.opentable.com`; and per-request `nonce-*` values
on `script-src` (HTML-only concern).


---

## Feasibility Notes

### A. CSRF token origin

`x-csrf-token` is a plain UUID sent on every `/dapi/...` POST. Evidence on where it comes from:

- The `/dapi/v1/session` **response body** is `{"facebook":"<hash>","sojern":"<hash>"}` — NO csrf
  token. Its `Set-Cookie` headers set `otuvid_*`, `OT-SessionId`, `bm_sv` — NO csrf cookie.
- The session **request itself already carries** `x-csrf-token: a0e6c7b4-...`, so the token
  predates the session call.
- The token is consistent within a page context: all the rest-profile-page calls (session,
  RestaurantsAvailability, MultiDay, NoAvailability, Messages, LocationPicker) used the SAME
  token `a0e6c7b4-...`. The Autocomplete call (fired from a different `/s` page context) used a
  DIFFERENT token `caee190a-...`.
- No `Set-Cookie` anywhere in the capture sets a csrf cookie, and the token is not derived from
  `OT-SessionId` (`e887572a-...`).

**Conclusion:** the csrf token is **generated/embedded by the SSR HTML page** (the JS bundle
reads it from the initial page state — likely a `<meta>` tag or the hydration JSON — and
attaches it to every fetch). It is effectively a **per-page-load random UUID, double-submitted**
as a header (no matching cookie observed). For a server-side replica this means: **fetch a page
first (`/s` or a restaurant page), scrape the csrf token out of the HTML, then reuse it for the
gql calls in that session.** It is NOT obtained from a clean JSON endpoint. RISK: if the server
actually validates the token against session state we couldn't confirm it from passive capture;
it may simply require *presence* + same-origin. Needs a live test (try a fresh random UUID).

### B. Persisted query hashes

All gql ops are Apollo **Automatic Persisted Queries** (APQ). The client never sends query text,
only the hash. Hashes captured (bundle `/static/cfe/15/`):

| Operation | sha256Hash |
|---|---|
| Autocomplete | `fe1d118abd4c227750693027c2414d43014c2493f64f49bcef5a65274ce9c3c3` |
| RestaurantsAvailability | `cbcf4838a9b399f742e3741785df64560a826d8d3cc2828aa01ab09a8455e29e` |
| RestaurantMultiDayAvailability | `e205414868b1d28d99f1f6a97693423f478dc95f5b8d6cdebb185fc0ec4ad0f6` |
| NoAvailabilityRestaurants | `63dd75293fa235eb5071dffa0b7d98d4b545726877d81d7935e6925a6be9c085` |
| RestaurantsMessages | `9f6f582f1444c0a005c15191cf2a605d8ad96de88a21c55b4869c9a3cf2dd1d1` |
| LocationPicker | `0874f3998d8c3bf2a59575a27850342d1326e071cfd1366957bd1caecb2a2fd8` |

**FRAGILITY:** these hashes are tied to the exact query documents baked into the JS bundle
(`cfe/15` = build 15). When OpenTable ships a new bundle, hashes can change and the server may
respond `PersistedQueryNotFound`. A robust client should: (a) pin these hashes but detect the
`PersistedQueryNotFound` error, and (b) fall back to sending the full query text + hash (standard
APQ registration) — which requires knowing the query document. Plan to re-scrape hashes from the
bundle periodically. Treat `15` as a moving version segment in the static path.

### C. Akamai bot protection

Akamai Bot Manager is active. Generated cookies present: `_abck`, `bm_sz`, `bm_sv`, `bm_s`,
`bm_so`, `bm_ss`, `bm_lso`, `ak_bmsc`. The sensor endpoint is
**`POST /Cgu6ii5vr/NSciOEE7/Q/JrLEVwSE/DFBxSQ/YyoOa/klIS191`** (flow ids 879/859/858, 17 hits),
body `{"body":"<obfuscated sensor data>"}` (Content-Type application/json, ~1.1 KB). Its
responses (200, empty body) refresh `bm_s`/`bm_sv` via Set-Cookie. The randomized path segment
(`Cgu6ii5vr/...`) rotates with the bundle.

**Mandatory?** Cannot prove from passive capture. Observations: `_abck` ends in `~0~` (the "0"
generally indicates a *valid/cleared* sensor state in Akamai BM; `~-1~` would be unvalidated).
The gql endpoints succeeded while these cookies were present. The HTML page sets the initial
`bm_*` cookies, and the sensor POST upgrades `_abck` to a validated state.

**RISK (HIGH):** A server-side replica that does not run the Akamai sensor JS will likely get a
challenged/invalid `_abck` and may be soft-blocked (403/429 or empty results) under load or from
datacenter IPs. Replicating the sensor payload is non-trivial (it is generated by obfuscated,
frequently-rotated Akamai JS). Mitigations to evaluate live: a headless browser to bootstrap
`_abck`/`bm_*` once and reuse the cookie jar; residential egress IP; low request rate. This is
the single biggest feasibility risk.

### D. Minimal cookie set

Likely functionally required (session + bot):
- `OT-SessionId`, `OT-Interactive-SessionId`, `OT-Session-Update-Date` — session identity (a UUID; same value across the capture).
- `_abck`, `ak_bmsc`, `bm_sz`, `bm_sv`, `bm_s` (and friends `bm_so`/`bm_ss`/`bm_lso`) — Akamai; presence almost certainly checked at the edge (see C).

Pure tracking / consent (almost certainly NOT required by the API):
- `OptanonConsent` (OneTrust cookie consent), `_fbp` (Facebook pixel), `otuvid` / `otuvid_f` /
  `otuvid_p` / `otuvid_t` (OpenTable visitor-id tracking), `ftc`, `ha_userSession`,
  `OT_dtp_values` (just remembers last date/covers UI selection).

There is **no auth cookie** in the anonymous flow (no JWT / login token) — only session + bot
cookies. That's good news for read-only search: no account needed.

### E. IDs and enums

- `restaurantIds` — integer OpenTable restaurant ids (e.g. `251134`, `271534`, `1779`).
- `metroId` — top-level market. Confirmed: `4` = San Francisco Bay Area, `8` = New York City.
- `regionIds[]` / `macroId` — sub-region within a metro (e.g. Manhattan macroId `16`, Brooklyn
  `24`). `regionIds[]=39` used on the `/s` SF search. From LocationPicker, macros nest under metros.
- `areaId` — a **geohash** string, e.g. `geohash:9q9nf710` (returned by Autocomplete; used as a
  point/area search anchor).
- `databaseRegion` — `"NA"` (North America). Sharding/region selector for the availability
  backend; other continents presumably have other codes.
- `partySize` vs `covers` — the SAME concept (number of diners). gql uses `partySize`; the REST
  `/s` page and the `OT_dtp_values` cookie use `covers`.
- `dateTime` format — `/s` page: `YYYY-MM-DDTHH:mm:ss` (local, no timezone). gql splits it into
  `date` (`YYYY-MM-DD`) + `time` (`HH:mm`, 24h, local to the restaurant).
- `privilegedAccess` — array of loyalty/partner programs to consider for special inventory:
  `["UberOneDiningProgram","VisaDiningProgram","VisaEventsProgram","ChaseDiningProgram"]`. Send
  empty `[]` for plain availability; sending all four just unlocks partner slots if any.
- `priceBandId` — price tier integer (observed `3`) with `currencySymbol` (`$`); maps to the
  $/$$/$$$/$$$$ UI bands.
- Slot `type` / `requireTypes` — `Standard` | `Experience` (special prix-fixe/ticketed events).
- `pointsValue` / `pointsType` / `redemptionTier` — OpenTable loyalty: points earned for the
  booking (e.g. `100`), and tier eligibility (`DineAnywhere`).
- `noTimesReasons` enum — observed `AboveMaxPartySize`; others implied by RestaurantsMessages
  keys: blocked day, lead time, early/after cutoff, party too small/big, too-far-in-advance.

---

## Open Questions / Needs Fresh Capture

1. **The actual SERP search gql operation.** The `/s` page is SSR HTML; the clean "list
   restaurants matching metro/region/cuisine with availability" JSON call was not isolated in
   this capture. There is very likely a gql op (something like `RestaurantSearch` /
   `MultiSearch` / `OneBoxSearch`) fired client-side on the results page. Re-capture by
   scrolling/paginating the `/s` results and watching `/dapi/fe/gql?opname=...`. Until then,
   nearby discovery can lean on `NoAvailabilityRestaurants` (lat/long) + Autocomplete.
2. **CSRF validation strength.** Live test whether a freshly-minted random UUID `x-csrf-token`
   is accepted, or whether it must match server session state. Determines if we can skip
   scraping it from HTML.
3. **Akamai necessity.** Live test whether the gql endpoints answer at all without valid
   `_abck`/`bm_*` (e.g. from a clean curl). This decides whether a headless-browser cookie
   bootstrap is mandatory.
4. **Restaurant detail endpoint.** No dedicated single-restaurant "profile data" gql op (name,
   hours, menu, full description) was captured — the profile page is also SSR. Capture the
   restaurant profile page's gql calls if rich detail is needed.
5. **Persisted-query fallback.** Capture at least one full APQ registration (query text +
   `PersistedQueryNotFound` round-trip) so the client can self-heal when `cfe/15` bumps.
6. **databaseRegion values** for non-NA markets, and the full price-band id -> symbol mapping.
