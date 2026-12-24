import { useState } from 'react';
import { LogOut, MailCheck, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';

interface AccountPanelProps {
  onLoadTripQuery: (query: string) => void;
  onOpenBilling: () => void;
}

export function AccountPanel({ onLoadTripQuery, onOpenBilling }: AccountPanelProps) {
  const {
    user,
    demoUser,
    isDemo,
    isAuthenticated,
    profile,
    savedTrips,
    tripsLoading,
    openAuthModal,
    signInAsDemoGuest,
    signOutUser,
    deleteTrip,
    resendVerificationEmail,
  } = useAuth();

  const [verifyMessage, setVerifyMessage] = useState<string | null>(null);
  const [sendingVerify, setSendingVerify] = useState(false);

  const activeEmail = user?.email || demoUser?.email || profile?.email || '';

  if (!isAuthenticated) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 sm:p-12 text-center space-y-4">
        <h2 className="text-xl font-bold text-slate-900">Your Travel Account</h2>
        <p className="text-sm text-slate-600 max-w-md mx-auto">
          Sign in, create a free account, or open the one-click Demo Traveler profile to save and
          reopen road-trip itineraries.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <button
            type="button"
            onClick={() => openAuthModal('login')}
            className="px-5 py-2.5 text-sm font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => openAuthModal('signup')}
            className="px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
          >
            Create Account
          </button>
          <button
            type="button"
            onClick={signInAsDemoGuest}
            className="px-5 py-2.5 text-sm font-semibold text-slate-800 border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
          >
            Continue as Demo Traveler
          </button>
        </div>
      </div>
    );
  }

  const handleResend = async () => {
    setSendingVerify(true);
    setVerifyMessage(null);
    try {
      await resendVerificationEmail();
      setVerifyMessage('Verification email sent. Check your inbox, then refresh the page.');
    } catch (err) {
      setVerifyMessage(err instanceof Error ? err.message : 'Could not send email right now.');
    } finally {
      setSendingVerify(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-5">
        <div className="flex items-center gap-4">
          {profile?.photoUrl ? (
            <img
              src={profile.photoUrl}
              alt={profile.displayName}
              referrerPolicy="no-referrer"
              className="w-12 h-12 rounded-full object-cover border border-slate-200"
            />
          ) : (
            <div className="w-12 h-12 rounded-full bg-slate-900 text-white flex items-center justify-center font-bold text-base">
              {(profile?.displayName || activeEmail || 'T').slice(0, 1).toUpperCase()}
            </div>
          )}
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              {profile?.displayName || 'Traveler'}
            </h2>
            <p className="text-sm text-slate-600">{activeEmail}</p>
            <p className="text-xs text-slate-500 mt-0.5 capitalize">
              Current plan:{' '}
              <span className="font-medium text-slate-800">
                {profile?.planTier?.replace('_', ' ') || 'Free'}
              </span>
              {isDemo ? (
                <span className="normal-case text-amber-800 font-medium">
                  {' '}
                  · Demo mode (saved in this browser)
                </span>
              ) : null}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenBilling}
            className="px-4 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors cursor-pointer"
          >
            Manage Billing
          </button>
          <button
            type="button"
            onClick={() => void signOutUser()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </div>

      {user && !user.emailVerified ? (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1">
            <p className="text-sm font-semibold text-amber-950 flex items-center gap-2">
              <MailCheck className="w-4 h-4" />
              Verify your email to save trips
            </p>
            <p className="text-xs text-amber-900">
              We sent a verification link to {user.email}. Confirm it, then reload the page to unlock
              cloud-saved itineraries.
            </p>
            {verifyMessage ? <p className="text-xs font-medium text-amber-950">{verifyMessage}</p> : null}
          </div>
          <button
            type="button"
            onClick={() => void handleResend()}
            disabled={sendingVerify}
            className="px-4 py-2 text-xs font-semibold text-white bg-amber-800 hover:bg-amber-900 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            {sendingVerify ? 'Sending...' : 'Resend Link'}
          </button>
        </div>
      ) : null}

      <section className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-5">
        <div className="flex items-baseline justify-between gap-4">
          <h3 className="text-lg font-bold text-slate-900">Saved Trips</h3>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {savedTrips.length} saved
          </span>
        </div>

        {tripsLoading ? (
          <p className="text-sm text-slate-500 py-4">Loading your saved itineraries...</p>
        ) : savedTrips.length === 0 ? (
          <p className="text-sm text-slate-600 py-4">
            You haven&apos;t saved any trips yet. Generate an itinerary in the Planner and click{' '}
            <span className="font-medium text-slate-900">Save Trip</span>.
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {savedTrips.map((trip) => (
              <div
                key={trip.id}
                className="py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
              >
                <div className="space-y-1 min-w-0">
                  <h4 className="text-sm font-semibold text-slate-900 truncate">{trip.tripTitle}</h4>
                  <p className="text-xs text-slate-500">
                    {trip.source ? `${trip.source} → ` : ''}
                    {trip.destination} · {trip.durationDays} day(s) · {trip.transportation} · Est. ₹
                    {Math.round(trip.totalEstimatedInr).toLocaleString('en-IN')}
                  </p>
                  {trip.summary ? (
                    <p className="text-xs text-slate-600 line-clamp-2 max-w-2xl">{trip.summary}</p>
                  ) : null}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      onLoadTripQuery(
                        `Plan a trip${trip.source ? ` from ${trip.source}` : ''} to ${trip.destination} for ${trip.durationDays} days${trip.budgetInr ? ` with budget ₹${trip.budgetInr}` : ''} by ${trip.transportation}`
                      )
                    }
                    className="px-3.5 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors cursor-pointer"
                  >
                    Reopen
                  </button>
                  <button
                    type="button"
                    onClick={() => void deleteTrip(trip.id)}
                    aria-label={`Delete ${trip.tripTitle}`}
                    className="p-1.5 text-slate-400 hover:text-red-600 rounded-lg transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
