import { Injectable, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { Router } from '@angular/router';
import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  User,
  browserSessionPersistence,
  inMemoryPersistence,
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  sendEmailVerification,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  role: 'customer' | 'admin';
  companyName?: string;
  gstin?: string;
  phone?: string;
  planName?: string;
  createdAt: string;
  updatedAt?: string;
}

export type FilingCategory = 'GST' | 'Income Tax' | 'TDS/TCS' | 'Accounting' | 'Statutory';
export type FilingStatus = 'Pending' | 'In Review' | 'Filed' | 'Action Required';

export interface ComplianceFiling {
  id: string;
  userId: string;
  title: string;
  category: FilingCategory;
  period: string;
  dueDate: string;
  status: FilingStatus;
  referenceNumber?: string;
  notes?: string;
  createdAt: string;
  updatedAt?: string;
}

export type ConsultationStatus = 'Submitted' | 'In Progress' | 'Resolved';

export interface Consultation {
  id: string;
  userId: string;
  name: string;
  email: string;
  phone?: string;
  serviceType: string;
  message: string;
  status: ConsultationStatus;
  createdAt: string;
  updatedAt?: string;
}

interface LockoutRecord {
  failures: number;
  lockedUntil: number;
}

const ADMIN_EMAILS = ['abu01510866@gmail.com'];
// UI-only backoff; Firebase Authentication remains the authoritative abuse control.
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 60_000;

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app, (firebaseConfig as { firestoreDatabaseId: string }).firestoreDatabaseId);
export const auth = getAuth(app);

export function handleFirestoreError(
  _error: unknown,
  operationType: OperationType,
  _path: string | null,
): never {
  // Log only the operation class; paths can contain account identifiers and raw
  // SDK errors may contain user-provided or account-related details.
  console.error(`Firestore ${operationType} operation failed.`);
  const error = new Error('The requested data operation could not be completed.');
  error.name = 'FirestoreOperationError';
  throw error;
}

@Injectable({
  providedIn: 'root',
})
export class FirebaseService {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly router = inject(Router);
  private readonly lockoutMap = new Map<string, LockoutRecord>();

  readonly currentUser = signal<User | null>(null);
  readonly userProfile = signal<UserProfile | null>(null);
  readonly authReady = signal<boolean>(false);
  readonly isLoggingOut = signal<boolean>(false);
  readonly authError = signal<string | null>(null);

  readonly filings = signal<ComplianceFiling[]>([]);
  readonly consultations = signal<Consultation[]>([]);
  readonly allCustomers = signal<UserProfile[]>([]);
  readonly allFilings = signal<ComplianceFiling[]>([]);
  readonly allConsultations = signal<Consultation[]>([]);
  readonly dashboardLoading = signal<boolean>(false);
  readonly dashboardError = signal<string | null>(null);

  readonly isAuthenticated = computed(() => this.currentUser() !== null);
  readonly isAdmin = computed(() => {
    const user = this.currentUser();
    if (!user) return false;
    const email = (user.email ?? '').toLowerCase();
    return Boolean(user.emailVerified && ADMIN_EMAILS.includes(email));
  });

  private authInitResolve?: () => void;
  private readonly authInitPromise: Promise<void>;
  private authPersistenceConfigured = false;

  constructor() {
    this.authInitPromise = new Promise<void>((resolve) => {
      this.authInitResolve = resolve;
    });

    if (!this.isBrowser) {
      this.authReady.set(true);
      this.authInitResolve?.();
      return;
    }

    void this.initializeBrowserAuth();
  }

