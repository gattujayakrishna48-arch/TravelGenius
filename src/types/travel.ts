export type DataSource =
  | "google_maps_verified"
  | "ai_suggestion"
  | "demo_fallback";

export type TravelMode = "DRIVE" | "TWO_WHEELER" | "TRANSIT" | "WALK" | "BICYCLE";

export interface Coordinates {
  latitude: number;
  longitude: number;
}

export interface VerifiedPlace {
  place_id: string;
  name: string;
  formatted_address?: string | null;
  primary_type?: string | null;
  category: "attraction" | "restaurant" | "other";
  location?: Coordinates | null;
  rating?: number | null;
  user_rating_count?: number | null;
  price_level?: string | null;
  opening_hours?: string[] | null;
  google_maps_uri?: string | null;
  source: "google_maps_verified";
}

export interface RouteInfo {
  origin: string;
  destination: string;
  travel_mode: TravelMode;
  distance_meters: number;
  distance_km: number;
  duration_seconds: number;
  duration_text: string;
  encoded_polyline?: string | null;
  routing_preference?: string | null;
  warnings: string[];
  source: "google_maps_verified";
}

export interface TravelPreferences {
  source?: string | null;
  destination?: string | null;
  duration_days: number;
  budget_inr?: number | null;
  travelers: number;
  interests: string[];
  transportation: string;
  trip_style?: string | null;
}

export interface ActivityItem {
  time_slot: string;
  title: string;
  category:
    | "attraction"
    | "restaurant"
    | "travel"
    | "accommodation"
    | "activity"
    | "rest";
  description: string;
  estimated_cost_inr: number;
  is_cost_estimate: boolean;
  verified_place_id?: string | null;
  verified_address?: string | null;
  verified_rating?: number | null;
  google_maps_uri?: string | null;
  source: DataSource;
  notes?: string | null;
}

export interface DayItinerary {
  day_number: number;
  title: string;
  summary: string;
  activities: ActivityItem[];
  daily_estimated_cost_inr: number;
  is_cost_estimate: boolean;
  overnight_stay_suggestion?: string | null;
}

export interface BudgetLineItem {
  category: string;
  estimated_inr: number;
  notes: string;
  is_estimate: boolean;
}

export interface BudgetBreakdown {
  currency: "INR";
  total_estimated_inr: number;
  per_person_estimated_inr: number;
  target_budget_inr?: number | null;
  within_budget?: boolean | null;
  line_items: BudgetLineItem[];
  is_estimate: boolean;
  estimate_disclaimer: string;
}

export interface ItineraryResponse {
  trip_title: string;
  summary: string;
  parsed_preferences: TravelPreferences;
  days: DayItinerary[];
  budget_estimate: BudgetBreakdown;
  recommended_attractions: string[];
  recommended_restaurants: string[];
  travel_tips: string[];
  verified_attractions: VerifiedPlace[];
  verified_restaurants: VerifiedPlace[];
  verified_route?: RouteInfo | null;
  mode: "gemini_ai" | "demo_fallback";
  is_demo_fallback: boolean;
  data_attribution_notice: string;
  data_warnings: string[];
  refinement_summary?: string | null;
}

export interface PlacesSearchResponse {
  query: string;
  category: "attraction" | "restaurant" | "all";
  places: VerifiedPlace[];
  source: "google_maps_verified";
  warnings: string[];
}

export interface RouteResponse {
  route: RouteInfo;
  warnings: string[];
}

export interface HealthResponse {
  status: "ok";
  ai_available: boolean;
  maps_available: boolean;
  payments_available?: boolean;
}

export interface UserProfileRecord {
  ownerId: string;
  displayName: string;
  email: string;
  planTier: "free" | "trip_pack" | "pro";
  photoUrl?: string;
}

export interface SavedTripRecord {
  id: string;
  ownerId: string;
  tripTitle: string;
  source?: string | null;
  destination: string;
  durationDays: number;
  budgetInr?: number | null;
  transportation: string;
  summary: string;
  totalEstimatedInr: number;
  mode: "gemini_ai" | "demo_fallback";
  highlights: string[];
}

export interface PaymentPlan {
  id:
    | "weekend_pass"
    | "trip_pack"
    | "student_monthly"
    | "family_pack"
    | "pro_monthly"
    | "pro_yearly"
    | "club_yearly";
  name: string;
  priceInr: number;
  billingCycle: "one_time" | "monthly" | "yearly";
  description: string;
  features: string[];
}

export interface PaymentsStatusResponse {
  available: boolean;
  provider: "stripe";
  currency: "INR";
  plans: PaymentPlan[];
}

export interface GeoPoint {
  name: string;
  lat: number;
  lng: number;
}

export interface LiveMapRouteResponse {
  origin: GeoPoint;
  destination: GeoPoint;
  distanceKm: number;
  durationText: string;
  coordinates: [number, number][];
  isStraightLineFallback: boolean;
  attribution: string;
}

