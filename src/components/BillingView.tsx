import { useEffect, useState } from 'react';
import { Check, CreditCard, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import type { PaymentPlan, PaymentsStatusResponse } from '../types/travel.ts';

function formatPrice(inr: number, cycle: PaymentPlan['billingCycle']): string {
  const base = `₹${inr.toLocaleString('en-IN')}`;
  if (cycle === 'monthly') return `${base} / month`;
  if (cycle === 'yearly') return `${base} / year`;
  return `${base} one-time`;
}

export function BillingView() {
  const { isAuthenticated, isDemo, profile, openAuthModal, getIdToken } = useAuth();
  const [status, setStatus] = useState<PaymentsStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'one_time' | 'subscription'>('all');
  const [checkoutPlanId, setCheckoutPlanId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'info' | 'success' | 'error'; text: string } | null>(
    null
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const paymentState = params.get('payment');
    if (paymentState === 'success') {
      setNotice({
        kind: 'success',
        text: 'Payment completed. Your account plan will update once the payment confirmation arrives.',
      });
    } else if (paymentState === 'cancelled') {
      setNotice({
        kind: 'info',
        text: 'Checkout was cancelled. You have not been charged.',
      });
    }

    fetch('/api/payments/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) setStatus(data as PaymentsStatusResponse);
      })
      .catch(() => null)
      .finally(() => setLoading(false));
  }, []);

  const handleCheckout = async (planId: PaymentPlan['id']) => {
    setNotice(null);
    if (!isAuthenticated) {
      openAuthModal('signup');
      return;
    }
    if (isDemo) {
      setNotice({
        kind: 'info',
        text: 'Live checkout requires a verified cloud account and active payment setup. Demo accounts stay on the Free Explorer plan and cannot be charged.',
      });
      return;
    }
    setCheckoutPlanId(planId);
    try {
      const token = await getIdToken();
      if (!token) {
        openAuthModal('login');
        return;
      }
      const res = await fetch('/api/payments/checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ planId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({
          kind: 'error',
          text: data.detail || 'Unable to start checkout right now.',
        });
        return;
      }
      if (typeof data.url === 'string' && data.url.startsWith('https://checkout.stripe.com/')) {
        window.location.assign(data.url);
      } else {
        setNotice({
          kind: 'error',
          text: 'Checkout session could not be verified.',
        });
      }
    } catch {
      setNotice({
        kind: 'error',
        text: 'Unable to reach the payment service right now.',
      });
    } finally {
      setCheckoutPlanId(null);
    }
  };

  return (
    <div className="space-y-8">
      <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-xl font-bold text-slate-900">Plans &amp; Payment Connection</h2>
          <p className="text-sm text-slate-600">
            Upgrade securely through hosted checkout. Card details never touch this app or its
            database.
          </p>
        </div>
        <div className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 shrink-0">
          <ShieldCheck className="w-4 h-4 text-emerald-700" />
          <span>
            {loading
              ? 'Checking payment status...'
              : status?.available
                ? 'Checkout ready'
                : 'Payments pending activation'}
          </span>
        </div>
      </div>

      {notice ? (
        <div
          className={`rounded-xl p-4 text-sm border ${
            notice.kind === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : notice.kind === 'error'
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-slate-50 border-slate-200 text-slate-800'
          }`}
        >
          {notice.text}
        </div>
      ) : null}

      {!loading && status && !status.available ? (
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 text-sm text-slate-700 flex items-start gap-3">
          <CreditCard className="w-5 h-5 text-slate-500 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-slate-900">Online checkout is not active yet</p>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
              The payment connection is ready on the server and waiting for your merchant credentials.
              Until checkout is enabled, no charges can be processed and you can continue using the
              Free Explorer plan.
            </p>
          </div>
        </div>
      ) : null}

      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div
          className="inline-flex p-1 bg-slate-100 rounded-lg self-start"
          role="tablist"
          aria-label="Filter plans by billing type"
        >
          {(
            [
              ['all', 'All Plans'],
              ['one_time', 'One-Time Passes'],
              ['subscription', 'Subscriptions'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={filter === id}
              onClick={() => setFilter(id)}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                filter === id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="text-xs text-slate-500">All prices listed in INR</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6 items-stretch">
        {filter !== 'subscription' ? (
          <section className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-6">
            <div className="space-y-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">Free Explorer</h3>
                <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-2">₹0</p>
                <p className="text-xs text-slate-500 mt-1">Great for weekend road trips</p>
              </div>
              <ul className="space-y-2.5 text-sm text-slate-600">
                <li className="flex items-start gap-2">
                  <Check className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                  <span>Natural-language itinerary planning</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                  <span>Interactive live route map</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                  <span>Save trips to your account</span>
                </li>
              </ul>
            </div>
            <div className="text-xs font-semibold text-slate-500 py-2.5 text-center bg-slate-50 rounded-lg">
              {profile?.planTier === 'free' || !isAuthenticated ? 'Current plan' : 'Included'}
            </div>
          </section>
        ) : null}

        {(status?.plans || [])
          .filter((plan) => {
            if (filter === 'one_time') return plan.billingCycle === 'one_time';
            if (filter === 'subscription') return plan.billingCycle !== 'one_time';
            return true;
          })
          .map((plan) => {
            const isCurrent =
              (plan.id === 'trip_pack' && profile?.planTier === 'trip_pack') ||
              ((plan.id === 'pro_monthly' || plan.id === 'pro_yearly') &&
                profile?.planTier === 'pro');
            const isPopular = plan.id === 'pro_monthly';
            const isBestValue = plan.id === 'pro_yearly';
            return (
              <section
                key={plan.id}
                className={`bg-white rounded-xl p-6 flex flex-col justify-between gap-6 border ${
                  isPopular
                    ? 'border-blue-700 ring-1 ring-blue-700/15'
                    : isBestValue
                      ? 'border-emerald-700/50'
                      : 'border-slate-200'
                }`}
              >
                <div className="space-y-4">
                  <div>
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="text-base font-bold text-slate-900">{plan.name}</h3>
                      {isPopular ? (
                        <span className="text-[11px] font-semibold text-blue-700">Popular</span>
                      ) : isBestValue ? (
                        <span className="text-[11px] font-semibold text-emerald-700">
                          Best Value
                        </span>
                      ) : null}
                    </div>
                    <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-2">
                      {formatPrice(plan.priceInr, plan.billingCycle)}
                    </p>
                    <p className="text-xs text-slate-500 mt-1">{plan.description}</p>
                  </div>
                <ul className="space-y-2.5 text-sm text-slate-600">
                  {plan.features.map((feat) => (
                    <li key={feat} className="flex items-start gap-2">
                      <Check className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <button
                type="button"
                disabled={isCurrent || checkoutPlanId === plan.id}
                onClick={() => void handleCheckout(plan.id)}
                className={`w-full px-4 py-2.5 text-sm font-semibold rounded-lg transition-colors cursor-pointer disabled:opacity-50 ${
                  isPopular
                    ? 'text-white bg-blue-700 hover:bg-blue-800'
                    : 'text-slate-900 bg-slate-100 hover:bg-slate-200'
                }`}
              >
                {isCurrent
                  ? 'Active plan'
                  : checkoutPlanId === plan.id
                    ? 'Starting checkout...'
                    : isAuthenticated
                      ? 'Continue to Checkout'
                      : 'Sign in to Subscribe'}
              </button>
            </section>
          );
        })}
      </div>
    </div>
  );
}
