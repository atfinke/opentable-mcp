import { randomUUID } from "node:crypto";

import { z } from "zod";

import { GQL_PATH, OPENTABLE_ORIGIN } from "../meta.js";
import {
  akamaiBlocked,
  csrfRejected,
  OpenTableError,
  persistedQueryNotFound,
} from "./errors.js";
import { FALLBACK_APQ_HASHES, type OpenTableOperation } from "./persistedQueries.js";
import {
  humanizeAge,
  isAbckValidated,
  serializeCookies,
  type RefreshReason,
  type Session,
  type SessionProvider,
} from "./session.js";
import { SessionStore } from "./sessionStore.js";
import {
  AutocompleteDataSchema,
  AutocompleteItemSchema,
  gqlEnvelope,
  LocationPickerDataSchema,
  MultiDayAvailabilityDataSchema,
  NoAvailabilityDataSchema,
  type NormalizedAvailability,
  type NormalizedDay,
  type NormalizedTime,
  RestaurantAvailabilitySchema,
  RestaurantCardSchema,
  RestaurantsAvailabilityDataSchema,
  SlotSchema,
} from "./types.js";

type FetchImpl = typeof globalThis.fetch;

const PRIVILEGED_ACCESS = [
  "UberOneDiningProgram",
  "VisaDiningProgram",
  "VisaEventsProgram",
  "ChaseDiningProgram",
];

/** Reuse a cached session for this long before proactively re-bootstrapping. */
const SESSION_TTL_MS = 20 * 60 * 1000;

interface PageContext {
  pageGroup: string;
  pageType: string;
  queryTimeout: number;
  referer: string;
}

const SEARCH_CONTEXT: PageContext = {
  pageGroup: "search",
  pageType: "multi-search",
  queryTimeout: 1500,
  referer: `${OPENTABLE_ORIGIN}/s`,
};

const PROFILE_CONTEXT: PageContext = {
  pageGroup: "rest-profile",
  pageType: "restprofilepage",
  queryTimeout: 2000,
  referer: `${OPENTABLE_ORIGIN}/`,
};

const PROFILE_AVAILABILITY_CONTEXT: PageContext = {
  ...PROFILE_CONTEXT,
  queryTimeout: 5500,
};

export interface OpenTableClientOptions {
  databaseRegion: string;
  timeoutMs: number;
  sessionProvider: SessionProvider;
  store?: SessionStore | undefined;
  fetchImpl?: FetchImpl;
  now?: () => number;
}

export class OpenTableClient {
  private readonly databaseRegion: string;
  private readonly timeoutMs: number;
  private readonly provider: SessionProvider;
  private readonly store: SessionStore | undefined;
  private readonly fetchImpl: FetchImpl;
  private readonly now: () => number;

  private session: Session | null = null;
  private acquiring: Promise<Session> | null = null;

  constructor(options: OpenTableClientOptions) {
    this.databaseRegion = options.databaseRegion;
    this.timeoutMs = options.timeoutMs;
    this.provider = options.sessionProvider;
    this.store = options.store;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.now = options.now ?? Date.now;
  }

  /* -------------------------------- session mgmt -------------------------------- */

  private async ensureSession(): Promise<Session> {
    const current = this.session;
    if (
      current &&
      this.provider.isLikelyValid(current) &&
      this.now() - current.acquiredAt < SESSION_TTL_MS
    ) {
      return current;
    }
    if (!this.acquiring) {
      this.acquiring = this.provider
        .acquire()
        .then((session) => {
          this.setSession(session);
          return session;
        })
        .finally(() => {
          this.acquiring = null;
        });
    }
    return this.acquiring;
  }

  private async refreshFor(code: OpenTableError["code"], current: Session): Promise<void> {
    const reason: RefreshReason = {
      kind:
        code === "AKAMAI_BLOCKED"
          ? "akamai-blocked"
          : code === "PERSISTED_QUERY_NOT_FOUND"
            ? "persisted-query-not-found"
            : "csrf-rejected",
    };
    const refreshed = await this.provider.refresh(current, reason);
    if (refreshed) this.setSession(refreshed);
  }

