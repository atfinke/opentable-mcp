import { test } from "node:test";
import assert from "node:assert/strict";

import { applyOffset, OpenTableClient } from "../src/opentable/client.js";
import { CapturedSessionProvider } from "../src/opentable/capturedSession.js";
import { OpenTableError } from "../src/opentable/errors.js";

function provider(): CapturedSessionProvider {
  return new CapturedSessionProvider({
    cookieHeader: "_abck=abc~0~z; OT-SessionId=s1; ak_bmsc=y",
    csrfToken: "csrf-token",
    userAgent: "UA",
    now: () => 0,
  });
}

function client(fetchImpl: typeof globalThis.fetch): OpenTableClient {
  return new OpenTableClient({
    databaseRegion: "NA",
    timeoutMs: 5000,
    sessionProvider: provider(),
    fetchImpl,
    now: () => 0,
  });
}

function jsonResponse(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("applyOffset adds minutes and wraps within a day", () => {
  assert.equal(applyOffset("18:30", -30), "18:00");
  assert.equal(applyOffset("18:30", 30), "19:00");
  assert.equal(applyOffset("23:45", 30), "00:15");
  assert.equal(applyOffset("00:15", -30), "23:45");
});

test("autocomplete parses suggestions", async () => {
  const fetchImpl = (async () =>
    jsonResponse({
      data: {
        autocomplete: {
          autocompleteResults: [
            {
              name: "Alameda",
              type: "SuggestedSearch",
              latitude: 37.76,
              longitude: -122.24,
              query: { areaId: "geohash:9q9nf710", metroId: null },
            },
          ],
          correlationId: "c1",
        },
      },
    })) as unknown as typeof globalThis.fetch;

  const results = await client(fetchImpl).autocomplete({ term: "alameda", latitude: 37.7, longitude: -122.2 });
  assert.equal(results.length, 1);
  assert.equal(results[0]?.name, "Alameda");
  assert.equal(results[0]?.query?.areaId, "geohash:9q9nf710");
});

test("restaurantsAvailability normalizes slots into local times", async () => {
  const fetchImpl = (async () =>
    jsonResponse({
      data: {
        availability: [
          {
            restaurantId: 251134,
            availabilityDays: [
              {
                noTimesReasons: [],
                slots: [
                  { isAvailable: true, timeOffsetMinutes: -30, type: "Standard", pointsValue: 100, slotHash: "h1" },
                  { isAvailable: true, timeOffsetMinutes: 0, type: "Standard" },
                  { isAvailable: false, timeOffsetMinutes: 15 },
                ],
              },
            ],
          },
        ],
      },
    })) as unknown as typeof globalThis.fetch;

  const availability = await client(fetchImpl).restaurantsAvailability({
    restaurantIds: [251134],
    date: "2026-06-02",
    time: "18:30",
    partySize: 2,
  });

  assert.equal(availability.length, 1);
  const first = availability[0];
  assert.equal(first?.available, true);
  assert.equal(first?.restaurantId, 251134);
  // unavailable slot is filtered out
  assert.equal(first?.times.length, 2);
  assert.equal(first?.times[0]?.dateTime, "2026-06-02T18:00:00");
  assert.equal(first?.times[1]?.dateTime, "2026-06-02T18:30:00");
});

test("a 403 surfaces as AKAMAI_BLOCKED", async () => {
  const fetchImpl = (async () => new Response("Access Denied", { status: 403 })) as unknown as typeof globalThis.fetch;
  await assert.rejects(
    () => client(fetchImpl).autocomplete({ term: "x", latitude: 1, longitude: 2 }),
    (err: unknown) => err instanceof OpenTableError && err.code === "AKAMAI_BLOCKED",
  );
});

test("PersistedQueryNotFound surfaces as PERSISTED_QUERY_NOT_FOUND", async () => {
  const fetchImpl = (async () =>
    jsonResponse({
      errors: [{ message: "PersistedQueryNotFound", extensions: { code: "PERSISTED_QUERY_NOT_FOUND" } }],
    })) as unknown as typeof globalThis.fetch;
  await assert.rejects(
    () => client(fetchImpl).locationPicker({ metroId: 4 }),
    (err: unknown) => err instanceof OpenTableError && err.code === "PERSISTED_QUERY_NOT_FOUND",
  );
});

test("nearbyRestaurants flattens lolz lists into cards", async () => {
  const fetchImpl = (async () =>
    jsonResponse({
      data: {
        lolzLists: [
          {
            title: { titleId: "Restaurants you may also like" },
            restaurants: [
              {
                restaurantId: 251134,
                name: "Norman Rose Tavern",
                neighborhood: { name: "Napa" },
                primaryCuisine: { name: "American" },
                priceBand: { priceBandId: 3, currencySymbol: "$" },
                statistics: { reviews: { allTimeTextReviewCount: 59, ratings: { overall: { rating: 4.2 } } } },
                coordinates: { latitude: 38.29, longitude: -122.28 },
              },
            ],
          },
        ],
      },
    })) as unknown as typeof globalThis.fetch;

  const cards = await client(fetchImpl).nearbyRestaurants({
    latitude: 38.3,
    longitude: -122.7,
    requestedDate: "2026-06-02",
    requestedTime: "18:30",
    partySize: 2,
    requestDateTime: "2026-05-28T21:34:00",
  });
  assert.equal(cards.length, 1);
  assert.equal(cards[0]?.name, "Norman Rose Tavern");
  assert.equal(cards[0]?.priceBand?.priceBandId, 3);
});
