import { Injectable, signal } from '@angular/core';
import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  browserSessionPersistence,
  setPersistence,
  User,
} from 'firebase/auth';
import { getFirestore, doc, setDoc, getDoc } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, (firebaseConfig as { firestoreDatabaseId: string }).firestoreDatabaseId);
export const auth = getAuth(app);

// Keep client sign-in scoped to the browser session rather than persisting it
// across browser restarts on shared devices.
const persistenceReady = setPersistence(auth, browserSessionPersistence);

@Injectable({
  providedIn: 'root',
})
export class FirebaseService {
  currentUser = signal<User | null>(null);
  isLoading = signal<boolean>(true);
  authError = signal<string | null>(null);

  constructor() {
    void this.initializeAuth();
  }

  private async initializeAuth(): Promise<void> {
    try {
      await persistenceReady;
      onAuthStateChanged(auth, (user) => {
        this.currentUser.set(user);
        this.isLoading.set(false);
        if (user) void this.ensureUserProfile(user);
      });
    } catch {
      this.isLoading.set(false);
      this.authError.set('Client sign-in is not available right now. Please try again later.');
    }
  }

  private async ensureUserProfile(user: User): Promise<void> {
    try {
      const userRef = doc(db, 'users', user.uid);
      const userSnap = await getDoc(userRef);
      if (!userSnap.exists()) {
        await setDoc(userRef, {
          uid: user.uid,
          email: user.email || '',
          displayName: user.displayName || 'Client',
          photoURL: user.photoURL || '',
          createdAt: new Date().toISOString(),
        });
      }
    } catch {
      // Do not put account identifiers, profile data, or raw SDK errors in logs.
      console.error('Client profile could not be synchronized.');
    }
  }

  async loginWithGoogle(): Promise<void> {
    this.authError.set(null);
    try {
      await persistenceReady;
      await signInWithPopup(auth, new GoogleAuthProvider());
    } catch (error: unknown) {
      this.authError.set(this.authErrorMessage(error));
    }
  }

  async logout(): Promise<void> {
    this.authError.set(null);
    try {
      await signOut(auth);
      this.currentUser.set(null);
    } catch {
      console.error('Client sign-out failed.');
      this.authError.set('Sign-out could not be completed. Please try again.');
    }
  }

  private authErrorMessage(error: unknown): string {
    const code = typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';
    if (code === 'auth/popup-closed-by-user') return 'Sign-in was cancelled.';
    if (code === 'auth/popup-blocked') return 'Allow pop-ups for this site and try again.';
    if (code === 'auth/unauthorized-domain') return 'Sign-in is not configured for this website.';
    return 'Google sign-in is not available right now. Please try again later.';
  }
}
