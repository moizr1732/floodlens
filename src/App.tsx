import { useCallback, useEffect, useState } from 'react';
import { motion, MotionConfig } from 'motion/react';
import { AlertCircle, RefreshCw, X } from 'lucide-react';
import { AuthModal, type AuthModalMode } from './components/AuthModal.tsx';
import { CopilotDrawer } from './components/CopilotDrawer.tsx';
import { Layout, type NavRoute, type ResetFeedback } from './components/Layout.tsx';
import { useAuth } from './contexts/AuthContext.tsx';
import { AnalyticsPage } from './pages/AnalyticsPage.tsx';
import { IncidentDetailsPage } from './pages/IncidentDetailsPage.tsx';
import { IncidentQueuePage } from './pages/IncidentQueuePage.tsx';
import { LiveIncidentsPage } from './pages/LiveIncidentsPage.tsx';
import { OverviewPage } from './pages/OverviewPage.tsx';
import { ReviewCenterPage } from './pages/ReviewCenterPage.tsx';
import { SubmitReportPage } from './pages/SubmitReportPage.tsx';
import {
  analyzeIncident,
  createIncident,
  fetchHealth,
  fetchIncidents,
  resetDemoData,
  submitDuplicateReview,
  updateIncidentReview,
} from './services/incidentApi.ts';
import type {
  CreateIncidentPayload,
  DuplicateReviewPayload,
  HealthStatus,
  Incident,
  ReviewStatus,
  SeverityLevel,
  UpdateReviewPayload,
} from './types/incident.ts';

const PAGE_TITLES: Record<NavRoute, string> = {
  overview: 'Overview Command Center',
  'live-map': 'Live Incidents Map',
  queue: 'Incident Queue',
  submit: 'Submit Report',
  details: 'Incident Details',
  review: 'Review Center',
  analytics: 'Analytics & Trends',
};

function formatResetErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : '';
  const lower = raw.toLowerCase();

  if (lower.includes('production') || lower.includes('disabled')) {
    return 'Demo reset is disabled in production mode (HTTP 403).';
  }
  if (lower.includes('429') || lower.includes('rate limit') || lower.includes('too many')) {
    return 'Demo reset rate limit reached (HTTP 429). Wait a few minutes before retrying.';
  }
  return raw || 'Unable to reset demo dataset. Please try again.';
}

