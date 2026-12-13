import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  AuthModalView,
  formatUserRoleLabel,
  isReviewerRole,
  type AuthModalViewProps,
} from './AuthModal.tsx';
import { CopilotDrawer } from './CopilotDrawer.tsx';
import { DuplicateAssessmentPanel } from './DuplicateAssessmentPanel.tsx';
import { Layout } from './Layout.tsx';
import { IncidentDetailsPage } from '../pages/IncidentDetailsPage.tsx';
import { ReviewCenterPage } from '../pages/ReviewCenterPage.tsx';
import { SubmitReportPage } from '../pages/SubmitReportPage.tsx';
import type { AuthenticatedUser, Incident } from '../types/incident.ts';

const noopAsync = async () => {};
const noop = () => {};

const CITIZEN_USER: AuthenticatedUser = {
  uid: 'uid-citizen-1',
  email: 'citizen@example.com',
  displayName: 'Alex Citizen',
  role: 'citizen',
  emailVerified: true,
  isAnonymous: false,
};

const REVIEWER_USER: AuthenticatedUser = {
  uid: 'uid-reviewer-1',
  email: 'reviewer@example.com',
  displayName: 'Sam Reviewer',
  role: 'reviewer',
  emailVerified: true,
  isAnonymous: false,
};

const ADMIN_USER: AuthenticatedUser = {
  uid: 'uid-admin-1',
  email: 'admin@example.com',
  displayName: 'Pat Admin',
  role: 'admin',
  emailVerified: true,
  isAnonymous: false,
};

const SAMPLE_INCIDENTS: Incident[] = [
  {
    id: 'FL-TEST-1',
    title: 'Standing water on Cedar Street',
    description: 'Water covering eastbound lane near storm drain.',
    category: 'Road Flooding',
    severity: 'high',
    reviewStatus: 'unverified',
    locationName: 'Cedar St & 4th Ave',
    sector: 'North Basin',
    latitude: 45.524,
    longitude: -122.674,
    reportedBy: 'Community Observer',
    reportedAt: '2026-06-01T12:00:00.000Z',
    updatedAt: '2026-06-01T12:00:00.000Z',
    isDemo: false,
    aiAnalysis: null,
    auditLog: [
      {
        id: 'aud-1',
        action: 'Report submitted',
        actor: 'Community Observer',
        timestamp: '2026-06-01T12:00:00.000Z',
      },
    ],
    duplicateAssessment: {
      status: 'possible_duplicate',
      lastCheckedAt: '2026-06-01T12:01:00.000Z',
      aiComparisonStatus: 'completed',
      candidates: [
        {
          candidateIncidentId: 'FL-TEST-2',
          candidateTitle: 'Flooded intersection near Cedar Bridge',
          candidateLocationName: 'Cedar St & 5th Ave',
          candidateCategory: 'Road Flooding',
          candidateSeverity: 'high',
          candidateReviewStatus: 'in_review',
          candidateReportedAt: '2026-06-01T11:50:00.000Z',
          distanceMeters: 120,
          timeDeltaMinutes: 10,
          matchScore: 84,
          relationship: 'likely_same_incident',
          confidence: 'high',
          source: 'deterministic_plus_gemini',
          evidenceCompared: false,
          explanation: 'Nearby location and overlapping hazard cues.',
          matchingCues: ['Same corridor', 'Close reporting time'],
          differingCues: [],
        },
      ],
    },
  },
  {
    id: 'FL-TEST-2',
    title: 'Flooded intersection near Cedar Bridge',
    description: 'Curb-deep water across intersection.',
    category: 'Road Flooding',
    severity: 'high',
    reviewStatus: 'in_review',
    locationName: 'Cedar St & 5th Ave',
    sector: 'North Basin',
    latitude: 45.525,
    longitude: -122.675,
    reportedBy: 'Field Unit',
    reportedAt: '2026-06-01T11:50:00.000Z',
    updatedAt: '2026-06-01T11:50:00.000Z',
    isDemo: true,
    aiAnalysis: null,
    auditLog: [],
  },
];

