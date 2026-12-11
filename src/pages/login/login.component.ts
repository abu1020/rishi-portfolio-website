import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { FirebaseService } from '../../services/firebase.service';

@Component({
  selector: 'app-login',
  templateUrl: './login.component.html',
  imports: [ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoginComponent {
  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly firebaseService = inject(FirebaseService);
  private readonly destroyRef = inject(DestroyRef);

  readonly showPassword = signal(false);
  readonly isSubmitting = signal(false);
  readonly errorMessage = signal('');
  readonly lockoutSeconds = signal(0);

  private lockoutTimer?: ReturnType<typeof setInterval>;

  readonly loginForm = this.fb.group({
    email: ['', [Validators.required, Validators.email, Validators.maxLength(254)]],
    password: ['', [Validators.required, Validators.minLength(6), Validators.maxLength(128)]],
  });

  constructor() {
    this.destroyRef.onDestroy(() => {
      if (this.lockoutTimer) clearInterval(this.lockoutTimer);
    });
  }

  togglePasswordVisibility(): void {
    this.showPassword.update((v) => !v);
  }

  private startLockoutCountdown(initialSeconds: number): void {
    if (this.lockoutTimer) clearInterval(this.lockoutTimer);
    this.lockoutSeconds.set(initialSeconds);

    this.lockoutTimer = setInterval(() => {
      const next = this.lockoutSeconds() - 1;
      if (next <= 0) {
        this.lockoutSeconds.set(0);
        this.errorMessage.set('');
        if (this.lockoutTimer) clearInterval(this.lockoutTimer);
      } else {
        this.lockoutSeconds.set(next);
        this.errorMessage.set(
          `Too many failed login attempts. Please wait ${next} seconds before trying again.`,
        );
      }
    }, 1000);
  }

  async onSubmit(): Promise<void> {
    if (this.isSubmitting() || this.lockoutSeconds() > 0) return;

    if (this.loginForm.invalid) {
      this.loginForm.markAllAsTouched();
      this.errorMessage.set('Please enter a valid email address and password.');
      return;
    }

    const { email, password } = this.loginForm.getRawValue();
    this.errorMessage.set('');
    this.isSubmitting.set(true);

    try {
      const result = await this.firebaseService.loginWithEmail(email ?? '', password ?? '');
      if (result.ok) {
        this.loginForm.controls.password.reset('');
        await this.router.navigateByUrl('/dashboard', { replaceUrl: true });
      } else {
        this.errorMessage.set(
          result.error ?? 'Invalid email address or password. Please try again.',
        );
        if (result.lockoutSeconds && result.lockoutSeconds > 0) {
          this.startLockoutCountdown(result.lockoutSeconds);
        }
      }
    } finally {
      this.isSubmitting.set(false);
    }
  }
}
