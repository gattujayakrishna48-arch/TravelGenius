import { useState } from 'react';
import { ArrowRight, Bookmark, Check, ExternalLink, MapPin, Navigation, RefreshCw, Utensils } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { safeGoogleMapsUrl } from '../lib/safeUrl.ts';
import type { ActivityItem, ItineraryResponse } from '../types/travel.ts';
import { LiveMapView } from './LiveMapView.tsx';

interface ItineraryViewProps {
  itinerary: ItineraryResponse;
  refining: boolean;
  refineError: string | null;
  onRefine: (message: string) => void;
}

const QUICK_REFINEMENTS = [
  'Add 1 day',
  'Make it more budget-friendly',
  'Focus on vegetarian food',
  'Switch transportation to bike',
];

function formatInr(value: number): string {
  return `₹${Math.round(value).toLocaleString('en-IN')}`;
}

function sourceLabel(source: ActivityItem['source']): string {
  if (source === 'google_maps_verified') return 'Google Maps Verified';
  if (source === 'demo_fallback') return 'Demo Suggestion';
  return 'AI Suggestion';
}

function sourceTextClass(source: ActivityItem['source']): string {
  if (source === 'google_maps_verified') return 'text-emerald-700 font-medium';
  if (source === 'demo_fallback') return 'text-amber-700 font-medium';
  return 'text-slate-500 font-medium';
}

