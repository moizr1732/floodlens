import { useEffect, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ClipboardCheck,
  FilePlus2,
  Layers,
  LayoutDashboard,
  ListFilter,
  Loader2,
  LogIn,
  LogOut,
  Map as MapIcon,
  Menu,
  RefreshCw,
  RotateCcw,
  UserCheck,
  UserPlus,
  Waves,
  X,
} from 'lucide-react';
import {
  formatUserRoleLabel,
  getRoleBadgeClasses,
  isReviewerRole,
  type AuthModalMode,
} from './AuthModal.tsx';
import { formatRelativeTime } from './SeverityIndicator.tsx';
import type { AuthenticatedUser, UserRole } from '../types/incident.ts';

export type NavRoute =
  | 'overview'
  | 'live-map'
  | 'queue'
  | 'submit'
  | 'details'
  | 'review'
  | 'analytics';

export interface ResetFeedback {
  type: 'success' | 'error';
  message: string;
}

interface LayoutProps {
  activeRoute: NavRoute;
  onNavigate: (route: NavRoute) => void;
  pageTitle: string;
  unverifiedCount: number;
  demoCount: number;
  fieldReportCount: number;
  onRefresh: () => void;
  isRefreshing: boolean;
  lastUpdatedAt: string | null;
  onResetDemo: () => Promise<void> | void;
  isResetting: boolean;
  resetFeedback: ResetFeedback | null;
  onDismissResetFeedback: () => void;
  authUser?: AuthenticatedUser | null;
  authRole?: UserRole | null;
  authLoading?: boolean;
  onOpenAuthModal?: (mode?: AuthModalMode) => void;
  onSignOut?: () => Promise<void> | void;
  children: ReactNode;
}

interface NavGroup {
  label: string;
  items: Array<{
    id: NavRoute;
    label: string;
    Icon: typeof LayoutDashboard;
  }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Operations',
    items: [
      { id: 'overview', label: 'Overview', Icon: LayoutDashboard },
      { id: 'live-map', label: 'Live Incidents', Icon: MapIcon },
      { id: 'queue', label: 'Incident Queue', Icon: ListFilter },
    ],
  },
  {
    label: 'Intake & Triage',
    items: [
      { id: 'submit', label: 'Submit Report', Icon: FilePlus2 },
      { id: 'review', label: 'Review Center', Icon: ClipboardCheck },
    ],
  },
  {
    label: 'Intelligence',
    items: [{ id: 'analytics', label: 'Analytics', Icon: BarChart3 }],
  },
];