  private async initializeBrowserAuth(): Promise<void> {
    try {
      try {
        await setPersistence(auth, browserSessionPersistence);
      } catch {
        // If browser session storage is unavailable, use memory-only auth rather
        // than falling back to a session that persists across browser restarts.
        await setPersistence(auth, inMemoryPersistence);
      }
      this.authPersistenceConfigured = true;

      onAuthStateChanged(auth, async (user) => {
        if (!user) {
          this.currentUser.set(null);
          this.clearPortalData();
          this.authReady.set(true);
          this.authInitResolve?.();
          return;
        }

        if (!user.emailVerified) {
          await signOut(auth).catch(() => undefined);
          this.currentUser.set(null);
          this.clearPortalData();
          this.authError.set('Please verify your email before accessing the client portal.');
          this.authReady.set(true);
          this.authInitResolve?.();
          return;
        }

        try {
          const profile = await this.ensureUserProfile(user);
          this.userProfile.set(profile);
          this.currentUser.set(user);
        } catch {
          await signOut(auth).catch(() => undefined);
          this.currentUser.set(null);
          this.clearPortalData();
          this.authError.set('This account is not provisioned for portal access. Contact the practice for help.');
        } finally {
          this.authReady.set(true);
          this.authInitResolve?.();
        }
      });
    } catch {
      await signOut(auth).catch(() => undefined);
      this.currentUser.set(null);
      this.clearPortalData();
      this.authError.set('Secure sign-in could not be initialized in this browser.');
      this.authReady.set(true);
      this.authInitResolve?.();
    }
  }

  async waitForAuthReady(): Promise<boolean> {
    await this.authInitPromise;
    return this.isAuthenticated();
  }

  private clearPortalData(): void {
    this.userProfile.set(null);
    this.filings.set([]);
    this.consultations.set([]);
    this.allCustomers.set([]);
    this.allFilings.set([]);
    this.allConsultations.set([]);
    this.dashboardError.set(null);
  }

  getLockoutRemainingSeconds(email: string): number {
    const key = email.trim().toLowerCase();
    if (!key) return 0;
    const record = this.lockoutMap.get(key);
    if (!record || !record.lockedUntil) return 0;
    const diff = record.lockedUntil - Date.now();
    return diff > 0 ? Math.ceil(diff / 1000) : 0;
  }

  private recordFailedAttempt(email: string): number {
    const key = email.trim().toLowerCase();
    const current = this.lockoutMap.get(key) ?? { failures: 0, lockedUntil: 0 };
    const failures = current.failures + 1;
    const lockedUntil =
      failures >= MAX_FAILED_ATTEMPTS ? Date.now() + LOCKOUT_DURATION_MS : 0;
    this.lockoutMap.set(key, { failures, lockedUntil });
    return lockedUntil > 0 ? Math.ceil(LOCKOUT_DURATION_MS / 1000) : 0;
  }

  private clearFailedAttempts(email: string): void {
    const key = email.trim().toLowerCase();
    this.lockoutMap.delete(key);
  }

  async loginWithEmail(
    email: string,
    password: string,
  ): Promise<{ ok: boolean; error?: string; lockoutSeconds?: number }> {
    await this.authInitPromise;
    this.authError.set(null);
    if (!this.authPersistenceConfigured) {
      const msg = 'Secure sign-in could not be initialized in this browser.';
      this.authError.set(msg);
      return { ok: false, error: msg };
    }
    const normalizedEmail = email.trim().toLowerCase();

    if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      const msg = 'Please enter a valid registered email address.';
      this.authError.set(msg);
      return { ok: false, error: msg };
    }

    if (!password || password.length < 6) {
      const msg = 'Please enter your account password.';
      this.authError.set(msg);
      return { ok: false, error: msg };
    }

    const remaining = this.getLockoutRemainingSeconds(normalizedEmail);
    if (remaining > 0) {
      const msg = `Too many failed login attempts. Please wait ${remaining} seconds before trying again.`;
      this.authError.set(msg);
      return { ok: false, error: msg, lockoutSeconds: remaining };
    }

