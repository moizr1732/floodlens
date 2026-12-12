import { useState, type ReactNode } from 'react';
import {
  BarChart3,
  ClipboardCheck,
  FilePlus2,
  Layers,
  LayoutDashboard,
  ListFilter,
  Map as MapIcon,
  Menu,
  RotateCcw,
  Waves,
  X,
} from 'lucide-react';

export type NavRoute =
  | 'overview'
  | 'live-map'
  | 'queue'
  | 'submit'
  | 'details'
  | 'review'
  | 'analytics';

interface LayoutProps {
  activeRoute: NavRoute;
  onNavigate: (route: NavRoute) => void;
  pageTitle: string;
  unverifiedCount: number;
  onResetDemo: () => void;
  isResetting: boolean;
  children: ReactNode;
}

const NAV_ITEMS: Array<{
  id: NavRoute;
  label: string;
  Icon: typeof LayoutDashboard;
}> = [
  { id: 'overview', label: 'Overview', Icon: LayoutDashboard },
  { id: 'live-map', label: 'Live Incidents', Icon: MapIcon },
  { id: 'queue', label: 'Incident Queue', Icon: ListFilter },
  { id: 'submit', label: 'Submit Report', Icon: FilePlus2 },
  { id: 'review', label: 'Review Center', Icon: ClipboardCheck },
  { id: 'analytics', label: 'Analytics', Icon: BarChart3 },
];

export function Layout({
  activeRoute,
  onNavigate,
  pageTitle,
  unverifiedCount,
  onResetDemo,
  isResetting,
  children,
}: LayoutProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleNav = (route: NavRoute) => {
    onNavigate(route);
    setMobileOpen(false);
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0F2740] text-slate-100 select-none">
      <div className="flex items-center justify-between px-5 h-16 border-b border-white/10 shrink-0">
        <button
          type="button"
          onClick={() => handleNav('overview')}
          className="flex items-center gap-2.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F9488]"
        >
          <span className="flex items-center justify-center w-8 h-8 rounded bg-[#0F9488] text-white shrink-0">
            <Waves className="w-4 h-4" aria-hidden="true" />
          </span>
          <span className="text-lg font-bold tracking-tight text-white whitespace-nowrap">
            FloodLens
          </span>
        </button>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1.5 rounded text-slate-300 hover:text-white hover:bg-white/10"
          aria-label="Close navigation menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Primary navigation">
        {NAV_ITEMS.map(({ id, label, Icon }) => {
          const isActive =
            activeRoute === id || (activeRoute === 'details' && id === 'queue');
          return (
            <button
              key={id}
              type="button"
              onClick={() => handleNav(id)}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-md text-sm font-medium transition-colors duration-150 whitespace-nowrap ${
                isActive
                  ? 'bg-[#0F9488] text-white'
                  : 'text-slate-200 hover:bg-white/8 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{label}</span>
              </span>
              {id === 'review' && unverifiedCount > 0 && (
                <span
                  className={`text-xs font-mono tabular-nums px-1.5 py-0.5 rounded ${
                    isActive
                      ? 'bg-white/20 text-white'
                      : 'bg-white/10 text-slate-200'
                  }`}
                >
                  {unverifiedCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="px-4 py-4 border-t border-white/10 space-y-3 shrink-0">
        <div className="text-xs text-slate-300 leading-relaxed">
          <div className="flex items-center gap-1.5 font-medium text-white">
            <Layers className="w-3.5 h-3.5 text-[#0F9488] shrink-0" aria-hidden="true" />
            <span>DEMO Dataset Active</span>
          </div>
          <p className="mt-1 text-slate-300/90">
            Sample records are synthetic and marked DEMO for coordination training.
          </p>
        </div>
        <button
          type="button"
          onClick={onResetDemo}
          disabled={isResetting}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-md text-xs font-medium text-slate-200 bg-white/8 hover:bg-white/14 disabled:opacity-50 transition-colors whitespace-nowrap"
        >
          <RotateCcw className={`w-3.5 h-3.5 ${isResetting ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>{isResetting ? 'Resetting...' : 'Reset Demo Data'}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F5F7FA] text-[#0F2740]">
      {/* Desktop Fixed Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 border-r border-slate-200">
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/50"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <div className="relative w-64 max-w-[80vw] h-full z-10">{sidebarContent}</div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-16 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 -ml-2 rounded-md text-slate-600 hover:text-slate-900 hover:bg-slate-100"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="font-semibold text-slate-500 hidden sm:inline whitespace-nowrap">
                FloodLens
              </span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="text-base sm:text-lg font-semibold text-[#0F2740] truncate">
                {pageTitle}
              </h1>
            </div>
          </div>

          <div className="hidden md:flex items-center gap-2 text-xs text-slate-500 whitespace-nowrap">
            <span>Synthetic DEMO Environment</span>
            <span aria-hidden="true">·</span>
            <span>No Live Dispatch</span>
          </div>

          <div className="shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('submit')}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#0F9488] hover:bg-[#0D7F75] text-white text-sm font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FilePlus2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Submit Report</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
