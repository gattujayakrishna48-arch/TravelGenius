import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import {
  BLUEPRINT_LIMITS,
  OperationType,
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  testConnection,
} from '../lib/firebase.ts';
import {
  clearDemoSession,
  deleteDemoTrip,
  getDemoSession,
  getDemoTrips,
  registerDemoAccount,
  saveDemoTrip,
  signInDemoAccount,
  startJudgeDemoSession,
  type DemoUser,
} from '../lib/demoAuth.ts';
import type { ItineraryResponse, SavedTripRecord, UserProfileRecord } from '../types/travel.ts';

type AuthModalMode = 'login' | 'signup';

interface AuthContextValue {
  authReady: boolean;
  user: User | null;
  demoUser: DemoUser | null;
  isDemo: boolean;
  isAuthenticated: boolean;
  profile: UserProfileRecord | null;
  savedTrips: SavedTripRecord[];
  tripsLoading: boolean;
  authModalOpen: boolean;
  authModalMode: AuthModalMode;
  openAuthModal: (mode?: AuthModalMode) => void;
  closeAuthModal: () => void;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (name: string, email: string, password: string) => Promise<void>;
  signInAsDemoGuest: () => void;
  signInWithDemoEmail: (email: string, password: string) => Promise<void>;
  signUpWithDemoEmail: (name: string, email: string, password: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  signOutUser: () => Promise<void>;
  saveTrip: (itinerary: ItineraryResponse) => Promise<string>;
  deleteTrip: (tripId: string) => Promise<void>;
  refreshTrips: () => Promise<void>;
  getIdToken: () => Promise<string | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function clampText(value: string | null | undefined, max: number): string {
  return String(value ?? '').trim().slice(0, max);
}

function safeHttpsPhotoUrl(url: string | null | undefined): string {
  const cleaned = clampText(url, BLUEPRINT_LIMITS.maxPhotoUrl);
  return cleaned.startsWith('https://') ? cleaned : '';
}

function mapAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  const rawMessage = err instanceof Error ? err.message : String(err || '');
  const upperMessage = rawMessage.toUpperCase();
  const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';

  if (
    code === 'auth/operation-not-allowed' ||
    code === 'auth/admin-restricted-operation' ||
    upperMessage.includes('PASSWORD_LOGIN_DISABLED')
  ) {
    return 'Email/password sign-in is currently disabled in Firebase Console (project loyal-limiter-34flp). Use Continue with Google, or enable Email/Password under Authentication → Sign-in method.';
  }

  switch (code) {
    case 'auth/unauthorized-domain':
      return `This domain (${host}) is not authorized for sign-in. Add "${host}" in Firebase Console → Authentication → Settings → Authorized domains.`;
    case 'auth/popup-closed-by-user':
      return 'Sign-in window was closed before completing. Please try again.';
    case 'auth/cancelled-popup-request':
      return 'Another sign-in window is already open. Close it and try again.';
    case 'auth/popup-blocked':
      return 'Pop-up was blocked by your browser. Allow pop-ups for this site and try again.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in method. Try signing in with the original method.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Incorrect email or password.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in instead.';
    case 'auth/weak-password':
      return 'Please choose a stronger password (at least 6 characters).';
    case 'auth/user-disabled':
      return 'This account has been disabled. Contact support for help.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment and try again.';
    case 'auth/configuration-not-found':
    case 'auth/app-not-authorized':
    case 'auth/invalid-api-key':
      return 'Sign-in is not configured correctly for this deployment. Check the Firebase project settings and authorized domains.';
    case 'auth/web-storage-unsupported':
      return 'Your browser is blocking storage needed for sign-in. Allow cookies/site data and try again.';
    case 'auth/network-request-failed':
      return 'Network error while contacting sign-in service. Check your connection and try again.';
    case 'auth/internal-error':
      return `Sign-in failed inside the browser (${code}). Allow pop-ups and third-party cookies, or try opening the app in a new tab.`;
    default:
      if (code) {
        console.error('Firebase Auth error:', code);
        return `Unable to complete sign-in (${code}). Please try again.`;
      }
      console.error('Firebase Auth error:', rawMessage);
      return 'Unable to complete sign-in right now. Please try again.';
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [demoUser, setDemoUser] = useState<DemoUser | null>(null);
  const [profile, setProfile] = useState<UserProfileRecord | null>(null);
  const [savedTrips, setSavedTrips] = useState<SavedTripRecord[]>([]);
  const [tripsLoading, setTripsLoading] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<AuthModalMode>('login');

  const isDemo = Boolean(demoUser) && !user;
  const isAuthenticated = Boolean(user || demoUser);

  const openAuthModal = useCallback((mode: AuthModalMode = 'login') => {
    setAuthModalMode(mode);
    setAuthModalOpen(true);
  }, []);

  const closeAuthModal = useCallback(() => {
    setAuthModalOpen(false);
  }, []);

  const ensureProfile = useCallback(async (firebaseUser: User): Promise<UserProfileRecord | null> => {
    if (!firebaseUser.emailVerified) {
      return {
        ownerId: firebaseUser.uid,
        displayName: clampText(firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Traveler', BLUEPRINT_LIMITS.maxDisplayName),
        email: clampText(firebaseUser.email, BLUEPRINT_LIMITS.maxEmail),
        planTier: 'free',
        photoUrl: safeHttpsPhotoUrl(firebaseUser.photoURL),
      };
    }

    const userPath = `users/${firebaseUser.uid}`;
    const userRef = doc(db, 'users', firebaseUser.uid);
    try {
      const snap = await getDoc(userRef);
      if (snap.exists()) {
        const data = snap.data();
        return {
          ownerId: String(data.ownerId || firebaseUser.uid),
          displayName: String(data.displayName || firebaseUser.displayName || 'Traveler'),
          email: String(data.email || firebaseUser.email || ''),
          planTier:
            data.planTier === 'pro' || data.planTier === 'trip_pack' ? data.planTier : 'free',
          photoUrl: safeHttpsPhotoUrl(data.photoUrl),
        };
      }

      const displayName = clampText(
        firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Traveler',
        BLUEPRINT_LIMITS.maxDisplayName
      ) || 'Traveler';
      const email = clampText(firebaseUser.email, BLUEPRINT_LIMITS.maxEmail);
      const photoUrl = safeHttpsPhotoUrl(firebaseUser.photoURL);

      await setDoc(userRef, {
        ownerId: firebaseUser.uid,
        displayName,
        email,
        planTier: 'free',
        photoUrl,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      return { ownerId: firebaseUser.uid, displayName, email, planTier: 'free', photoUrl };
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, userPath);
    }
  }, []);

  const fetchTripsForUser = useCallback(async (uid: string) => {
    setTripsLoading(true);
    const tripsPath = `users/${uid}/trips`;
    try {
      const q = query(
        collection(db, 'users', uid, 'trips'),
        orderBy('createdAt', 'desc'),
        limit(25)
      );
      const snapshot = await getDocs(q);
      const items: SavedTripRecord[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId || uid),
          tripTitle: String(data.tripTitle || 'Saved Trip'),
          source: data.source ? String(data.source) : null,
          destination: String(data.destination || ''),
          durationDays: Number(data.durationDays) || 1,
          budgetInr: data.budgetInr != null ? Number(data.budgetInr) : null,
          transportation: String(data.transportation || 'car'),
          summary: String(data.summary || ''),
          totalEstimatedInr: Number(data.totalEstimatedInr) || 0,
          mode: data.mode === 'gemini_ai' ? 'gemini_ai' : 'demo_fallback',
          highlights: Array.isArray(data.highlights)
            ? data.highlights.slice(0, BLUEPRINT_LIMITS.maxHighlights).map(String)
            : [],
        };
      });
      setSavedTrips(items);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, tripsPath);
    } finally {
      setTripsLoading(false);
    }
  }, []);

