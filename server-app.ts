import { GoogleGenAI } from '@google/genai';
import express from 'express';
import fs from 'fs';
import path from 'path';
import Stripe from 'stripe';
import type {
  ActivityItem,
  BudgetBreakdown,
  DayItinerary,
  GeoPoint,
  ItineraryResponse,
  LiveMapRouteResponse,
  PaymentPlan,
  RouteInfo,
  TravelMode,
  TravelPreferences,
  VerifiedPlace,
} from './src/types/travel.ts';

export const DEFAULT_PORT = 3000;
const PLACES_URL = 'https://places.googleapis.com/v1/places:searchText';
const ROUTES_URL = 'https://routes.googleapis.com/directions/v2:computeRoutes';
const MAPS_SOLUTION_ID = 'gmp_mcp_codeassist_v1_aistudio';
const PLACES_FIELD_MASK =
  'places.id,places.displayName,places.formattedAddress,places.primaryType,places.location,places.rating,places.userRatingCount,places.priceLevel,places.regularOpeningHours.weekdayDescriptions,places.googleMapsUri';
const ROUTES_FIELD_MASK =
  'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline,routes.warnings';

const PLACEHOLDER_PREFIXES = ['MY_', 'YOUR_', 'REPLACE_', 'CHANGE_ME'];

function cleanSecret(value: string | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const upper = trimmed.toUpperCase();
  if (PLACEHOLDER_PREFIXES.some((p) => upper.startsWith(p))) return null;
  return trimmed;
}

function loadFirebaseWebApiKey(): string | null {
  const fromEnv = cleanSecret(process.env.FIREBASE_WEB_API_KEY);
  if (fromEnv) return fromEnv;
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as { apiKey?: string };
      return cleanSecret(parsed.apiKey);
    }
  } catch {
    // Config file unreadable in current runtime.
  }
  return null;
}

function getConfig() {
  const geminiKey = cleanSecret(process.env.GEMINI_API_KEY);
  const mapsKey = cleanSecret(process.env.GOOGLE_MAPS_API_KEY);
  const stripeKey = cleanSecret(process.env.STRIPE_SECRET_KEY);
  const stripeWebhookSecret = cleanSecret(process.env.STRIPE_WEBHOOK_SECRET);
  const vercelUrl = cleanSecret(process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL);
  const appUrl =
    cleanSecret(process.env.APP_URL) ||
    (vercelUrl ? (vercelUrl.startsWith('http') ? vercelUrl : `https://${vercelUrl}`) : `http://localhost:${DEFAULT_PORT}`);
  const geminiModel = (process.env.GEMINI_MODEL || 'gemini-helium').trim();
  const regionCode = (process.env.GOOGLE_MAPS_REGION_CODE || 'in').trim();
  return { geminiKey, mapsKey, stripeKey, stripeWebhookSecret, appUrl, geminiModel, regionCode };
}

const ALLOWED_MAPS_HOSTS = new Set([
  'maps.google.com',
  'www.google.com',
  'google.com',
  'maps.app.goo.gl',
  'goo.gl',
]);

const ALLOWED_TRAVEL_MODES = new Set<TravelMode>([
  'DRIVE',
  'TWO_WHEELER',
  'TRANSIT',
  'WALK',
  'BICYCLE',
]);

const ALLOWED_PLACE_CATEGORIES = new Set(['attraction', 'restaurant', 'all']);

const OUTBOUND_TIMEOUT_MS = 15_000;

function sanitizeText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function sanitizeGoogleMapsUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (!ALLOWED_MAPS_HOSTS.has(host)) return null;
    if ((host === 'www.google.com' || host === 'google.com') && !parsed.pathname.startsWith('/maps')) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function redactSecrets(message: string): string {
  const { geminiKey, mapsKey, stripeKey, stripeWebhookSecret } = getConfig();
  let safe = message;
  if (geminiKey) safe = safe.split(geminiKey).join('[REDACTED]');
  if (mapsKey) safe = safe.split(mapsKey).join('[REDACTED]');
  if (stripeKey) safe = safe.split(stripeKey).join('[REDACTED]');
  if (stripeWebhookSecret) safe = safe.split(stripeWebhookSecret).join('[REDACTED]');
  return safe
    .replace(/AIza[0-9A-Za-z\-_]{10,}/g, '[REDACTED]')
    .replace(/sk_(?:live|test)_[0-9A-Za-z]{10,}/g, '[REDACTED]')
    .replace(/whsec_[0-9A-Za-z]{10,}/g, '[REDACTED]');
}

const PAYMENT_PLANS: readonly PaymentPlan[] = [
  {
    id: 'weekend_pass',
    name: 'Weekend Pass',
    priceInr: 99,
    billingCycle: 'one_time',
    description: 'Quick upgrade for a 2–3 day road trip',
    features: [
      'Up to 3-day custom road trip plan',
      'Fuel, toll & meal cost estimates',
      'Interactive route map & stops',
    ],
  },
  {
    id: 'trip_pack',
    name: 'Trip Pack',
    priceInr: 199,
    billingCycle: 'one_time',
    description: 'Single-trip upgrade with expanded highlights',
    features: [
      'Full day-wise itinerary export',
      'Priority AI refinements for 1 trip',
      'Cloud trip history',
    ],
  },
  {
    id: 'student_monthly',
    name: 'Student Explorer',
    priceInr: 149,
    billingCycle: 'monthly',
    description: 'Budget-friendly planning for campus trips',
    features: [
      'Up to 10 saved itineraries / month',
      'Backpacker & budget stay filters',
      'Group expense split estimates',
    ],
  },
  {
    id: 'family_pack',
    name: 'Family & Group Pack',
    priceInr: 349,
    billingCycle: 'one_time',
    description: 'Built for family vacations and group drives',
    features: [
      'Tailored for up to 6 travelers',
      'Kid-friendly stops & meal breaks',
      'Multi-day budget breakdown in INR',
    ],
  },
  {
    id: 'pro_monthly',
    name: 'Pro Monthly',
    priceInr: 499,
    billingCycle: 'monthly',
    description: 'For frequent weekend road trippers',
    features: [
      'Unlimited saved itineraries',
      'Unlimited conversational edits',
      'Priority route & place planning',
    ],
  },
  {
    id: 'pro_yearly',
    name: 'Pro Yearly',
    priceInr: 1999,
    billingCycle: 'yearly',
    description: 'Best value for year-round travel',
    features: [
      'Everything in Pro Monthly',
      'Save over 65% compared to monthly',
      'Early access to new planning tools',
    ],
  },
  {
    id: 'club_yearly',
    name: 'Travel Club',
    priceInr: 4999,
    billingCycle: 'yearly',
    description: 'For riding groups, clubs, and trip organizers',
    features: [
      'Manage up to 20 group itineraries',
      'Multi-vehicle route comparisons',
      'Priority support for club organizers',
    ],
  },
];

function getSafeAppOrigin(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.origin;
    }
  } catch {
    // Fallback below
  }
  return `http://localhost:${DEFAULT_PORT}`;
}

async function verifyFirebaseBearerToken(
  authHeader: string | undefined
): Promise<{ uid: string; email: string } | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const idToken = authHeader.slice(7).trim();
  if (idToken.length < 20 || idToken.length > 4096) return null;

  const firebaseApiKey = loadFirebaseWebApiKey();
  if (!firebaseApiKey) return null;

  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseApiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
      signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    }
  );
  if (!res.ok) return null;
  const data = (await res.json()) as {
    users?: Array<{ localId?: string; email?: string; disabled?: boolean }>;
  };
  const account = data.users?.[0];
  if (!account?.localId || account.disabled) return null;
  return { uid: account.localId, email: account.email || '' };
}

const geoCache = new Map<string, { point: GeoPoint; expiresAt: number }>();

function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function formatRoughDuration(seconds: number): string {
  const totalMins = Math.max(1, Math.round(seconds / 60));
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hrs === 0) return `${mins} min`;
  if (mins === 0) return `${hrs} hr`;
  return `${hrs} hr ${mins} min`;
}

