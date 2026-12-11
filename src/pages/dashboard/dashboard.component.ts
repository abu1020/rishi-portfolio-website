import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import {
  ConsultationStatus,
  FilingCategory,
  FilingStatus,
  FirebaseService,
} from '../../services/firebase.service';
import { CookieConsentService } from '../../services/cookie-consent.service';

type PortalTab = 'overview' | 'filings' | 'requests' | 'admin';

@Component({
  selector: 'app-dashboard',
  templateUrl: './dashboard.component.html',
  imports: [CommonModule, ReactiveFormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardComponent implements OnInit {
  readonly firebaseService = inject(FirebaseService);
  readonly cookieService = inject(CookieConsentService);
  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);

  readonly activeTab = signal<PortalTab>('overview');
  readonly loggingOut = signal(false);

  // Filings filter
  readonly filingSearch = signal('');
  readonly filingStatusFilter = signal<'All' | FilingStatus>('All');
  readonly filingCategoryFilter = signal<'All' | FilingCategory>('All');

  // Profile form state
  readonly profileSaving = signal(false);
  readonly profileFeedback = signal('');
  readonly profileForm = this.fb.group({
    displayName: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(100)]],
    companyName: ['', [Validators.maxLength(120)]],
    gstin: ['', [Validators.maxLength(20)]],
    phone: ['', [Validators.maxLength(30)]],
  });

  // Consultation request form
  readonly requestSubmitting = signal(false);
  readonly requestFeedback = signal('');
  readonly requestForm = this.fb.group({
    serviceType: ['GST compliance', Validators.required],
    phone: ['', [Validators.maxLength(30)]],
    message: ['', [Validators.required, Validators.minLength(5), Validators.maxLength(1000)]],
  });

  // Admin: Create Customer Account form
  readonly creatingCustomer = signal(false);
  readonly customerCreateError = signal('');
  readonly createdCredentials = signal<{ email: string; displayName: string; tempPassword: string } | null>(null);
  readonly createCustomerForm = this.fb.group({
    displayName: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(100)]],
    email: ['', [Validators.required, Validators.email, Validators.maxLength(254)]],
    initialPassword: ['', [Validators.required, Validators.minLength(12), Validators.maxLength(128)]],
    companyName: ['', [Validators.maxLength(120)]],
    gstin: ['', [Validators.maxLength(20)]],
    phone: ['', [Validators.maxLength(30)]],
    planName: ['Basic Business Compliance Plan', Validators.required],
  });

  // Admin: Create Filing form
  readonly creatingFiling = signal(false);
  readonly filingFeedback = signal('');
  readonly createFilingForm = this.fb.group({
    userId: ['', Validators.required],
    title: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(140)]],
    category: ['GST' as FilingCategory, Validators.required],
    period: ['', [Validators.required, Validators.maxLength(60)]],
    dueDate: ['', [Validators.required, Validators.maxLength(40)]],
    status: ['Pending' as FilingStatus, Validators.required],
    referenceNumber: ['', [Validators.maxLength(80)]],
    notes: ['', [Validators.maxLength(600)]],
  });

  readonly filteredFilings = computed(() => {
    const queryText = this.filingSearch().trim().toLowerCase();
    const statusFilter = this.filingStatusFilter();
    const catFilter = this.filingCategoryFilter();

    return this.firebaseService.filings().filter((f) => {
      if (statusFilter !== 'All' && f.status !== statusFilter) return false;
      if (catFilter !== 'All' && f.category !== catFilter) return false;
      if (queryText) {
        const hay = `${f.title} ${f.period} ${f.category} ${f.referenceNumber ?? ''}`.toLowerCase();
        if (!hay.includes(queryText)) return false;
      }
      return true;
    });
  });

  readonly filedCount = computed(
    () => this.firebaseService.filings().filter((f) => f.status === 'Filed').length,
  );
  readonly pendingCount = computed(
    () =>
      this.firebaseService
        .filings()
        .filter((f) => f.status === 'Pending' || f.status === 'Action Required' || f.status === 'In Review')
        .length,
  );
  readonly openRequestsCount = computed(
    () => this.firebaseService.consultations().filter((c) => c.status !== 'Resolved').length,
  );

  async ngOnInit(): Promise<void> {
    await this.firebaseService.loadCustomerDashboardData();
    const profile = this.firebaseService.userProfile();
    if (profile) {
      this.profileForm.patchValue({
        displayName: profile.displayName ?? '',
        companyName: profile.companyName ?? '',
        gstin: profile.gstin ?? '',
        phone: profile.phone ?? '',
      });
      this.requestForm.patchValue({
        phone: profile.phone ?? '',
      });
    }
    if (this.firebaseService.isAdmin() && this.firebaseService.allCustomers().length > 0) {
      this.createFilingForm.patchValue({
        userId: this.firebaseService.allCustomers()[0].uid,
      });
    }
  }

  setTab(tab: PortalTab): void {
    this.activeTab.set(tab);
  }

  async logout(): Promise<void> {
    if (this.loggingOut()) return;
    this.loggingOut.set(true);
    try {
      await this.firebaseService.logout('/');
    } finally {
      this.loggingOut.set(false);
    }
  }

  async saveProfile(): Promise<void> {
    if (this.profileForm.invalid) {
      this.profileForm.markAllAsTouched();
      return;
    }
    this.profileSaving.set(true);
    this.profileFeedback.set('');
    try {
      const val = this.profileForm.getRawValue();
      await this.firebaseService.updateOwnProfile({
        displayName: val.displayName ?? '',
        companyName: val.companyName ?? '',
        gstin: val.gstin ?? '',
        phone: val.phone ?? '',
      });
      this.profileFeedback.set('Profile details updated.');
    } catch {
      this.profileFeedback.set('Unable to update profile right now.');
    } finally {
      this.profileSaving.set(false);
    }
  }

  async submitRequest(): Promise<void> {
    if (this.requestForm.invalid) {
      this.requestForm.markAllAsTouched();
      return;
    }
    this.requestSubmitting.set(true);
    this.requestFeedback.set('');
    try {
      const val = this.requestForm.getRawValue();
      await this.firebaseService.createConsultation({
        serviceType: val.serviceType ?? 'GST compliance',
        phone: val.phone ?? '',
        message: val.message ?? '',
      });
      this.requestForm.patchValue({ message: '' });
      this.requestForm.markAsPristine();
      this.requestForm.markAsUntouched();
      this.requestFeedback.set('Request submitted to Rishi Jha’s compliance desk.');
    } catch {
      this.requestFeedback.set('Could not submit request. Please try again.');
    } finally {
      this.requestSubmitting.set(false);
    }
  }

  async createCustomerAccount(): Promise<void> {
    if (this.createCustomerForm.invalid) {
      this.createCustomerForm.markAllAsTouched();
      return;
    }
    this.creatingCustomer.set(true);
    this.customerCreateError.set('');
    this.createdCredentials.set(null);

    try {
      const val = this.createCustomerForm.getRawValue();
      const created = await this.firebaseService.adminCreateCustomerAccount({
        displayName: val.displayName ?? '',
        email: val.email ?? '',
        initialPassword: val.initialPassword ?? '',
        companyName: val.companyName ?? '',
        gstin: val.gstin ?? '',
        phone: val.phone ?? '',
        planName: val.planName ?? 'Basic Business Compliance Plan',
      });
      this.createdCredentials.set({
        email: created.email,
        displayName: created.displayName,
        tempPassword: val.initialPassword ?? '',
      });
      this.createCustomerForm.reset({
        planName: 'Basic Business Compliance Plan',
      });
    } catch (error: unknown) {
      const code = (error as { code?: string })?.code ?? '';
      if (code === 'auth/email-already-in-use') {
        this.customerCreateError.set('An account with this email address already exists.');
      } else if (code === 'auth/weak-password') {
        this.customerCreateError.set('Initial password must be at least 12 characters.');
      } else if (code === 'auth/operation-not-allowed') {
        this.customerCreateError.set(
          'Email/Password provider is not enabled yet in Firebase Authentication Console.',
        );
      } else {
        this.customerCreateError.set('Failed to provision customer account. Verify permissions and try again.');
      }
    } finally {
      this.creatingCustomer.set(false);
    }
  }

  dismissCreatedCredentials(): void {
    this.createdCredentials.set(null);
  }

  async createFiling(): Promise<void> {
    if (this.createFilingForm.invalid) {
      this.createFilingForm.markAllAsTouched();
      return;
    }
    this.creatingFiling.set(true);
    this.filingFeedback.set('');
    try {
      const val = this.createFilingForm.getRawValue();
      await this.firebaseService.adminCreateFiling({
        userId: val.userId ?? '',
        title: val.title ?? '',
        category: (val.category ?? 'GST') as FilingCategory,
        period: val.period ?? '',
        dueDate: val.dueDate ?? '',
        status: (val.status ?? 'Pending') as FilingStatus,
        referenceNumber: val.referenceNumber ?? '',
        notes: val.notes ?? '',
      });
      this.createFilingForm.patchValue({
        title: '',
        referenceNumber: '',
        notes: '',
      });
      this.filingFeedback.set('Compliance filing assigned to customer.');
    } catch {
      this.filingFeedback.set('Unable to assign filing right now.');
    } finally {
      this.creatingFiling.set(false);
    }
  }

  async updateFilingStatus(filingId: string, status: string): Promise<void> {
    await this.firebaseService.adminUpdateFilingStatus(filingId, status as FilingStatus);
  }

  async updateConsultationStatus(consultationId: string, status: string): Promise<void> {
    await this.firebaseService.adminUpdateConsultationStatus(
      consultationId,
      status as ConsultationStatus,
    );
  }

  customerNameFor(uid: string): string {
    return (
      this.firebaseService.allCustomers().find((c) => c.uid === uid)?.displayName ?? uid
    );
  }
}
