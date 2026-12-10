import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CookieConsentService } from '../../services/cookie-consent.service';
import { FirebaseService } from '../../services/firebase.service';

@Component({
  selector: 'app-cookie-policy',
  templateUrl: './cookie-policy.component.html',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CookiePolicyComponent {
  readonly firebaseService = inject(FirebaseService);
  readonly cookieService = inject(CookieConsentService);
}
