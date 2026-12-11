import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CookieConsentService } from '../../services/cookie-consent.service';

@Component({
  selector: 'app-cookie-consent',
  templateUrl: './cookie-consent.component.html',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CookieConsentComponent {
  readonly cookieService = inject(CookieConsentService);

  readonly functionalEnabled = signal(false);
  readonly analyticsEnabled = signal(false);
  readonly marketingEnabled = signal(false);

  constructor() {
    effect(() => {
      if (this.cookieService.settingsOpen()) {
        const prefs = this.cookieService.preferences();
        this.functionalEnabled.set(prefs.functional);
        this.analyticsEnabled.set(prefs.analytics);
        this.marketingEnabled.set(prefs.marketing);
      }
    });
  }

  savePreferences(): void {
    this.cookieService.saveCustomPreferences({
      functional: this.functionalEnabled(),
      analytics: this.analyticsEnabled(),
      marketing: this.marketingEnabled(),
    });
  }
}