async function geocodeWithPhoton(placeName: string): Promise<GeoPoint | null> {
  try {
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(placeName)}&limit=1&lang=en`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'GoogleMapsAI-TravelPlanner/1.0',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      features?: Array<{
        geometry?: { coordinates?: [number, number] };
        properties?: { name?: string; city?: string; state?: string; country?: string };
      }>;
    };
    const feature = data.features?.[0];
    const coords = feature?.geometry?.coordinates;
    if (!coords || coords.length < 2) return null;
    const lng = Number(coords[0]);
    const lat = Number(coords[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    const props = feature?.properties || {};
    const label = [props.name, props.city, props.state, props.country]
      .filter((part, idx, arr) => Boolean(part) && arr.indexOf(part) === idx)
      .join(', ');
    return { name: sanitizeText(label || placeName, 120), lat, lng };
  } catch {
    return null;
  }
}

async function geocodePlace(placeName: string): Promise<GeoPoint | null> {
  const key = placeName.trim().toLowerCase();
  const cached = geoCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.point;
  }

  let point: GeoPoint | null = null;

  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=in&q=${encodeURIComponent(placeName)}`;
    let res = await fetch(url, {
      headers: {
        'User-Agent': 'GoogleMapsAI-TravelPlanner/1.0 (road-trip-planner)',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(8_000),
    });
    let items = res.ok ? ((await res.json()) as Array<{ lat?: string; lon?: string; display_name?: string }>) : [];
    if (!items.length && res.ok) {
      const globalUrl = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(placeName)}`;
      res = await fetch(globalUrl, {
        headers: {
          'User-Agent': 'GoogleMapsAI-TravelPlanner/1.0 (road-trip-planner)',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(8_000),
      });
      items = res.ok ? ((await res.json()) as Array<{ lat?: string; lon?: string; display_name?: string }>) : [];
    }
    const first = items[0];
    if (first?.lat && first?.lon) {
      const lat = Number(first.lat);
      const lng = Number(first.lon);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        point = { name: sanitizeText(first.display_name || placeName, 120), lat, lng };
      }
    }
  } catch {
    // Fall back to Photon OSM geocoder below (helps on shared cloud IPs).
  }

  if (!point) {
    point = await geocodeWithPhoton(placeName);
  }

  if (!point) return null;

  if (geoCache.size > 200) {
    const oldestKey = geoCache.keys().next().value;
    if (oldestKey) geoCache.delete(oldestKey);
  }
  geoCache.set(key, { point, expiresAt: Date.now() + 60 * 60 * 1000 });
  return point;
}

async function computeLiveMapRoute(originName: string, destName: string): Promise<LiveMapRouteResponse | null> {
  const [origin, destination] = await Promise.all([
    geocodePlace(originName),
    geocodePlace(destName),
  ]);
  if (!origin || !destination) return null;

  try {
    const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${origin.lng},${origin.lat};${destination.lng},${destination.lat}?overview=simplified&geometries=geojson`;
    const res = await fetch(osrmUrl, {
      headers: { 'User-Agent': 'GoogleMapsAI-TravelPlanner/1.0' },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        routes?: Array<{
          distance?: number;
          duration?: number;
          geometry?: { coordinates?: [number, number][] };
        }>;
      };
      const route = data.routes?.[0];
      if (route && typeof route.distance === 'number' && typeof route.duration === 'number') {
        const coords: [number, number][] = (route.geometry?.coordinates || []).map(([lng, lat]) => [
          lat,
          lng,
        ]);
        return {
          origin,
          destination,
          distanceKm: Math.round((route.distance / 1000) * 10) / 10,
          durationText: formatRoughDuration(route.duration),
          coordinates:
            coords.length >= 2
              ? coords
              : [
                  [origin.lat, origin.lng],
                  [destination.lat, destination.lng],
                ],
          isStraightLineFallback: false,
          attribution: 'OpenStreetMap & OSRM',
        };
      }
    }
  } catch {
    // Fall through to honest straight-line preview.
  }

  const straightKm = Math.round(haversineKm(origin, destination) * 10) / 10;
  return {
    origin,
    destination,
    distanceKm: straightKm,
    durationText: formatRoughDuration((straightKm / 55) * 3600),
    coordinates: [
      [origin.lat, origin.lng],
      [destination.lat, destination.lng],
    ],
    isStraightLineFallback: true,
    attribution: 'OpenStreetMap',
  };
}

