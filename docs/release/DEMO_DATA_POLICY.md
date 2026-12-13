# FloodLens — Demo Data, AI Safety & Operational Disclaimer Policy

- **Application:** FloodLens — Emergency Intelligence
- **Release:** `hackathon-final`
- **Production URL:** `https://floodlens-nine.vercel.app/`

---

## 1. Distinction Between Synthetic DEMO Data and TEST DATA Field Reports

FloodLens intentionally separates records by origin (`isDemo`) and ID prefix so judges, reviewers, and visitors can always tell simulated scenarios apart from user-submitted test reports:

| Record Category | ID Format | Flag (`isDemo`) | UI Labeling | Purpose |
| :--- | :--- | :---: | :--- | :--- |
| **Synthetic DEMO Data** | `FL-DEMO-101` – `FL-DEMO-107` | `true` | `DEMO` badge, `DEMO` sector labels (`North Basin (DEMO)`, etc.) | Pre-authored, fictional urban flood scenarios and synthetic bundled imagery (`src/assets/images/`) created to demonstrate map plotting, severity triage, duplicate screening, and review workflows. |
| **TEST DATA Field Reports** | `FL-RPT-*` (currently 3 records in production Firestore) | `false` | `Field Report` badge / teal marker outline | Sample submissions created by authenticated users during hackathon development, QA testing, and live demonstrations to verify report intake, Firestore persistence, duplicate detection, and Gemini multimodal analysis. |

---

## 2. Not Genuine Emergencies

- **All bundled `FL-DEMO-*` scenarios and hackathon `FL-RPT-*` test submissions are synthetic or demonstration records—they do NOT represent genuine, active real-world emergencies.**
- Coordinates, street names, sector names, water-depth descriptions, and sample photos in the hackathon dataset are used strictly for software demonstration and evaluation.
- Anyone experiencing a real flood or life-safety emergency must contact official local emergency services (e.g., 911 or local civil defense authorities) directly and must **not** rely on FloodLens to request rescue or report urgent danger.

---

## 3. AI Analysis Is Assistive Only — Not Independent Emergency Verification

- Server-side Google Gemini features in FloodLens—multimodal hazard triage, pairwise duplicate refinement, and the read-only situational Copilot—are **advisory decision-support tools only**.
- AI outputs (such as estimated water depth, suggested severity, confidence labels, uncertainty factors, or duplicate likelihood) can be incomplete or inaccurate depending on photo angle, lighting, image quality, or incomplete reporter descriptions.
- FloodLens **never** grants AI autonomous authority to mark an incident as `verified`, dismiss a report, merge or confirm duplicates, or issue public warnings.

---

## 4. Mandatory Human-in-the-Loop Review

- Every incident enters the system as `unverified` and requires an authenticated, server-authorized **human reviewer or administrator** to inspect the report, evaluate supporting evidence, confirm or reject duplicate candidates, and update the verification status (`in_review`, `verified`, or `dismissed`).
- Reviewer permissions are enforced strictly on the backend through verified Firebase ID tokens (with revocation checks) and server-side claims or `REVIEWER_ALLOWLIST_EMAILS`.
- Public and citizen views automatically redact internal `reviewerNotes`, `auditLog` entries, user UIDs, and internal duplicate-review notes to protect operational privacy.

---

## 5. No Actual Emergency Dispatch Occurs

- **FloodLens does NOT trigger automated emergency dispatch, 911 calls, first-responder routing, sirens, SMS/push mass alerts, or external municipal agency notifications.**
- Marking an incident as `critical` or `verified` updates only the application's Firestore record and internal audit log for coordination and demonstration purposes.

---

## 6. Production Data Preservation Guardrails

- In production (`NODE_ENV=production`) and in every Vercel environment (both Preview and Production), `POST /api/reset-demo` is permanently disabled and returns **HTTP `403`**, preventing accidental deletion or reset of Firestore records.
- Automatic empty-collection seeding and `/tmp` JSON fallbacks are disabled on Vercel so Cloud Firestore remains the single authoritative datastore.
