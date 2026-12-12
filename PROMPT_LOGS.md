# FloodLens — Development Prompt Log

This document records the engineering prompts used across the development, hardening, testing, and deployment preparation of **FloodLens**.

> **Transparency Note:** Prompts from accessible project conversation history are recorded accurately (summarized or quoted without secrets, tokens, or private user information). Earlier foundational build milestones whose verbatim prompt text is no longer present in the accessible conversation history are explicitly labeled **`Representative Prompt — reconstructed`** and grounded strictly in verifiable source code and tests present in this repository.

---

## 1. Core Application, UI & Incident Intelligence

### 1.1 FloodLens Command Dashboard & Incident Workflow
- **Status:** `Representative Prompt — reconstructed`
- **Category:** Application Architecture & Frontend UI
- **Prompt:**
  > Build the FloodLens urban flood intelligence dashboard with React, TypeScript, Vite, and Express. Include an Overview Command Center, interactive Live Incidents Map, filterable Incident Queue, Incident Details view, validated Submit Report form with photo evidence upload, Review Center, and Analytics & Trends page, backed by clearly labeled synthetic demo flood scenarios.
- **Purpose:** Establish the end-to-end flood monitoring interface, intake validation, and human review workflow.
- **Relevant Feature / Components:** `src/App.tsx`, `src/components/Layout.tsx`, `src/pages/OverviewPage.tsx`, `src/pages/LiveIncidentsPage.tsx`, `src/pages/IncidentQueuePage.tsx`, `src/pages/SubmitReportPage.tsx`, `src/pages/IncidentDetailsPage.tsx`, `src/pages/ReviewCenterPage.tsx`, `src/pages/AnalyticsPage.tsx`, `server/demoData.ts`.
- **Verified Outcome:** Implemented 7 workspace views, shared TypeScript domain types (`src/types/incident.ts`), and 7 synthetic demo flood records (`FL-DEMO-101` through `FL-DEMO-107`) with local demo photo assets.

---

## 2. Cloud Firestore Persistence & Image Validation

### 2.1 Firestore Persistence & Document Size Guards
- **Status:** `Representative Prompt — reconstructed`
- **Category:** Database Persistence & Input Validation
- **Prompt:**
  > Persist FloodLens incidents in Cloud Firestore via the Firebase Admin SDK using Application Default Credentials without committing service-account key files. Validate uploaded photo evidence using magic bytes (JPEG, PNG, WebP) and enforce safe image and serialized Firestore document size ceilings.
- **Purpose:** Ensure reliable server-side Firestore persistence while preventing malformed uploads or oversized documents from breaking writes.
- **Relevant Feature / Components:** `server/firebaseAdmin.ts`, `server/incidentRepository.ts`, `server/imageValidation.ts`, `server/incidentIntegration.test.ts`.
- **Verified Outcome:** Implemented `incidents` Firestore collection persistence, magic-byte MIME validation (`450 KB` decoded image ceiling; `920 KB` serialized Firestore document guard), and automated integration tests verifying oversized payload rejection without evidence loss.

---

## 3. Gemini AI Integration (Multimodal Triage, Duplicate Detection & Copilot)

### 3.1 Server-Side Gemini Multimodal Hazard Analysis
- **Status:** `Representative Prompt — reconstructed`
- **Category:** Gemini AI Integration
- **Prompt:**
  > Integrate the official `@google/genai` SDK on the Express backend to analyze flood incident descriptions and uploaded photos. Return structured hazard cues, estimated water depth, suggested severity, confidence level, uncertainty factors, and recommended human verification steps with strict timeouts and safe error handling.
- **Purpose:** Provide assistive AI triage while keeping API keys server-side and ensuring Gemini failures degrade gracefully.
- **Relevant Feature / Components:** `server/geminiService.ts`, `server/geminiErrorHandling.test.ts`, `src/pages/IncidentDetailsPage.tsx`.
- **Verified Outcome:** Implemented `analyzeIncidentWithGemini` (`gemini-4-hydrogen`, 20s timeout, structured JSON schema) and `classifySafeGeminiError`, verified by automated Gemini error-handling unit tests.

### 3.2 Deterministic Duplicate Detection & Gemini Pairwise Comparison
- **Status:** `Representative Prompt — reconstructed`
- **Category:** Incident Intelligence & Deduplication
- **Prompt:**
  > Build a deterministic duplicate-detection service using Haversine geographic distance, time proximity, hazard category, and text overlap, optionally refined by server-side Gemini pairwise comparison. Automated screening must only flag `possible_duplicate` or `none`, leaving final confirmation to human reviewers.
