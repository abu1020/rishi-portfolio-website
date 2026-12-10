import { Injectable, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { Router } from '@angular/router';
import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  User,
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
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

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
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
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 60_000;
const LOCKOUT_STORAGE_KEY = 'rj_auth_rate_limit_v1';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app, (firebaseConfig as { firestoreDatabaseId: string }).firestoreDatabaseId);
export const auth = getAuth(app);

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) ?? [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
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

  constructor() {
    this.authInitPromise = new Promise<void>((resolve) => {
      this.authInitResolve = resolve;
    });

    if (!this.isBrowser) {
      this.authReady.set(true);
      this.authInitResolve?.();
      return;
    }

    this.restoreLockoutState();
    setPersistence(auth, browserLocalPersistence).catch(() => {
      // Fallback to default persistence if storage is restricted
    });

    onAuthStateChanged(auth, async (user) => {
      this.currentUser.set(user);

      if (user) {
        try {
          await this.ensureUserProfile(user);
        } catch {
          // Profile load errors are surfaced through dashboardError when entering dashboard
        }
      } else {
        this.clearPortalData();
      }

      this.authReady.set(true);
      this.authInitResolve?.();
    });

    this.testConnection();
  }

  async waitForAuthReady(): Promise<boolean> {
    await this.authInitPromise;
    return this.isAuthenticated();
  }

  private async testConnection(): Promise<void> {
    try {
      await getDocFromServer(doc(db, 'test', 'connection'));
    } catch (error) {
      if (error instanceof Error && error.message.includes('the client is offline')) {
        console.error('Please check your Firebase configuration.');
      }
    }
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

  private restoreLockoutState(): void {
    try {
      const raw = sessionStorage.getItem(LOCKOUT_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, LockoutRecord>;
      const now = Date.now();
      for (const [key, value] of Object.entries(parsed)) {
        if (value && typeof value.failures === 'number' && typeof value.lockedUntil === 'number') {
          if (value.lockedUntil > now || value.failures > 0) {
            this.lockoutMap.set(key, value);
          }
        }
      }
    } catch {
      // Ignore storage parsing errors
    }
  }

  private persistLockoutState(): void {
    try {
      const obj: Record<string, LockoutRecord> = {};
      for (const [key, val] of this.lockoutMap.entries()) {
        obj[key] = val;
      }
      sessionStorage.setItem(LOCKOUT_STORAGE_KEY, JSON.stringify(obj));
    } catch {
      // Ignore storage errors
    }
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
    this.persistLockoutState();
    return lockedUntil > 0 ? Math.ceil(LOCKOUT_DURATION_MS / 1000) : 0;
  }

  private clearFailedAttempts(email: string): void {
    const key = email.trim().toLowerCase();
    this.lockoutMap.delete(key);
    this.persistLockoutState();
  }

  async loginWithEmail(
    email: string,
    password: string,
  ): Promise<{ ok: boolean; error?: string; lockoutSeconds?: number }> {
    this.authError.set(null);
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
      this.clearFailedAttempts(normalizedEmail);
      this.currentUser.set(credential.user);
      await this.ensureUserProfile(credential.user);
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
        message =
          lockoutSeconds > 0
            ? `Too many failed login attempts. Login is temporarily locked for ${lockoutSeconds} seconds.`
            : 'Invalid email address or password. Please verify your credentials and try again.';
      } else if (code === 'auth/too-many-requests') {
        lockoutSeconds = 60;
        this.lockoutMap.set(normalizedEmail, {
          failures: MAX_FAILED_ATTEMPTS,
          lockedUntil: Date.now() + LOCKOUT_DURATION_MS,
        });
        this.persistLockoutState();
        message =
          'Too many failed login attempts detected by the authentication server. Please wait a minute before trying again.';
      } else if (code === 'auth/user-disabled') {
        message = 'This customer account has been disabled. Contact Rishi Jha’s office for assistance.';
      } else if (code === 'auth/operation-not-allowed') {
        message =
          'Email & password sign-in is not yet enabled on the authentication server. An administrator must enable it in Firebase Authentication.';
      } else if (code === 'auth/network-request-failed') {
        message = 'Network connection unavailable. Check your internet connection and try again.';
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
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Unable to complete logout.';
      this.authError.set(msg);
      throw error;
    } finally {
      this.isLoggingOut.set(false);
    }
  }

  private async ensureUserProfile(user: User): Promise<UserProfile> {
    const path = `users/${user.uid}`;
    const userRef = doc(db, 'users', user.uid);
    try {
      const snap = await getDoc(userRef);
      if (snap.exists()) {
        const profile = snap.data() as UserProfile;
        this.userProfile.set(profile);
        return profile;
      }

      const email = (user.email ?? '').toLowerCase();
      const isVerifiedAdmin = Boolean(user.emailVerified && ADMIN_EMAILS.includes(email));
      const newProfile: UserProfile = {
        uid: user.uid,
        email: email || 'client@rishijha.in',
        displayName: (user.displayName || email.split('@')[0] || 'Client').slice(0, 100),
        role: isVerifiedAdmin ? 'admin' : 'customer',
        planName: isVerifiedAdmin ? 'Practice Administrator' : 'Business Compliance Client',
        createdAt: new Date().toISOString(),
      };

      await setDoc(userRef, newProfile);
      this.userProfile.set(newProfile);
      return newProfile;
    } catch (error) {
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

    const createdCred = await createUserWithEmailAndPassword(
      secondaryAuth,
      normalizedEmail,
      input.initialPassword,
    );

    const displayName = input.displayName.trim().slice(0, 100);
    await updateProfile(createdCred.user, { displayName });
    const uid = createdCred.user.uid;
    await signOut(secondaryAuth);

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