    try {
      const credential = await signInWithEmailAndPassword(auth, normalizedEmail, password);
      await credential.user.getIdToken();

      if (!credential.user.emailVerified) {
        try {
          await sendEmailVerification(credential.user);
        } catch {
          // The authentication provider may throttle repeated verification emails.
        }
        await signOut(auth).catch(() => undefined);
        this.currentUser.set(null);
        this.clearPortalData();
        const msg = 'Verify your email using the link sent to your inbox, then sign in again.';
        this.authError.set(msg);
        return { ok: false, error: msg };
      }

      let profile: UserProfile;
      try {
        profile = await this.ensureUserProfile(credential.user);
      } catch (profileError: unknown) {
        await signOut(auth).catch(() => undefined);
        this.currentUser.set(null);
        this.clearPortalData();
        const profileCode = (profileError as { code?: string })?.code ?? '';
        const msg = profileCode === 'auth/account-not-provisioned'
          ? 'This account is not provisioned for portal access. Contact the practice for help.'
          : 'Account access could not be verified. Please try again later.';
        this.authError.set(msg);
        return { ok: false, error: msg };
      }

      this.userProfile.set(profile);
      this.currentUser.set(credential.user);
      this.clearFailedAttempts(normalizedEmail);
      return { ok: true };
    } catch (error: unknown) {
      const code = (error as { code?: string })?.code ?? '';
      let message = 'Unable to sign in right now. Please try again.';
      let lockoutSeconds = 0;

      if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found' ||
        code === 'auth/invalid-email'
      ) {
        lockoutSeconds = this.recordFailedAttempt(normalizedEmail);
        message = lockoutSeconds > 0
          ? `Too many failed login attempts. Login is temporarily locked for ${lockoutSeconds} seconds.`
          : 'Invalid email address or password. Please verify your credentials and try again.';
      } else if (code === 'auth/too-many-requests') {
        lockoutSeconds = 60;
        this.lockoutMap.set(normalizedEmail, {
          failures: MAX_FAILED_ATTEMPTS,
          lockedUntil: Date.now() + LOCKOUT_DURATION_MS,
        });
        message = 'Too many failed login attempts detected by the authentication service. Please wait before trying again.';
      } else if (code === 'auth/user-disabled') {
        message = 'This customer account has been disabled. Contact Rishi Jha’s office for assistance.';
      } else if (code === 'auth/operation-not-allowed') {
        message = 'Email and password sign-in is not enabled for this portal.';
      } else if (code === 'auth/network-request-failed') {
        message = 'Network connection unavailable. Check your internet connection and try again.';
      } else if (code === 'auth/account-not-provisioned') {
        message = 'This account is not provisioned for portal access. Contact the practice for help.';
      }

