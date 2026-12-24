import { useCallback, useEffect, useRef, useState } from 'react';
import { Compass, Send } from 'lucide-react';
import { AccountPanel } from './components/AccountPanel.tsx';
import { AuthModal } from './components/AuthModal.tsx';
import { BillingView } from './components/BillingView.tsx';
import { ItineraryView } from './components/ItineraryView.tsx';
import { LiveMapView } from './components/LiveMapView.tsx';
import { MapsExplorer } from './components/MapsExplorer.tsx';
import { useAuth } from './context/AuthContext.tsx';
import type { HealthResponse, ItineraryResponse } from './types/travel.ts';

type ActiveTab = 'planner' | 'live-map' | 'maps' | 'billing' | 'account';

const HERO_IMAGE = '/src/assets/images/india_scenic_highway_1797932690155.jpg';

const PRESET_SCENARIOS = [
  {
    label: 'Tirupati to Bengaluru',
    query: 'Plan a trip from Tirupati to Bengaluru for 3 days with budget ₹12,000 by car',
  },
  {
    label: 'Hyderabad to Goa',
    query: 'Hyderabad to Goa, 5 days, ₹20,000 road trip for beaches and seafood',
  },
  {
    label: 'Family Trip to Mysore',
    query: 'Budget-friendly family trip to Mysore for 3 days under Rs. 15,000 with kids',
  },
  {
    label: 'Chikmagalur Adventure',
    query:
      'Adventure-focused road trip from Bengaluru to Chikmagalur for 4 days by bike for trekking and camping',
  },
];

