import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { FirebaseService } from './services/firebase.service';

type BillingCycle = 'monthly' | 'quarterly' | 'yearly';

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, ReactiveFormsModule],
})
export class AppComponent {
  readonly clientSignedIn = signal(false);
  readonly signingIn = signal(false);
  readonly authError = signal('');
  private clientService: FirebaseService | null = null;
  private readonly fb = inject(FormBuilder);
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly destroyRef = inject(DestroyRef);
  private revealObserver?: IntersectionObserver;
  private readonly legacyHashHandler = (): void => {
    const match = window.location.hash.match(/^#\/(home|about|services|contact)$/);
    if (!match) return;
    requestAnimationFrame(() => document.getElementById(match[1])?.scrollIntoView({ behavior: 'auto' }));
  };

  readonly mobileMenuOpen = signal(false);
  readonly basicCycle = signal<BillingCycle>('yearly');
  readonly advancedCycle = signal<'monthly' | 'yearly'>('yearly');
  readonly submitting = signal(false);
  readonly enquiryNotice = signal('');
  readonly contactForm = this.fb.group({
    name: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(100)]],
    email: ['', [Validators.required, Validators.email, Validators.maxLength(254)]],
    phone: ['', [Validators.maxLength(30)]],
    service: ['GST compliance', Validators.required],
    message: ['', [Validators.required, Validators.minLength(10), Validators.maxLength(1500)]],
  });

  readonly serviceGroups = [
    {
      number: '01', icon: '◌', title: 'GST services',
      intro: 'Clear, consistent GST support for every stage of your business.',
      items: ['GST Registration', 'Monthly GSTR-1 & GSTR-3B', 'GSTR-2B Reconciliation', 'Annual GST Returns', 'GST Amendments', 'GST Compliance Assistance'],
    },
    {
      number: '02', icon: '₹', title: 'Income tax',
      intro: 'Thoughtful filing and tax support for individuals and businesses.',
      items: ['Individual ITR Filing', 'Business ITR Filing', 'Tax Planning Assistance', 'Advance Tax', 'Income Tax Compliance'],
    },
    {
      number: '03', icon: '▤', title: 'Accounting',
      intro: 'Reliable records and reporting that make your numbers easier to use.',
      items: ['Bookkeeping', 'Ledger Management', 'Bank Reconciliation', 'Trial Balance', 'Profit & Loss Statements', 'Balance Sheet Preparation'],
    },
    {
      number: '04', icon: '＋', title: 'Other compliances',
      intro: 'Practical help with the recurring statutory work around your business.',
      items: ['TDS/TCS Returns', 'Quarterly TDS Filing', 'Form 16/16A Assistance', 'Business Registration', 'Other Applicable Statutory Compliance'],
    },
  ];

  readonly basicBenefits = [
    'GST registration assistance', 'Monthly GST compliance', 'Income tax return filing',
    'Bookkeeping up to 50 bills annually', 'Basic accounting support', 'Routine compliance assistance',
  ];
  readonly advancedBenefits = [
    'Bookkeeping up to 150 bills', 'E-Way Bill generation', 'E-Invoicing assistance',
    'GST and other tax compliances', 'Income tax compliance', 'Additional statutory compliance support',
    'One business planning consultation', 'Dedicated compliance assistance',
  ];
  readonly customBenefits = [
    'Bookkeeping volume', 'GST compliance', 'Income tax services', 'E-Way Bills & E-Invoicing',
    'Additional tax & statutory compliance', 'Consultation & scope of accounting services', 'Pricing & engagement duration',
  ];

  constructor() {
    afterNextRender(() => {
      this.observeSections();
      window.addEventListener('hashchange', this.legacyHashHandler);
      this.legacyHashHandler();
    });
    this.destroyRef.onDestroy(() => {
      this.revealObserver?.disconnect();
      window.removeEventListener('hashchange', this.legacyHashHandler);
    });
  }

  private observeSections(): void {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) return;
    this.revealObserver = new IntersectionObserver((entries, observer) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      }
    }, { threshold: 0.12, rootMargin: '0px 0px -32px 0px' });
    const page = this.host.nativeElement as HTMLElement;
    page.querySelectorAll('.reveal-on-scroll').forEach((element: Element) => {
      element.classList.add('reveal-ready');
      this.revealObserver?.observe(element);
    });
  }

  get basicPrice(): number {
    return { monthly: 2499, quarterly: 5999, yearly: 19999 }[this.basicCycle()];
  }
  get basicSavings(): number {
    return { monthly: 0, quarterly: 1498, yearly: 9989 }[this.basicCycle()];
  }
  get basicMonthlyEquivalent(): number {
    return Math.round(19999 / 12);
  }
  get advancedPrice(): number {
    return this.advancedCycle() === 'yearly' ? 28999 : 3499;
  }
  get advancedSavings(): number {
    return this.advancedCycle() === 'yearly' ? 12989 : 0;
  }
  get advancedMonthlyEquivalent(): number {
    return Math.round(28999 / 12);
  }

  setBasicCycle(cycle: BillingCycle): void { this.basicCycle.set(cycle); }
  setAdvancedCycle(cycle: 'monthly' | 'yearly'): void { this.advancedCycle.set(cycle); }

  whatsappLink(enquiry: string): string {
    const text = `Hello Rishi, I would like to enquire about ${enquiry}. Please share the next steps.`;
    return `https://wa.me/918882860226?text=${encodeURIComponent(text)}`;
  }

  goToContact(service?: string): void {
    if (service) {
      const query = service.toLowerCase();
      const selection = query.includes('gst') ? 'GST compliance'
        : query.includes('income') ? 'Income tax'
        : query.includes('account') ? 'Accounting & bookkeeping'
        : query.includes('compliance') ? 'TDS/TCS returns'
        : service;
      this.contactForm.patchValue({ service: selection });
    }
    this.mobileMenuOpen.set(false);
    document.getElementById('contact')?.scrollIntoView({ behavior: 'smooth' });
  }

  closeMobileMenu(): void { this.mobileMenuOpen.set(false); }

  async toggleGoogleSignIn(): Promise<void> {
    this.authError.set('');
    this.signingIn.set(true);
    try {
      if (!this.clientService) {
        const { FirebaseService } = await import('./services/firebase.service');
        this.clientService = new FirebaseService();
      }
      if (this.clientService.currentUser()) {
        await this.clientService.logout();
        this.clientSignedIn.set(false);
      } else {
        await this.clientService.loginWithGoogle();
        this.clientSignedIn.set(!!this.clientService.currentUser());
      }
      this.authError.set(this.clientService.authError() ?? '');
    } catch {
      this.authError.set('Client sign-in is not available right now. Please try again.');
    } finally {
      this.signingIn.set(false);
    }
  }

  submitEnquiry(): void {
    if (this.contactForm.invalid) {
      this.contactForm.markAllAsTouched();
      this.enquiryNotice.set('Please check the highlighted fields and try again.');
      return;
    }
    const { name, email, phone, service, message } = this.contactForm.getRawValue();
    const subject = encodeURIComponent(`Website enquiry: ${service}`);
    const body = encodeURIComponent(`Name: ${name}\nEmail: ${email}\nPhone: ${phone || 'Not provided'}\nService: ${service}\n\n${message}`);
    this.submitting.set(true);
    window.location.href = `mailto:rishijha@tuta.io?subject=${subject}&body=${body}`;
    this.enquiryNotice.set('Your email app should open with this enquiry ready to send. If it does not, email rishijha@tuta.io directly.');
    this.submitting.set(false);
  }
}