      this.authError.set(message);
      return { ok: false, error: message, lockoutSeconds };
    }
  }

  async logout(redirectTo = '/'): Promise<void> {
    this.authError.set(null);
    this.isLoggingOut.set(true);
    try {
      await signOut(auth);
      this.currentUser.set(null);
      this.clearPortalData();
      await this.router.navigateByUrl(redirectTo, { replaceUrl: true });
    } catch {
      const msg = 'Unable to complete sign-out. Please try again.';
      this.authError.set(msg);
      throw new Error(msg);
    } finally {
      this.isLoggingOut.set(false);
    }
  }

  private async ensureUserProfile(user: User): Promise<UserProfile> {
    const path = `users/${user.uid}`;
    const userRef = doc(db, 'users', user.uid);
    const email = (user.email ?? '').trim().toLowerCase();
    const isVerifiedAdmin = Boolean(user.emailVerified && ADMIN_EMAILS.includes(email));

    try {
      const snap = await getDoc(userRef);
      if (snap.exists()) {
        const profile = snap.data() as UserProfile;
        const identityMatches = profile.uid === user.uid && profile.email.toLowerCase() === email;
        const roleAllowed = isVerifiedAdmin
          ? profile.role === 'admin' || profile.role === 'customer'
          : profile.role === 'customer';
        if (!identityMatches || !roleAllowed) {
          const error = new Error('Account is not provisioned for portal access.') as Error & { code: string };
          error.code = 'auth/account-not-provisioned';
          throw error;
        }
        return profile;
      }

      if (!isVerifiedAdmin || !email) {
        const error = new Error('Account is not provisioned for portal access.') as Error & { code: string };
        error.code = 'auth/account-not-provisioned';
        throw error;
      }

      const adminProfile: UserProfile = {
        uid: user.uid,
        email,
        displayName: (user.displayName || email.split('@')[0] || 'Administrator').slice(0, 100),
        role: 'admin',
        planName: 'Practice Administrator',
        createdAt: new Date().toISOString(),
      };
      await setDoc(userRef, adminProfile);
      return adminProfile;
    } catch (error) {
      if ((error as { code?: string })?.code === 'auth/account-not-provisioned') throw error;
      handleFirestoreError(error, OperationType.GET, path);
    }
  }

  async loadCustomerDashboardData(): Promise<void> {
    const user = this.currentUser();
    if (!user) return;

    this.dashboardLoading.set(true);
    this.dashboardError.set(null);

    try {
      const profile = await this.ensureUserProfile(user);

      // Load customer's own filings (bounded)
      const filingsQuery = query(
        collection(db, 'filings'),
        where('userId', '==', user.uid),
        limit(50),
      );
      const filingsSnap = await getDocs(filingsQuery);
      const customerFilings = filingsSnap.docs
        .map((d) => d.data() as ComplianceFiling)
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
      this.filings.set(customerFilings);

      // Load customer's own consultations (bounded)
      const consultQuery = query(
        collection(db, 'consultations'),
        where('userId', '==', user.uid),
        limit(50),
      );
      const consultSnap = await getDocs(consultQuery);
      const customerConsultations = consultSnap.docs
        .map((d) => d.data() as Consultation)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      this.consultations.set(customerConsultations);

      // Load admin views if verified administrator
      if (this.isAdmin()) {
        const [usersSnap, allFilingsSnap, allConsultSnap] = await Promise.all([
          getDocs(query(collection(db, 'users'), limit(50))),
          getDocs(query(collection(db, 'filings'), orderBy('createdAt', 'desc'), limit(50))),
          getDocs(query(collection(db, 'consultations'), orderBy('createdAt', 'desc'), limit(50))),
        ]);

        this.allCustomers.set(
          usersSnap.docs
            .map((d) => d.data() as UserProfile)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        );
        this.allFilings.set(allFilingsSnap.docs.map((d) => d.data() as ComplianceFiling));
        this.allConsultations.set(allConsultSnap.docs.map((d) => d.data() as Consultation));
      }
    } catch (error) {
      this.dashboardError.set('Could not load all portal records. Please refresh or try again.');
      try {
        handleFirestoreError(error, OperationType.LIST, 'dashboard');
      } catch {
        // Structured context logged via handleFirestoreError; UI displays dashboardError cleanly
      }
    } finally {
      this.dashboardLoading.set(false);
    }
  }

  async updateOwnProfile(updates: {
    displayName: string;
    companyName: string;
    gstin: string;
    phone: string;
  }): Promise<void> {
    const user = this.currentUser();
    const existing = this.userProfile();
    if (!user || !existing) throw new Error('Authentication required');

    const path = `users/${user.uid}`;
    const payload = {
      displayName: updates.displayName.trim().slice(0, 100),
      companyName: updates.companyName.trim().slice(0, 120),
      gstin: updates.gstin.trim().toUpperCase().slice(0, 20),
      phone: updates.phone.trim().slice(0, 30),
      updatedAt: new Date().toISOString(),
    };

    try {
      await updateDoc(doc(db, 'users', user.uid), payload);
      this.userProfile.set({ ...existing, ...payload });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  async createConsultation(input: {
    serviceType: string;
    phone: string;
    message: string;
  }): Promise<Consultation> {
    const user = this.currentUser();
    const profile = this.userProfile();
    if (!user) throw new Error('Authentication required');

    const id = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const path = `consultations/${id}`;
    const record: Consultation = {
      id,
      userId: user.uid,
      name: (profile?.displayName || user.displayName || 'Customer').slice(0, 100),
      email: (user.email || profile?.email || '').slice(0, 254),
      phone: input.phone.trim().slice(0, 30),
      serviceType: input.serviceType.trim().slice(0, 80),
      message: input.message.trim().slice(0, 1000),
      status: 'Submitted',
      createdAt: new Date().toISOString(),
    };

    try {
      await setDoc(doc(db, 'consultations', id), record);
      this.consultations.update((list) => [record, ...list]);
      if (this.isAdmin()) {
        this.allConsultations.update((list) => [record, ...list]);
      }
      return record;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  async adminCreateCustomerAccount(input: {
    displayName: string;
    email: string;
    initialPassword: string;
    companyName: string;
    gstin: string;
    phone: string;
    planName: string;
  }): Promise<UserProfile> {
    if (!this.isAdmin()) {
      throw new Error('Administrator privileges are required to provision customer accounts.');
    }

    const normalizedEmail = input.email.trim().toLowerCase();
    const secondaryApp =
      getApps().find((a) => a.name === 'customerProvisioner') ??
      initializeApp(firebaseConfig, 'customerProvisioner');
    const secondaryAuth = getAuth(secondaryApp);
    await setPersistence(secondaryAuth, browserSessionPersistence);

    let uid = '';
    let displayName = input.displayName.trim().slice(0, 100);
    try {
      const createdCred = await createUserWithEmailAndPassword(
        secondaryAuth,
        normalizedEmail,
        input.initialPassword,
      );
      await updateProfile(createdCred.user, { displayName });
      uid = createdCred.user.uid;
      try {
        await sendEmailVerification(createdCred.user);
      } catch {
        // The customer will be prompted to verify on first sign-in if delivery is throttled.
      }
    } finally {
      await signOut(secondaryAuth).catch(() => undefined);
    }

    const profile: UserProfile = {
      uid,
      email: normalizedEmail.slice(0, 254),
      displayName,
      role: 'customer',
      companyName: input.companyName.trim().slice(0, 120),
      gstin: input.gstin.trim().toUpperCase().slice(0, 20),
      phone: input.phone.trim().slice(0, 30),
      planName: input.planName.trim().slice(0, 80) || 'Basic Business Compliance Plan',
      createdAt: new Date().toISOString(),
    };

    const path = `users/${uid}`;
    try {
      await setDoc(doc(db, 'users', uid), profile);
      this.allCustomers.update((list) => [profile, ...list]);
      return profile;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  async adminCreateFiling(input: {
    userId: string;
    title: string;
    category: FilingCategory;
    period: string;
    dueDate: string;
    status: FilingStatus;
    referenceNumber: string;
    notes: string;
  }): Promise<ComplianceFiling> {
    if (!this.isAdmin()) {
      throw new Error('Administrator privileges required.');
    }

    const id = `fil_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const filing: ComplianceFiling = {
      id,
      userId: input.userId,
      title: input.title.trim().slice(0, 140),
      category: input.category,
      period: input.period.trim().slice(0, 60),
      dueDate: input.dueDate.trim().slice(0, 40),
      status: input.status,
      referenceNumber: input.referenceNumber.trim().slice(0, 80),
      notes: input.notes.trim().slice(0, 600),
      createdAt: new Date().toISOString(),
    };

    const path = `filings/${id}`;
    try {
      await setDoc(doc(db, 'filings', id), filing);
      this.allFilings.update((list) => [filing, ...list]);
      if (input.userId === this.currentUser()?.uid) {
        this.filings.update((list) => [filing, ...list]);
      }
      return filing;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  async adminUpdateFilingStatus(filingId: string, status: FilingStatus): Promise<void> {
    if (!this.isAdmin()) {
      throw new Error('Administrator privileges required.');
    }

    const existing = this.allFilings().find((f) => f.id === filingId);
    if (!existing) return;

    const updatedAt = new Date().toISOString();
    const updated: ComplianceFiling = { ...existing, status, updatedAt };
    const path = `filings/${filingId}`;

    try {
      await updateDoc(doc(db, 'filings', filingId), { status, updatedAt });
      this.allFilings.update((list) => list.map((f) => (f.id === filingId ? updated : f)));
      this.filings.update((list) => list.map((f) => (f.id === filingId ? updated : f)));
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  async adminUpdateConsultationStatus(
    consultationId: string,
    status: ConsultationStatus,
  ): Promise<void> {
    if (!this.isAdmin()) {
      throw new Error('Administrator privileges required.');
    }

    const updatedAt = new Date().toISOString();
    const path = `consultations/${consultationId}`;
    try {
      await updateDoc(doc(db, 'consultations', consultationId), { status, updatedAt });
      this.allConsultations.update((list) =>
        list.map((c) => (c.id === consultationId ? { ...c, status, updatedAt } : c)),
      );
      this.consultations.update((list) =>
        list.map((c) => (c.id === consultationId ? { ...c, status, updatedAt } : c)),
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }
}