  private setSession(session: Session): void {
    this.session = session;
    this.store?.save({
      cookies: session.cookies,
      apqHashes: session.apqHashes,
      userAgent: session.userAgent,
      acquiredAt: session.acquiredAt,
      source: session.source,
      ...(session.csrfToken !== undefined && { csrfToken: session.csrfToken }),
      ...(session.bundleVersion !== undefined && { bundleVersion: session.bundleVersion }),
    });
  }

  /** Force a re-bootstrap (used by the session_status tool). */
  async refreshSession(): Promise<Session> {
    const current = this.session ?? (await this.provider.acquire());
    const refreshed = await this.provider.refresh(current, { kind: "manual" });
    const next = refreshed ?? (await this.provider.acquire());
    this.setSession(next);
    return next;
  }

  sessionStatus(): Record<string, unknown> {
    const s = this.session;
    if (!s) return { acquired: false, message: "No session acquired yet." };
    return {
      acquired: true,
      source: s.source,
      ageHuman: humanizeAge(s.acquiredAt, this.now()),
      hasCsrfToken: s.csrfToken !== undefined,
      abckPresent: Boolean(s.cookies["_abck"]),
      abckValidated: isAbckValidated(s.cookies),
      cookieNames: Object.keys(s.cookies).sort(),
      bundleVersion: s.bundleVersion ?? null,
      apqOperations: Object.keys(s.apqHashes).sort(),
    };
  }

  /* ----------------------------------- gql core --------------------------------- */

  private async execute<T extends z.ZodTypeAny>(
    operation: OpenTableOperation,
    variables: Record<string, unknown>,
    context: PageContext,
    dataSchema: T,
  ): Promise<z.infer<T>> {
    const retryable = new Set(["AKAMAI_BLOCKED", "PERSISTED_QUERY_NOT_FOUND", "CSRF_REJECTED"]);
    let lastError: OpenTableError | undefined;

    for (let attempt = 0; attempt < 2; attempt++) {
      const session = await this.ensureSession();
      try {
        return await this.sendGql(session, operation, variables, context, dataSchema);
      } catch (error) {
        if (error instanceof OpenTableError && retryable.has(error.code) && attempt === 0) {
          lastError = error;
          await this.refreshFor(error.code, session);
          continue;
        }
        throw error;
      }
    }
    throw lastError ?? new OpenTableError("GRAPHQL_ERROR", `Operation ${operation} failed.`);
  }

  private async sendGql<T extends z.ZodTypeAny>(
    session: Session,
    operation: OpenTableOperation,
    variables: Record<string, unknown>,
    context: PageContext,
    dataSchema: T,
  ): Promise<z.infer<T>> {
    const hash = session.apqHashes[operation] ?? FALLBACK_APQ_HASHES[operation];
    const url = `${OPENTABLE_ORIGIN}${GQL_PATH}?optype=query&opname=${operation}`;

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "*/*",
      "Accept-Language": "en-US,en;q=0.9",
      Origin: OPENTABLE_ORIGIN,
      Referer: context.referer,
      "User-Agent": session.userAgent,
      "ot-page-group": context.pageGroup,
      "ot-page-type": context.pageType,
      "x-query-timeout": String(context.queryTimeout),
      // Modern browsers send these on same-origin fetch; Akamai requires them on
      // the hardened availability endpoints (without, those calls get 403'd).
      "Sec-Fetch-Site": "same-origin",
      "Sec-Fetch-Mode": "cors",
      "Sec-Fetch-Dest": "empty",
      Priority: "u=3, i",
      Cookie: serializeCookies(session.cookies),
    };
    if (session.csrfToken) headers["x-csrf-token"] = session.csrfToken;
    // sec-ch-ua client hints are Chromium-only — emit them only for a Chrome UA
    // so a Safari-captured session stays internally consistent.
    const chrome = session.userAgent.match(/Chrome\/(\d+)/);
    if (chrome) {
      const v = chrome[1];
      headers["sec-ch-ua"] = `"Google Chrome";v="${v}", "Chromium";v="${v}", "Not)A;Brand";v="24"`;
      headers["sec-ch-ua-mobile"] = "?0";
      headers["sec-ch-ua-platform"] = '"macOS"';
    }