- **Purpose:** Reduce duplicate clutter in triage queues without letting AI autonomously merge or confirm duplicates.
- **Relevant Feature / Components:** `server/duplicateDetectionService.ts`, `server/geminiService.ts` (`refineDuplicateAssessmentWithGemini`), `src/components/DuplicateAssessmentPanel.tsx`, `server/duplicateDetectionService.test.ts`, `server/geminiPairwiseComparison.test.ts`.
- **Verified Outcome:** Implemented deterministic candidate scoring (up to 5 candidates), optional Gemini pairwise comparison (15s timeout), human duplicate review endpoint (`POST /api/incidents/:id/duplicate-review`), and automated unit/integration test suites.

### 3.3 Read-Only Situational Copilot
- **Status:** `Representative Prompt — reconstructed`
- **Category:** Gemini AI Integration (Copilot)
- **Prompt:**
  > Add a read-only FloodLens Copilot drawer powered by server-side Gemini that answers operational questions grounded in current incident data, cites incident IDs, sanitizes chat history, and never modifies Firestore records.
- **Purpose:** Give responders fast situational summaries across active flood reports without introducing write-side AI risk.
- **Relevant Feature / Components:** `src/components/CopilotDrawer.tsx`, `server/geminiService.ts` (`askCopilotWithGemini`, `sanitizeCopilotHistory`), `server/copilot.test.ts`.
- **Verified Outcome:** Implemented `POST /api/copilot/chat` with minimized non-PII incident context, 25s timeout, referenced incident IDs, and automated read-only verification tests.

---

## 4. Resilience, Rate Limiting & HTTP Security Headers

### 4.1 Centralized Error Handling, Rate Limiting & React ErrorBoundary
- **Status:** `Representative Prompt — reconstructed`
- **Category:** Application Security & Reliability
- **Prompt:**
  > Add per-route in-memory rate limiting with safe Cloud Run `trust proxy` configuration, centralized Express error sanitization, and a top-level React `ErrorBoundary` that displays a safe fallback UI without leaking internal error details or triggering backend requests.
- **Purpose:** Protect backend and Gemini endpoints from abuse and prevent uncaught errors from exposing internals or crashing the UI.
- **Relevant Feature / Components:** `server/rateLimiter.ts`, `server.ts` (`asyncHandler`, `apiErrorHandler`), `src/components/ErrorBoundary.tsx`, `src/main.tsx`, `src/components/ErrorBoundary.test.tsx`.
- **Verified Outcome:** Implemented independent route rate-limit buckets, sanitized 400/413/500/503 error responses, and `ErrorBoundary` with automated frontend and backend tests.