  const applyDemoSession = useCallback((nextDemoUser: DemoUser) => {
    setDemoUser(nextDemoUser);
    setProfile({
      ownerId: nextDemoUser.id,
      displayName: nextDemoUser.displayName,
      email: nextDemoUser.email,
      planTier: 'free',
      photoUrl: '',
    });
    setSavedTrips(getDemoTrips(nextDemoUser.id));
    setTripsLoading(false);
    setAuthModalOpen(false);
  }, []);

  useEffect(() => {
    void testConnection();
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (firebaseUser) {
        clearDemoSession();
        setDemoUser(null);
        void ensureProfile(firebaseUser)
          .then((loaded) => {
            setProfile(loaded);
            if (firebaseUser.emailVerified) {
              return fetchTripsForUser(firebaseUser.uid);
            }
            setSavedTrips([]);
          })
          .catch(() => {
            // Structured error already logged by handleFirestoreError.
          });
        return;
      }
      const existingDemo = getDemoSession();
      if (existingDemo) {
        setDemoUser(existingDemo);
        setProfile({
          ownerId: existingDemo.id,
          displayName: existingDemo.displayName,
          email: existingDemo.email,
          planTier: 'free',
          photoUrl: '',
        });
        setSavedTrips(getDemoTrips(existingDemo.id));
      } else {
        setDemoUser(null);
        setProfile(null);
        setSavedTrips([]);
      }
    });
    return unsubscribe;
  }, [ensureProfile, fetchTripsForUser]);

  const signInWithGoogle = useCallback(async () => {
    try {
      await signInWithPopup(auth, googleProvider);
      setAuthModalOpen(false);
    } catch (err) {
      throw new Error(mapAuthError(err));
    }
  }, []);

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
      setAuthModalOpen(false);
    } catch (err) {
      throw new Error(mapAuthError(err));
    }
  }, []);

  const signUpWithEmail = useCallback(async (name: string, email: string, password: string) => {
    try {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      const cleanName = clampText(name, BLUEPRINT_LIMITS.maxDisplayName);
      if (cleanName) {
        try {
          await updateProfile(cred.user, { displayName: cleanName });
        } catch {
          // Account is already created; display name can be updated later.
        }
      }
      try {
        await sendEmailVerification(cred.user);
      } catch {
        // User can resend verification from the Account panel.
      }
      setAuthModalOpen(false);
    } catch (err) {
      throw new Error(mapAuthError(err));
    }
  }, []);

  const signInAsDemoGuest = useCallback(() => {
    const guest = startJudgeDemoSession();
    applyDemoSession(guest);
  }, [applyDemoSession]);

  const signInWithDemoEmail = useCallback(
    async (email: string, password: string) => {
      const next = await signInDemoAccount(email, password);
      applyDemoSession(next);
    },
    [applyDemoSession]
  );

  const signUpWithDemoEmail = useCallback(
    async (name: string, email: string, password: string) => {
      const next = await registerDemoAccount(name, email, password);
      applyDemoSession(next);
    },
    [applyDemoSession]
  );

  const resendVerificationEmail = useCallback(async () => {
    if (!auth.currentUser) throw new Error('Please sign in first.');
    try {
      await sendEmailVerification(auth.currentUser);
    } catch (err) {
      throw new Error(mapAuthError(err));
    }
  }, []);

  const signOutUser = useCallback(async () => {
    clearDemoSession();
    setDemoUser(null);
    if (auth.currentUser) {
      await signOut(auth);
    } else {
      setProfile(null);
      setSavedTrips([]);
    }
  }, []);

  const refreshTrips = useCallback(async () => {
    if (demoUser && !user) {
      setSavedTrips(getDemoTrips(demoUser.id));
      return;
    }
    if (!user || !user.emailVerified) return;
    await fetchTripsForUser(user.uid);
  }, [demoUser, user, fetchTripsForUser]);

  const saveTrip = useCallback(
    async (itinerary: ItineraryResponse): Promise<string> => {
      if (demoUser && !user) {
        const id = saveDemoTrip(demoUser.id, itinerary);
        setSavedTrips(getDemoTrips(demoUser.id));
        return id;
      }
      if (!user) {
        openAuthModal('login');
        throw new Error('Sign in to save trips to your account.');
      }
      if (!user.emailVerified) {
        throw new Error('Please verify your email address before saving trips.');
      }
      await ensureProfile(user);

      const prefs = itinerary.parsed_preferences;
      const highlights = itinerary.recommended_attractions
        .slice(0, BLUEPRINT_LIMITS.maxHighlights)
        .map((h) => clampText(h, BLUEPRINT_LIMITS.maxHighlightLength))
        .filter(Boolean);

      const payload = {
        ownerId: user.uid,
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
        transportation:
          clampText(prefs.transportation || 'car', BLUEPRINT_LIMITS.maxTransportation) || 'car',
        summary: clampText(itinerary.summary, BLUEPRINT_LIMITS.maxSummary),
        totalEstimatedInr: Math.max(
          0,
          Math.min(BLUEPRINT_LIMITS.maxBudgetInr, Math.round(itinerary.budget_estimate.total_estimated_inr || 0))
        ),
        mode: itinerary.mode === 'gemini_ai' ? 'gemini_ai' : 'demo_fallback',
        highlights,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      const tripsPath = `users/${user.uid}/trips`;
      try {
        const docRef = await addDoc(collection(db, 'users', user.uid, 'trips'), payload);
        await fetchTripsForUser(user.uid);
        return docRef.id;
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, tripsPath);
      }
    },
    [demoUser, user, openAuthModal, ensureProfile, fetchTripsForUser]
  );

  const deleteTrip = useCallback(
    async (tripId: string) => {
      if (demoUser && !user) {
        const updated = deleteDemoTrip(demoUser.id, tripId);
        setSavedTrips(updated);
        return;
      }
      if (!user || !user.emailVerified) return;
      if (!BLUEPRINT_LIMITS.idPattern.test(tripId)) return;
      const tripPath = `users/${user.uid}/trips/${tripId}`;
      try {
        await deleteDoc(doc(db, 'users', user.uid, 'trips', tripId));
        setSavedTrips((prev) => prev.filter((item) => item.id !== tripId));
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, tripPath);
      }
    },
    [demoUser, user]
  );

  const getIdToken = useCallback(async () => {
    if (!auth.currentUser) return null;
    return auth.currentUser.getIdToken();
  }, []);

  return (
    <AuthContext.Provider
      value={{
        authReady,
        user,
        demoUser,
        isDemo,
        isAuthenticated,
        profile,
        savedTrips,
        tripsLoading,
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
        resendVerificationEmail,
        signOutUser,
        saveTrip,
        deleteTrip,
        refreshTrips,
        getIdToken,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
