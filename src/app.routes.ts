import { Routes } from '@angular/router';
import { authGuard, guestOnlyGuard, publicSiteGuard } from './guards/auth.guards';
import { HomeComponent } from './pages/home/home.component';
import { LoginComponent } from './pages/login/login.component';
import { DashboardComponent } from './pages/dashboard/dashboard.component';
import { CookiePolicyComponent } from './pages/legal/cookie-policy.component';
import { PrivacyPolicyComponent } from './pages/legal/privacy-policy.component';

export const APP_ROUTES: Routes = [
  {
    path: '',
    component: HomeComponent,
    canActivate: [publicSiteGuard],
    title: 'Rishi Jha | GST, Tax & Accounting Services in Delhi',
  },
  {
    path: 'login',
    component: LoginComponent,
    canActivate: [guestOnlyGuard],
    title: 'Client Login | Rishi Jha',
  },
  {
    path: 'dashboard',
    component: DashboardComponent,
    canActivate: [authGuard],
    title: 'Client Dashboard | Rishi Jha',
  },
  {
    path: 'cookie-policy',
    component: CookiePolicyComponent,
    title: 'Cookie Policy | Rishi Jha',
  },
  {
    path: 'privacy-policy',
    component: PrivacyPolicyComponent,
    title: 'Privacy Policy | Rishi Jha',
  },
  {
    path: '**',
    redirectTo: '',
  },
];