### 4.2 Milestone 7.4 — Baseline HTTP Security Headers
- **Status:** `Actual Prompt — from project history`
- **Category:** Security Hardening
- **Prompt (summarized from Milestone 7.4):**
  > Implement Milestone 7.4 HTTP security headers in the existing Express application without adding unnecessary dependencies or modifying React/Firestore/Gemini logic: disable `X-Powered-By`, add `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, and conditional HTTPS-only `Strict-Transport-Security` in production, with automated tests.
- **Purpose:** Harden HTTP responses across API endpoints and production static frontend routes.
- **Relevant Feature / Components:** `server/securityHeaders.ts`, `server.ts`, `server/securityHeaders.test.ts`.
- **Verified Outcome:** Disabled `X-Powered-By`, added baseline security headers middleware with trusted-proxy HTTPS HSTS checks, and verified behavior via `server/securityHeaders.test.ts`.

---

## 5. Browser QA & Verification

### 5.1 Milestone 7.5 — Browser QA & User Journey Verification
- **Status:** `Actual Prompt — from project history`
- **Category:** Quality Assurance & Testing
- **Prompt (summarized from Milestone 7.5):**
  > Act as a senior QA engineer and test the existing FloodLens application across core user journeys: startup and dashboard rendering, section navigation, incident list and details, map markers, report form validation, image upload preview, safe test-data submission, review controls, duplicate-assessment UI, and Copilot—without redesigning the app, resetting Firestore, or exposing secrets.
- **Purpose:** Verify real end-to-end behavior in the preview browser environment before layering authentication.
- **Relevant Feature / Components:** Full FloodLens application (frontend pages, Express API, Firestore integration).
- **Verified Outcome:** Completed browser QA across the existing dashboard, intake, review, duplicate-assessment, and Copilot workflows while preserving existing Firestore data.

---

## 6. Firebase Authentication & Role-Based Authorization

### 6.1 Milestone 7.6.1 — Read-Only Authentication & Authorization Audit
- **Status:** `Actual Prompt — from project history`
- **Category:** Security Audit & Auth Architecture
- **Prompt (summarized from Milestone 7.6.1):**
  > Perform a read-only security audit of `server.ts`, `server/firebaseAdmin.ts`, `server/incidentRepository.ts`, `server/geminiService.ts`, `src/services/incidentApi.ts`, and `src/types/incident.ts`, and propose the safest minimal Firebase Authentication and backend authorization design without breaking existing FloodLens functionality.
- **Purpose:** Map route protection tiers (`public`, `citizen`, `reviewer`/`admin`) and establish fail-closed verification rules before modifying code.
- **Relevant Feature / Components:** Full backend API route table and frontend API client contract.
- **Verified Outcome:** Produced the route authorization matrix and token-verification plan implemented in Milestones 7.6.2–7.6.4.

### 6.2 Milestone 7.6.2 — Backend Authentication & Route Authorization
- **Status:** `Actual Prompt — from project history`
- **Category:** Backend Authentication & RBAC
- **Prompt (summarized from Milestone 7.6.2):**
  > Implement backend-only Firebase ID-token verification and server-side role-based authorization: add `getFirebaseAuth()` in `server/firebaseAdmin.ts`, create `server/authMiddleware.ts` supporting `citizen`, `reviewer`, and `admin` roles via verified custom claims or verified `REVIEWER_ALLOWLIST_EMAILS`, protect write/AI endpoints, expose `GET /api/auth/me`, and add comprehensive auth tests.
- **Purpose:** Enforce server-authoritative identity verification (`checkRevoked: true`, strict `aud`/`iss` checks) and prevent spoofed client roles.
- **Relevant Feature / Components:** `server/firebaseAdmin.ts`, `server/authMiddleware.ts`, `server.ts`, `server/authMiddleware.test.ts`.
- **Verified Outcome:** Protected all write, review, duplicate-review, analyze, Copilot, and dev reset routes with fail-closed `401`/`403` enforcement and automated unit/integration tests.

### 6.3 Milestone 7.6.3 — Firebase Frontend Authentication & Token Transport
- **Status:** `Actual Prompt — from project history`
- **Category:** Frontend Authentication & Verification
- **Prompt (summarized from Milestone 7.6.3 & verification follow-ups):**
  > Implement frontend Firebase Authentication (`src/services/firebaseClient.ts`, `src/contexts/AuthContext.tsx`) using public `VITE_FIREBASE_*` variables and secure `Authorization: Bearer <ID token>` transport in `src/services/incidentApi.ts` with single-refresh `401` recovery and zero `localStorage` token storage. Verify all four `VITE_FIREBASE_*` variables, `floodlens-ea119` project match, signed-out stability, lint, build, and full test suites without printing secrets or altering Firestore.
- **Purpose:** Connect the React frontend securely to Firebase Auth and backend ID-token verification.
- **Relevant Feature / Components:** `src/services/firebaseClient.ts`, `src/contexts/AuthContext.tsx`, `src/services/incidentApi.ts`, `src/main.tsx`, `src/contexts/AuthContext.test.tsx`.
- **Verified Outcome:** Verified Firebase Web App initialization against `floodlens-ea119`, safe signed-out degradation, Bearer token transport, and passing lint/build/test runs.

### 6.4 Milestone 7.6.4 — Minimal Authentication UI & Role-Aware Controls
- **Status:** `Actual Prompt — from project history`
- **Category:** Authentication UX & Role-Aware UI
- **Prompt (summarized from Milestone 7.6.4):**
  > Add a compact Sign In / Account header control in `Layout.tsx` and a lightweight responsive `AuthModal` supporting Email/Password sign-in, registration, Google popup sign-in, server-verified role display, readable errors, and sign-out. Gate incident submission, Copilot, review controls, duplicate review, AI re-analysis, and dev reset controls cleanly by authenticated role without redesigning the dashboard.
- **Purpose:** Make real authentication usable across all dashboard workflows while keeping public read-only views accessible.
- **Relevant Feature / Components:** `src/components/AuthModal.tsx`, `src/components/Layout.tsx`, `src/pages/SubmitReportPage.tsx`, `src/components/CopilotDrawer.tsx`, `src/pages/ReviewCenterPage.tsx`, `src/pages/IncidentDetailsPage.tsx`, `src/components/DuplicateAssessmentPanel.tsx`, `src/components/AuthModal.test.tsx`.
- **Verified Outcome:** Implemented complete role-aware UI controls with 20/20 passing frontend tests (`AuthModal.test.tsx`, `AuthContext.test.tsx`, `ErrorBoundary.test.tsx`).

---

## 7. Production-Readiness Audit, Deployment Preparation & Documentation

### 7.1 Production-Readiness Audit & Hardening
- **Status:** `Actual Prompt — from project history`
- **Category:** Production Hardening & Pre-Deployment Audit
- **Prompt (summarized from audit request):**
  > Perform a production-readiness audit of the existing FloodLens project across Authentication, Firestore, Production Configuration, Deployment Compatibility, Security, and Verification without redesigning features, modifying Firestore records, or exposing secrets.
- **Purpose:** Identify and close any remaining production gaps before Google Cloud Run deployment.
- **Relevant Feature / Components:** `server/incidentRepository.ts`, `server.ts`, `.env.example`, `server/authMiddleware.test.ts`.
- **Verified Outcome:** Applied low-risk production hardening fixes:
  1. Made Cloud Firestore strictly authoritative in production (disabled `/tmp` JSON fallback and empty-collection auto-seeding when `NODE_ENV=production`, returning sanitized HTTP `503` on outages).
  2. Added `sanitizePublicIncident` so public and citizen `GET /api/incidents` and `GET /api/incidents/:id` redact `reviewerNotes`, `auditLog`, UIDs, and duplicate-review internal fields while preserving full visibility for verified reviewers/admins.
  3. Added `GEMINI_KEY_API=` placeholder to `.env.example` and 3 new production-safety tests.
  4. Verified `npm run lint`, `npm run build`, 20/20 frontend tests, 82/82 backend tests, and 10 intact Firestore records (`7 FL-DEMO-*`, `3 FL-RPT-*`).

### 7.2 Final Deployment Configuration Check & Cloud Run Publish Preparation
- **Status:** `Actual Prompt — from project history`
- **Category:** Deployment Verification
- **Prompt (summarized from deployment check & publish requests):**
  > Verify `GEMINI_KEY_API` availability in Express, `FIREBASE_PROJECT_ID=floodlens-ea119`, `REVIEWER_ALLOWLIST_EMAILS` presence, build-time inlining of all four `VITE_FIREBASE_*` variables in the production Vite build, `npm start` readiness, AI Studio Publish support, and remaining Cloud Run billing/IAM/runtime requirements without exposing secrets; then open the built-in AI Studio Publish workflow targeting `floodlens-ea119`.
- **Purpose:** Confirm all production secrets and build-time variables are wired cleanly before launching the Cloud Run Publish flow.
- **Relevant Feature / Components:** `package.json`, `dist/` production bundle, `server/geminiService.ts`, AI Studio Publish action.
- **Verified Outcome:** Confirmed `GEMINI_KEY_API`, `FIREBASE_PROJECT_ID=floodlens-ea119`, `REVIEWER_ALLOWLIST_EMAILS`, and all four `VITE_FIREBASE_*` values in the fresh production `dist/` bundle, and displayed the AI Studio Publish panel for user-confirmed Cloud Run deployment.

### 7.3 Final Repository Documentation
- **Status:** `Actual Prompt — from project history`
- **Category:** Documentation
- **Prompt (summarized from documentation request):**
  > Create ONLY `README.md` and `PROMPT_LOGS.md` grounded in the actual codebase and project history, without modifying application functionality, exposing secrets, claiming unverified deployment, or inventing unsupported Google tools or licenses.
- **Purpose:** Deliver accurate, GitHub-ready project documentation and an honest development prompt log prior to repository publishing and Cloud Run deployment.
- **Relevant Feature / Components:** `README.md`, `PROMPT_LOGS.md`.
- **Verified Outcome:** Created `README.md` and `PROMPT_LOGS.md` aligned with the verified codebase, test counts, architecture, and pre-deployment status.