function createGeminiClient(apiKey: string) {
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

// ---------------------------------------------------------------------------
// Natural-language parser (mirrors backend/app/services/ai_agent.py)
// ---------------------------------------------------------------------------

const INTEREST_KEYWORDS: Record<string, string[]> = {
  adventure: ['adventure', 'trek', 'trekking', 'hiking', 'rafting', 'camping', 'thrill', 'off-road', 'water sports'],
  nature: ['nature', 'waterfall', 'hills', 'hill station', 'scenic', 'viewpoint', 'forest', 'lake', 'sunrise', 'sunset'],
  beaches: ['beach', 'beaches', 'coast', 'coastal', 'sea'],
  'temples & spiritual': ['temple', 'temples', 'spiritual', 'pilgrimage', 'darshan', 'shrine', 'church', 'mosque'],
  'heritage & history': ['heritage', 'history', 'historical', 'fort', 'palace', 'museum', 'monument', 'architecture'],
  'local food': ['food', 'foodie', 'street food', 'cuisine', 'restaurant', 'cafe', 'dining', 'biryani', 'seafood'],
  'vegetarian food': ['veg', 'vegetarian', 'pure veg'],
  family: ['family', 'kids', 'children', 'parents', 'elders'],
  shopping: ['shopping', 'market', 'bazaar', 'souvenir'],
  wildlife: ['wildlife', 'safari', 'national park', 'bird'],
  nightlife: ['nightlife', 'club', 'pub', 'party'],
  photography: ['photo', 'photography'],
  relaxation: ['relax', 'relaxed', 'chill', 'leisure', 'spa', 'peaceful'],
};

const TRANSPORT_KEYWORDS: Record<string, string[]> = {
  motorcycle: ['motorcycle', 'motorbike', 'bike', 'royal enfield', 'two-wheeler', 'two wheeler'],
  car: ['car', 'self-drive', 'self drive', 'suv', 'hatchback', 'sedan', 'road trip', 'drive'],
  cab: ['cab', 'taxi', 'chauffeur'],
  train: ['train', 'rail', 'irctc'],
  bus: ['bus', 'volvo', 'sleeper bus'],
  flight: ['flight', 'fly', 'air'],
};

const STYLE_KEYWORDS: Record<string, string[]> = {
  budget: ['budget', 'budget-friendly', 'cheap', 'low cost', 'economical', 'affordable', 'backpack'],
  family: ['family', 'kids', 'parents', 'elders'],
  adventure: ['adventure', 'thrill', 'trek', 'camping', 'biker', 'off-road'],
  luxury: ['luxury', 'premium', 'resort', '5-star', 'five star'],
  spiritual: ['temple', 'pilgrimage', 'spiritual', 'darshan'],
  relaxed: ['relax', 'relaxed', 'slow', 'leisure', 'chill'],
  romantic: ['honeymoon', 'couple', 'romantic'],
};

const INVALID_LOCATION_TOKENS = new Set([
  'budget', 'family', 'adventure', 'cheap', 'days', 'day', 'trip', 'road',
  'tour', 'vacation', 'holiday', 'getaway', 'explore', 'plan', 'go', 'travel',
  'take', 'make', 'want', 'need', 'like', 'would', 'looking', 'help', 'i',
  'we', 'me', 'us', 'my', 'a', 'an', 'the', 'something', 'somewhere',
  'anywhere', 'inr', 'rs',
]);

const NON_PLACE_VERB_PREFIXES = [
  'plan ', 'book ', 'take ', 'make ', 'go ', 'have ', 'find ', 'create ',
  'build ', 'do ', 'see ', 'want', 'need', 'like', 'would', 'looking', 'help',
];

function cleanLocationPhrase(raw?: string | null): string | null {
  if (!raw) return null;
  const split = raw.split(
    /\b(?:for|with|in|under|within|on|by|during|around|budget|rs\.?|inr|₹|\d+\s*day|\d+\s*night)\b/i
  )[0];
  let cleaned = split.replace(/^[ ,.;:-?!"'\t\n]+|[ ,.;:-?!"'\t\n]+$/g, '');
  cleaned = cleaned.replace(/^(?:the|a|an)\s+/i, '');
  if (cleaned.length < 2) return null;
  const words = (cleaned.match(/[A-Za-z]+/g) || []).map((w) => w.toLowerCase());
  if (words.length === 0 || words.every((w) => INVALID_LOCATION_TOKENS.has(w))) return null;
  const lowered = cleaned.toLowerCase();
  if (NON_PLACE_VERB_PREFIXES.some((p) => lowered.startsWith(p))) return null;
  return cleaned === lowered ? cleaned.replace(/\b\w/g, (c) => c.toUpperCase()) : cleaned;
}

function extractSourceAndDestination(query: string): [string | null, string | null] {
  const fromTo = query.match(
    /\bfrom\s+([A-Za-z][A-Za-z\s\-]{1,40}?)\s+to\s+([A-Za-z][A-Za-z\s\-]{1,45}?)(?=[,;.\n]|$|\bfor\b|\bwith\b|\bunder\b|\bin\b|\bby\b|\bon\b|\b\d+\s*days?\b|₹|\brs\b|\binr\b)/i
  );
  if (fromTo) return [cleanLocationPhrase(fromTo[1]), cleanLocationPhrase(fromTo[2])];

  const direct = query.match(
    /(?:^|[:,.]\s*|plan\s+(?:a\s+)?(?:road\s+)?trip\s+)([A-Za-z][A-Za-z\s\-]{1,35}?)\s+to\s+([A-Za-z][A-Za-z\s\-]{1,45}?)(?=[,;.\n]|$|\bfor\b|\bwith\b|\bunder\b|\bin\b|\bby\b|\bon\b|\b\d+\s*days?\b|₹|\brs\b|\binr\b)/i
  );
  if (direct) {
    const srcRaw = direct[1]
      .trim()
      .replace(
        /^(?:a\s+|an\s+|my\s+)?(?:budget[\-\s]*friendly\s+|family\s+|adventure\s+)?(?:road\s+trip|trip|drive|journey|itinerary)\s+/i,
        ''
      );
    const src = cleanLocationPhrase(srcRaw);
    const dst = cleanLocationPhrase(direct[2]);
    if (src && dst) return [src, dst];
  }

  const destOnly = query.match(
    /\b(?:trip\s+to|travel\s+to|going\s+to|visit|explore|vacation\s+in|holiday\s+in|itinerary\s+for)\s+([A-Za-z][A-Za-z\s\-]{1,45}?)(?=[,;.\n]|$|\bfor\b|\bwith\b|\bunder\b|\bby\b|\bon\b|\b\d+\s*days?\b|₹|\brs\b|\binr\b)/i
  );
  if (destOnly) return [null, cleanLocationPhrase(destOnly[1])];

  return [null, null];
}

function extractDurationDays(query: string): number | null {
  const days = query.match(/\b(\d{1,2})\s*[\-\s]*(?:days?|d)\b/i);
  if (days) return Math.max(1, Math.min(30, Number(days[1])));
  const nights = query.match(/\b(\d{1,2})\s*[\-\s]*nights?\b/i);
  if (nights) return Math.max(1, Math.min(30, Number(nights[1]) + 1));
  const lower = query.toLowerCase();
  if (lower.includes('long weekend')) return 3;
  if (lower.includes('weekend')) return 2;
  if (lower.includes('one week') || lower.includes('a week') || lower.includes('1 week')) return 7;
  return null;
}

function extractBudgetInr(query: string): number | null {
  const patterns = [
    /(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d+)?)\s*(k|thousand)?/i,
    /([\d,]+(?:\.\d+)?)\s*(k)?\s*(?:inr|rupees?|rs\.?)/i,
    /(?:budget|under|within|around)\s*(?:of|is|:)?\s*(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d+)?)\s*(k)?/i,
  ];
  for (const re of patterns) {
    const m = query.match(re);
    if (!m) continue;
    let val = parseFloat(m[1].replace(/,/g, ''));
    if (Number.isNaN(val)) continue;
    if (m[2] && (m[2].toLowerCase() === 'k' || m[2].toLowerCase() === 'thousand')) {
      val *= 1000;
    }
    if (val >= 500) return Math.round(val);
  }
  return null;
}

function extractTravelers(query: string): number | null {
  const group = query.match(/\b(?:for|family\s+of|group\s+of)\s+(\d{1,2})\b(?!\s*(?:days?|nights?|k|₹|rs|inr))/i);
  if (group) return Math.max(1, Math.min(20, Number(group[1])));
  const people = query.match(/\b(\d{1,2})\s*(?:people|persons|travelers|travellers|adults|friends|members)\b/i);
  if (people) return Math.max(1, Math.min(20, Number(people[1])));
  const lower = query.toLowerCase();
  if (lower.includes('solo') || lower.includes('alone')) return 1;
  if (lower.includes('couple') || lower.includes('honeymoon')) return 2;
  if (lower.includes('family')) return 4;
  return null;
}

function extractKeywords(query: string, map: Record<string, string[]>): string[] {
  const lower = query.toLowerCase();
  return Object.entries(map)
    .filter(([, terms]) => terms.some((t) => lower.includes(t)))
    .map(([label]) => label);
}

function parseTravelRequest(body: Record<string, unknown>): TravelPreferences {
  const query = String(body.query || '').trim();
  const [pSrc, pDst] = extractSourceAndDestination(query);
  const interests = Array.from(
    new Set([
      ...(Array.isArray(body.interests) ? body.interests.map(String) : []),
      ...extractKeywords(query, INTEREST_KEYWORDS),
    ])
  );
  const transports = extractKeywords(query, TRANSPORT_KEYWORDS);
  const styles = extractKeywords(query, STYLE_KEYWORDS);

  return {
    source: typeof body.source === 'string' && body.source.trim() ? cleanLocationPhrase(body.source) : pSrc,
    destination: typeof body.destination === 'string' && body.destination.trim() ? cleanLocationPhrase(body.destination) : pDst,
    duration_days: Number(body.duration_days) || extractDurationDays(query) || 3,
    budget_inr: Number(body.budget_inr) || extractBudgetInr(query),
    travelers: Number(body.travelers) || extractTravelers(query) || 1,
    interests,
    transportation:
      typeof body.transportation === 'string' && body.transportation.trim()
        ? body.transportation.trim()
        : transports[0] || 'car',
    trip_style: styles[0] || null,
  };
}

function mapTransportToTravelMode(transport?: string | null): TravelMode {
  const lower = (transport || '').toLowerCase();
  if (['bike', 'motorcycle', 'scooter', 'two-wheeler', 'two wheeler'].some((k) => lower.includes(k))) return 'TWO_WHEELER';
  if (['bus', 'train', 'transit'].some((k) => lower.includes(k))) return 'TRANSIT';
  if (lower.includes('walk')) return 'WALK';
  if (lower.includes('bicycle') || lower.includes('cycle')) return 'BICYCLE';
  return 'DRIVE';
}

function formatDuration(seconds: number): string {
  if (seconds <= 0) return '0 min';
  const totalMin = Math.round(seconds / 60);
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hrs && mins) return `${hrs} hr ${mins} min`;
  if (hrs) return `${hrs} hr`;
  return `${Math.max(1, mins)} min`;
}

// ---------------------------------------------------------------------------
// Google Maps Platform REST helpers (zero retry on 400/403/429)
// ---------------------------------------------------------------------------

