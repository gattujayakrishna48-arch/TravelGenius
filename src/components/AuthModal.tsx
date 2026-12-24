import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';

export function AuthModal() {
  const {
    authModalOpen,
    authModalMode,
    openAuthModal,
    closeAuthModal,
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
    signInAsDemoGuest,
    signInWithDemoEmail,
    signUpWithDemoEmail,
  } = useAuth();

  const [authScope, setAuthScope] = useState<'demo' | 'cloud'>('demo');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [activeAction, setActiveAction] = useState<'google' | 'email' | null>(null);
  const [googleError, setGoogleError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const submitting = activeAction !== null;

  useEffect(() => {
    if (authModalOpen) {
      setGoogleError(null);
      setFormError(null);
      setActiveAction(null);
    }
  }, [authModalOpen, authModalMode, authScope]);

  useEffect(() => {
    if (!authModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeAuthModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [authModalOpen, closeAuthModal]);

  if (!authModalOpen) return null;

  const isSignup = authModalMode === 'signup';
  const isDemoScope = authScope === 'demo';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setGoogleError(null);
    const trimmedEmail = email.trim();
    if (isSignup && name.trim().length < 2) {
      setFormError('Please enter your full name (at least 2 characters).');
      return;
    }
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setFormError('Please enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setFormError('Enter a password of at least 6 characters.');
      return;
    }
    setActiveAction('email');
    try {
      if (isDemoScope) {
        if (isSignup) {
          await signUpWithDemoEmail(name, trimmedEmail, password);
        } else {
          await signInWithDemoEmail(trimmedEmail, password);
        }
      } else if (isSignup) {
        await signUpWithEmail(name, trimmedEmail, password);
      } else {
        await signInWithEmail(trimmedEmail, password);
      }
      setPassword('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to complete sign-in.');
    } finally {
      setActiveAction(null);
    }
  };

  const handleGoogle = async () => {
    setGoogleError(null);
    setFormError(null);
    setActiveAction('google');
    try {
      await signInWithGoogle();
    } catch (err) {
      setGoogleError(err instanceof Error ? err.message : 'Unable to sign in with Google.');
    } finally {
      setActiveAction(null);
    }
  };

  const handleDemoGuest = () => {
    setGoogleError(null);
    setFormError(null);
    signInAsDemoGuest();
  };

  return (
    <div
      className="fixed inset-0 z-[2000] bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          closeAuthModal();
        }
      }}
    >
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-xl p-6 sm:p-7 space-y-5 relative max-h-[92vh] overflow-y-auto">
        <button
          type="button"
          onClick={closeAuthModal}
          aria-label="Close sign-in dialog"
          className="absolute top-4 right-4 p-1.5 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="space-y-1 pr-6">
          <h2 id="auth-modal-title" className="text-xl font-bold text-slate-900">
            {isSignup ? 'Create your account' : 'Welcome back'}
          </h2>
          <p className="text-sm text-slate-600">
            {isSignup
              ? 'Save road trips, reopen itineraries, and test account features.'
              : 'Sign in to view your saved trips and manage your plan.'}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg" role="tablist" aria-label="Account mode">
          <button
            type="button"
            role="tab"
            aria-selected={isDemoScope}
            onClick={() => setAuthScope('demo')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              isDemoScope
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Demo Account
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={!isDemoScope}
            onClick={() => setAuthScope('cloud')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              !isDemoScope
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Cloud Account
          </button>
        </div>

        {isDemoScope ? (
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={handleDemoGuest}
              disabled={submitting}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-slate-900 bg-slate-50 border border-slate-300 hover:bg-slate-100 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
            >
              Continue as Demo Traveler
            </button>
            <p className="text-[11px] text-slate-500 text-center leading-relaxed">
              Local demo mode for evaluation — stored only in this browser.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={handleGoogle}
              disabled={submitting}
              className="w-full flex items-center justify-center gap-2.5 px-4 py-2.5 text-sm font-semibold text-slate-900 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                />
                <path
                  fill="#34A853"
                  d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 000 10.76l3.98-3.09z"
                />
                <path
                  fill="#EA4335"
                  d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                />
              </svg>
              {activeAction === 'google' ? 'Opening Google...' : 'Continue with Google'}
            </button>

            {googleError ? (
              <div
                role="alert"
                className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-3 leading-relaxed space-y-2"
              >
                <p>{googleError}</p>
                <button
                  type="button"
                  onClick={() => setAuthScope('demo')}
                  className="font-semibold text-blue-700 hover:underline cursor-pointer"
                >
                  Use Demo Account instead
                </button>
              </div>
            ) : null}
          </div>
        )}

        <div className="flex items-center gap-3 text-xs text-slate-400">
          <div className="flex-1 h-px bg-slate-200" />
          <span>{isDemoScope ? 'or with demo email' : 'or with email'}</span>
          <div className="flex-1 h-px bg-slate-200" />
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-3.5">
          {isSignup ? (
            <div>
              <label htmlFor="auth-name" className="block text-xs font-medium text-slate-700 mb-1">
                Full name
              </label>
              <input
                id="auth-name"
                type="text"
                autoComplete="name"
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your name"
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                required
              />
            </div>
          ) : null}

          <div>
            <label htmlFor="auth-email" className="block text-xs font-medium text-slate-700 mb-1">
              Email address
            </label>
            <input
              id="auth-email"
              type="email"
              autoComplete="email"
              maxLength={160}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              required
            />
          </div>

          <div>
            <label htmlFor="auth-password" className="block text-xs font-medium text-slate-700 mb-1">
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              autoComplete={isSignup ? 'new-password' : 'current-password'}
              minLength={6}
              maxLength={128}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={isSignup ? 'At least 6 characters' : 'Enter your password'}
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              required
            />
          </div>

          {formError ? (
            <div
              role="alert"
              className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-3 leading-relaxed space-y-2"
            >
              <p>{formError}</p>
              {!isDemoScope ? (
                <button
                  type="button"
                  onClick={() => setAuthScope('demo')}
                  className="font-semibold text-blue-700 hover:underline cursor-pointer"
                >
                  Use Demo Account instead
                </button>
              ) : null}
            </div>
          ) : null}

          <button
            type="submit"
            disabled={submitting}
            className="w-full px-4 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
          >
            {activeAction === 'email'
              ? isSignup
                ? 'Creating account...'
                : 'Signing in...'
              : isDemoScope
                ? isSignup
                  ? 'Create Demo Account'
                  : 'Sign In to Demo Account'
                : isSignup
                  ? 'Create Account'
                  : 'Sign In'}
          </button>
        </form>

        <p className="text-xs text-center text-slate-600">
          {isSignup ? 'Already have an account? ' : "Don't have an account? "}
          <button
            type="button"
            onClick={() => openAuthModal(isSignup ? 'login' : 'signup')}
            className="font-semibold text-blue-700 hover:underline cursor-pointer"
          >
            {isSignup ? 'Sign In' : 'Create Account'}
          </button>
        </p>
      </div>
    </div>
  );
}
