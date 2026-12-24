import { BLUEPRINT_LIMITS } from './firebase.ts';
import type { ItineraryResponse, SavedTripRecord } from '../types/travel.ts';

export interface DemoUser {
  id: string;
  displayName: string;
  email: string;
  createdAt: string;
}

interface StoredDemoAccount extends DemoUser {
  passwordHash: string;
  salt: string;
}

interface StoredDemoTripsState {
  seeded: boolean;
  trips: SavedTripRecord[];
}

const ACCOUNTS_KEY = 'travelgenius_demo_accounts_v1';
const SESSION_KEY = 'travelgenius_demo_session_v1';
const TRIPS_KEY = 'travelgenius_demo_trips_v1';
const MAX_DEMO_ACCOUNTS = 20;
const MAX_DEMO_TRIPS = 25;
const PBKDF2_ITERATIONS = 100_000;

export const JUDGE_DEMO_USER: DemoUser = {
  id: 'demo-judge-traveler',
  displayName: 'Demo Traveler',
  email: 'demo@travelgenius.app',
  createdAt: '2026-01-01T00:00:00.000Z',
};

const SAMPLE_SAVED_TRIP: SavedTripRecord = {
  id: 'demo-trip-tirupati-bengaluru',
  ownerId: JUDGE_DEMO_USER.id,
  tripTitle: 'Tirupati to Bengaluru Weekend Road Trip',
  source: 'Tirupati',
  destination: 'Bengaluru',
  durationDays: 3,
  budgetInr: 12000,
  transportation: 'car',
  summary:
    'Sample saved itinerary for evaluation: scenic highway drive via Chittoor and Kolar with temple visits, filter coffee stops, and Bengaluru highlights.',
  totalEstimatedInr: 11250,
  mode: 'demo_fallback',
  highlights: [
    'Sri Venkateswara Temple & Alipiri Foothills',
    'Kolaramma Temple & Highway Breakfast Stop',
    'Cubbon Park & Vidhana Soudha',
    'Lalbagh Botanical Garden',
  ],
};

function clampText(value: string | null | undefined, max: number): string {
  return String(value ?? '').trim().slice(0, max);
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const clean = hex.length % 2 === 0 ? hex : '';
  const buffer = new ArrayBuffer(clean.length / 2);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function hashPassword(password: string, saltHex?: string): Promise<{ hash: string; salt: string }> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('Secure browser cryptography is unavailable. Try opening this app over HTTPS.');
  }
  const saltBytes = saltHex
    ? hexToBytes(saltHex)
    : crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return {
    hash: bytesToHex(new Uint8Array(derived)),
    salt: bytesToHex(saltBytes),
  };
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function readJson<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(key, JSON.stringify(value));
}

function readAccounts(): StoredDemoAccount[] {
  const data = readJson<unknown>(ACCOUNTS_KEY, []);
  if (!Array.isArray(data)) return [];
  return data.filter(
    (item): item is StoredDemoAccount =>
      Boolean(item) &&
      typeof item === 'object' &&
      typeof (item as StoredDemoAccount).id === 'string' &&
      typeof (item as StoredDemoAccount).email === 'string' &&
      typeof (item as StoredDemoAccount).passwordHash === 'string' &&
      typeof (item as StoredDemoAccount).salt === 'string'
  );
}

function readAllTripStates(): Record<string, StoredDemoTripsState> {
  const data = readJson<unknown>(TRIPS_KEY, {});
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  return data as Record<string, StoredDemoTripsState>;
}

export function getDemoSession(): DemoUser | null {
  const data = readJson<unknown>(SESSION_KEY, null);
  if (!data || typeof data !== 'object') return null;
  const candidate = data as DemoUser;
  if (
    typeof candidate.id !== 'string' ||
    typeof candidate.email !== 'string' ||
    typeof candidate.displayName !== 'string'
  ) {
    return null;
  }
  return {
    id: clampText(candidate.id, BLUEPRINT_LIMITS.maxIdLength),
    displayName: clampText(candidate.displayName, BLUEPRINT_LIMITS.maxDisplayName) || 'Demo Traveler',
    email: clampText(candidate.email, BLUEPRINT_LIMITS.maxEmail),
    createdAt: typeof candidate.createdAt === 'string' ? candidate.createdAt : new Date().toISOString(),
  };
}

export function clearDemoSession(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(SESSION_KEY);
}

export function startJudgeDemoSession(): DemoUser {
  writeJson(SESSION_KEY, JUDGE_DEMO_USER);
  // Seed one realistic sample trip once so judges immediately see Saved Trips working.
  const all = readAllTripStates();
  if (!all[JUDGE_DEMO_USER.id]) {
    all[JUDGE_DEMO_USER.id] = {
      seeded: true,
      trips: [SAMPLE_SAVED_TRIP],
    };
    writeJson(TRIPS_KEY, all);
  }
  return JUDGE_DEMO_USER;
}