export default function App() {
  const { user, role, authLoading, isAuthenticated, signOut } = useAuth();
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<AuthModalMode>('signin');
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [route, setRoute] = useState<NavRoute>('overview');

  const openAuthModal = useCallback((mode: AuthModalMode = 'signin') => {
    setAuthModalMode(mode);
    setAuthModalOpen(true);
  }, []);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);
  const [queueFilterSeverity, setQueueFilterSeverity] = useState<SeverityLevel | 'all'>('all');
  const [queueFilterStatus, setQueueFilterStatus] = useState<ReviewStatus | 'all'>('all');
  const [loading, setLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [isResetting, setIsResetting] = useState(false);
  const [resetFeedback, setResetFeedback] = useState<ResetFeedback | null>(null);

  const loadInitialData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setRefreshError(null);
    try {
      const [incList, healthData] = await Promise.all([fetchIncidents(), fetchHealth()]);
      setIncidents(incList);
      setHealth(healthData);
      setLastUpdatedAt(new Date().toISOString());
      if (incList.length > 0) {
        setSelectedIncidentId((prev) => prev ?? incList[0].id);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load FloodLens workspace.');
    } finally {
      setLoading(false);
    }
  }, []);

  // Manual refresh only — no automatic polling
  const handleManualRefresh = useCallback(async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    setRefreshError(null);
    try {
      const [incList, healthData] = await Promise.all([fetchIncidents(), fetchHealth()]);
      setIncidents(incList);
      setHealth(healthData);
      setLastUpdatedAt(new Date().toISOString());
      setSelectedIncidentId((prev) => {
        if (prev && incList.some((i) => i.id === prev)) return prev;
        return incList[0]?.id ?? null;
      });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Unable to refresh incident records from the server.';
      setRefreshError(message);
    } finally {
      setIsRefreshing(false);
    }
  }, [isRefreshing]);

  useEffect(() => {
    void loadInitialData();
  }, [loadInitialData]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [route, selectedIncidentId]);

  const handleSelectIncident = (id: string) => {
    setSelectedIncidentId(id);
    setRoute('details');
  };

  const handleOpenInReview = (id: string) => {
    setSelectedIncidentId(id);
    setRoute('review');
  };

  const handleFilterQueue = (severity: SeverityLevel | 'all' = 'all', status = 'all') => {
    setQueueFilterSeverity(severity);
    setQueueFilterStatus(status as ReviewStatus | 'all');
    setRoute('queue');
  };

  const handleSubmitReport = async (payload: CreateIncidentPayload) => {
    const created = await createIncident(payload);
    setIncidents((prev) => [created, ...prev]);
    setLastUpdatedAt(new Date().toISOString());
    setSelectedIncidentId(created.id);
    setRoute('details');
  };

  const handleUpdateReview = async (id: string, payload: UpdateReviewPayload) => {
    const updated = await updateIncidentReview(id, payload);
    setIncidents((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    setLastUpdatedAt(new Date().toISOString());
  };

  const handleRunAnalysis = async (id: string) => {
    const updated = await analyzeIncident(id);
    setIncidents((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    setLastUpdatedAt(new Date().toISOString());
  };

  const handleSubmitDuplicateReview = async (id: string, payload: DuplicateReviewPayload) => {
    const updated = await submitDuplicateReview(id, payload);
    setIncidents((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    setLastUpdatedAt(new Date().toISOString());
  };

  const handleResetDemo = async () => {
    setIsResetting(true);
    setResetFeedback(null);
    try {
      const refreshed = await resetDemoData();
      setIncidents(refreshed);
      setSelectedIncidentId(refreshed[0]?.id ?? null);
      setLastUpdatedAt(new Date().toISOString());
      setResetFeedback({
        type: 'success',
        message: `DEMO baseline restored (${refreshed.length} records loaded).`,
      });
    } catch (err) {
      setResetFeedback({
        type: 'error',
        message: formatResetErrorMessage(err),
      });
    } finally {
      setIsResetting(false);
    }
  };

  const unverifiedCount = incidents.filter(
    (i) => i.reviewStatus === 'unverified' || i.reviewStatus === 'in_review'
  ).length;
  const demoCount = incidents.filter((i) => i.isDemo).length;
  const fieldReportCount = incidents.length - demoCount;

  const selectedIncident =
    incidents.find((i) => i.id === selectedIncidentId) ?? null;

  return (
    <MotionConfig reducedMotion="user">
      <Layout
        activeRoute={route}
        onNavigate={(next) => {
          if (next === 'queue') {
            setQueueFilterSeverity('all');
            setQueueFilterStatus('all');
          }
          setRoute(next);
        }}
        pageTitle={PAGE_TITLES[route]}
        unverifiedCount={unverifiedCount}
        demoCount={demoCount}
        fieldReportCount={fieldReportCount}
        onRefresh={() => void handleManualRefresh()}
        isRefreshing={isRefreshing}
        lastUpdatedAt={lastUpdatedAt}
        onResetDemo={handleResetDemo}
        isResetting={isResetting}
        resetFeedback={resetFeedback}
        onDismissResetFeedback={() => setResetFeedback(null)}
        authUser={user}
        authRole={role}
        authLoading={authLoading}
        onOpenAuthModal={openAuthModal}
        onSignOut={signOut}
      >
        {refreshError && (
          <div
            role="alert"
            className="mb-5 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs sm:text-sm text-red-900"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0">
                <span className="font-semibold">Refresh failed: </span>
                <span>{refreshError}</span>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleManualRefresh()}
                disabled={isRefreshing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-red-200 hover:bg-red-100/60 text-xs font-semibold text-red-800 cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Retry</span>
              </button>
              <button
                type="button"
                onClick={() => setRefreshError(null)}
                className="p-1.5 rounded-lg text-red-700 hover:bg-red-100 cursor-pointer"
                aria-label="Dismiss refresh error"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <div className="space-y-6" aria-busy="true" aria-label="Loading FloodLens workspace">
            <div className="h-12 bg-white border border-slate-200/90 rounded-xl animate-pulse" />
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              {[1, 2, 3, 4].map((n) => (
                <div
                  key={n}
                  className="h-32 bg-white border border-slate-200/90 rounded-xl animate-pulse"
                />
              ))}
            </div>
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
              <div className="xl:col-span-8 h-[460px] bg-[#0F2740]/90 border border-[#173A59] rounded-xl animate-pulse" />
              <div className="xl:col-span-4 h-[460px] bg-white border border-slate-200/90 rounded-xl animate-pulse" />
            </div>
          </div>
        ) : loadError ? (
          <div className="bg-white border border-red-200 rounded-xl p-8 text-center space-y-3 max-w-lg mx-auto my-8">
            <AlertCircle className="w-8 h-8 text-red-600 mx-auto" aria-hidden="true" />
            <p className="text-base font-semibold text-[#0F2740]">Failed to load incidents</p>
            <p className="text-sm text-slate-600">{loadError}</p>
            <button
              type="button"
              onClick={() => void loadInitialData()}
              className="mt-2 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0F9488] hover:bg-[#0D7F75] text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              <span>Retry Connection</span>
            </button>
          </div>
        ) : (
          <motion.div
            key={route}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          >
            {route === 'overview' && (
              <OverviewPage
                incidents={incidents}
                health={health}
                onSelectIncident={handleSelectIncident}
                onNavigate={setRoute}
                onFilterQueue={handleFilterQueue}
                isAuthenticated={isAuthenticated}
                userRole={role}
                onOpenAuthModal={openAuthModal}
                onOpenCopilot={() => setCopilotOpen(true)}
              />
            )}

            {route === 'live-map' && (
              <LiveIncidentsPage
                incidents={incidents}
                onSelectIncident={handleSelectIncident}
                onReviewIncident={handleOpenInReview}
              />
            )}

            {route === 'queue' && (
              <IncidentQueuePage
                incidents={incidents}
                initialSeverity={queueFilterSeverity}
                initialStatus={queueFilterStatus}
                onSelectIncident={handleSelectIncident}
              />
            )}

            {route === 'submit' && (
              <SubmitReportPage
                geminiConfigured={Boolean(health?.geminiConfigured)}
                onSubmitReport={handleSubmitReport}
                onCancel={() => setRoute('queue')}
                isAuthenticated={isAuthenticated}
                onRequireAuth={() => openAuthModal('signin')}
              />
            )}

            {route === 'details' && (
              <IncidentDetailsPage
                incident={selectedIncident}
                allIncidents={incidents}
                geminiConfigured={Boolean(health?.geminiConfigured)}
                onBack={() => setRoute('queue')}
                onSelectIncident={handleSelectIncident}
                onOpenReview={handleOpenInReview}
                onRunAnalysis={handleRunAnalysis}
                onSubmitDuplicateReview={handleSubmitDuplicateReview}
                isAuthenticated={isAuthenticated}
                userRole={role}
                onRequireAuth={() => openAuthModal('signin')}
              />
            )}

            {route === 'review' && (
              <ReviewCenterPage
                incidents={incidents}
                initialSelectedId={selectedIncidentId}
                onSelectIncident={handleSelectIncident}
                onUpdateReview={handleUpdateReview}
                onSubmitDuplicateReview={handleSubmitDuplicateReview}
                isAuthenticated={isAuthenticated}
                userRole={role}
                onRequireAuth={() => openAuthModal('signin')}
              />
            )}

            {route === 'analytics' && (
              <AnalyticsPage
                incidents={incidents}
                onSelectIncident={handleSelectIncident}
              />
            )}
          </motion.div>
        )}
      </Layout>

      <CopilotDrawer
        incidents={incidents}
        geminiConfigured={Boolean(health?.geminiConfigured)}
        onSelectIncident={handleSelectIncident}
        isAuthenticated={isAuthenticated}
        onRequireAuth={() => openAuthModal('signin')}
        isOpen={copilotOpen}
        onOpenChange={setCopilotOpen}
      />

      <AuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        initialMode={authModalMode}
      />
    </MotionConfig>
  );
}