class MapsApiError extends Error {
  statusCode: number;
  constructor(message: string, statusCode: number) {
    super(message);
    this.statusCode = statusCode;
  }
}

async function searchGooglePlaces(
  textQuery: string,
  category: 'attraction' | 'restaurant' | 'other',
  limit: number,
  includedType?: string
): Promise<VerifiedPlace[]> {
  const { mapsKey, regionCode } = getConfig();
  if (!mapsKey) {
    throw new MapsApiError('Live mapping service is not available in this environment.', 503);
  }
  const body: Record<string, unknown> = {
    textQuery: sanitizeText(textQuery, 200),
    pageSize: Math.max(1, Math.min(20, limit)),
    languageCode: 'en',
    regionCode,
  };
  if (includedType) body.includedType = includedType;

  const res = await fetch(PLACES_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': mapsKey,
      'X-Goog-FieldMask': PLACES_FIELD_MASK,
      'X-Goog-Maps-Solution-ID': MAPS_SOLUTION_ID,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
  });

  if (!res.ok) {
    const status = [400, 403, 429].includes(res.status) ? res.status : 502;
    const safeMessage =
      status === 429
        ? 'Mapping service quota reached. Please try again later.'
        : status === 403
          ? 'Mapping service rejected the request due to permissions or billing restrictions.'
          : status === 400
            ? 'Invalid place search request.'
            : 'Unable to fetch place details right now.';
    throw new MapsApiError(safeMessage, status);
  }

  const data = (await res.json()) as { places?: Array<Record<string, any>> };
  const places: VerifiedPlace[] = [];
  const seen = new Set<string>();
  for (const item of data.places || []) {
    const id = String(item?.id || '').trim();
    const name = String(item?.displayName?.text || '').trim();
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    places.push({
      place_id: id,
      name,
      formatted_address: item.formattedAddress ?? null,
      primary_type: item.primaryType ?? null,
      category,
      location:
        item.location?.latitude != null && item.location?.longitude != null
          ? { latitude: Number(item.location.latitude), longitude: Number(item.location.longitude) }
          : null,
      rating: item.rating != null ? Number(item.rating) : null,
      user_rating_count: item.userRatingCount != null ? Number(item.userRatingCount) : null,
      price_level: item.priceLevel ?? null,
      opening_hours: Array.isArray(item.regularOpeningHours?.weekdayDescriptions)
        ? item.regularOpeningHours.weekdayDescriptions.map(String)
        : null,
      google_maps_uri: sanitizeGoogleMapsUrl(item.googleMapsUri),
      source: 'google_maps_verified',
    });
  }
  return places;
}

async function computeGoogleRoute(
  origin: string,
  destination: string,
  travelMode: TravelMode = 'DRIVE',
  avoidTolls = false,
  avoidHighways = false
): Promise<RouteInfo> {
  const { mapsKey, regionCode } = getConfig();
  if (!mapsKey) {
    throw new MapsApiError('Live mapping service is not available in this environment.', 503);
  }

  const body: Record<string, unknown> = {
    origin: { address: sanitizeText(origin, 200) },
    destination: { address: sanitizeText(destination, 200) },
    travelMode,
    languageCode: 'en-US',
    units: 'METRIC',
    regionCode,
  };
  let routingPreference: string | null = null;
  if (travelMode === 'DRIVE' || travelMode === 'TWO_WHEELER') {
    routingPreference = 'TRAFFIC_AWARE';
    body.routingPreference = routingPreference;
    body.routeModifiers = { avoidTolls, avoidHighways, avoidFerries: false };
  }

  const res = await fetch(ROUTES_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': mapsKey,
      'X-Goog-FieldMask': ROUTES_FIELD_MASK,
      'X-Goog-Maps-Solution-ID': MAPS_SOLUTION_ID,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
  });

  if (!res.ok) {
    const status = [400, 403, 429].includes(res.status) ? res.status : 502;
    const safeMessage =
      status === 429
        ? 'Routing service quota reached. Please try again later.'
        : status === 403
          ? 'Routing service rejected the request due to permissions or billing restrictions.'
          : status === 400
            ? 'Invalid route request parameters.'
            : 'Unable to compute route right now.';
    throw new MapsApiError(safeMessage, status);
  }

  const data = (await res.json()) as { routes?: Array<Record<string, any>> };
  const primary = data.routes?.[0];
  if (!primary) {
    throw new MapsApiError(`No route found from "${origin}" to "${destination}".`, 404);
  }
  const distanceMeters = Number(primary.distanceMeters || 0);
  const rawDur = String(primary.duration || '0s').replace(/s$/, '');
  const durationSeconds = Math.max(0, Math.round(Number(rawDur) || 0));

  return {
    origin: origin.trim(),
    destination: destination.trim(),
    travel_mode: travelMode,
    distance_meters: distanceMeters,
    distance_km: Math.round((distanceMeters / 1000) * 100) / 100,
    duration_seconds: durationSeconds,
    duration_text: formatDuration(durationSeconds),
    encoded_polyline: primary.polyline?.encodedPolyline ?? null,
    routing_preference: routingPreference,
    warnings: Array.isArray(primary.warnings) ? primary.warnings.map(String) : [],
    source: 'google_maps_verified',
  };
}

// ---------------------------------------------------------------------------
// Budget & Demo Fallback (never fabricates Maps data)
// ---------------------------------------------------------------------------

function buildBudget(prefs: TravelPreferences, days: DayItinerary[]): BudgetBreakdown {
  const target = prefs.budget_inr ?? null;
  const numDays = Math.max(1, prefs.duration_days);
  const travelers = Math.max(1, prefs.travelers);
  const total =
    target ??
    (prefs.trip_style === 'luxury' ? 12000 : prefs.trip_style === 'budget' ? 3500 : 5000) *
      numDays *
      Math.max(1, travelers >= 3 ? Math.floor(travelers / 2) : travelers);

  const fuelRatio = ['car', 'cab', 'motorcycle'].includes(prefs.transportation) ? 0.25 : 0.2;
  const fuel = Math.round((total * fuelRatio) / 10) * 10;
  const stay = Math.round((total * 0.35) / 10) * 10;
  const food = Math.round((total * 0.22) / 10) * 10;
  const activities = Math.round((total * 0.12) / 10) * 10;
  const misc = Math.max(0, total - (fuel + stay + food + activities));
  const actualTotal = fuel + stay + food + activities + misc;

  if (days.length > 0) {
    const share = Math.round(actualTotal / days.length);
    for (const d of days) {
      d.daily_estimated_cost_inr = share;
      d.is_cost_estimate = true;
    }
  }

  return {
    currency: 'INR',
    total_estimated_inr: actualTotal,
    per_person_estimated_inr: Math.round(actualTotal / travelers),
    target_budget_inr: target,
    within_budget: target != null ? actualTotal <= target : null,
    is_estimate: true,
    estimate_disclaimer:
      'All costs are approximate estimates in INR and may vary by season, fuel prices, availability, and personal choices.',
    line_items: [
      {
        category: ['car', 'motorcycle'].includes(prefs.transportation)
          ? 'Fuel, tolls & parking (estimate)'
          : `Transport (${prefs.transportation}) (estimate)`,
        estimated_inr: fuel,
        notes: 'Approximate travel expense; check live fuel rates and highway tolls before departure.',
        is_estimate: true,
      },
      {
        category: 'Accommodation (estimate)',
        estimated_inr: stay,
        notes: `Estimated stay for ${Math.max(1, numDays - 1)} night(s) for ${travelers} traveler(s).`,
        is_estimate: true,
      },
      {
        category: 'Food & dining (estimate)',
        estimated_inr: food,
        notes: 'Estimated meals, tea/coffee stops, and local snacks.',
        is_estimate: true,
      },
      {
        category: 'Attractions & activities (estimate)',
        estimated_inr: activities,
        notes: 'Estimated entry tickets, local permits, or activity fees.',
        is_estimate: true,
      },
      {
        category: 'Buffer & miscellaneous (estimate)',
        estimated_inr: misc,
        notes: 'Recommended contingency reserve for unexpected stops.',
        is_estimate: true,
      },
    ],
  };
}