export function ItineraryView({
  itinerary,
  refining,
  refineError,
  onRefine,
}: ItineraryViewProps) {
  const { saveTrip } = useAuth();
  const [selectedDay, setSelectedDay] = useState<number | 'all'>('all');
  const [refineInput, setRefineInput] = useState('');
  const [savingTrip, setSavingTrip] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saved' | 'error'>('idle');
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  const handleSaveTrip = async () => {
    setSavingTrip(true);
    setSaveState('idle');
    setSaveMessage(null);
    try {
      await saveTrip(itinerary);
      setSaveState('saved');
    } catch (err) {
      setSaveState('error');
      setSaveMessage(err instanceof Error ? err.message : 'Unable to save trip right now.');
    } finally {
      setSavingTrip(false);
    }
  };

  const prefs = itinerary.parsed_preferences;
  const budget = itinerary.budget_estimate;
  const visibleDays =
    selectedDay === 'all'
      ? itinerary.days
      : itinerary.days.filter((d) => d.day_number === selectedDay);

  const handleRefineSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = refineInput.trim();
    if (!cleaned || refining) return;
    onRefine(cleaned);
    setRefineInput('');
  };

  return (
    <div className="space-y-8">
      {/* Header summary & mode notice */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-6">
          <div className="space-y-2 max-w-3xl">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
              <span
                className={
                  itinerary.is_demo_fallback
                    ? 'text-amber-700 font-medium'
                    : 'text-emerald-700 font-medium'
                }
              >
                {itinerary.is_demo_fallback ? 'Demo Mode' : 'Live Itinerary'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="capitalize">{prefs.transportation}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{prefs.duration_days} day(s)</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{prefs.travelers} traveler(s)</span>
              {prefs.trip_style ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="capitalize">{prefs.trip_style}</span>
                </>
              ) : null}
            </div>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              {itinerary.trip_title}
            </h2>
            <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
              {itinerary.summary}
            </p>
            {itinerary.refinement_summary ? (
              <p className="text-sm text-blue-700 font-medium pt-1">
                Updated: {itinerary.refinement_summary}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col items-start lg:items-end gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleSaveTrip()}
              disabled={savingTrip}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
                saveState === 'saved'
                  ? 'text-emerald-800 bg-emerald-50 border border-emerald-200'
                  : 'text-white bg-slate-900 hover:bg-slate-800'
              }`}
            >
              {saveState === 'saved' ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  Saved
                </>
              ) : (
                <>
                  <Bookmark className="w-3.5 h-3.5" />
                  {savingTrip ? 'Saving...' : 'Save Trip'}
                </>
              )}
            </button>
            {saveMessage ? (
              <p className="text-xs text-amber-800 max-w-[220px] lg:text-right">{saveMessage}</p>
            ) : null}
          </div>
        </div>

        {/* Full-width key metrics strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 mt-8 pt-6 border-t border-slate-100">
          <div>
            <p className="text-xs text-slate-500">Route</p>
            <p className="mt-1 text-base font-semibold text-slate-900 flex items-center gap-1.5 flex-wrap">
              <span>{prefs.source || 'Flexible start'}</span>
              {prefs.source ? <ArrowRight className="w-3.5 h-3.5 text-slate-400" /> : null}
              <span>{prefs.destination}</span>
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Verified Distance</p>
            <p className="mt-1 text-base font-semibold font-mono tabular-nums text-slate-900">
              {itinerary.verified_route
                ? `${itinerary.verified_route.distance_km} km`
                : 'Not fetched'}
            </p>
            <p className="text-xs text-slate-500 mt-0.5">
              {itinerary.verified_route
                ? `${itinerary.verified_route.duration_text} via ${itinerary.verified_route.travel_mode}`
                : 'Check on Google Maps'}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Estimated Total (INR)</p>
            <p className="mt-1 text-base font-semibold font-mono tabular-nums text-slate-900">
              {formatInr(budget.total_estimated_inr)}
            </p>
            <p className="text-xs text-slate-500 mt-0.5">
              Estimate · {formatInr(budget.per_person_estimated_inr)} / person
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Target Budget</p>
            <p className="mt-1 text-base font-semibold font-mono tabular-nums text-slate-900">
              {budget.target_budget_inr != null
                ? formatInr(budget.target_budget_inr)
                : 'Not specified'}
            </p>
            <p className="text-xs mt-0.5">
              {budget.within_budget === true ? (
                <span className="text-emerald-700">Within estimated target</span>
              ) : budget.within_budget === false ? (
                <span className="text-amber-700">Above target estimate</span>
              ) : (
                <span className="text-slate-500">Flexible range</span>
              )}
            </p>
          </div>
        </div>

        {/* Data notices */}
        {itinerary.data_warnings.length > 0 ? (
          <div className="mt-6 pt-5 border-t border-slate-100 space-y-1.5 text-xs text-amber-800">
            {itinerary.data_warnings.map((warning, idx) => (
              <p key={idx}>{warning}</p>
            ))}
          </div>
        ) : null}
      </div>

      {/* Compact live route preview map */}
      {prefs.destination ? (
        <LiveMapView
          initialOrigin={prefs.source || prefs.destination}
          initialDestination={prefs.destination}
          compact
        />
      ) : null}

      {/* Conversational refinement bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <form onSubmit={handleRefineSubmit} className="flex flex-col sm:flex-row gap-3">
          <input
            type="text"
            value={refineInput}
            onChange={(e) => setRefineInput(e.target.value)}
            placeholder="Refine this itinerary (e.g., Add 1 day, lower budget to ₹10,000, pure vegetarian food)..."
            aria-label="Refine itinerary"
            className="flex-1 min-w-0 px-4 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          />
          <button
            type="submit"
            disabled={refining || refineInput.trim().length < 2}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${refining ? 'animate-spin' : ''}`} />
            {refining ? 'Updating...' : 'Update Plan'}
          </button>
        </form>
        <div className="flex flex-wrap items-center gap-2 mt-3">
          <span className="text-xs text-slate-500 mr-1">Quick edits:</span>
          {QUICK_REFINEMENTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              disabled={refining}
              onClick={() => onRefine(prompt)}
              className="px-2.5 py-1 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 hover:text-slate-900 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              {prompt}
            </button>
          ))}
        </div>
        {refineError ? (
          <p className="mt-3 text-xs text-red-700 font-medium">{refineError}</p>
        ) : null}
      </div>

      {/* Main 2-column content: Day-wise schedule + Budget & Tips sidebar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Day-wise Itinerary */}
        <section className="lg:col-span-8 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h3 className="text-lg font-bold text-slate-900">Day-wise Itinerary</h3>
            <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg overflow-x-auto max-w-full">
              <button
                type="button"
                onClick={() => setSelectedDay('all')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  selectedDay === 'all'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All Days
              </button>
              {itinerary.days.map((day) => (
                <button
                  key={day.day_number}
                  type="button"
                  onClick={() => setSelectedDay(day.day_number)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    selectedDay === day.day_number
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Day {day.day_number}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-5">
            {visibleDays.map((day) => (
              <article
                key={day.day_number}
                className="bg-white border border-slate-200 rounded-xl overflow-hidden"
              >
                <div className="px-6 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium text-blue-700 font-mono tabular-nums">
                      Day {String(day.day_number).padStart(2, '0')}
                    </p>
                    <h4 className="text-base font-bold text-slate-900">{day.title}</h4>
                  </div>
                  <div className="text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap">
                    Est. {formatInr(day.daily_estimated_cost_inr)}
                  </div>
                </div>

                <div className="divide-y divide-slate-100">
                  {day.activities.map((activity, idx) => (
                    <div key={idx} className="px-6 py-4 flex flex-col sm:flex-row gap-4">
                      <div className="sm:w-28 shrink-0">
                        <p className="text-xs font-semibold text-slate-900">{activity.time_slot}</p>
                        <p className="text-xs text-slate-500 capitalize mt-0.5">
                          {activity.category}
                        </p>
                      </div>
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex items-start justify-between gap-4">
                          <h5 className="text-sm font-semibold text-slate-900">
                            {activity.title}
                          </h5>
                          <span className="text-xs font-mono tabular-nums text-slate-600 whitespace-nowrap shrink-0">
                            {activity.estimated_cost_inr > 0
                              ? `Est. ${formatInr(activity.estimated_cost_inr)}`
                              : 'Included / N/A'}
                          </span>
                        </div>
                        <p className="text-sm text-slate-600 leading-relaxed">
                          {activity.description}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs pt-0.5">
                          <span className={sourceTextClass(activity.source)}>
                            {sourceLabel(activity.source)}
                          </span>
                          {activity.verified_rating != null ? (
                            <>
                              <span aria-hidden="true" className="text-slate-300">
                                ·
                              </span>
                              <span className="font-mono tabular-nums text-slate-700">
                                {activity.verified_rating.toFixed(1)} rating
                              </span>
                            </>
                          ) : null}
                          {activity.verified_address ? (
                            <>
                              <span aria-hidden="true" className="text-slate-300">
                                ·
                              </span>
                              <span className="text-slate-500">{activity.verified_address}</span>
                            </>
                          ) : null}
                          {safeGoogleMapsUrl(activity.google_maps_uri) ? (
                            <>
                              <span aria-hidden="true" className="text-slate-300">
                                ·
                              </span>
                              <a
                                href={safeGoogleMapsUrl(activity.google_maps_uri) ?? undefined}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-blue-700 hover:underline font-medium"
                              >
                                Open in Maps
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            </>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {day.overnight_stay_suggestion ? (
                  <div className="px-6 py-3 bg-slate-50 border-t border-slate-100 text-xs text-slate-600">
                    Overnight suggestion: {day.overnight_stay_suggestion}
                  </div>
                ) : null}
              </article>
            ))}
          </div>
        </section>

        {/* Right: INR Estimates, Verified Places & Travel Tips */}
        <aside className="lg:col-span-4 space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div>
              <h3 className="text-base font-bold text-slate-900">Estimated INR Expenses</h3>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                {budget.estimate_disclaimer}
              </p>
            </div>
            <div className="divide-y divide-slate-100">
              {budget.line_items.map((item, idx) => {
                const pct =
                  budget.total_estimated_inr > 0
                    ? Math.round((item.estimated_inr / budget.total_estimated_inr) * 100)
                    : 0;
                return (
                  <div key={idx} className="py-3 space-y-1.5">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-xs font-medium text-slate-800">{item.category}</span>
                      <span className="text-xs font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {formatInr(item.estimated_inr)}
                      </span>
                    </div>
                    <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-blue-700 rounded-full"
                        style={{ width: `${Math.max(4, pct)}%` }}
                      />
                    </div>
                    <p className="text-xs text-slate-500 leading-snug">{item.notes}</p>
                  </div>
                );
              })}
            </div>
            <div className="pt-3 border-t border-slate-200 flex items-baseline justify-between">
              <span className="text-sm font-bold text-slate-900">Total Estimate</span>
              <span className="text-base font-mono tabular-nums font-bold text-slate-900">
                {formatInr(budget.total_estimated_inr)}
              </span>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900">Attractions & Dining</h3>
            <div className="space-y-2.5">
              <p className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-slate-500" />
                Attractions
              </p>
              <ul className="space-y-1.5 text-sm text-slate-600">
                {itinerary.recommended_attractions.map((item, idx) => (
                  <li key={idx} className="leading-snug">
                    {item}
                  </li>
                ))}
              </ul>
            </div>
            <div className="pt-4 border-t border-slate-100 space-y-2.5">
              <p className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                <Utensils className="w-3.5 h-3.5 text-slate-500" />
                Restaurants
              </p>
              <ul className="space-y-1.5 text-sm text-slate-600">
                {itinerary.recommended_restaurants.map((item, idx) => (
                  <li key={idx} className="leading-snug">
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Navigation className="w-4 h-4 text-slate-500" />
              Practical Travel Tips
            </h3>
            <ul className="space-y-2.5 text-sm text-slate-600 leading-relaxed">
              {itinerary.travel_tips.map((tip, idx) => (
                <li key={idx} className="pb-2.5 border-b border-slate-100 last:border-b-0 last:pb-0">
                  {tip}
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </div>
    </div>
  );
}
