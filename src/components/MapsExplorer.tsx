import { useState } from 'react';
import { ExternalLink, Route, Search } from 'lucide-react';
import { safeGoogleMapsUrl } from '../lib/safeUrl.ts';
import type { PlacesSearchResponse, RouteResponse, TravelMode } from '../types/travel.ts';

interface MapsExplorerProps {
  mapsConfigured: boolean;
}

export function MapsExplorer({ mapsConfigured }: MapsExplorerProps) {
  const [placeQuery, setPlaceQuery] = useState('tourist attractions in Bengaluru');
  const [category, setCategory] = useState<'attraction' | 'restaurant' | 'all'>('attraction');
  const [placesLoading, setPlacesLoading] = useState(false);
  const [placesResult, setPlacesResult] = useState<PlacesSearchResponse | null>(null);
  const [placesError, setPlacesError] = useState<string | null>(null);

  const [origin, setOrigin] = useState('Tirupati');
  const [destination, setDestination] = useState('Bengaluru');
  const [travelMode, setTravelMode] = useState<TravelMode>('DRIVE');
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeResult, setRouteResult] = useState<RouteResponse | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);

  const handleSearchPlaces = async (e: React.FormEvent) => {
    e.preventDefault();
    setPlacesLoading(true);
    setPlacesError(null);
    try {
      const params = new URLSearchParams({
        query: placeQuery.trim(),
        category,
        limit: '6',
      });
      const res = await fetch(`/api/travel/places?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        setPlacesResult(null);
        setPlacesError(data.detail || 'Place lookup failed. Please try again.');
      } else {
        setPlacesResult(data as PlacesSearchResponse);
      }
    } catch {
      setPlacesError('Unable to reach the places search service right now.');
    } finally {
      setPlacesLoading(false);
    }
  };

  const handleComputeRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    setRouteLoading(true);
    setRouteError(null);
    try {
      const params = new URLSearchParams({
        origin: origin.trim(),
        destination: destination.trim(),
        travel_mode: travelMode,
      });
      const res = await fetch(`/api/travel/route?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        setRouteResult(null);
        setRouteError(data.detail || 'Route lookup failed. Please try again.');
      } else {
        setRouteResult(data as RouteResponse);
      }
    } catch {
      setRouteError('Unable to reach the route service right now.');
    } finally {
      setRouteLoading(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <h2 className="text-xl font-bold text-slate-900">Google Maps Places & Routes Explorer</h2>
        <p className="text-sm text-slate-600 mt-1">
          Search verified attractions, restaurants, and estimated road-trip routes. Unverified
          listings and distances are never invented.
        </p>
        {!mapsConfigured ? (
          <p className="mt-3 text-xs font-medium text-amber-800">
            Live places and route lookups are temporarily unavailable. Please try again later.
          </p>
        ) : null}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-start">
        {/* Places search panel */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div>
            <h3 className="text-lg font-bold text-slate-900">Places Search</h3>
            <p className="text-xs text-slate-500 mt-0.5">Attractions, temples, viewpoints, and local dining</p>
          </div>

          <form onSubmit={handleSearchPlaces} className="space-y-3">
            <input
              type="text"
              value={placeQuery}
              onChange={(e) => setPlaceQuery(e.target.value)}
              placeholder="Search attractions or restaurants..."
              aria-label="Place search query"
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(['attraction', 'restaurant', 'all'] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors cursor-pointer ${
                      category === cat
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
              <button
                type="submit"
                disabled={placesLoading || placeQuery.trim().length < 2}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Search className="w-3.5 h-3.5" />
                {placesLoading ? 'Searching...' : 'Search Places'}
              </button>
            </div>
          </form>

          {placesError ? (
            <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
              {placesError}
            </div>
          ) : null}

          {placesResult ? (
            <div className="divide-y divide-slate-100 pt-2">
              {placesResult.places.length === 0 ? (
                <p className="text-sm text-slate-500 py-3">No matching places returned.</p>
              ) : (
                placesResult.places.map((p) => (
                  <div key={p.place_id} className="py-3.5 space-y-1">
                    <div className="flex items-start justify-between gap-3">
                      <h4 className="text-sm font-semibold text-slate-900">{p.name}</h4>
                      {p.rating != null ? (
                        <span className="text-xs font-mono tabular-nums text-slate-700 shrink-0">
                          {p.rating.toFixed(1)} rating
                        </span>
                      ) : null}
                    </div>
                    {p.formatted_address ? (
                      <p className="text-xs text-slate-500">{p.formatted_address}</p>
                    ) : null}
                    <div className="flex items-center gap-2 text-xs pt-0.5">
                      <span className="text-emerald-700 font-medium">Google Maps Verified</span>
                      {safeGoogleMapsUrl(p.google_maps_uri) ? (
                        <>
                          <span aria-hidden="true" className="text-slate-300">
                            ·
                          </span>
                          <a
                            href={safeGoogleMapsUrl(p.google_maps_uri) ?? undefined}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-blue-700 hover:underline font-medium"
                          >
                            View on Maps
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        </>
                      ) : null}
                    </div>
                  </div>
                ))
              )}
            </div>
          ) : !placesError ? (
            <p className="text-xs text-slate-500 pt-1">
              Submit a query to view verified place results.
            </p>
          ) : null}
        </section>

        {/* Route lookup panel */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div>
            <h3 className="text-lg font-bold text-slate-900">Route Distance & Duration</h3>
            <p className="text-xs text-slate-500 mt-0.5">Compare distance and travel time between cities</p>
          </div>

          <form onSubmit={handleComputeRoute} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                value={origin}
                onChange={(e) => setOrigin(e.target.value)}
                placeholder="Origin city"
                aria-label="Origin city"
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
              <input
                type="text"
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
                placeholder="Destination city"
                aria-label="Destination city"
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(['DRIVE', 'TWO_WHEELER', 'TRANSIT'] as TravelMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setTravelMode(mode)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      travelMode === mode
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {mode === 'TWO_WHEELER' ? 'Bike' : mode === 'DRIVE' ? 'Drive' : 'Transit'}
                  </button>
                ))}
              </div>
              <button
                type="submit"
                disabled={routeLoading || origin.trim().length < 2 || destination.trim().length < 2}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Route className="w-3.5 h-3.5" />
                {routeLoading ? 'Computing...' : 'Compute Route'}
              </button>
            </div>
          </form>

          {routeError ? (
            <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
              {routeError}
            </div>
          ) : null}

          {routeResult ? (
            <div className="grid grid-cols-2 gap-6 pt-4 border-t border-slate-100">
              <div>
                <p className="text-xs text-slate-500">Verified Distance</p>
                <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                  {routeResult.route.distance_km} km
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Estimated Duration</p>
                <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                  {routeResult.route.duration_text}
                </p>
              </div>
              <div className="col-span-2 text-xs text-slate-500">
                Mode: {routeResult.route.travel_mode}
                {routeResult.route.routing_preference
                  ? ` · ${routeResult.route.routing_preference}`
                  : ''}
                {' · '}
                <span className="text-emerald-700 font-medium">Google Maps Verified</span>
              </div>
            </div>
          ) : !routeError ? (
            <p className="text-xs text-slate-500 pt-1">
              Submit an origin and destination to check verified distance and travel duration.
            </p>
          ) : null}
        </section>
      </div>
    </div>
  );
}
