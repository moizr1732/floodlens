import { useCallback, useEffect, useState } from 'react';
import { Layout, type NavRoute } from './components/Layout.tsx';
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
  overview: 'Overview Dashboard',
  'live-map': 'Live Incidents Map',
  queue: 'Incident Queue',
  submit: 'Submit Report',
  details: 'Incident Details',
  review: 'Review Center',
  analytics: 'Analytics & Trends',
};

export default function App() {
  const [route, setRoute] = useState<NavRoute>('overview');
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);
  const [queueFilterSeverity, setQueueFilterSeverity] = useState<SeverityLevel | 'all'>('all');
  const [queueFilterStatus, setQueueFilterStatus] = useState<ReviewStatus | 'all'>('all');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isResetting, setIsResetting] = useState(false);

  const loadInitialData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [incList, healthData] = await Promise.all([fetchIncidents(), fetchHealth()]);
      setIncidents(incList);
      setHealth(healthData);
      if (incList.length > 0) {
        setSelectedIncidentId((prev) => prev ?? incList[0].id);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load FloodLens workspace.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInitialData();
  }, [loadInitialData]);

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
    setSelectedIncidentId(created.id);
    setRoute('details');
  };

  const handleUpdateReview = async (id: string, payload: UpdateReviewPayload) => {
    const updated = await updateIncidentReview(id, payload);
    setIncidents((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
  };

  const handleRunAnalysis = async (id: string) => {
    const updated = await analyzeIncident(id);
    setIncidents((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
  };

  const handleSubmitDuplicateReview = async (id: string, payload: DuplicateReviewPayload) => {
    const updated = await submitDuplicateReview(id, payload);
    setIncidents((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
  };

  const handleResetDemo = async () => {
    setIsResetting(true);
    try {
      const refreshed = await resetDemoData();
      setIncidents(refreshed);
      setSelectedIncidentId(refreshed[0]?.id ?? null);
    } finally {
      setIsResetting(false);
    }
  };

  const unverifiedCount = incidents.filter(
    (i) => i.reviewStatus === 'unverified' || i.reviewStatus === 'in_review'
  ).length;

  const selectedIncident =
    incidents.find((i) => i.id === selectedIncidentId) ?? null;

  return (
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
      onResetDemo={handleResetDemo}
      isResetting={isResetting}
    >
      {loading ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="h-28 bg-white border border-slate-200 rounded-lg animate-pulse"
              />
            ))}
          </div>
          <div className="h-96 bg-white border border-slate-200 rounded-lg animate-pulse" />
        </div>
      ) : loadError ? (
        <div className="bg-white border border-red-200 rounded-lg p-6 text-center space-y-3">
          <p className="text-base font-semibold text-red-700">Failed to load incidents</p>
          <p className="text-sm text-slate-600">{loadError}</p>
          <button
            type="button"
            onClick={() => void loadInitialData()}
            className="px-4 py-2 rounded-md bg-[#0F9488] text-white text-sm font-medium cursor-pointer"
          >
            Retry Connection
          </button>
        </div>
      ) : (
        <>
          {route === 'overview' && (
            <OverviewPage
              incidents={incidents}
              health={health}
              onSelectIncident={handleSelectIncident}
              onNavigate={setRoute}
              onFilterQueue={handleFilterQueue}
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
            />
          )}

          {route === 'review' && (
            <ReviewCenterPage
              incidents={incidents}
              initialSelectedId={selectedIncidentId}
              onSelectIncident={handleSelectIncident}
              onUpdateReview={handleUpdateReview}
              onSubmitDuplicateReview={handleSubmitDuplicateReview}
            />
          )}

          {route === 'analytics' && (
            <AnalyticsPage
              incidents={incidents}
              onSelectIncident={handleSelectIncident}
            />
          )}
        </>
      )}
    </Layout>
  );
}
