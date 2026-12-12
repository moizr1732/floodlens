# FloodLens

**FloodLens** is an AI-assisted disaster intelligence and emergency coordination web platform built for urban flood monitoring, field evidence intake, duplicate triage, and human-in-the-loop verification.

> **Disclaimer & Deployment Status:** FloodLens is a decision-support and hackathon coordination prototype. It does **not** trigger automated emergency dispatch or external alerting, and its bundled dataset uses synthetic demonstration scenarios. FloodLens is configured and verified for single-domain deployment on **Vercel**, pending live deployment testing and Firebase Authorized Domain registration.

---

## Problem Statement

During urban flood events, emergency operations teams and community responders face fragmented situational awareness:
- Field observations arrive as unstructured text and photos with inconsistent severity assessments.
- Multiple reporters frequently submit duplicate reports for the same flooded road, underpass, or drainage failure, cluttering triage queues.
- Reviewers need rapid hazard triage (water depth cues, infrastructure risks, verification steps) without giving AI autonomous authority to verify incidents or alter official records.
- Public visibility into flood conditions must coexist with strict protections for internal reviewer notes, audit trails, and user identifiers.

---

## Solution & Objectives

FloodLens provides a unified, human-in-the-loop flood intelligence workspace with four core objectives:
1. **Structured Field Intake:** Validate text metadata, coordinates, and photo evidence (magic-byte MIME verification and size ceilings) before persistence.
2. **Assistive Multimodal AI Triage:** Use server-side Google Gemini models to extract hazard cues, estimate water depth, flag uncertainties, refine duplicate comparisons, and answer read-only situational questions—while keeping human reviewers authoritative.
3. **Role-Separated Coordination:** Allow public dashboard viewing, require authenticated accounts for report submission and Copilot queries, and enforce server-verified reviewer/admin permissions for verification, duplicate resolution, and on-demand AI re-analysis.
4. **Production-Safe Persistence & Security:** Store records in Google Cloud Firestore with hardened HTTP security headers, route-level rate limiting, sanitized error handling, and public payload redaction.

---

## Key Features

- **Overview Command Center (`OverviewPage`):** Operational summary metrics, severity breakdown, verification status distribution, and quick access to active flood reports.
- **Interactive Basin Map (`LiveIncidentsPage`):** Coordinate-plotted incident markers across sectors with severity indicators and quick inspection.
- **Incident Queue & Details (`IncidentQueuePage`, `IncidentDetailsPage`):** Filterable incident queue by severity and review status, evidence photo viewer, AI hazard analysis card, duplicate assessment panel, and reviewer audit history (visible to verified reviewers/admins).
- **Authenticated Incident Submission (`SubmitReportPage`):** Client- and server-validated flood report form with JPEG/PNG/WebP evidence upload, automatic duplicate screening, and optional server-side Gemini multimodal analysis on intake.
- **Human Review Center (`ReviewCenterPage` & `DuplicateAssessmentPanel`):** Reviewer/admin controls to update status (`unverified`, `in_review`, `verified`, `dismissed`), record internal reviewer notes, trigger on-demand Gemini re-analysis, and resolve duplicate candidates (`confirmed_duplicate` or `not_duplicate`).
- **Read-Only Situational Copilot (`CopilotDrawer`):** Conversational assistant grounded exclusively in current incident records, returning structured answers with referenced incident IDs without mutating data.
- **Analytics & Trends (`AnalyticsPage`):** Visual breakdowns of incidents by category, severity, sector, and verification progress.
- **Resilient Error Handling (`ErrorBoundary`):** Outermost React error boundary displaying safe fallback UI with non-sensitive reference IDs and zero backend side effects.

---

## How FloodLens Works (End-to-End Workflow)