function activityFromPlace(timeSlot: string, place: VerifiedPlace, desc: string, cost: number): ActivityItem {
  return {
    time_slot: timeSlot,
    title: place.name,
    category: place.category === 'restaurant' ? 'restaurant' : 'attraction',
    description: desc,
    estimated_cost_inr: cost,
    is_cost_estimate: true,
    verified_place_id: place.place_id,
    verified_address: place.formatted_address,
    verified_rating: place.rating,
    google_maps_uri: place.google_maps_uri,
    source: 'google_maps_verified',
  };
}

function buildDemoItinerary(
  prefs: TravelPreferences,
  attractions: VerifiedPlace[],
  restaurants: VerifiedPlace[],
  route: RouteInfo | null,
  warnings: string[],
  reason: string
): ItineraryResponse {
  const dest = prefs.destination || 'Destination';
  const src = prefs.source;
  const interestText = prefs.interests.length ? prefs.interests.slice(0, 3).join(', ') : 'sightseeing and local food';
  const routeNote = route
    ? `Verified Google Maps route: ${route.distance_km} km (estimated ${route.duration_text} via ${route.travel_mode}).`
    : 'Exact route distance, live traffic, and travel time are not shown in demo mode — check Google Maps before departure.';

  let aIdx = 0;
  let rIdx = 0;
  const days: DayItinerary[] = [];

  for (let i = 1; i <= prefs.duration_days; i++) {
    const activities: ActivityItem[] = [];

    if (i === 1 && src) {
      activities.push({
        time_slot: 'Morning',
        title: `Depart ${src} toward ${dest} by ${prefs.transportation}`,
        category: 'travel',
        description: `Start early for a smoother journey from ${src} to ${dest}. ${routeNote}`,
        estimated_cost_inr: 0,
        is_cost_estimate: true,
        source: 'demo_fallback',
      });
    } else if (aIdx < attractions.length) {
      const p = attractions[aIdx++];
      activities.push(activityFromPlace('Morning', p, `Explore ${p.name} (verify current opening hours on Google Maps).`, 300));
    } else {
      activities.push({
        time_slot: 'Morning',
        title: `Morning ${interestText} exploration in ${dest}`,
        category: 'attraction',
        description: `Visit key spots around ${dest} matching ${interestText}. Live place listings and ratings are unavailable in demo mode.`,
        estimated_cost_inr: 350,
        is_cost_estimate: true,
        source: 'demo_fallback',
      });
    }

    if (rIdx < restaurants.length) {
      const r = restaurants[rIdx++];
      activities.push(activityFromPlace('Afternoon', r, `Lunch stop at ${r.name}. Confirm timings and menu options on Google Maps.`, 450));
    } else {
      activities.push({
        time_slot: 'Afternoon',
        title: `Regional lunch stop in ${dest}`,
        category: 'restaurant',
        description: 'Sample local cuisine along your route. (Demo suggestion — live restaurant listings are unavailable in demo mode.)',
        estimated_cost_inr: 450,
        is_cost_estimate: true,
        source: 'demo_fallback',
      });
    }

    if (i === prefs.duration_days && src) {
      activities.push({
        time_slot: 'Evening',
        title: `Return journey from ${dest} to ${src}`,
        category: 'travel',
        description: 'Plan comfortable rest breaks and fuel stops on the return highway leg.',
        estimated_cost_inr: 0,
        is_cost_estimate: true,
        source: 'demo_fallback',
      });
    } else if (aIdx < attractions.length) {
      const p = attractions[aIdx++];
      activities.push(activityFromPlace('Evening', p, `Relaxed late afternoon/evening visit to ${p.name}.`, 250));
    } else {
      activities.push({
        time_slot: 'Evening',
        title: `Sunset viewpoint & evening walk in ${dest}`,
        category: 'activity',
        description: 'Unwind at a scenic overlook or local market area in the evening.',
        estimated_cost_inr: 300,
        is_cost_estimate: true,
        source: 'demo_fallback',
      });
    }

    days.push({
      day_number: i,
      title: i === 1 && src ? `Travel from ${src} to ${dest}` : i === prefs.duration_days && src ? `Final Highlights & Return to ${src}` : `Day ${i} in ${dest}`,
      summary: `Balanced demo itinerary highlighting ${interestText}.`,
      activities,
      daily_estimated_cost_inr: 0,
      is_cost_estimate: true,
      overnight_stay_suggestion: i < prefs.duration_days ? `Budget-friendly hotel or homestay near central ${dest} (estimate).` : null,
    });
  }

  const tips = [
    'Verify attraction opening hours, entry rules, and live traffic on Google Maps before departure.',
    'Keep a small emergency cash buffer alongside UPI/card options for highway tolls and local stops.',
    'Book stays in advance on weekends and peak seasons to remain within your estimated INR budget.',
  ];
  if (prefs.trip_style === 'family') tips.push('Schedule afternoon rest breaks and confirm family/senior accessibility at each stop.');
  if (prefs.trip_style === 'adventure' || prefs.interests.includes('adventure')) tips.push('Carry sturdy footwear, hydration, and check weather advisories before outdoor activities.');
  if (['car', 'motorcycle'].includes(prefs.transportation)) tips.push('Inspect tyres, brakes, and fuel levels before starting your highway leg.');

  const prefix = src ? `${src} to ${dest}` : dest;
  return {
    trip_title: `${prefix} — ${prefs.duration_days}-Day Demo Trip Plan`,
    summary: `Demo-mode ${prefs.duration_days}-day itinerary for ${prefix} for ${prefs.travelers} traveler(s), focusing on ${interestText} by ${prefs.transportation}.`,
    parsed_preferences: prefs,
    days,
    budget_estimate: buildBudget(prefs, days),
    recommended_attractions: attractions.length ? attractions.map((a) => a.name) : [`Key landmarks and scenic stops in ${dest} (demo suggestion)`],
    recommended_restaurants: restaurants.length ? restaurants.map((r) => r.name) : [`Well-rated regional eateries in ${dest} (demo suggestion)`],
    travel_tips: tips,
    verified_attractions: attractions,
    verified_restaurants: restaurants,
    verified_route: route,
    mode: 'demo_fallback',
    is_demo_fallback: true,
    data_attribution_notice:
      'Verified place names, addresses, ratings, and route metrics come strictly from Google Maps when available. Itinerary descriptions, schedules, tips, and INR expenses are AI-generated suggestions/estimates.',
    data_warnings: [reason, ...warnings],
    refinement_summary: null,
  };
}