export function Layout({
  activeRoute,
  onNavigate,
  pageTitle,
  unverifiedCount,
  demoCount,
  fieldReportCount,
  onRefresh,
  isRefreshing,
  lastUpdatedAt,
  onResetDemo,
  isResetting,
  resetFeedback,
  onDismissResetFeedback,
  authUser = null,
  authRole = null,
  authLoading = false,
  onOpenAuthModal,
  onSignOut,
  children,
}: LayoutProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const canResetDemo = Boolean(authUser) && isReviewerRole(authRole);

  // Dismiss mobile drawer with Escape key
  useEffect(() => {
    if (!mobileOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileOpen]);

  const handleNav = (route: NavRoute) => {
    onNavigate(route);
    setMobileOpen(false);
  };

  const handleConfirmReset = async () => {
    setConfirmingReset(false);
    await onResetDemo();
  };

  const handleHeaderSignOut = async () => {
    if (!onSignOut || signingOut) return;
    setSigningOut(true);
    try {
      await onSignOut();
    } finally {
      setSigningOut(false);
    }
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0F2740] text-slate-100 select-none">
      {/* Brand Lockup */}
      <div className="flex items-center justify-between px-5 h-16 border-b border-white/10 shrink-0">
        <button
          type="button"
          onClick={() => handleNav('overview')}
          className="flex items-center gap-3 text-left min-w-0 cursor-pointer"
        >
          <span className="flex items-center justify-center w-9 h-9 rounded-lg bg-[#0F9488] text-white shrink-0">
            <Waves className="w-5 h-5" aria-hidden="true" />
          </span>
          <span className="min-w-0">
            <span className="block text-base font-bold tracking-tight text-white leading-tight whitespace-nowrap">
              FloodLens
            </span>
            <span className="block text-[11px] font-medium text-slate-300/90 leading-tight whitespace-nowrap">
              Emergency Intelligence
            </span>
          </span>
        </button>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-2 rounded-md text-slate-300 hover:text-white hover:bg-[#173A59] transition-colors cursor-pointer"
          aria-label="Close navigation menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Grouped Navigation */}
      <nav
        className="flex-1 px-3 py-5 space-y-5 overflow-y-auto fl-scroll"
        aria-label="Primary navigation"
      >
        {NAV_GROUPS.map((group) => (
          <div key={group.label}>
            <div className="px-3 mb-2 text-[11px] font-semibold text-slate-400 tracking-wide">
              {group.label}
            </div>
            <div className="space-y-1">
              {group.items.map(({ id, label, Icon }) => {
                const isActive =
                  activeRoute === id || (activeRoute === 'details' && id === 'queue');
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleNav(id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-colors duration-150 whitespace-nowrap cursor-pointer ${
                      isActive
                        ? 'bg-[#0F9488] text-white'
                        : 'text-slate-200 hover:bg-[#173A59] hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          isActive ? 'text-white' : 'text-slate-300'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{label}</span>
                    </span>
                    {id === 'review' && unverifiedCount > 0 && (
                      <span
                        className={`text-xs font-mono font-semibold tabular-nums px-1.5 py-0.5 rounded ${
                          isActive
                            ? 'bg-white/20 text-white'
                            : 'bg-[#173A59] text-slate-100'
                        }`}
                      >
                        {unverifiedCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Mobile Account Quick Access + Dataset Transparency */}
      <div className="p-4 border-t border-white/10 shrink-0 space-y-3">
        {/* Visible inside mobile drawer so phone users can Sign Up / Sign In / View Account effortlessly */}
        {!authLoading && (
          <div className="lg:hidden rounded-lg bg-[#173A59] p-3 border border-white/10">
            {authUser ? (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white truncate">
                      {authUser.displayName || authUser.email || authUser.uid}
                    </p>
                    <p className="text-[11px] text-[#5EEAD4] font-medium">
                      {formatUserRoleLabel(authRole)} account
                    </p>
                  </div>
                  {onOpenAuthModal && (
                    <button
                      type="button"
                      onClick={() => {
                        setMobileOpen(false);
                        onOpenAuthModal('signin');
                      }}
                      className="px-2.5 py-1.5 rounded-md bg-[#0F2740] hover:bg-[#0B1D30] text-xs font-medium text-white shrink-0 cursor-pointer"
                    >
                      Account
                    </button>
                  )}
                </div>
                {onSignOut && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileOpen(false);
                      void handleHeaderSignOut();
                    }}
                    disabled={signingOut}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border border-white/15 bg-[#0F2740] hover:bg-[#0B1D30] text-xs font-semibold text-slate-100 disabled:opacity-50 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{signingOut ? 'Signing Out...' : 'Sign Out'}</span>
                  </button>
                )}
              </div>
            ) : (
              onOpenAuthModal && (
                <div className="space-y-2">
                  <p className="text-[11px] text-slate-200 leading-snug">
                    Sign in or create a free account to submit flood reports and use AI Copilot.
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setMobileOpen(false);
                        onOpenAuthModal('signin');
                      }}
                      className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-md bg-[#0F2740] hover:bg-[#0B1D30] text-xs font-semibold text-white border border-white/10 cursor-pointer"
                    >
                      <LogIn className="w-3.5 h-3.5 text-[#5EEAD4]" aria-hidden="true" />
                      <span>Sign In</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileOpen(false);
                        onOpenAuthModal('signup');
                      }}
                      className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-md bg-[#0F9488] hover:bg-[#0D7F75] text-xs font-semibold text-white cursor-pointer"
                    >
                      <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Sign Up</span>
                    </button>
                  </div>
                </div>
              )
            )}
          </div>
        )}

        <div className="rounded-lg bg-[#173A59] p-3.5 space-y-3 border border-white/8">
          <div className="text-xs text-slate-200 leading-relaxed">
            <div className="flex items-center gap-2 font-semibold text-white">
              <Layers className="w-3.5 h-3.5 text-[#5EEAD4] shrink-0" aria-hidden="true" />
              <span>Workspace Dataset</span>
            </div>
            <p className="mt-1.5 text-[11px] text-slate-200/90 tabular-nums">
              {demoCount} synthetic DEMO · {fieldReportCount} Field Report
              {fieldReportCount === 1 ? '' : 's'}
            </p>
            <p className="mt-1 text-[11px] text-slate-300/80 leading-relaxed">
              DEMO entries are labeled synthetic records; no live emergency dispatch is triggered.
            </p>
          </div>

          {resetFeedback && (
            <div
              role={resetFeedback.type === 'error' ? 'alert' : 'status'}
              className={`rounded-md p-2.5 text-[11px] leading-relaxed flex items-start justify-between gap-2 border ${
                resetFeedback.type === 'error'
                  ? 'bg-red-950/60 border-red-400/35 text-red-100'
                  : 'bg-teal-950/60 border-teal-400/35 text-teal-100'
              }`}
            >
              <span className="flex items-start gap-1.5 min-w-0">
                {resetFeedback.type === 'error' ? (
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-300" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-teal-300" aria-hidden="true" />
                )}
                <span>{resetFeedback.message}</span>
              </span>
              <button
                type="button"
                onClick={onDismissResetFeedback}
                className="p-0.5 text-slate-300 hover:text-white shrink-0 cursor-pointer"
                aria-label="Dismiss reset notification"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {canResetDemo ? (
            confirmingReset ? (
              <div className="space-y-2 pt-1 border-t border-white/10">
                <p className="text-[11px] text-amber-200 leading-snug">
                  Restore baseline synthetic DEMO records? Submitted field reports may be overwritten.
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmingReset(false)}
                    disabled={isResetting}
                    className="px-2.5 py-1.5 rounded-md text-xs font-medium text-slate-200 bg-[#0F2740] hover:bg-[#0B1D30] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleConfirmReset()}
                    disabled={isResetting}
                    className="px-2.5 py-1.5 rounded-md text-xs font-medium text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {isResetting ? 'Resetting...' : 'Confirm'}
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onDismissResetFeedback();
                  setConfirmingReset(true);
                }}
                disabled={isResetting}
                className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-md text-xs font-medium text-slate-100 bg-[#0F2740] hover:bg-[#0B1D30] border border-white/10 disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
              >
                <RotateCcw
                  className={`w-3.5 h-3.5 ${isResetting ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>{isResetting ? 'Resetting...' : 'Reset Demo Data'}</span>
              </button>
            )
          ) : (
            <div className="pt-2 border-t border-white/10 flex items-center justify-between gap-2 text-[11px] text-slate-300/90">
              <span>Reviewer access required for demo reset.</span>
              {!authUser && onOpenAuthModal && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileOpen(false);
                    onOpenAuthModal('signin');
                  }}
                  className="font-semibold text-[#5EEAD4] hover:text-white whitespace-nowrap cursor-pointer"
                >
                  Sign In
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F5F7FA] text-[#0F2740]">
      {/* Desktop Fixed Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 border-r border-[#173A59]/20">
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile Drawer Overlay with Escape dismissal and smooth compositor transitions */}
      <AnimatePresence>
        {mobileOpen && (
          <div
            className="fixed inset-0 z-50 lg:hidden flex"
            role="dialog"
            aria-modal="true"
            aria-label="Navigation menu"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="fixed inset-0 bg-[#0B1D30]/60 backdrop-blur-[1px]"
              onClick={() => setMobileOpen(false)}
              aria-hidden="true"
            />
            <motion.div
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="relative w-72 max-w-[82vw] h-full z-10 shadow-xl"
            >
              {sidebarContent}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-16 bg-white/95 backdrop-blur-xs border-b border-slate-200/90 px-3 sm:px-6 lg:px-8 flex items-center justify-between gap-2 sm:gap-4">
          {/* Left Zone: Mobile menu + Breadcrumb */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden inline-flex items-center justify-center w-10 h-10 -ml-1 rounded-lg text-slate-600 hover:text-[#0F2740] hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
              aria-label="Open navigation menu"
              aria-expanded={mobileOpen}
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="font-semibold text-slate-400 hidden md:inline whitespace-nowrap">
                FloodLens
              </span>
              <span className="text-slate-300 hidden md:inline" aria-hidden="true">
                /
              </span>
              <h1 className="text-sm sm:text-lg font-bold text-[#0F2740] truncate">
                {pageTitle}
              </h1>
            </div>
          </div>

          {/* Right Zone: Manual Refresh + Primary Action + Compact Auth Control */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={onRefresh}
              disabled={isRefreshing}
              title={
                lastUpdatedAt
                  ? `Refresh incidents (last synced ${formatRelativeTime(lastUpdatedAt)})`
                  : 'Refresh incidents from server'
              }
              aria-label="Refresh incident data"
              className="inline-flex items-center justify-center gap-1.5 min-w-[40px] h-10 px-2.5 sm:px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[#0F2740] text-xs sm:text-sm font-medium disabled:opacity-50 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw
                className={`w-4 h-4 text-slate-500 shrink-0 ${
                  isRefreshing ? 'animate-spin text-[#0F9488]' : ''
                }`}
                aria-hidden="true"
              />
              <span className="hidden md:inline">
                {isRefreshing ? 'Refreshing...' : 'Refresh'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('submit')}
              aria-label="Submit flood report"
              className="inline-flex items-center justify-center gap-1.5 sm:gap-2 h-10 px-3 sm:px-4 rounded-lg bg-[#0F9488] hover:bg-[#0D7F75] text-white text-xs sm:text-sm font-semibold transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FilePlus2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="sm:hidden">Report</span>
              <span className="hidden sm:inline">Submit Report</span>
            </button>

            {/* Compact Sign In / Account Control */}
            {authLoading ? (
              <span
                role="status"
                aria-label="Checking authentication status"
                className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg border border-slate-200 bg-slate-50 text-slate-500 text-xs font-medium whitespace-nowrap shrink-0"
              >
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0F9488]" aria-hidden="true" />
                <span className="hidden sm:inline">Auth...</span>
              </span>
            ) : authUser ? (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onOpenAuthModal?.('signin')}
                  title={`Signed in as ${authUser.email || authUser.uid} (${formatUserRoleLabel(authRole)})`}
                  aria-label={`Account: ${authUser.email || authUser.uid}, role ${formatUserRoleLabel(authRole)}`}
                  className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs text-[#0F2740] transition-colors cursor-pointer max-w-[200px] sm:max-w-[250px]"
                >
                  <UserCheck className="w-3.5 h-3.5 text-[#0F9488] shrink-0" aria-hidden="true" />
                  <span className="hidden sm:inline font-medium truncate">
                    {authUser.email || authUser.displayName || authUser.uid}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold leading-none shrink-0 ${getRoleBadgeClasses(
                      authRole
                    )}`}
                  >
                    {formatUserRoleLabel(authRole)}
                  </span>
                </button>
                {onSignOut && (
                  <button
                    type="button"
                    onClick={() => void handleHeaderSignOut()}
                    disabled={signingOut}
                    title="Sign out"
                    aria-label="Sign out"
                    className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 hover:text-[#0F2740] text-xs font-medium disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {signingOut ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span className="hidden xl:inline">Sign Out</span>
                  </button>
                )}
              </div>
            ) : (
              onOpenAuthModal && (
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenAuthModal('signin')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[#0F2740] text-xs sm:text-sm font-semibold transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <LogIn className="w-4 h-4 text-[#0F9488] shrink-0" aria-hidden="true" />
                    <span>Sign In</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenAuthModal('signup')}
                    className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0F2740] hover:bg-[#173A59] text-white text-xs sm:text-sm font-semibold transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <UserPlus className="w-4 h-4 text-[#5EEAD4] shrink-0" aria-hidden="true" />
                    <span>Sign Up</span>
                  </button>
                </div>
              )
            )}
          </div>
        </header>

        <main className="flex-1 px-4 pt-4 pb-24 sm:px-6 sm:pt-6 sm:pb-24 lg:px-8 lg:pt-8 lg:pb-20 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