1. **Public Monitoring:** Anyone can open the dashboard (`GET /api/incidents`, `GET /api/incidents/:id`, `GET /api/health`) to inspect active flood incidents, map locations, categories, severities, and public AI summaries. Internal reviewer notes, audit logs, and user UIDs are automatically stripped for public and citizen callers.
2. **User Sign-In:** Users authenticate via Firebase Authentication (Email/Password or Google sign-in popup) through `AuthModal`. The frontend fetches the server-verified identity and role from `GET /api/auth/me` using `Authorization: Bearer <Firebase ID token>`.
3. **Report Intake & Duplicate Screening:** Signed-in citizens (`citizen`, `reviewer`, or `admin`) submit flood reports via `POST /api/incidents`. The Express backend validates all fields and image magic bytes, runs deterministic spatial/temporal/text duplicate detection (`duplicateDetectionService.ts`), optionally runs Gemini pairwise comparison and multimodal hazard triage, and writes the record to Cloud Firestore.
4. **Human Verification & Duplicate Triage:** Verified reviewers and admins inspect full incident details (including `reviewerNotes` and `auditLog`), confirm or dismiss duplicate links (`POST /api/incidents/:id/duplicate-review`), update review status (`PATCH /api/incidents/:id/review`), or re-run Gemini analysis (`POST /api/incidents/:id/analyze`).
5. **Read-Only Situational Q&A:** Signed-in users open the Copilot drawer (`POST /api/copilot/chat`) to ask operational questions across the current dataset; Copilot reads minimized non-PII incident summaries and never writes to Firestore.

---

## Technology Stack

### Google Technologies
- **Google Gemini API (`@google/genai`):** Server-side multimodal image/text hazard analysis, pairwise duplicate comparison, and read-only situational Copilot (`gemini-4-hydrogen`).
- **Firebase Authentication (`firebase` Web SDK + `firebase-admin/auth`):** Client Email/Password and Google popup authentication with server-side ID token verification and revocation checks (`floodlens-ea119`).
- **Google Cloud Firestore (`firebase-admin/firestore`):** Authoritative document database (`incidents` collection) accessed server-side via `FIREBASE_SERVICE_ACCOUNT_JSON` on Vercel and Application Default Credentials (ADC) in compatible local/Google environments.
- **Google AI Studio:** Development and testing environment used during application engineering.

### Hosting, Application & Tooling Stack
- **Deployment Target:** **Vercel** (single-domain full-stack: Vercel Edge CDN serving Vite `dist/` static assets + Vercel Serverless Function `api/index.ts` running Express 4).
- **Frontend:** React 19, TypeScript 7.0 (`^7.0.2`), Vite 8, Tailwind CSS v4, Lucide icons, Motion (`motion/react`).
- **Backend:** Node.js `22.x` (`"engines": { "node": "22.x" }`), Express 4, `dotenv`, `tsx` (for local development and test execution).
- **Testing & Type Safety:** Node built-in test runner (`node:test` + `tsx --test`), TypeScript compiler (`tsc --noEmit`).

---

## System Architecture

```text
+-------------------------------------------------------------------+
|  Browser (React 19 + TypeScript + Vite SPA)                       |
|  - ErrorBoundary -> AuthProvider -> App                           |
|  - Firebase Web SDK (Auth: Email/Password & Google Popup)         |
|  - incidentApi.ts (same-origin /api/* + Bearer ID token transport)|
+------------------+-------------------------------+----------------+
                   | Static assets & SPA routes    | /api/* (HTTPS / JSON)
                   v                               v
+----------------------------------+  +-------------------------------------+
|  Vercel Edge CDN (dist/)         |  |  Vercel Serverless Function         |
|  - Vite static bundle & CSS      |  |  api/index.ts -> Express 4          |
|  - dist/src/assets/images/*      |  |  - Security Headers & HSTS          |
|  - SPA rewrite -> /index.html    |  |  - Per-Route Rate Limiting          |
|  - Edge security headers         |  |  - Firebase ID Token & RBAC Auth    |
|    (vercel.json)                 |  |  - Magic-Byte Image Validation      |
+----------------------------------+  |  - Deterministic Duplicate Engine   |
                                      |  - Sanitized Error Handler (503/500)|
                                      +-----------------+-------------------+
                                                        |
                                      +-----------------+-------------------+
                                      |                                     |
                                      v                                     v
                     +----------------------------------+  +-------------------------------+
                     |  Google Cloud Firestore          |  |  Google Gemini API            |
                     |  (firebase-admin, floodlens-ea119|  |  (@google/genai, server-only) |
                     |   Service Account JSON on Vercel;|  |  - Hazard triage              |
                     |   ADC locally)                   |  |  - Pairwise duplicate check   |
                     |  Collection: incidents           |  |  - Read-only Copilot          |
                     +----------------------------------+  +-------------------------------+
```

### Key API Endpoints

