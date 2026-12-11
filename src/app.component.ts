import { ChangeDetectionStrategy, Component, effect, inject } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { CookieConsentComponent } from './components/cookie-consent/cookie-consent.component';
import { FirebaseService } from './services/firebase.service';

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, CookieConsentComponent],
})
export class AppComponent {
  private readonly firebaseService = inject(FirebaseService);
  private readonly router = inject(Router);

  constructor() {
    effect(() => {
      if (!this.firebaseService.authReady() || this.firebaseService.isLoggingOut()) {
        return;
      }

      const authenticated = this.firebaseService.isAuthenticated();
      const currentPath = this.router.url.split('?')[0].split('#')[0] || '/';

      if (authenticated && (currentPath === '/' || currentPath === '' || currentPath === '/login')) {
        this.router.navigateByUrl('/dashboard', { replaceUrl: true });
      } else if (!authenticated && currentPath.startsWith('/dashboard')) {
        this.router.navigateByUrl('/login', { replaceUrl: true });
      }
    });
  }
}
