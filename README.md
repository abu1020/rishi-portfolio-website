# Rishi Jha — Accounting, Tax & Compliance

Responsive professional-services website for GST, accounting, income tax, bookkeeping and business compliance enquiries.

## Run locally

**Requirements:** Node.js 24.15+ (24.x) or 26+ (recommended to satisfy the framework and Firebase SDK engine requirements).

```bash
npm ci
npm run dev
```

The development server is available at `http://localhost:3000`.

## Verify

```bash
npm run lint
npm run build
npm audit --audit-level=moderate
```

The contact enquiry form prepares a message in the visitor’s email client; WhatsApp enquiry links use the phone number already published on the site. Google client sign-in is loaded on demand and uses the existing Firebase project configuration.
