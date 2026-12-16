import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  User,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../firebase';

export type AuthErrorCode =
  | 'popup-blocked'
  | 'iframe-restricted'
  | 'unauthorized-domain'
  | 'cancelled'
  | 'network'
  | 'generic'
  | null;

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  profileReady: boolean;
  isSigningIn: boolean;
  authError: string | null;
  authErrorCode: AuthErrorCode;
  authHost: string;
  firebaseConsoleAuthUrl: string;
  clearAuthError: () => void;
  signInWithGoogle: () => Promise<User | null>;
  signOutUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const FIREBASE_CONSOLE_AUTH_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/settings`;

// Deduplicate concurrent profile upserts between onAuthStateChanged and signInWithPopup
const pendingProfileUpserts = new Map<string, Promise<boolean>>();

function upsertUserProfile(u: User): Promise<boolean> {
  if (u.emailVerified === false) {
    return Promise.resolve(false);
  }
  const existing = pendingProfileUpserts.get(u.uid);
  if (existing) return existing;

  const task = (async (): Promise<boolean> => {
    const path = `users/${u.uid}`;
    const ref = doc(db, 'users', u.uid);
    const safeEmail = (u.email || `${u.uid}@users.infinitystudio.local`).trim().slice(0, 256);
    const safeName =
      (u.displayName || safeEmail.split('@')[0] || 'Studio Artist').trim().slice(0, 120) ||
      'Studio Artist';
    const safePhoto = (u.photoURL || '').trim().slice(0, 500);

    try {
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, {
          uid: u.uid,
          email: safeEmail,
          displayName: safeName,
          photoURL: safePhoto,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(ref, {
          email: safeEmail,
          displayName: safeName,
          photoURL: safePhoto,
          updatedAt: serverTimestamp(),
        });
      }
      return true;
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, path);
      } catch {
        // Logged structured FirestoreErrorInfo; keep user signed in locally without breaking Auth UI
      }
      return false;
    }
  })().finally(() => {
    pendingProfileUpserts.delete(u.uid);
  });

  pendingProfileUpserts.set(u.uid, task);
  return task;
}

function formatGoogleAuthError(err: unknown): { message: string; code: AuthErrorCode } {
  const rawCode = (err as { code?: string })?.code || '';
  const rawMsg = err instanceof Error ? err.message : String(err || '');

  if (rawCode === 'auth/popup-blocked') {
    return {
      code: 'popup-blocked',
      message:
        'Pop-up was blocked by your browser. Allow pop-ups for this site or open InfinityStudio in a full browser tab to sign in.',
    };
  }
  if (rawCode === 'auth/popup-closed-by-user' || rawCode === 'auth/cancelled-popup-request') {
    return {
      code: 'cancelled',
      message: 'Google sign-in window closed before finishing. Tap Google Sign In to try again.',
    };
  }
  if (rawCode === 'auth/unauthorized-domain') {
    const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
    return {
      code: 'unauthorized-domain',
      message: `Google sign-in is blocked because "${host}" is not listed in Firebase Authorized Domains yet. Your projects still save locally.`,
    };
  }
  if (
    rawCode === 'auth/operation-not-supported-in-this-environment' ||
    rawCode === 'auth/internal-error' ||
    rawMsg.toLowerCase().includes('storage') ||
    rawMsg.toLowerCase().includes('third-party')
  ) {
    return {
      code: 'iframe-restricted',
      message:
        'Embedded view restricted Google pop-up sign-in. Open InfinityStudio in a full browser tab to sign in with Google.',
    };
  }
  if (rawCode === 'auth/network-request-failed') {
    return {
      code: 'network',
      message: 'Network error while connecting to Google. Check your internet connection and retry.',
    };
  }
  if (rawCode === 'auth/operation-not-allowed') {
    return {
      code: 'generic',
      message: 'Google sign-in provider is not enabled on this Firebase project.',
    };
  }

  const cleaned = rawMsg.replace(/^Firebase:\s*/i, '').replace(/\s*\(auth\/[^)]+\)\.?/i, '').trim();
  return {
    code: 'generic',
    message: cleaned || 'Unable to sign in with Google right now. Try again or open in a full tab.',
  };
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profileReadyUid, setProfileReadyUid] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authErrorCode, setAuthErrorCode] = useState<AuthErrorCode>(null);
  const authHost = typeof window !== 'undefined' ? window.location.hostname : '';

  useEffect(() => {
    let mounted = true;

    void getRedirectResult(auth)
      .then(async (cred) => {
        if (!mounted || !cred?.user) return;
        setUser(cred.user);
        setAuthError(null);
        setAuthErrorCode(null);
        const ok = await upsertUserProfile(cred.user);
        if (mounted && ok) {
          setProfileReadyUid(cred.user.uid);
        }
      })
      .catch((err: unknown) => {
        if (!mounted) return;
        const formatted = formatGoogleAuthError(err);
        setAuthError(formatted.message);
        setAuthErrorCode(formatted.code);
      });

    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      if (!mounted) return;
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        setAuthError(null);
        setAuthErrorCode(null);
        const ok = await upsertUserProfile(nextUser);
        if (mounted && ok) {
          setProfileReadyUid(nextUser.uid);
        }
      } else {
        setProfileReadyUid(null);
      }
    });
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  const signInWithGoogle = useCallback(async (): Promise<User | null> => {
    setIsSigningIn(true);
    setAuthError(null);
    setAuthErrorCode(null);
    const isTopLevelTab = typeof window !== 'undefined' && window.self === window.top;

    try {
      const cred = await signInWithPopup(auth, googleProvider);
      if (cred.user) {
        setUser(cred.user);
        const ok = await upsertUserProfile(cred.user);
        if (ok) {
          setProfileReadyUid(cred.user.uid);
        }
      }
      return cred.user;
    } catch (err: unknown) {
      const rawCode = (err as { code?: string })?.code || '';
      if (rawCode === 'auth/popup-blocked' && isTopLevelTab) {
        try {
          await signInWithRedirect(auth, googleProvider);
          return null;
        } catch (redirectErr: unknown) {
          const formatted = formatGoogleAuthError(redirectErr);
          setAuthError(formatted.message);
          setAuthErrorCode(formatted.code);
          return null;
        }
      }
      const formatted = formatGoogleAuthError(err);
      setAuthError(formatted.message);
      setAuthErrorCode(formatted.code);
      return null;
    } finally {
      setIsSigningIn(false);
    }
  }, []);

  const signOutUser = useCallback(async (): Promise<void> => {
    setAuthError(null);
    setAuthErrorCode(null);
    setProfileReadyUid(null);
    await signOut(auth);
  }, []);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
    setAuthErrorCode(null);
  }, []);

  const profileReady = Boolean(user && profileReadyUid === user.uid);

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        profileReady,
        isSigningIn,
        authError,
        authErrorCode,
        authHost,
        firebaseConsoleAuthUrl: FIREBASE_CONSOLE_AUTH_URL,
        clearAuthError,
        signInWithGoogle,
        signOutUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
