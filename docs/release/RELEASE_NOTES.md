# FloodLens — Hackathon Release Notes

- **Release Tag:** `hackathon-final`
- **Tag Annotation:** `"FloodLens final hackathon submission release"`
- **Target Frozen Code Commit (`main`):** `1c37f44f4e07e56c27eab88aca085a4694e6887b` (`1c37f44`)
- **Repository:** `https://github.com/moizr1732/floodlens`
- **Branch:** `main`
- **Production URL:** `https://floodlens-nine.vercel.app/`
- **Release Date (UTC):** `2026-12-13`

> **Tagging Note:** As of the read-only GitHub verification on `2026-12-13`, the `hackathon-final` tag does not yet exist on `origin` (GitHub API returned `404`), and the build sandbox does not hold GitHub write credentials. After syncing `docs/release/` to `main`, create and push the annotated `hackathon-final` tag from an authenticated Git client or GitHub Releases UI (targeting either `1c37f44` for the verified code-only freeze or the post-sync `main` HEAD if release docs should be included inside the tag).

---

## Overview

FloodLens is an AI-assisted urban flood intelligence and human-in-the-loop emergency coordination prototype built with React 19, TypeScript, Express 4, Firebase Authentication, Google Cloud Firestore, and the server-side Google Gemini API (`@google/genai`), deployed as a single-domain full-stack application on Vercel.

---

## Major Application Features

- **Overview Command Center:** Real-time operational metrics, severity and review-status breakdowns, basin preview, and a dismissible first-time **"Start Here"** orientation guide with role explanations and quick-start links.
- **Interactive Basin Map & Incident Queue:** Coordinate-plotted flood markers with severity indicators, mobile-friendly tap controls, filterable incident queue, and clear visual distinction between synthetic **DEMO** scenarios and submitted **Field Reports**.
- **Authenticated Field Report Intake:** Validated text, location, and image uploads (magic-byte JPEG/PNG/WebP verification and size enforcement) with automatic deterministic duplicate screening and optional server-side Gemini multimodal triage.
- **Human Review Center & Duplicate Triage:** Server-authorized reviewer/admin workspace to verify or dismiss incidents, add internal reviewer notes, review full audit trails, resolve duplicate candidates (`confirmed_duplicate` / `not_duplicate`), and trigger on-demand Gemini re-analysis.
- **Read-Only AI Situational Copilot:** Grounded Q&A drawer answering operational questions over minimized, non-PII live incident context with explicit incident ID references, prompt-injection boundaries, and zero database write capability.
- **Analytics & Trends:** Visual summaries across hazard categories, severity tiers, sectors, and verification status.
- **Responsive Cross-Device Experience & Crash Containment:** Mobile/tablet/desktop responsive layout, scrollable authentication modal, touch-friendly controls, and an outermost React `ErrorBoundary` displaying safe non-sensitive reference IDs (`FL-UI-*`).

---

## Security & Authentication Improvements Included in This Release

1. **Open Public Citizen Registration with Strict Two-Tier RBAC:** Anyone can register with Email/Password or sign in with Google to receive the `citizen` role (report intake + read-only Copilot), while reviewer/admin actions remain strictly enforced server-side via Firebase custom claims or verified `REVIEWER_ALLOWLIST_EMAILS`.
2. **Eliminated Client `/api/auth/me` Retry Loops:** Guarded `AuthSessionManager` against re-entrant `onIdTokenChanged` notifications triggered by `getIdToken(true)`, capped `401` recovery at a single forced refresh before clean sign-out, and preserved persistent browser sessions on temporary `503` outages.
3. **Accurate Backend `401` vs. `503` Error Classification:** Maintained strict `verifyIdToken(token, true)` revocation checks and project audience/issuer validation (`floodlens-ea119`). Returned HTTP `401` solely for invalid/expired/revoked/mismatched client credentials and sanitized HTTP `503` (`AUTH_SERVICE_UNAVAILABLE`) for Firebase Admin IAM, config, credential, or network errors—logging only allowlisted diagnostic categories without leaking secrets or stack traces.
4. **Safe In-Memory Google Account Linking:** Handled `auth/account-exists-with-different-credential` by holding the pending Google credential strictly in browser memory, requiring proof of ownership via existing Email/Password sign-in, verifying matching email ownership before calling `linkWithCredential`, and surfacing clear errors on mismatch or link failure.
5. **Production-Safe Vercel Hardening:** Disabled `/tmp` JSON fallback and automatic demo seeding in every Vercel environment (Preview and Production), locked `POST /api/reset-demo` to HTTP `403` across all Vercel environments, enforced bounded 1-hop proxy trust, pinned `jose@4.15.9` via `package.json` `overrides` for Vercel Node 22 CommonJS compatibility, and preserved public incident redaction of internal reviewer notes, audit logs, and UIDs.

---

## Deployment Information

- **Platform:** Vercel (Single-Domain Full-Stack)
  - Static frontend (`dist/` including `dist/src/assets/images/**`) served via Vercel CDN with baseline edge security headers (`vercel.json`).
  - Backend Express 4 API served via Vercel Serverless Function `api/index.ts` (`/api/*` rewrite, `maxDuration: 60`, Node.js `22.x`).
- **Firebase Project:** `floodlens-ea119` (Cloud Firestore `default` database + Firebase Authentication with Email/Password and Google providers).
- **Required Environment Variable Names (Values Stored Exclusively in Vercel Project Settings — Never Committed):**
  - Server-side secrets/config: `GEMINI_KEY_API`, `FIREBASE_PROJECT_ID`, `FIREBASE_SERVICE_ACCOUNT_JSON`, `REVIEWER_ALLOWLIST_EMAILS`
  - Public build-time Firebase web config: `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`
- **Verification Snapshot (`1c37f44`):** `120 / 120` automated tests passed (`97` backend + `23` frontend), `tsc --noEmit` passed (`0` errors), `npm run build` passed, and live production endpoints (`https://floodlens-nine.vercel.app/`) confirmed healthy with all `10` Firestore records intact.

---

## Known Limitations

- Rate limiting is per-instance in-memory rather than distributed across concurrent serverless instances.
- Evidence photos are stored inline within Firestore documents (`<= 450 KB` decoded) rather than Google Cloud Storage.
- The map uses a coordinate-plotted basin grid rather than live Google Maps Platform tiles.
- Strict Content-Security-Policy (CSP) headers are deferred pending third-party OAuth/map script finalization.
- Reviewer/admin role assignment is managed server-side (custom claims or `REVIEWER_ALLOWLIST_EMAILS`) without an in-app admin role editor.
- FloodLens is a decision-support prototype and does not trigger real emergency dispatch or municipal alerts.