function createAuthModalProps(overrides: Partial<AuthModalViewProps> = {}): AuthModalViewProps {
  return {
    isOpen: true,
    onClose: noop,
    initialMode: 'signin',
    user: null,
    role: null,
    authLoading: false,
    isAuthenticated: false,
    authError: null,
    isAuthConfigured: true,
    signInWithEmail: async () => CITIZEN_USER,
    signUpWithEmail: async () => CITIZEN_USER,
    signInWithGoogle: async () => CITIZEN_USER,
    signOut: noopAsync,
    refreshUserRole: async () => 'citizen',
    ...overrides,
  };
}

test('role helper utilities classify reviewer and admin accurately', () => {
  assert.equal(isReviewerRole('admin'), true);
  assert.equal(isReviewerRole('reviewer'), true);
  assert.equal(isReviewerRole('citizen'), false);
  assert.equal(isReviewerRole(null), false);
  assert.equal(isReviewerRole(undefined), false);

  assert.equal(formatUserRoleLabel('admin'), 'Admin');
  assert.equal(formatUserRoleLabel('reviewer'), 'Reviewer');
  assert.equal(formatUserRoleLabel('citizen'), 'Citizen');
  assert.equal(formatUserRoleLabel(null), 'Guest');
});

test('AuthModalView renders empty when closed and renders sign-in, signup, and Google controls when open', () => {
  const closedHtml = renderToStaticMarkup(
    React.createElement(AuthModalView, createAuthModalProps({ isOpen: false }))
  );
  assert.equal(closedHtml, '');

  const signInHtml = renderToStaticMarkup(
    React.createElement(AuthModalView, createAuthModalProps({ isOpen: true, initialMode: 'signin' }))
  );
  assert.match(signInHtml, /role="dialog"/);
  assert.match(signInHtml, /Sign In to FloodLens/);
  assert.match(signInHtml, /Sign In with Email/);
  assert.match(signInHtml, /aria-label="Show password"/);
  assert.match(signInHtml, /Don&#x27;t have an account\?/);
  assert.match(signInHtml, /Create Account/);
  assert.match(signInHtml, /Continue with Google/);
  assert.doesNotMatch(signInHtml, /id="auth-confirm-password"/);

  const signUpHtml = renderToStaticMarkup(
    React.createElement(AuthModalView, createAuthModalProps({ isOpen: true, initialMode: 'signup' }))
  );
  assert.match(signUpHtml, /Create FloodLens Account/);
  assert.match(signUpHtml, /Display Name/);
  assert.match(signUpHtml, /id="auth-confirm-password"/);
  assert.match(signUpHtml, /Confirm Password/);
  assert.match(signUpHtml, /aria-label="Show confirm password"/);
  assert.match(signUpHtml, /Already have an account\?/);
  assert.match(signUpHtml, /Create Citizen Account/);

  const linkingHtml = renderToStaticMarkup(
    React.createElement(
      AuthModalView,
      createAuthModalProps({
        isOpen: true,
        initialMode: 'signup',
        pendingGoogleLink: { email: 'moizr1732@gmail.com', providerName: 'Google' },
      })
    )
  );
  assert.match(linkingHtml, /Link Your Google Account/);
  assert.match(linkingHtml, /Sign in to link your Google account/);
  assert.match(linkingHtml, /moizr1732@gmail\.com/);
  assert.match(linkingHtml, /Sign In &amp; Link Google Account/);
  assert.match(linkingHtml, /Cancel Google linking/);
  assert.doesNotMatch(linkingHtml, /Continue with Google/);
});

test('AuthModalView renders signed-in user email, server-verified role, and sign-out controls', () => {
  const reviewerHtml = renderToStaticMarkup(
    React.createElement(
      AuthModalView,
      createAuthModalProps({
        user: REVIEWER_USER,
        role: 'reviewer',
        isAuthenticated: true,
      })
    )
  );

  assert.match(reviewerHtml, /FloodLens Account/);
  assert.match(reviewerHtml, /reviewer@example\.com/);
  assert.match(reviewerHtml, /Reviewer/);
  assert.match(reviewerHtml, /Refresh Role/);
  assert.match(reviewerHtml, /Sign Out/);
  assert.doesNotMatch(reviewerHtml, /Email address is not yet verified/);

  const unverifiedCitizenHtml = renderToStaticMarkup(
    React.createElement(
      AuthModalView,
      createAuthModalProps({
        user: { ...CITIZEN_USER, emailVerified: false },
        role: 'citizen',
        isAuthenticated: true,
      })
    )
  );
  assert.match(unverifiedCitizenHtml, /Email address is not yet verified/);

  const unconfiguredHtml = renderToStaticMarkup(
    React.createElement(
      AuthModalView,
      createAuthModalProps({
        isAuthConfigured: false,
      })
    )
  );
  assert.match(unconfiguredHtml, /Firebase Authentication is not configured/);
});

test('Layout header shows compact Sign In when signed out, email + role + Sign Out when signed in, and gates Reset Demo Data to reviewer/admin', () => {
  const baseProps = {
    activeRoute: 'overview' as const,
    onNavigate: noop,
    pageTitle: 'Overview Command Center',
    unverifiedCount: 2,
    demoCount: 7,
    fieldReportCount: 3,
    onRefresh: noop,
    isRefreshing: false,
    lastUpdatedAt: null,
    onResetDemo: noopAsync,
    isResetting: false,
    resetFeedback: null,
    onDismissResetFeedback: noop,
    onOpenAuthModal: noop,
    onSignOut: noopAsync,
    children: React.createElement('div', null, 'Dashboard Content'),
  };

  const guestHtml = renderToStaticMarkup(
    React.createElement(Layout, { ...baseProps, authUser: null, authRole: null })
  );
  assert.match(guestHtml, /Sign In/);
  assert.match(guestHtml, /Sign Up/);
  assert.doesNotMatch(guestHtml, /Reset Demo Data/);
  assert.match(guestHtml, /Reviewer access required for demo reset/);

  const citizenHtml = renderToStaticMarkup(
    React.createElement(Layout, { ...baseProps, authUser: CITIZEN_USER, authRole: 'citizen' })
  );
  assert.match(citizenHtml, /citizen@example\.com/);
  assert.match(citizenHtml, /Citizen/);
  assert.match(citizenHtml, /Sign Out/);
  assert.doesNotMatch(citizenHtml, /Reset Demo Data/);

  const reviewerHtml = renderToStaticMarkup(
    React.createElement(Layout, { ...baseProps, authUser: REVIEWER_USER, authRole: 'reviewer' })
  );
  assert.match(reviewerHtml, /reviewer@example\.com/);
  assert.match(reviewerHtml, /Reviewer/);
  assert.match(reviewerHtml, /Reset Demo Data/);

  const adminHtml = renderToStaticMarkup(
    React.createElement(Layout, { ...baseProps, authUser: ADMIN_USER, authRole: 'admin' })
  );
  assert.match(adminHtml, /admin@example\.com/);
  assert.match(adminHtml, /Admin/);
  assert.match(adminHtml, /Reset Demo Data/);
});

test('SubmitReportPage and CopilotDrawer require sign-in when unauthenticated and enable actions for signed-in citizens', () => {
  const guestSubmitHtml = renderToStaticMarkup(
    React.createElement(SubmitReportPage, {
      geminiConfigured: true,
      onSubmitReport: noopAsync,
      onCancel: noop,
      isAuthenticated: false,
      onRequireAuth: noop,
    })
  );
  assert.match(guestSubmitHtml, /Sign in required to submit reports/);
  assert.match(guestSubmitHtml, /Sign In to Submit Report/);

  const citizenSubmitHtml = renderToStaticMarkup(
    React.createElement(SubmitReportPage, {
      geminiConfigured: true,
      onSubmitReport: noopAsync,
      onCancel: noop,
      isAuthenticated: true,
      onRequireAuth: noop,
    })
  );
  assert.doesNotMatch(citizenSubmitHtml, /Sign in required to submit reports/);
  assert.match(citizenSubmitHtml, /Submit Incident Report/);

  const guestCopilotHtml = renderToStaticMarkup(
    React.createElement(CopilotDrawer, {
      incidents: SAMPLE_INCIDENTS,
      geminiConfigured: true,
      onSelectIncident: noop,
      defaultOpen: true,
      isAuthenticated: false,
      onRequireAuth: noop,
    })
  );
  assert.match(guestCopilotHtml, /Sign in as a citizen or reviewer to ask FloodLens Copilot/);

  const citizenCopilotHtml = renderToStaticMarkup(
    React.createElement(CopilotDrawer, {
      incidents: SAMPLE_INCIDENTS,
      geminiConfigured: true,
      onSelectIncident: noop,
      defaultOpen: true,
      isAuthenticated: true,
      onRequireAuth: noop,
    })
  );
  assert.doesNotMatch(
    citizenCopilotHtml,
    /Sign in as a citizen or reviewer to ask FloodLens Copilot/
  );
});

test('ReviewCenterPage, IncidentDetailsPage, and DuplicateAssessmentPanel enforce reviewer/admin UI controls while preserving read-only visibility', () => {
  const citizenReviewHtml = renderToStaticMarkup(
    React.createElement(ReviewCenterPage, {
      incidents: SAMPLE_INCIDENTS,
      initialSelectedId: 'FL-TEST-1',
      onSelectIncident: noop,
      onUpdateReview: noopAsync,
      onSubmitDuplicateReview: noopAsync,
      isAuthenticated: true,
      userRole: 'citizen',
      onRequireAuth: noop,
    })
  );
  assert.match(citizenReviewHtml, /Standing water on Cedar Street/);
  assert.match(citizenReviewHtml, /Reviewer permissions required/);
  assert.match(citizenReviewHtml, /Reviewer Access Required/);

  const reviewerReviewHtml = renderToStaticMarkup(
    React.createElement(ReviewCenterPage, {
      incidents: SAMPLE_INCIDENTS,
      initialSelectedId: 'FL-TEST-1',
      onSelectIncident: noop,
      onUpdateReview: noopAsync,
      onSubmitDuplicateReview: noopAsync,
      isAuthenticated: true,
      userRole: 'reviewer',
      onRequireAuth: noop,
    })
  );
  assert.doesNotMatch(reviewerReviewHtml, /Reviewer Access Required/);
  assert.match(reviewerReviewHtml, /Save Verification Decision/);
  assert.match(reviewerReviewHtml, /Record Human Duplicate Decision/);

  const guestDetailsHtml = renderToStaticMarkup(
    React.createElement(IncidentDetailsPage, {
      incident: SAMPLE_INCIDENTS[0],
      allIncidents: SAMPLE_INCIDENTS,
      geminiConfigured: true,
      onBack: noop,
      onSelectIncident: noop,
      onOpenReview: noop,
      onRunAnalysis: noopAsync,
      onSubmitDuplicateReview: noopAsync,
      isAuthenticated: false,
      userRole: null,
      onRequireAuth: noop,
    })
  );
  assert.match(guestDetailsHtml, /Standing water on Cedar Street/);
  assert.match(guestDetailsHtml, /Reviewer sign-in is required to trigger or re-run Gemini AI analysis/);
  assert.match(guestDetailsHtml, /Reviewer sign-in required/);

  const adminDuplicateHtml = renderToStaticMarkup(
    React.createElement(DuplicateAssessmentPanel, {
      incident: SAMPLE_INCIDENTS[0],
      allIncidents: SAMPLE_INCIDENTS,
      onSelectIncident: noop,
      onSubmitDuplicateReview: noopAsync,
      canReview: true,
      isAuthenticated: true,
      onRequireAuth: noop,
    })
  );
  assert.match(adminDuplicateHtml, /Record Human Duplicate Decision/);
  assert.match(adminDuplicateHtml, /Confirm Duplicate Link/);
});

test('AuthModal and Layout never store auth tokens or roles in localStorage', () => {
  const modalSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/AuthModal.tsx'),
    'utf8'
  );
  const layoutSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/Layout.tsx'),
    'utf8'
  );
  assert.doesNotMatch(modalSource, /localStorage/);
  assert.doesNotMatch(layoutSource, /localStorage/);
});