    const body = JSON.stringify({
      operationName: operation,
      variables,
      extensions: { persistedQuery: { version: 1, sha256Hash: hash } },
    });

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "POST",
        headers,
        body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new OpenTableError("NETWORK_ERROR", `Request to ${operation} failed.`, { cause: error });
    }

    const text = await response.text();

    if (response.status === 403 || /Access Denied|Reference #\d|"errorCode"/.test(text)) {
      throw akamaiBlocked(
        `HTTP ${response.status}`,
        humanizeAge(session.acquiredAt, this.now()),
      );
    }
    if (!response.ok) {
      throw new OpenTableError("HTTP_ERROR", `${operation} returned HTTP ${response.status}.`);
    }

    // Akamai/OpenTable rotate _abck and bm_* on each response — absorb them so
    // the jar stays fresh for the next call.
    this.absorbSetCookies(session, response);

    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch (error) {
      throw new OpenTableError("PARSE_ERROR", `${operation} returned non-JSON.`, { cause: error });
    }

    const envelope = gqlEnvelope(dataSchema).safeParse(json);
    if (!envelope.success) {
      throw new OpenTableError(
        "PARSE_ERROR",
        `${operation} response did not match the expected schema: ${envelope.error.issues
          .map((i) => `${i.path.join(".") || "<root>"}: ${i.message}`)
          .join("; ")}`,
      );
    }

    const errors = envelope.data.errors ?? [];
    if (errors.length > 0) {
      this.classifyGraphQLErrors(operation, errors);
    }
    if (envelope.data.data == null) {
      throw new OpenTableError("GRAPHQL_ERROR", `${operation} returned no data.`);
    }
    return envelope.data.data as z.infer<T>;
  }

  /** Merge a response's Set-Cookie values into the live session jar and persist. */
  private absorbSetCookies(session: Session, response: Response): void {
    const setCookies = response.headers.getSetCookie?.() ?? [];
    if (setCookies.length === 0) return;
    let changed = false;
    for (const sc of setCookies) {
      const first = sc.split(";", 1)[0] ?? "";
      const eq = first.indexOf("=");
      if (eq <= 0) continue;
      const name = first.slice(0, eq).trim();
      const value = first.slice(eq + 1).trim();
      // Ignore cookie deletions (expired/empty) so we never clobber a good value.
      if (!value || value === "deleted" || session.cookies[name] === value) continue;
      // Never let a response downgrade a sensor-validated _abck to an unvalidated
      // one — that would make the cached session look dead on the next startup.
      if (name === "_abck" && isAbckValidated(session.cookies) && value.split("~")[1] !== "0") {
        continue;
      }
      session.cookies[name] = value;
      changed = true;
    }
    if (changed && session === this.session) this.setSession(session);
  }

  private classifyGraphQLErrors(
    operation: OpenTableOperation,
    errors: {
      message?: string | undefined;
      extensions?: { code?: string | undefined } | null | undefined;
    }[],
  ): never {
    const messages = errors.map((e) => e.message ?? "").join("; ");
    const codes = errors.map((e) => e.extensions?.code ?? "").join("; ");
    if (/PersistedQueryNotFound/i.test(messages) || /PERSISTED_QUERY_NOT_FOUND/i.test(codes)) {
      throw persistedQueryNotFound(operation);
    }
    if (/csrf/i.test(messages) || /csrf/i.test(codes)) {
      throw csrfRejected();
    }
    throw new OpenTableError("GRAPHQL_ERROR", `${operation} GraphQL error: ${messages || codes}`);
  }

  /* ----------------------------------- methods ---------------------------------- */

  async autocomplete(params: {
    term: string;
    latitude: number;
    longitude: number;
  }): Promise<z.infer<typeof AutocompleteItemSchema>[]> {
    const data = await this.execute(
      "Autocomplete",
      {
        term: params.term,
        latitude: params.latitude,
        longitude: params.longitude,
        useNewVersion: true,
      },
      SEARCH_CONTEXT,
      AutocompleteDataSchema,
    );
    return data.autocomplete?.autocompleteResults ?? [];
  }

  async locationPicker(params: {
    metroId: number;
    domainId?: number;
    tld?: string;
  }): Promise<z.infer<typeof LocationPickerDataSchema>["featuredMetrosListForDomain"]> {
    const data = await this.execute(
      "LocationPicker",
      { tld: params.tld ?? "com", metroId: params.metroId, domainId: params.domainId ?? 1 },
      SEARCH_CONTEXT,
      LocationPickerDataSchema,
    );
    return data.featuredMetrosListForDomain ?? [];
  }

  async restaurantsAvailability(params: {
    restaurantIds: number[];
    date: string;
    time: string;
    partySize: number;
  }): Promise<NormalizedAvailability[]> {
    const data = await this.execute(
      "RestaurantsAvailability",
      {
        onlyPop: false,
        forwardDays: 0,
        requireTimes: false,
        requireTypes: ["Standard", "Experience"],
        privilegedAccess: PRIVILEGED_ACCESS,
        restaurantIds: params.restaurantIds,
        restaurantAvailabilityTokens: [],
        loyaltyRedemptionTiers: [],
        date: params.date,
        time: params.time,
        partySize: params.partySize,
        databaseRegion: this.databaseRegion,
        attributionToken: this.availabilityAttributionToken(params.restaurantIds),
        correlationId: randomUUID(),
        forwardMinutes: 210,
        backwardMinutes: 210,
      },
      PROFILE_AVAILABILITY_CONTEXT,
      RestaurantsAvailabilityDataSchema,
    );
    return (data.availability ?? [])
      .filter((r): r is z.infer<typeof RestaurantAvailabilitySchema> => r != null)
      .map((r) => normalizeAvailability(r, params.date, params.time));
  }

  async multiDayAvailability(params: {
    restaurantId: number;
    date: string;
    time: string;
    partySize: number;
    forwardDays?: number;
  }): Promise<{ days: NormalizedDay[]; noTimesReasons: string[] }> {
    const data = await this.execute(
      "RestaurantMultiDayAvailability",
      {
        onlyPop: false,
        forwardDays: params.forwardDays ?? 95,
        noForwardDays: 0,
        requireTimes: true,
        notRequireTimes: false,
        requireTypes: ["Standard", "Experience"],
        privilegedAccess: PRIVILEGED_ACCESS,
        date: params.date,
        time: params.time,
        partySize: params.partySize,
        databaseRegion: this.databaseRegion,
        loyaltyRedemptionTiers: [],
        blockDayMessageRestaurantId: params.restaurantId,
        forwardMinutes: 1440,
        backwardMinutes: 0,
        backwardTimeslots: 0,
        correlationId: randomUUID(),
        restaurantIds: [params.restaurantId],
        forwardTimeslots: 5,
      },
      PROFILE_CONTEXT,
      MultiDayAvailabilityDataSchema,
    );

    // Unlike RestaurantsAvailability, this scans many days: flatten every
    // availabilityDay (not just day 0) into a dated, times-bearing entry.
    const days: NormalizedDay[] = [];
    for (const restaurant of data.availability ?? []) {
      for (const day of restaurant?.availabilityDays ?? []) {
        const offset = day.dayOffset ?? 0;
        const dayDate = addDays(params.date, offset);
        const times: NormalizedTime[] = [];
        for (const slot of day.slots ?? []) {
          if (slot.isAvailable === false) continue;
          times.push(normalizeSlot(slot, dayDate, params.time));
        }
        if (times.length > 0) days.push({ date: dayDate, dayOffset: offset, times });
      }
    }

    const noTimesReasons = new Set<string>();
    for (const entry of data.noAvailability ?? []) {
      for (const day of entry?.availabilityDays ?? []) {
        for (const reason of day.noTimesReasons ?? []) noTimesReasons.add(reason);
      }
    }
    return { days, noTimesReasons: [...noTimesReasons] };
  }

  async nearbyRestaurants(params: {
    latitude: number;
    longitude: number;
    requestedDate: string;
    requestedTime: string;
    partySize: number;
    requestDateTime: string;
    anchorRestaurantId?: number | undefined;
    ridsPerList?: number;
  }): Promise<z.infer<typeof RestaurantCardSchema>[]> {
    const data = await this.execute(
      "NoAvailabilityRestaurants",
      {
        tld: "com",
        latitude: params.latitude,
        longitude: params.longitude,
        requestDateTime: params.requestDateTime,
        partySize: params.partySize,
        requestedDate: params.requestedDate,
        requestedTime: params.requestedTime,
        restaurants:
          params.anchorRestaurantId !== undefined
            ? [{ rid: params.anchorRestaurantId, isListing: false }]
            : [],
        pageType: "networkUnavailableRestaurantProfile",
        ridsPerList: params.ridsPerList ?? 15,
      },
      { ...PROFILE_CONTEXT, queryTimeout: 5000 },
      NoAvailabilityDataSchema,
    );

    const cards: z.infer<typeof RestaurantCardSchema>[] = [];
    for (const list of data.lolzLists ?? []) {
      for (const r of list.restaurants ?? []) cards.push(r);
    }
    return cards;
  }

  private availabilityAttributionToken(restaurantIds: number[]): string {
    const timestamp = new Date(this.now()).toISOString().slice(0, 19);
    const encodedTimestamp = encodeURIComponent(timestamp);
    const encodedRestaurants = encodeURIComponent(restaurantIds.join(","));
    return `x=${encodedTimestamp}&c=1&pt1=1&pt2=1&er=${encodedRestaurants}`;
  }
}