export async function registerDemoAccount(
  name: string,
  email: string,
  password: string
): Promise<DemoUser> {
  const cleanName = clampText(name, BLUEPRINT_LIMITS.maxDisplayName);
  const cleanEmail = clampText(email, BLUEPRINT_LIMITS.maxEmail).toLowerCase();

  if (cleanName.length < 2) {
    throw new Error('Please enter your full name (at least 2 characters).');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Please enter a valid email address.');
  }
  if (password.length < 6) {
    throw new Error('Please choose a password of at least 6 characters.');
  }
  if (cleanEmail === JUDGE_DEMO_USER.email) {
    throw new Error('That email is reserved for the built-in Demo Traveler. Try another email or use Continue as Demo Traveler.');
  }

  const accounts = readAccounts();
  if (accounts.some((acc) => acc.email.toLowerCase() === cleanEmail)) {
    throw new Error('A demo account with this email already exists in this browser. Switch to Sign In.');
  }

  const { hash, salt } = await hashPassword(password);
  const id = `demo-${crypto.randomUUID().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const createdAt = new Date().toISOString();

  const newAccount: StoredDemoAccount = {
    id,
    displayName: cleanName,
    email: cleanEmail,
    passwordHash: hash,
    salt,
    createdAt,
  };

  const nextAccounts = [newAccount, ...accounts].slice(0, MAX_DEMO_ACCOUNTS);
  writeJson(ACCOUNTS_KEY, nextAccounts);

  const sessionUser: DemoUser = { id, displayName: cleanName, email: cleanEmail, createdAt };
  writeJson(SESSION_KEY, sessionUser);
  return sessionUser;
}

export async function signInDemoAccount(email: string, password: string): Promise<DemoUser> {
  const cleanEmail = clampText(email, BLUEPRINT_LIMITS.maxEmail).toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Please enter a valid email address.');
  }
  if (password.length < 6) {
    throw new Error('Enter your password (at least 6 characters).');
  }

  const accounts = readAccounts();
  const match = accounts.find((acc) => acc.email.toLowerCase() === cleanEmail);
  if (!match) {
    throw new Error('No demo account found for that email in this browser. Create one first or use Continue as Demo Traveler.');
  }

  const { hash } = await hashPassword(password, match.salt);
  if (!timingSafeHexEqual(hash, match.passwordHash)) {
    throw new Error('Incorrect password for this demo account.');
  }

  const sessionUser: DemoUser = {
    id: match.id,
    displayName: match.displayName,
    email: match.email,
    createdAt: match.createdAt,
  };
  writeJson(SESSION_KEY, sessionUser);
  return sessionUser;
}

export function getDemoTrips(userId: string): SavedTripRecord[] {
  const all = readAllTripStates();
  const entry = all[userId];
  if (!entry || !Array.isArray(entry.trips)) return [];
  return entry.trips.slice(0, MAX_DEMO_TRIPS);
}

export function saveDemoTrip(userId: string, itinerary: ItineraryResponse): string {
  const prefs = itinerary.parsed_preferences;
  const highlights = itinerary.recommended_attractions
    .slice(0, BLUEPRINT_LIMITS.maxHighlights)
    .map((h) => clampText(h, BLUEPRINT_LIMITS.maxHighlightLength))
    .filter(Boolean);

  const id = `demo-trip-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const record: SavedTripRecord = {
    id,
    ownerId: userId,
    tripTitle: clampText(itinerary.trip_title || 'Road Trip', BLUEPRINT_LIMITS.maxTripTitle) || 'Road Trip',
    source: prefs.source ? clampText(prefs.source, BLUEPRINT_LIMITS.maxLocation) : null,
    destination: clampText(prefs.destination || 'Destination', BLUEPRINT_LIMITS.maxLocation) || 'Destination',
    durationDays: Math.max(
      BLUEPRINT_LIMITS.minDays,
      Math.min(BLUEPRINT_LIMITS.maxDays, Math.round(prefs.duration_days || 1))
    ),
    budgetInr:
      prefs.budget_inr != null
        ? Math.max(0, Math.min(BLUEPRINT_LIMITS.maxBudgetInr, Math.round(prefs.budget_inr)))
        : null,
    transportation: clampText(prefs.transportation || 'car', BLUEPRINT_LIMITS.maxTransportation) || 'car',
    summary: clampText(itinerary.summary, BLUEPRINT_LIMITS.maxSummary),
    totalEstimatedInr: Math.max(
      0,
      Math.min(BLUEPRINT_LIMITS.maxBudgetInr, Math.round(itinerary.budget_estimate.total_estimated_inr || 0))
    ),
    mode: itinerary.mode === 'gemini_ai' ? 'gemini_ai' : 'demo_fallback',
    highlights,
  };

  const all = readAllTripStates();
  const existing = all[userId]?.trips || [];
  all[userId] = {
    seeded: true,
    trips: [record, ...existing].slice(0, MAX_DEMO_TRIPS),
  };
  writeJson(TRIPS_KEY, all);
  return id;
}

export function deleteDemoTrip(userId: string, tripId: string): SavedTripRecord[] {
  const all = readAllTripStates();
  const existing = all[userId]?.trips || [];
  const next = existing.filter((t) => t.id !== tripId);
  all[userId] = {
    seeded: true,
    trips: next,
  };
  writeJson(TRIPS_KEY, all);
  return next;
}