| Method & Route | Access Level | Rate Limit | Purpose |
| :--- | :--- | :--- | :--- |
| `GET /api/health` | Public | 120 / 1m | Safe integration readiness check (Firestore & Gemini) |
| `GET /api/incidents` | Public (redacted) / Reviewer (full) | 120 / 1m | List flood incidents ordered newest-first |
| `GET /api/incidents/:id` | Public (redacted) / Reviewer (full) | 120 / 1m | Retrieve single incident details |
| `GET /api/auth/me` | Authenticated (`citizen`+) | 120 / 1m | Return server-verified identity and role |
| `POST /api/incidents` | Authenticated (`citizen`+) | 10 / 5m | Submit validated flood report + duplicate/AI intake |
| `POST /api/copilot/chat` | Authenticated (`citizen`+) | 15 / 5m | Read-only situational Q&A over current incidents |
| `PATCH /api/incidents/:id/review` | `reviewer` or `admin` | 30 / 5m | Update review status and internal reviewer notes |
| `POST /api/incidents/:id/duplicate-review` | `reviewer` or `admin` | 20 / 5m | Confirm or reject duplicate candidate links |
| `POST /api/incidents/:id/analyze` | `reviewer` or `admin` | 6 / 5m | Trigger on-demand Gemini multimodal re-analysis |
| `POST /api/reset-demo` | `reviewer`/`admin` (local dev only; **403 in prod & all Vercel envs**) | 3 / 10m | Restore synthetic demo dataset in local development only |

### Repository Structure

```text
.
├── api/
│   └── index.ts                       # Vercel Serverless Function entry point exporting Express API app
├── server.ts                          # Express app factory, API routes, error handler, local Vite/dist server
├── server/
│   ├── authMiddleware.ts              # Firebase ID token verification & role resolution
│   ├── demoData.ts                    # 7 synthetic demo flood incidents
│   ├── duplicateDetectionService.ts   # Haversine spatial + temporal + text duplicate detection
│   ├── firebaseAdmin.ts               # Firebase Admin SDK (FIREBASE_SERVICE_ACCOUNT_JSON + ADC fallback)
│   ├── geminiService.ts               # Server-side @google/genai analysis, pairwise & Copilot calls
│   ├── imageValidation.ts             # Magic-byte MIME checks & Firestore size guards
│   ├── incidentRepository.ts          # Firestore persistence & production fail-closed guard
│   ├── rateLimiter.ts                 # In-memory rate limiter, proxy trust & input validators
│   ├── securityHeaders.ts             # Baseline HTTP security headers & conditional HSTS
│   └── *.test.ts                      # Automated backend & Vercel compatibility tests
├── src/
│   ├── main.tsx                       # Entry point (ErrorBoundary -> AuthProvider -> App)
│   ├── App.tsx                        # Workspace state & page routing
│   ├── contexts/AuthContext.tsx       # Firebase Auth state & server-verified role sync
│   ├── services/
│   │   ├── firebaseClient.ts          # Public VITE_FIREBASE_* client config & Auth initialization
│   │   └── incidentApi.ts             # API client with Bearer token transport & 401 refresh recovery
│   ├── components/                    # Layout, AuthModal, CopilotDrawer, DuplicateAssessmentPanel, ErrorBoundary, etc.
│   ├── pages/                         # Overview, LiveIncidents, IncidentQueue, SubmitReport, IncidentDetails, ReviewCenter, Analytics
│   └── types/incident.ts              # Shared TypeScript interfaces
├── vercel.json                        # Vercel static output, /api rewrite, SPA fallback & edge headers
├── .env.example                       # Placeholder environment variable template
├── package.json                       # Scripts & dependencies
└── vite.config.ts                     # Vite 8 build config (copies static demo assets into dist/)
```

---

## Firebase & Firestore Integration