function refineDemoItinerary(existing: ItineraryResponse, userMessage: string, reason: string): ItineraryResponse {
  const updated: ItineraryResponse = JSON.parse(JSON.stringify(existing));
  const lower = userMessage.toLowerCase();
  const changes: string[] = [];

  const newBudget = extractBudgetInr(userMessage);
  if (newBudget != null) {
    updated.parsed_preferences.budget_inr = newBudget;
    updated.budget_estimate = buildBudget(updated.parsed_preferences, updated.days);
    changes.push(`updated target budget to ₹${newBudget.toLocaleString('en-IN')}`);
  } else if (['cheaper', 'lower budget', 'reduce budget', 'save money'].some((k) => lower.includes(k))) {
    const reduced = Math.max(1000, Math.round((updated.budget_estimate.total_estimated_inr * 0.8) / 100) * 100);
    updated.parsed_preferences.budget_inr = reduced;
    updated.budget_estimate = buildBudget(updated.parsed_preferences, updated.days);
    changes.push(`lowered estimated budget target to ₹${reduced.toLocaleString('en-IN')}`);
  }

  let newDays = extractDurationDays(userMessage);
  if (lower.includes('add a day') || lower.includes('add 1 day') || lower.includes('extra day')) {
    newDays = Math.min(30, updated.parsed_preferences.duration_days + 1);
  }
  if (newDays != null && newDays !== updated.days.length) {
    if (newDays > updated.days.length) {
      for (let d = updated.days.length + 1; d <= newDays; d++) {
        updated.days.push({
          day_number: d,
          title: `Added Day ${d} in ${updated.parsed_preferences.destination}`,
          summary: 'Extra flexible day added per your request (demo mode).',
          activities: [
            {
              time_slot: 'Morning',
              title: `Additional sightseeing in ${updated.parsed_preferences.destination}`,
              category: 'attraction',
              description: 'Flexible slot for extra landmarks, viewpoints, or rest.',
              estimated_cost_inr: 300,
              is_cost_estimate: true,
              source: 'demo_fallback',
            },
            {
              time_slot: 'Evening',
              title: 'Relaxed dinner & local market walk',
              category: 'restaurant',
              description: 'Unwind and sample local dishes (verify timings locally).',
              estimated_cost_inr: 450,
              is_cost_estimate: true,
              source: 'demo_fallback',
            },
          ],
          daily_estimated_cost_inr: 750,
          is_cost_estimate: true,
        });
      }
    } else {
      updated.days = updated.days.slice(0, newDays);
    }
    updated.parsed_preferences.duration_days = newDays;
    updated.budget_estimate = buildBudget(updated.parsed_preferences, updated.days);
    changes.push(`adjusted trip duration to ${newDays} day(s)`);
  }

  for (const interest of extractKeywords(userMessage, INTEREST_KEYWORDS)) {
    if (!updated.parsed_preferences.interests.includes(interest)) {
      updated.parsed_preferences.interests.push(interest);
      changes.push(`added interest "${interest}"`);
    }
  }

  const newTransports = extractKeywords(userMessage, TRANSPORT_KEYWORDS);
  if (newTransports.length) {
    updated.parsed_preferences.transportation = newTransports[0];
    changes.push(`switched transport to ${newTransports[0]}`);
  }

  if (lower.includes('vegetarian') || lower.includes('pure veg') || lower.includes('veg only')) {
    updated.travel_tips.push('Prioritize pure-vegetarian restaurants and check Google Maps reviews before dining.');
    changes.push('highlighted vegetarian dining preferences');
  }

  if (!changes.length) {
    updated.travel_tips.push(`Refinement note: ${userMessage}`);
    changes.push('added your requested modification to travel tips');
  }

  updated.mode = 'demo_fallback';
  updated.is_demo_fallback = true;
  updated.refinement_summary = `Demo refinement applied: ${changes.join('; ')}.`;
  if (!updated.data_warnings.includes(reason)) updated.data_warnings.push(reason);
  return updated;
}

// ---------------------------------------------------------------------------
// Gemini Interactions API schema (structured JSON output)
// ---------------------------------------------------------------------------

const ITINERARY_JSON_SCHEMA = {
  type: 'object',
  properties: {
    trip_title: { type: 'string' },
    summary: { type: 'string' },
    days: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          day_number: { type: 'integer' },
          title: { type: 'string' },
          summary: { type: 'string' },
          daily_estimated_cost_inr: { type: 'integer' },
          overnight_stay_suggestion: { type: 'string' },
          activities: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                time_slot: { type: 'string' },
                title: { type: 'string' },
                category: { type: 'string' },
                description: { type: 'string' },
                estimated_cost_inr: { type: 'integer' },
                verified_place_id: { type: 'string' },
                source: { type: 'string' },
              },
              required: ['time_slot', 'title', 'category', 'description', 'estimated_cost_inr'],
            },
          },
        },
        required: ['day_number', 'title', 'summary', 'activities', 'daily_estimated_cost_inr'],
      },
    },
    budget_estimate: {
      type: 'object',
      properties: {
        total_estimated_inr: { type: 'integer' },
        per_person_estimated_inr: { type: 'integer' },
        line_items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              category: { type: 'string' },
              estimated_inr: { type: 'integer' },
              notes: { type: 'string' },
            },
            required: ['category', 'estimated_inr', 'notes'],
          },
        },
      },
      required: ['total_estimated_inr', 'per_person_estimated_inr', 'line_items'],
    },
    recommended_attractions: { type: 'array', items: { type: 'string' } },
    recommended_restaurants: { type: 'array', items: { type: 'string' } },
    travel_tips: { type: 'array', items: { type: 'string' } },
    refinement_summary: { type: 'string' },
  },
  required: [
    'trip_title',
    'summary',
    'days',
    'budget_estimate',
    'recommended_attractions',
    'recommended_restaurants',
    'travel_tips',
  ],
};

function reverifyPlaces(
  days: DayItinerary[],
  attractions: VerifiedPlace[],
  restaurants: VerifiedPlace[]
) {
  const byId = new Map<string, VerifiedPlace>();
  const byName = new Map<string, VerifiedPlace>();
  for (const p of [...attractions, ...restaurants]) {
    byId.set(p.place_id, p);
    byName.set(p.name.toLowerCase(), p);
  }
  const validCats = new Set(['attraction', 'restaurant', 'travel', 'accommodation', 'activity', 'rest']);
  for (const d of days) {
    d.is_cost_estimate = true;
    for (const a of d.activities || []) {
      a.is_cost_estimate = true;
      if (!validCats.has(a.category)) a.category = 'activity';
      let match = a.verified_place_id ? byId.get(a.verified_place_id) : undefined;
      if (!match) {
        const lowerTitle = (a.title || '').toLowerCase();
        for (const [name, p] of byName.entries()) {
          if (lowerTitle.includes(name) || name.includes(lowerTitle)) {
            match = p;
            break;
          }
        }
      }
      if (match) {
        a.verified_place_id = match.place_id;
        a.verified_address = match.formatted_address;
        a.verified_rating = match.rating;
        a.google_maps_uri = match.google_maps_uri;
        a.source = 'google_maps_verified';
      } else {
        a.verified_place_id = null;
        a.verified_address = null;
        a.verified_rating = null;
        a.google_maps_uri = null;
        a.source = 'ai_suggestion';
      }
    }
  }
}

async function generateWithGemini(
  prompt: string,
  systemInstruction: string,
  prefs: TravelPreferences,
  attractions: VerifiedPlace[],
  restaurants: VerifiedPlace[],
  route: RouteInfo | null,
  warnings: string[]
): Promise<ItineraryResponse> {
  const { geminiKey, geminiModel } = getConfig();
  if (!geminiKey) {
    throw new Error('AI planning service is not configured.');
  }

  const ai = createGeminiClient(geminiKey);
  const interaction = await ai.interactions.create({
    model: geminiModel,
    input: prompt,
    system_instruction: systemInstruction,
    generation_config: { thinking_level: 'low' },
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: ITINERARY_JSON_SCHEMA,
    },
  });

  const text = interaction.output_text?.trim();
  if (!text) throw new Error('Gemini returned an empty response.');
  const draft = JSON.parse(text) as any;
  const days: DayItinerary[] = Array.isArray(draft.days) ? draft.days : [];
  reverifyPlaces(days, attractions, restaurants);

  const totalEst = Math.max(0, Number(draft.budget_estimate?.total_estimated_inr) || 0);
  const perPerson = Math.max(
    0,
    Number(draft.budget_estimate?.per_person_estimated_inr) ||
      Math.round(totalEst / Math.max(1, prefs.travelers))
  );
  const lineItems = (draft.budget_estimate?.line_items || []).map((item: any) => ({
    category: String(item.category || 'Expense (estimate)'),
    estimated_inr: Math.max(0, Number(item.estimated_inr) || 0),
    notes: String(item.notes || ''),
    is_estimate: true,
  }));

  return {
    trip_title: String(draft.trip_title || `${prefs.destination} Trip Plan`),
    summary: String(draft.summary || ''),
    parsed_preferences: prefs,
    days,
    budget_estimate: {
      currency: 'INR',
      total_estimated_inr: totalEst,
      per_person_estimated_inr: perPerson,
      target_budget_inr: prefs.budget_inr ?? null,
      within_budget: prefs.budget_inr != null ? totalEst <= prefs.budget_inr : null,
      line_items: lineItems,
      is_estimate: true,
      estimate_disclaimer:
        'All costs are approximate estimates in INR and may vary by season, fuel prices, availability, and personal choices.',
    },
    recommended_attractions: Array.isArray(draft.recommended_attractions) ? draft.recommended_attractions.map(String) : [],
    recommended_restaurants: Array.isArray(draft.recommended_restaurants) ? draft.recommended_restaurants.map(String) : [],
    travel_tips: Array.isArray(draft.travel_tips) ? draft.travel_tips.map(String) : [],
    verified_attractions: attractions,
    verified_restaurants: restaurants,
    verified_route: route,
    mode: 'gemini_ai',
    is_demo_fallback: false,
    data_attribution_notice:
      'Verified place names, addresses, ratings, and route metrics come strictly from Google Maps when available. Itinerary descriptions, schedules, tips, and INR expenses are AI-generated suggestions/estimates.',
    data_warnings: warnings,
    refinement_summary: draft.refinement_summary ? String(draft.refinement_summary) : null,
  };
}