export default function App() {
  const { user, demoUser, isDemo, isAuthenticated, profile, openAuthModal } = useAuth();
  const [activeTab, setActiveTab] = useState<ActiveTab>('planner');
  const [query, setQuery] = useState(PRESET_SCENARIOS[0].query);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [itinerary, setItinerary] = useState<ItineraryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [refining, setRefining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refineError, setRefineError] = useState<string | null>(null);
  const [heroFailed, setHeroFailed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const planTrip = useCallback(async (promptText: string) => {
    const cleaned = promptText.trim();
    if (!cleaned) return;
    setLoading(true);
    setError(null);
    setRefineError(null);
    try {
      const res = await fetch('/api/travel/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: cleaned, fetch_maps_data: true }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.detail || 'Could not generate itinerary. Please check your request.');
      } else {
        setItinerary(data as ItineraryResponse);
      }
    } catch {
      setError('Unable to reach the travel planning server right now.');
    } finally {
      setLoading(false);
    }
  }, []);

  const handleRefine = useCallback(
    async (userMessage: string) => {
      if (!itinerary) return;
      setRefining(true);
      setRefineError(null);
      try {
        const res = await fetch('/api/travel/refine', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            existing_itinerary: itinerary,
            user_message: userMessage,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setRefineError(data.detail || 'Could not update the itinerary.');
        } else {
          setItinerary(data as ItineraryResponse);
        }
      } catch {
        setRefineError('Unable to reach the travel planning server right now.');
      } finally {
        setRefining(false);
      }
    },
    [itinerary]
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('payment') === 'success' || params.get('payment') === 'cancelled') {
      setActiveTab('billing');
    }
    fetch('/api/health')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) setHealth(data as HealthResponse);
      })
      .catch(() => null);
    void planTrip(PRESET_SCENARIOS[0].query);
  }, [planTrip]);

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveTab('planner');
    void planTrip(query);
  };

  const focusPlanner = () => {
    setActiveTab('planner');
    setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 50);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#f7f8fa] text-slate-900">
      {/* Strict 3-zone top bar contract */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-sm border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('planner');
            }}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            Google Maps AI
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <button
              type="button"
              onClick={() => setActiveTab('planner')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                activeTab === 'planner'
                  ? 'text-slate-900 border-blue-700'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              Planner
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('live-map')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                activeTab === 'live-map'
                  ? 'text-slate-900 border-blue-700'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              Live Map
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('maps')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                activeTab === 'maps'
                  ? 'text-slate-900 border-blue-700'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              Places &amp; Route
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('billing')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                activeTab === 'billing'
                  ? 'text-slate-900 border-blue-700'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              Plans
            </button>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            {isAuthenticated ? (
              <button
                type="button"
                onClick={() => setActiveTab('account')}
                className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span className="w-5 h-5 rounded-full bg-slate-900 text-white flex items-center justify-center text-[10px]">
                  {(profile?.displayName || user?.email || demoUser?.email || 'T')
                    .slice(0, 1)
                    .toUpperCase()}
                </span>
                <span className="hidden sm:inline max-w-[140px] truncate">
                  {profile?.displayName || 'Account'}
                  {isDemo ? ' (Demo)' : ''}
                </span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => openAuthModal('login')}
                  className="px-3 py-2 text-xs font-semibold text-slate-700 hover:text-slate-900 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => openAuthModal('signup')}
                  className="px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Create Account
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Mobile navigation strip */}
      <div className="md:hidden bg-white border-b border-slate-200 px-4 py-2 flex items-center gap-1 overflow-x-auto">
        {(
          [
            ['planner', 'Planner'],
            ['live-map', 'Live Map'],
            ['maps', 'Places & Route'],
            ['billing', 'Plans'],
            ['account', 'Account'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === id ? 'bg-slate-900 text-white' : 'text-slate-600'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <main className="flex-1 max-w-7xl w-full mx-auto px-6 py-8 space-y-8">
        {activeTab === 'planner' ? (
          <>
            {/* Editorial Hero with scenic road-trip backdrop */}
            <section className="relative rounded-2xl overflow-hidden bg-slate-900 border border-slate-200">
              {!heroFailed ? (
                <img
                  src={HERO_IMAGE}
                  alt="Winding scenic highway through misty South Indian hills at sunrise"
                  referrerPolicy="no-referrer"
                  onError={() => setHeroFailed(true)}
                  className="absolute inset-0 w-full h-full object-cover"
                />
              ) : (
                <div className="absolute inset-0 bg-gradient-to-br from-slate-900 via-slate-800 to-blue-950" />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/65 to-slate-950/40" />

              <div className="relative z-10 px-6 py-10 sm:px-10 sm:py-14 max-w-4xl space-y-6">
                <div className="space-y-3">
                  <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-white [text-wrap:balance]">
                    Plan grounded road trips across India in plain language
                  </h1>
                  <p className="text-sm sm:text-base text-slate-200 max-w-2xl leading-relaxed">
                    Convert natural-language trip ideas into structured day-wise itineraries, INR
                    expense estimates, and verified Google Maps Places &amp; Routes data.
                  </p>
                </div>

                <form
                  onSubmit={handleFormSubmit}
                  className="flex flex-col sm:flex-row gap-2.5 bg-white p-2 rounded-xl shadow-lg"
                >
                  <input
                    ref={inputRef}
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="e.g., Tirupati to Bengaluru, 3 days, ₹12,000 by car"
                    aria-label="Travel request"
                    className="flex-1 min-w-0 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 bg-transparent focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={loading || query.trim().length < 3}
                    className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                    {loading ? 'Planning...' : 'Generate Itinerary'}
                  </button>
                </form>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-slate-300 mr-1">Try scenario:</span>
                  {PRESET_SCENARIOS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      disabled={loading}
                      onClick={() => {
                        setQuery(preset.query);
                        void planTrip(preset.query);
                      }}
                      className="px-3 py-1.5 text-xs font-medium text-white bg-white/15 hover:bg-white/25 backdrop-blur-sm rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
            </section>

            {/* Error state (e.g., missing destination validation) */}
            {error ? (
              <div className="bg-red-50 border border-red-200 rounded-xl p-5 text-sm text-red-900">
                <p className="font-semibold">Unable to generate itinerary</p>
                <p className="mt-1 text-red-800">{error}</p>
              </div>
            ) : null}

            {/* Loading skeleton */}
            {loading && !itinerary ? (
              <div className="bg-white border border-slate-200 rounded-xl p-8 space-y-4 animate-pulse">
                <div className="h-6 bg-slate-200 rounded w-1/3" />
                <div className="h-4 bg-slate-100 rounded w-2/3" />
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 pt-6 border-t border-slate-100">
                  <div className="h-10 bg-slate-100 rounded" />
                  <div className="h-10 bg-slate-100 rounded" />
                  <div className="h-10 bg-slate-100 rounded" />
                  <div className="h-10 bg-slate-100 rounded" />
                </div>
              </div>
            ) : null}

            {/* Active itinerary */}
            {itinerary ? (
              <div className={loading ? 'opacity-60 transition-opacity' : ''}>
                <ItineraryView
                  itinerary={itinerary}
                  refining={refining}
                  refineError={refineError}
                  onRefine={handleRefine}
                />
              </div>
            ) : !loading && !error ? (
              <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
                <Compass className="w-8 h-8 text-slate-400 mx-auto" />
                <h2 className="text-lg font-semibold text-slate-900">Ready to plan your next trip</h2>
                <p className="text-sm text-slate-600 max-w-md mx-auto">
                  Enter a destination, trip length, and budget in INR above, or choose one of the
                  preset scenarios.
                </p>
              </div>
            ) : null}
          </>
        ) : activeTab === 'live-map' ? (
          <LiveMapView
            initialOrigin={itinerary?.parsed_preferences.source || 'Tirupati'}
            initialDestination={itinerary?.parsed_preferences.destination || 'Bengaluru'}
          />
        ) : activeTab === 'maps' ? (
          <MapsExplorer mapsConfigured={Boolean(health?.maps_available)} />
        ) : activeTab === 'billing' ? (
          <BillingView />
        ) : (
          <AccountPanel
            onLoadTripQuery={(tripQuery) => {
              setQuery(tripQuery);
              setActiveTab('planner');
              void planTrip(tripQuery);
            }}
            onOpenBilling={() => setActiveTab('billing')}
          />
        )}
      </main>

      <footer className="border-t border-slate-200 bg-white mt-12">
        <div className="max-w-7xl mx-auto px-6 py-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-slate-500">
          <span>Google Maps AI</span>
          <span>All INR budgets are estimates. Verify live traffic and opening hours on Google Maps.</span>
        </div>
      </footer>

      <AuthModal />
    </div>
  );
}