- **Server-Side Admin SDK (`server/firebaseAdmin.ts`):** Uses `firebase-admin/app`, `firebase-admin/firestore`, and `firebase-admin/auth`, initialized once per process/serverless function instance and validated against `floodlens-ea119`. Supports `FIREBASE_SERVICE_ACCOUNT_JSON` (for Vercel) and preserves Application Default Credentials (ADC) for compatible local/Google Cloud environments. Fails closed on Vercel if `FIREBASE_SERVICE_ACCOUNT_JSON` is missing or malformed.
- **Collection Schema (`incidents`):** Stores structured incident documents including location metadata, severity, review status, optional inline optimized JPEG/PNG/WebP evidence (`<= 450 KB` decoded image cap; `<= 920 KB` serialized document limit below Firestore's 1 MiB ceiling), AI analysis, duplicate assessments, and audit logs.
- **Production & Vercel vs. Local Persistence (`server/incidentRepository.ts`):**
  - **Production (`NODE_ENV=production`) & Every Vercel Environment (`VERCEL` / `VERCEL_ENV`, including Preview):** Cloud Firestore is strictly authoritative. Ephemeral `/tmp` fallback and automatic empty-collection seeding are disabled; Firestore outages or missing/invalid credentials return a sanitized HTTP `503` (`FIRESTORE_UNAVAILABLE`).
  - **Local Development (outside Vercel):** Falls back to `/tmp/floodlens-incidents.json` if Firestore credentials are unavailable locally.

---

## Gemini AI Integration

All Gemini interactions execute exclusively on the Express backend (`server/geminiService.ts`) using the official `@google/genai` SDK and model `gemini-4-hydrogen` with structured JSON schemas and request timeouts:
- **Multimodal Hazard Triage (`analyzeIncidentWithGemini`, 20s timeout):** Inspects incident metadata and validated field photos to return a concise summary, observed hazards, estimated water depth, suggested severity, confidence level, uncertainty factors, and recommended human verification steps.
- **Pairwise Duplicate Refinement (`refineDuplicateAssessmentWithGemini`, 15s timeout):** Evaluates top deterministic duplicate candidates using structured metadata (and images when available) to classify `likely_same_incident`, `related_nearby_event`, or `distinct_incidents` without automatically confirming duplicates.
- **Read-Only Situational Copilot (`askCopilotWithGemini`, 25s timeout):** Answers natural-language operational questions grounded in minimized, non-PII incident context with explicit incident ID references and sanitized conversation history.
- **Resilient Error Handling:** Timeouts, quota limits, and upstream failures are mapped via `classifySafeGeminiError` into safe user-facing messages without exposing API keys or stack traces.

---

## Authentication & Role-Based Access

FloodLens uses Firebase Authentication with strict server-side authorization:
- **Supported Sign-In Methods:** Email/Password sign-in, Email/Password registration, and Google popup sign-in.
- **Roles:**
  - `citizen` (default for authenticated users): View public dashboard, submit flood reports, query read-only Copilot.
  - `reviewer`: All citizen capabilities plus viewing full incident audit logs/reviewer notes, updating incident review status, resolving duplicate candidates, and triggering Gemini re-analysis.
  - `admin`: Distinct administrative role with full reviewer permissions (and dev-only demo reset permission).
- **Server-Side Role Resolution (`server/authMiddleware.ts`):**
  - Verifies Firebase ID tokens with `checkRevoked: true` and strict `aud`/`iss` validation against `FIREBASE_PROJECT_ID`.
  - Grants `admin` or `reviewer` only from verified Firebase custom claims (`role: 'admin' | 'reviewer'`, `admin: true`, `reviewer: true`) or server-side `REVIEWER_ALLOWLIST_EMAILS` (strictly requiring `email_verified === true`).
  - Anonymous sessions are restricted to `citizen`. Client headers or request-body role fields are ignored, and no public role-assignment endpoint exists.
- **Frontend Sync (`src/contexts/AuthContext.tsx` & `src/services/incidentApi.ts`):** Uses `onIdTokenChanged`, fetches server-verified roles from `GET /api/auth/me`, attaches `Authorization: Bearer <token>` on protected calls (and on incident GET calls when signed in as a reviewer/admin), performs at most one token refresh on `401`, and never stores tokens or roles in `localStorage`.

---

## Data Privacy & Security Measures

- **Public Data Redaction:** Unauthenticated and `citizen` calls to `GET /api/incidents` and `GET /api/incidents/:id` strip `reviewerNotes`, internal `auditLog`, Firebase UIDs (`submittedByUid`, `reviewedByUid`), and duplicate-review internal notes/names/UIDs.
- **HTTP Security Headers (`server/securityHeaders.ts` & `vercel.json`):** Disables `X-Powered-By` and sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, and HTTPS-only `Strict-Transport-Security` behind trusted reverse proxies in production and Vercel environments. `vercel.json` mirrors the baseline headers on CDN-served static frontend responses.
- **Per-Route Rate Limiting & Input Validation (`server/rateLimiter.ts`):** Enforces independent fixed-window limits per route bucket, hashes client identifiers, bounds Express `trust proxy` to 1 hop on Vercel (`VERCEL`/`VERCEL_ENV`) or compatible managed proxies, and rejects malformed IDs, non-object JSON bodies, and excessive query parameters before quota consumption.
- **Image Upload Safety (`server/imageValidation.ts`):** Validates raw magic bytes for JPEG, PNG, and WebP, enforces the 450 KB decoded ceiling, and guards against oversized Firestore documents.
- **Production & Vercel Demo Guard:** `POST /api/reset-demo` returns HTTP `403` in `NODE_ENV=production` and in **every Vercel environment (Production and Preview)**, even for admins.
- **Secret Isolation:** Gemini keys (`GEMINI_KEY_API`) and Firebase service-account JSON (`FIREBASE_SERVICE_ACCOUNT_JSON`) stay strictly server-side; only public Firebase Web App configuration uses `VITE_*`.

---

## Local Installation & Setup

### Prerequisites
- **Node.js `22.18+`** (required for native TypeScript execution in `npm start`; verified on `v22.23.5`)
- **npm** (or **bun**)
- A Firebase project with **Cloud Firestore** and **Firebase Authentication** (Email/Password and Google providers) enabled
- A **Google Gemini API key**
- Local Google Cloud Application Default Credentials (`gcloud auth application-default login`) if connecting to Cloud Firestore locally

### Installation
```bash
git clone <your-repository-url>
cd <your-repository-directory>
npm install
cp .env.example .env
```

Populate `.env` with your local configuration values (never commit `.env`).

---

## Required Environment Variables

All variable names are documented in `.env.example`. Replace placeholders with your own values:

| Variable | Scope | Required | Description |
| :--- | :--- | :--- | :--- |
| `GEMINI_KEY_API` | Server secret | Yes | Primary server-side Google Gemini API key (`GEMINI_API_KEY` is also supported as fallback) |
| `FIREBASE_PROJECT_ID` | Server | Yes (prod) | Target Firebase project ID (`floodlens-ea119`) |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Server secret | Yes on Vercel | Single-line JSON string of the Firebase Admin service account for `floodlens-ea119` (ADC is preserved locally/on GCP when unset) |
| `REVIEWER_ALLOWLIST_EMAILS` | Server | Optional | Comma-separated verified emails granted the `reviewer` role (alternative to Firebase custom claims) |
| `VITE_FIREBASE_API_KEY` | Public build-time | Yes | Firebase Web App public API key (inlined by Vite during `npm run build`) |
| `VITE_FIREBASE_AUTH_DOMAIN` | Public build-time | Yes | Firebase Auth domain (e.g. `<project-id>.firebaseapp.com`) |
| `VITE_FIREBASE_PROJECT_ID` | Public build-time | Yes | Firebase project ID matching `FIREBASE_PROJECT_ID` (`floodlens-ea119`) |
| `VITE_FIREBASE_APP_ID` | Public build-time | Yes | Firebase Web App ID |
| `PORT` | Server | Optional | Listening port for local standalone Express server (defaults to `3000`) |

> **Important:** Never put `GEMINI_KEY_API` or `FIREBASE_SERVICE_ACCOUNT_JSON` in any `VITE_*` variable, and never commit `.env` files or service-account JSON keys.

---

## Development & Production Commands

```bash
# Start full-stack development server (Express + Vite middleware on port 3000)
npm run dev

# Type-check frontend and backend
npm run lint

# Build production Vite frontend bundle into dist/
npm run build

# Start local standalone production Express server serving dist/ + API (requires Node 22.18+)
npm start

# Run frontend authentication & ErrorBoundary tests (20 tests)
npx tsx --test src/components/AuthModal.test.tsx src/contexts/AuthContext.test.tsx src/components/ErrorBoundary.test.tsx

# Run complete backend & Vercel compatibility test suite (93 tests)
GEMINI_API_KEY="" GEMINI_KEY_API="" npx tsx --test server/*.test.ts
```

---

## Deployment Information (Vercel — Single-Domain Full-Stack)

FloodLens is configured via `vercel.json` and `api/index.ts` for single-domain deployment on **Vercel** (frontend + backend served from the same origin):
- **Static Frontend (`dist/`):** Vercel runs `npm run build` (`vite build`) and serves `dist/` (including `dist/assets/*` and copied `dist/src/assets/images/*`) directly from Vercel's CDN without `express.static()`.
- **Express API Serverless Function (`api/index.ts`):** All `/api/*` requests rewrite to `/api`, handled by the singleton Express app from `createApiApp()`. `vercel.json` configures `maxDuration: 60` (for Gemini calls) and bundles `src/assets/images/**` for demo photo analysis.
- **SPA Routing & Edge Headers:** Non-API routes fall back to `/index.html` for clean page refreshes, and `vercel.json` applies baseline security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`) to CDN-served responses.
- **Environment Variables on Vercel:**
  - Set `GEMINI_KEY_API`, `FIREBASE_PROJECT_ID=floodlens-ea119`, `FIREBASE_SERVICE_ACCOUNT_JSON` (service account for `floodlens-ea119`), `REVIEWER_ALLOWLIST_EMAILS`, and all four `VITE_FIREBASE_*` variables in **Vercel Project Settings → Environment Variables** (available to Production and Build environments so Vite inlines `VITE_FIREBASE_*` during `npm run build`).
- **Post-Deployment Step:** Add your deployed Vercel domain (`<your-app>.vercel.app` and any custom domain) to **Firebase Console → Authentication → Settings → Authorized domains** so Google popup sign-in works in production.

*(Local development via `npm run dev` and standalone Node.js production hosting via `npm start` remain fully preserved.)*

---

## Demo Data Explanation

FloodLens includes 7 clearly labeled synthetic demonstration incidents (`FL-DEMO-101` through `FL-DEMO-107`, defined in `server/demoData.ts`) representing urban flood scenarios across simulated basin sectors (`North Basin (DEMO)`, `Central Channel (DEMO)`, etc.):
- Every bundled demo record carries `isDemo: true` and uses synthetic local demo imagery stored under `src/assets/images/`.
- No real emergency reports, personal citizen data, or live municipal dispatch feeds are used.
- In local non-production environments outside Vercel, verified reviewers/admins can reset demo records via `POST /api/reset-demo`. In production (`NODE_ENV=production`) and in every Vercel environment (Production and Preview), `POST /api/reset-demo` is strictly blocked with HTTP `403`.

---

## Project Limitations & Future Improvements

### Current Limitations
- **In-Memory Rate Limiting:** Rate-limit counters (`server/rateLimiter.ts`) are stored in process memory per serverless/server instance rather than a distributed store (e.g., Redis/Upstash).
- **Inline Image Storage Ceiling:** Evidence images are stored as optimized inline data URLs inside Firestore documents (`<= 450 KB` decoded image limit / `<= 920 KB` serialized document limit) rather than Cloud Storage buckets.
- **Basin Map Grid:** The interactive map currently uses a coordinate-plotted basin grid (`LiveIncidentsPage`) rather than live Google Maps Platform tiles.
- **Content-Security-Policy (CSP):** Baseline security headers are active, while a strict CSP header is intentionally deferred until third-party auth/map script compatibility is finalized.
- **No Role Management UI:** Reviewer provisioning is performed server-side via `REVIEWER_ALLOWLIST_EMAILS` or Firebase Admin custom claims rather than an in-app admin panel.
- **No Automated Dispatch:** FloodLens does not integrate with live emergency dispatch systems or external SMS/push notifications.

### Future Improvements
- Migrate evidence photo storage to Google Cloud Storage with signed URLs and automated thumbnailing.
- Integrate Google Maps Platform with live hydrological gauge overlays and rainfall radar layers.
- Move rate-limiting state to a shared distributed store for multi-instance serverless scaling on Vercel.
- Add an authenticated admin panel for managing reviewer claims and viewing aggregated audit trails.
- Finalize and enable a strict Content-Security-Policy (CSP) header.

---

## Team Contributions

| Team Member | Role | Key Contributions |
| :--- | :--- | :--- |
| `[Team Member 1 Name]` | `[Role — e.g., Full-Stack & Architecture Lead]` | `[Update with confirmed responsibilities]` |
| `[Team Member 2 Name]` | `[Role — e.g., AI & Backend Engineer]` | `[Update with confirmed responsibilities]` |
| `[Team Member 3 Name]` | `[Role — e.g., Frontend & UX Engineer]` | `[Update with confirmed responsibilities]` |
| `[Team Member 4 Name]` | `[Role — e.g., Security, QA & Cloud Deployment]` | `[Update with confirmed responsibilities]` |

*(Replace placeholders above with confirmed team member names and contributions before final repository submission.)*
