import { Injectable, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';

export interface CookiePreferences {
  necessary: true;
  functional: boolean;
  analytics: boolean;
  marketing: boolean;
  consentedAt: string;
  version: string;
}

const CONSENT_COOKIE_NAME = 'rj_cookie_consent';
const CONSENT_STORAGE_KEY = 'rj_cookie_consent_v1';
const CONSENT_VERSION = '1.0';
const CONSENT_MAX_AGE_SECONDS = 180 * 24 * 60 * 60; // 180 days

const DEFAULT_PREFERENCES: CookiePreferences = {
  necessary: true,
  functional: false,
  analytics: false,
  marketing: false,
  consentedAt: '',
  version: CONSENT_VERSION,
};

@Injectable({
  providedIn: 'root',
})
export class CookieConsentService {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  readonly preferences = signal<CookiePreferences>({ ...DEFAULT_PREFERENCES });
  readonly hasResponded = signal<boolean>(false);
  readonly bannerVisible = signal<boolean>(false);
  readonly settingsOpen = signal<boolean>(false);

  readonly canUseFunctional = computed(() => this.hasResponded() && this.preferences().functional);
  readonly canUseAnalytics = computed(() => this.hasResponded() && this.preferences().analytics);
  readonly canUseMarketing = computed(() => this.hasResponded() && this.preferences().marketing);

  constructor() {
    if (!this.isBrowser) return;

    const saved = this.readSavedConsent();
    if (saved) {
      this.preferences.set(saved);
      this.hasResponded.set(true);
      this.bannerVisible.set(false);
      this.syncOptionalServices(saved);
    } else {
      this.preferences.set({ ...DEFAULT_PREFERENCES });
      this.hasResponded.set(false);
      this.bannerVisible.set(true);
    }
  }

  acceptAll(): void {
    const next: CookiePreferences = {
      necessary: true,
      functional: true,
      analytics: true,
      marketing: true,
      consentedAt: new Date().toISOString(),
      version: CONSENT_VERSION,
    };
    this.persistConsent(next);
  }

  rejectOptional(): void {
    const next: CookiePreferences = {
      necessary: true,
      functional: false,
      analytics: false,
      marketing: false,
      consentedAt: new Date().toISOString(),
      version: CONSENT_VERSION,
    };
    this.persistConsent(next);
  }

  saveCustomPreferences(choices: {
    functional: boolean;
    analytics: boolean;
    marketing: boolean;
  }): void {
    const next: CookiePreferences = {
      necessary: true,
      functional: Boolean(choices.functional),
      analytics: Boolean(choices.analytics),
      marketing: Boolean(choices.marketing),
      consentedAt: new Date().toISOString(),
      version: CONSENT_VERSION,
    };
    this.persistConsent(next);
  }

  /**
   * Closing the banner without choosing does NOT grant consent; optional cookies remain disabled.
   */
  dismissBannerWithoutConsent(): void {
    this.bannerVisible.set(false);
  }

  openSettings(): void {
    this.settingsOpen.set(true);
  }

  closeSettings(): void {
    this.settingsOpen.set(false);
  }

  private persistConsent(prefs: CookiePreferences): void {
    this.preferences.set(prefs);
    this.hasResponded.set(true);
    this.bannerVisible.set(false);
    this.settingsOpen.set(false);

    if (this.isBrowser) {
      const serialized = JSON.stringify(prefs);
      const secureFlag = window.location.protocol === 'https:' ? '; Secure' : '';
      document.cookie = `${CONSENT_COOKIE_NAME}=${encodeURIComponent(serialized)}; Max-Age=${CONSENT_MAX_AGE_SECONDS}; Path=/; SameSite=Lax${secureFlag}`;
      try {
        localStorage.setItem(CONSENT_STORAGE_KEY, serialized);
      } catch {
        // Ignore storage errors if private mode restricts localStorage
      }
      this.syncOptionalServices(prefs);
    }
  }

  private readSavedConsent(): CookiePreferences | null {
    try {
      const cookieMatch = document.cookie
        .split(';')
        .map((c) => c.trim())
        .find((c) => c.startsWith(`${CONSENT_COOKIE_NAME}=`));

      let raw: string | null = null;
      if (cookieMatch) {
        raw = decodeURIComponent(cookieMatch.slice(CONSENT_COOKIE_NAME.length + 1));
      } else {
        raw = localStorage.getItem(CONSENT_STORAGE_KEY);
      }

      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<CookiePreferences>;
      if (parsed.version !== CONSENT_VERSION || !parsed.consentedAt) return null;

      return {
        necessary: true,
        functional: Boolean(parsed.functional),
        analytics: Boolean(parsed.analytics),
        marketing: Boolean(parsed.marketing),
        consentedAt: parsed.consentedAt,
        version: CONSENT_VERSION,
      };
    } catch {
      return null;
    }
  }

  private syncOptionalServices(prefs: CookiePreferences): void {
    if (!this.isBrowser) return;

    // Clear optional functional preference cookies if functional consent is withdrawn
    if (!prefs.functional) {
      try {
        localStorage.removeItem('rj_portal_last_tab');
      } catch {
        // Ignore
      }
    }
    // No external analytics or marketing scripts are loaded unless explicitly enabled and consented.
    (window as unknown as Record<string, unknown>)['__rjConsent'] = {
      functional: prefs.functional,
      analytics: prefs.analytics,
      marketing: prefs.marketing,
    };
  }
}