/* -------------------------------- normalization --------------------------------- */

function normalizeAvailability(
  raw: z.infer<typeof RestaurantAvailabilitySchema>,
  baseDate: string,
  baseTime: string,
): NormalizedAvailability {
  const day = raw.availabilityDays?.[0];
  const times: NormalizedTime[] = [];
  for (const slot of day?.slots ?? []) {
    if (slot.isAvailable === false) continue;
    times.push(normalizeSlot(slot, baseDate, baseTime));
  }
  return {
    restaurantId: raw.restaurantId ?? undefined,
    available: times.length > 0,
    noTimesReasons: day?.noTimesReasons ?? [],
    times,
  };
}

/**
 * One slot -> canonical machine fields. `dateTime` is ISO-8601 *local to the
 * restaurant* (no timezone — OpenTable doesn't supply one); consuming agents
 * format/zone it as they like. Raw `timeOffsetMinutes` is preserved.
 */
function normalizeSlot(
  slot: z.infer<typeof SlotSchema>,
  baseDate: string,
  baseTime: string,
): NormalizedTime {
  const offset = slot.timeOffsetMinutes ?? 0;
  const hhmm = applyOffset(baseTime, offset);
  // A negative/large offset can roll across midnight; shift the date to match.
  const totalMin = timeToMinutes(baseTime) + offset;
  const dayShift = Math.floor(totalMin / 1440);
  return {
    dateTime: `${addDays(baseDate, dayShift)}T${hhmm}:00`,
    timeOffsetMinutes: offset,
    type: slot.type ?? "Standard",
    pointsValue: slot.pointsValue ?? undefined,
    slotHash: slot.slotHash ?? undefined,
  };
}

function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map((n) => Number.parseInt(n, 10));
  return (h ?? 0) * 60 + (m ?? 0);
}

/** Add `n` days to a `YYYY-MM-DD` date string (UTC math; date-only, no TZ drift). */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map((v) => Number.parseInt(v, 10));
  const dt = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1));
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}

/** Add an offset (minutes) to an `HH:mm` base time, clamping within the day. */
export function applyOffset(baseTime: string, offsetMinutes: number): string {
  const [h, m] = baseTime.split(":").map((n) => Number.parseInt(n, 10));
  const total = (h ?? 0) * 60 + (m ?? 0) + offsetMinutes;
  const clamped = ((total % 1440) + 1440) % 1440;
  const hh = Math.floor(clamped / 60);
  const mm = clamped % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}