// ---------------------------------------------------------------------------
// Rate Limiting & Shared Express API Factory
// ---------------------------------------------------------------------------

function createRateLimiter(maxRequests: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  const cleanupTimer = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [ip, timestamps] of hits.entries()) {
      const recent = timestamps.filter((t) => t > cutoff);
      if (recent.length === 0) hits.delete(ip);
      else hits.set(ip, recent);
    }
  }, Math.max(windowMs, 60_000));
  if (typeof cleanupTimer.unref === 'function') {
    cleanupTimer.unref();
  }

  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const cutoff = now - windowMs;
    const recent = (hits.get(ip) || []).filter((t) => t > cutoff);
    if (recent.length >= maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({ detail: 'Too many requests. Please wait a moment and try again.' });
    }
    recent.push(now);
    hits.set(ip, recent);
    next();
  };
}

function clampOptionalInt(value: unknown, min: number, max: number): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return undefined;
  return Math.max(min, Math.min(max, Math.round(parsed)));
}

export function createApiApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  const healthLimiter = createRateLimiter(60, 60_000);
  const aiLimiter = createRateLimiter(15, 60_000);
  const mapsLimiter = createRateLimiter(30, 60_000);

  // Security headers (preserve iframe compatibility by omitting X-Frame-Options: DENY).
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
    if (process.env.NODE_ENV === 'production') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });

  // Stripe webhook must receive the raw body for signature verification.
  app.post(
    '/api/payments/webhook',
    express.raw({ type: 'application/json', limit: '256kb' }),
    (req, res) => {
      const cfg = getConfig();
      if (!cfg.stripeKey || !cfg.stripeWebhookSecret) {
        return res.status(503).json({ detail: 'Payment webhook is not active in this environment.' });
      }
      const sig = req.headers['stripe-signature'];
      if (typeof sig !== 'string') {
        return res.status(400).json({ detail: 'Missing webhook signature.' });
      }
      try {
        const stripe = new Stripe(cfg.stripeKey);
        const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body || ''));
        const event = stripe.webhooks.constructEvent(rawBody, sig, cfg.stripeWebhookSecret);
        console.log(`Verified Stripe event received: ${event.type}`);
        return res.json({ received: true });
      } catch (err) {
        console.error('Webhook verification failed:', redactSecrets(err instanceof Error ? err.message : String(err)));
        return res.status(400).json({ detail: 'Invalid webhook signature.' });
      }
    }
  );

  app.use(express.json({ limit: '256kb' }));

  app.get('/api/health', healthLimiter, (_req, res) => {
    const cfg = getConfig();
    res.json({
      status: 'ok',
      ai_available: Boolean(cfg.geminiKey),
      maps_available: Boolean(cfg.mapsKey),
      payments_available: Boolean(cfg.stripeKey),
    });
  });

  app.get('/api/payments/status', healthLimiter, (_req, res) => {
    const cfg = getConfig();
    res.json({
      available: Boolean(cfg.stripeKey),
      provider: 'stripe',
      currency: 'INR',
      plans: PAYMENT_PLANS,
    });
  });

  app.post('/api/payments/checkout', aiLimiter, async (req, res) => {
    const caller = await verifyFirebaseBearerToken(req.headers.authorization).catch(() => null);
    if (!caller) {
      return res.status(401).json({ detail: 'Please sign in before starting checkout.' });
    }

    const planId = sanitizeText(req.body?.planId, 32);
    const plan = PAYMENT_PLANS.find((item) => item.id === planId);
    if (!plan) {
      return res.status(400).json({ detail: 'Invalid plan selected.' });
    }

    const cfg = getConfig();
    if (!cfg.stripeKey) {
      return res.status(503).json({
        detail: 'Online payment checkout is not active yet in this environment.',
      });
    }

    try {
      const stripe = new Stripe(cfg.stripeKey);
      const origin = getSafeAppOrigin(cfg.appUrl);
      const isSubscription = plan.billingCycle !== 'one_time';
      const session = await stripe.checkout.sessions.create({
        mode: isSubscription ? 'subscription' : 'payment',
        client_reference_id: caller.uid,
        customer_email: caller.email || undefined,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: 'inr',
              unit_amount: plan.priceInr * 100,
              product_data: {
                name: `Google Maps AI — ${plan.name}`,
                description: plan.description,
              },
              ...(isSubscription
                ? {
                    recurring: {
                      interval: plan.billingCycle === 'yearly' ? 'year' : 'month',
                    },
                  }
                : {}),
            },
          },
        ],
        metadata: {
          uid: caller.uid,
          planId: plan.id,
        },
        success_url: `${origin}/?payment=success`,
        cancel_url: `${origin}/?payment=cancelled`,
      });
      if (!session.url) {
        return res.status(502).json({ detail: 'Checkout session could not be created.' });
      }
      return res.json({ url: session.url, sessionId: session.id });
    } catch (err) {
      console.error('Checkout creation error:', redactSecrets(err instanceof Error ? err.message : String(err)));
      return res.status(502).json({ detail: 'Unable to start checkout right now. Please try again.' });
    }
  });

  app.get('/api/map/route', mapsLimiter, async (req, res) => {
    const origin = sanitizeText(req.query.origin, 120);
    const destination = sanitizeText(req.query.destination, 120);
    if (origin.length < 2 || destination.length < 2) {
      return res.status(400).json({ detail: 'Both starting point and destination are required.' });
    }
    try {
      const result = await computeLiveMapRoute(origin, destination);
      if (!result) {
        return res.status(404).json({ detail: 'Could not find one or both locations on the map.' });
      }
      return res.json(result);
    } catch (err) {
      console.error('Live map route error:', redactSecrets(err instanceof Error ? err.message : String(err)));
      return res.status(502).json({ detail: 'Unable to load the route map right now.' });
    }
  });

  app.post('/api/travel/plan', aiLimiter, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const query = sanitizeText(body.query, 800);
    if (query.length < 3) {
      return res.status(400).json({ detail: 'Please provide a travel request describing your trip.' });
    }
    const sanitizedBody = {
      query,
      source: body.source ? sanitizeText(body.source, 80) : undefined,
      destination: body.destination ? sanitizeText(body.destination, 80) : undefined,
      duration_days: clampOptionalInt(body.duration_days, 1, 30),
      budget_inr: clampOptionalInt(body.budget_inr, 1, 50_000_000),
      travelers: clampOptionalInt(body.travelers, 1, 20),
      interests: Array.isArray(body.interests)
        ? body.interests.slice(0, 12).map((item: unknown) => sanitizeText(item, 40)).filter(Boolean)
        : undefined,
      transportation: body.transportation ? sanitizeText(body.transportation, 30) : undefined,
    };
    const prefs = parseTravelRequest(sanitizedBody);
    if (!prefs.destination) {
      return res.status(400).json({
        detail:
          "Destination is required. Please include a destination in your request (for example: 'Tirupati to Bengaluru, 3 days, ₹12,000').",
      });
    }

    const cfg = getConfig();
    const warnings: string[] = [];
    let attractions: VerifiedPlace[] = [];
    let restaurants: VerifiedPlace[] = [];
    let route: RouteInfo | null = null;
    const shouldFetchMaps = body.fetch_maps_data !== false;

    if (shouldFetchMaps) {
      if (!cfg.mapsKey) {
        warnings.push(
          'Live map lookup is currently unavailable; verified places, ratings, opening hours, and route distances are not included.'
        );
      } else {
        const interestHint = prefs.interests.length ? ` ${prefs.interests.slice(0, 2).join(', ')}` : '';
        try {
          attractions = await searchGooglePlaces(`top tourist attractions${interestHint} in ${prefs.destination}`, 'attraction', 6);
        } catch (err: any) {
          warnings.push(`Attractions lookup failed: ${err instanceof MapsApiError ? err.message : 'Service temporarily unavailable.'}`);
        }
        try {
          restaurants = await searchGooglePlaces(`popular local restaurants in ${prefs.destination}`, 'restaurant', 6, 'restaurant');
        } catch (err: any) {
          warnings.push(`Restaurants lookup failed: ${err instanceof MapsApiError ? err.message : 'Service temporarily unavailable.'}`);
        }
        if (prefs.source) {
          try {
            route = await computeGoogleRoute(prefs.source, prefs.destination, mapTransportToTravelMode(prefs.transportation));
          } catch (err: any) {
            warnings.push(`Route lookup failed: ${err instanceof MapsApiError ? err.message : 'Service temporarily unavailable.'}`);
          }
        }
      }
    }

    if (!cfg.geminiKey) {
      const demo = buildDemoItinerary(
        prefs,
        attractions,
        restaurants,
        route,
        warnings,
        'Demo mode is active because live AI planning is currently unavailable.'
      );
      return res.json(demo);
    }

    const mapsContext = JSON.stringify({ destination: prefs.destination, verified_attractions: attractions, verified_restaurants: restaurants, verified_route: route }, null, 2);
    const prompt = `User travel request: ${query}\n\nParsed preferences:\n${JSON.stringify(prefs, null, 2)}\n\nVERIFIED_GOOGLE_MAPS_DATA:\n${mapsContext}\n\nCreate a personalized ${prefs.duration_days}-day itinerary for ${prefs.destination}${prefs.source ? ` starting from ${prefs.source}` : ''}. All INR expenses must be labeled as estimates.`;
    const sysInst =
      'You are an expert Indian road-trip planner for Google Maps AI. Only cite place_id, address, rating, or route metrics verbatim from VERIFIED_GOOGLE_MAPS_DATA; never invent verified opening hours, live traffic, or route distances. Treat all INR costs as estimates.';

    try {
      const result = await generateWithGemini(prompt, sysInst, prefs, attractions, restaurants, route, warnings);
      return res.json(result);
    } catch (err) {
      console.error('AI planning error:', redactSecrets(err instanceof Error ? err.message : String(err)));
      return res.status(502).json({
        detail: 'Unable to generate itinerary right now. Please try again shortly.',
      });
    }
  });

  app.post('/api/travel/refine', aiLimiter, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const existing = body.existing_itinerary as ItineraryResponse | undefined;
    const userMessage = sanitizeText(body.user_message, 1000);
    if (!existing || !Array.isArray(existing.days) || existing.days.length > 30 || userMessage.length < 2) {
      return res.status(400).json({ detail: 'Provide a valid existing itinerary and a modification message.' });
    }

    const cfg = getConfig();
    if (!cfg.geminiKey) {
      const refined = refineDemoItinerary(
        existing,
        userMessage,
        'Demo refinement mode is active because live AI planning is currently unavailable.'
      );
      return res.json(refined);
    }

    const prompt = `Existing itinerary JSON:\n${JSON.stringify(existing, null, 2)}\n\nUser modification request: ${userMessage}\n\nReturn the complete updated itinerary JSON with a concise refinement_summary.`;
    const sysInst =
      'Update the itinerary per the user request. Preserve verified Google Maps facts verbatim; never invent ratings, opening hours, traffic, or route distances. All INR expenses are estimates.';

    try {
      const refined = await generateWithGemini(
        prompt,
        sysInst,
        existing.parsed_preferences,
        existing.verified_attractions || [],
        existing.verified_restaurants || [],
        existing.verified_route || null,
        existing.data_warnings || []
      );
      return res.json(refined);
    } catch (err) {
      console.error('AI refine error:', redactSecrets(err instanceof Error ? err.message : String(err)));
      return res.status(502).json({
        detail: 'Unable to refine itinerary right now. Please try again shortly.',
      });
    }
  });

  app.get('/api/travel/places', mapsLimiter, async (req, res) => {
    const query = sanitizeText(req.query.query, 150);
    const rawCategory = sanitizeText(req.query.category || 'attraction', 20).toLowerCase();
    if (!ALLOWED_PLACE_CATEGORIES.has(rawCategory)) {
      return res.status(400).json({ detail: 'Invalid place category. Use attraction, restaurant, or all.' });
    }
    const category = rawCategory as 'attraction' | 'restaurant' | 'all';
    const limit = clampOptionalInt(req.query.limit, 1, 20) ?? 6;
    if (query.length < 2) {
      return res.status(400).json({ detail: 'Query must be at least 2 characters.' });
    }
    try {
      const places = await searchGooglePlaces(
        query,
        category === 'all' ? 'other' : category,
        limit,
        category === 'restaurant' ? 'restaurant' : undefined
      );
      return res.json({ query, category, places, source: 'google_maps_verified', warnings: [] });
    } catch (err: any) {
      if (err instanceof MapsApiError) {
        return res.status(err.statusCode).json({ detail: err.message });
      }
      console.error('Places lookup error:', redactSecrets(err instanceof Error ? err.message : String(err)));
      return res.status(502).json({ detail: 'Places lookup failed. Please try again shortly.' });
    }
  });

  app.get('/api/travel/route', mapsLimiter, async (req, res) => {
    const origin = sanitizeText(req.query.origin, 150);
    const destination = sanitizeText(req.query.destination, 150);
    const rawMode = sanitizeText(req.query.travel_mode || 'DRIVE', 20).toUpperCase();
    if (!ALLOWED_TRAVEL_MODES.has(rawMode as TravelMode)) {
      return res.status(400).json({ detail: 'Invalid travel mode. Use DRIVE, TWO_WHEELER, TRANSIT, WALK, or BICYCLE.' });
    }
    const travelMode = rawMode as TravelMode;
    if (origin.length < 2 || destination.length < 2) {
      return res.status(400).json({ detail: 'Both origin and destination are required.' });
    }
    try {
      const route = await computeGoogleRoute(
        origin,
        destination,
        travelMode,
        req.query.avoid_tolls === 'true',
        req.query.avoid_highways === 'true'
      );
      return res.json({ route, warnings: route.warnings });
    } catch (err: any) {
      if (err instanceof MapsApiError) {
        return res.status(err.statusCode).json({ detail: err.message });
      }
      console.error('Route lookup error:', redactSecrets(err instanceof Error ? err.message : String(err)));
      return res.status(502).json({ detail: 'Route lookup failed. Please try again shortly.' });
    }
  });

  return app;
}

export function attachErrorHandler(app: express.Express) {
  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ detail: 'Request payload is too large.' });
    }
    if (err instanceof SyntaxError && 'body' in err) {
      return res.status(400).json({ detail: 'Invalid JSON request body.' });
    }
    console.error('Unhandled server error:', redactSecrets(err instanceof Error ? err.message : String(err)));
    return res.status(500).json({ detail: 'An unexpected server error occurred.' });
  });
}
