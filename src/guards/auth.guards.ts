import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { FirebaseService } from '../services/firebase.service';

export const authGuard: CanActivateFn = async () => {
  const firebaseService = inject(FirebaseService);
  const router = inject(Router);
  const isAuthenticated = await firebaseService.waitForAuthReady();
  return isAuthenticated ? true : router.createUrlTree(['/login']);
};

export const guestOnlyGuard: CanActivateFn = async () => {
  const firebaseService = inject(FirebaseService);
  const router = inject(Router);
  const isAuthenticated = await firebaseService.waitForAuthReady();
  return isAuthenticated ? router.createUrlTree(['/dashboard']) : true;
};

export const publicSiteGuard: CanActivateFn = async () => {
  const firebaseService = inject(FirebaseService);
  const router = inject(Router);
  const isAuthenticated = await firebaseService.waitForAuthReady();
  return isAuthenticated ? router.createUrlTree(['/dashboard']) : true;
};
