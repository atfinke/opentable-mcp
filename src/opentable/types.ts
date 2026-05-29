import { z } from "zod";

/**
 * Lenient schemas for OpenTable's GraphQL responses. We validate only the fields
 * we surface and let zod strip the rest (tracking/__typename noise). Most nested
 * objects are `.nullish()` because the API frequently returns null branches.
 */

export const GraphQLErrorSchema = z.object({
  message: z.string().optional(),
  extensions: z.object({ code: z.string().optional() }).nullish(),
});

export function gqlEnvelope<T extends z.ZodTypeAny>(data: T) {
  return z.object({
    data: data.nullish(),
    errors: z.array(GraphQLErrorSchema).nullish(),
  });
}

/* ---------------------------------- Autocomplete --------------------------------- */

export const AutocompleteItemSchema = z.object({
  // For type === "Restaurant", `id` is the numeric OpenTable restaurantId.
  id: z.string().nullish(),
  type: z.string().nullish(),
  name: z.string().nullish(),
  latitude: z.number().nullish(),
  longitude: z.number().nullish(),
  metroId: z.number().nullish(),
  macroName: z.string().nullish(),
  neighborhoodName: z.string().nullish(),
  query: z
    .object({
      metroId: z.string().nullish(),
      originalTerm: z.string().nullish(),
      term: z.string().nullish(),
      latitude: z.string().nullish(),
      longitude: z.string().nullish(),
      areaId: z.string().nullish(),
    })
    .nullish(),
});

export const AutocompleteDataSchema = z.object({
  autocomplete: z
    .object({
      autocompleteResults: z.array(AutocompleteItemSchema).nullish(),
      correlationId: z.string().nullish(),
    })
    .nullish(),
});

/* ------------------------------- Availability (shared) --------------------------- */

export const SlotSchema = z.object({
  isAvailable: z.boolean().nullish(),
  timeOffsetMinutes: z.number().nullish(),
  slotHash: z.string().nullish(),
  slotAvailabilityToken: z.string().nullish(),
  type: z.string().nullish(),
  pointsType: z.string().nullish(),
  pointsValue: z.number().nullish(),
  attributes: z.array(z.string()).nullish(),
});

export const AvailabilityDaySchema = z.object({
  dayOffset: z.number().nullish(),
  noTimesReasons: z.array(z.string()).nullish(),
  allowNextAvailable: z.boolean().nullish(),
  slots: z.array(SlotSchema).nullish(),
});

export const RestaurantAvailabilitySchema = z.object({
  restaurantId: z.number().nullish(),
  restaurantAvailabilityToken: z.string().nullish(),
  availabilityDays: z.array(AvailabilityDaySchema).nullish(),
});

export const RestaurantsAvailabilityDataSchema = z.object({
  availability: z.array(RestaurantAvailabilitySchema.nullable()).nullish(),
});

export const MultiDayAvailabilityDataSchema = z.object({
  availability: z.array(RestaurantAvailabilitySchema.nullable()).nullish(),
  noAvailability: z
    .array(
      z
        .object({
          availabilityDays: z
            .array(z.object({ noTimesReasons: z.array(z.string()).nullish() }))
            .nullish(),
        })
        .nullable(),
    )
    .nullish(),
});

/* ----------------------------- Restaurant cards (lolz) --------------------------- */

export const RestaurantCardSchema = z.object({
  restaurantId: z.number().nullish(),
  name: z.string().nullish(),
  restaurantAvailabilityToken: z.string().nullish(),
  contactInformation: z.object({ formattedPhoneNumber: z.string().nullish() }).nullish(),
  coordinates: z.object({ latitude: z.number().nullish(), longitude: z.number().nullish() }).nullish(),
  urls: z.object({ profileLink: z.object({ link: z.string().nullish() }).nullish() }).nullish(),
  priceBand: z
    .object({ priceBandId: z.number().nullish(), currencySymbol: z.string().nullish() })
    .nullish(),
  photos: z
    .object({ profile: z.object({ medium: z.object({ url: z.string().nullish() }).nullish() }).nullish() })
    .nullish(),
  neighborhood: z.object({ name: z.string().nullish() }).nullish(),
  statistics: z
    .object({
      recentReservationCount: z.number().nullish(),
      reviews: z
        .object({
          allTimeTextReviewCount: z.number().nullish(),
          ratings: z.object({ overall: z.object({ rating: z.number().nullish() }).nullish() }).nullish(),
        })
        .nullish(),
    })
    .nullish(),
  primaryCuisine: z.object({ name: z.string().nullish() }).nullish(),
  inPremiumMarketplace: z.boolean().nullish(),
});

export const NoAvailabilityDataSchema = z.object({
  lolzLists: z
    .array(
      z.object({
        title: z.object({ titleId: z.string().nullish() }).nullish(),
        correlationId: z.string().nullish(),
        restaurants: z.array(RestaurantCardSchema).nullish(),
      }),
    )
    .nullish(),
});

/* --------------------------------- LocationPicker -------------------------------- */

export const MacroSchema = z.object({
  name: z.string().nullish(),
  macroId: z.number().nullish(),
  active: z.boolean().nullish(),
  statistics: z.object({ restaurantCount: z.number().nullish() }).nullish(),
  urls: z.object({ startPageLink: z.object({ link: z.string().nullish() }).nullish() }).nullish(),
});

export const MetroSchema = z.object({
  name: z.string().nullish(),
  metroId: z.number().nullish(),
  statistics: z.object({ restaurantCount: z.number().nullish() }).nullish(),
  urls: z.object({ startPageLink: z.object({ link: z.string().nullish() }).nullish() }).nullish(),
  macros: z.array(MacroSchema).nullish(),
});

export const LocationPickerDataSchema = z.object({
  featuredMetrosListForDomain: z.array(MetroSchema).nullish(),
});

/* -------------------------------- Normalized output ------------------------------ */

export interface NormalizedTime {
  /** ISO-8601 datetime LOCAL to the restaurant (no timezone — OpenTable supplies none). */
  dateTime: string;
  /** Raw API value: minutes relative to the requested time. */
  timeOffsetMinutes: number;
  type: string;
  pointsValue: number | undefined;
  slotHash: string | undefined;
}

export interface NormalizedAvailability {
  restaurantId: number | undefined;
  available: boolean;
  noTimesReasons: string[];
  times: NormalizedTime[];
}

export interface NormalizedDay {
  date: string; // YYYY-MM-DD
  dayOffset: number;
  times: NormalizedTime[];
}
