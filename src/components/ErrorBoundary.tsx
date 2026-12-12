import { Component, Fragment, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, LayoutDashboard, RotateCcw, Waves } from 'lucide-react';

export interface ErrorBoundaryProps {
  children: ReactNode;
  onReset?: () => void;
  onReturnToDashboard?: () => void;
  fallback?: ReactNode;
}

export interface ErrorBoundaryState {
  hasError: boolean;
  errorReference: string | null;
  resetCount: number;
}

export function createSafeErrorReference(): string {
  const timePart = (Date.now() % 1_679_616).toString(36).toUpperCase().padStart(4, '0');
  const randomPart = Math.floor(Math.random() * 1296)
    .toString(36)
    .toUpperCase()
    .padStart(2, '0');
  return `FL-UI-${timePart}${randomPart}`;
}

function getSanitizedErrorName(error: unknown): string {
  if (
    error &&
    typeof error === 'object' &&
    typeof (error as { name?: unknown }).name === 'string' &&
    /^[A-Za-z][A-Za-z0-9_]{0,40}$/.test((error as { name: string }).name)
  ) {
    return (error as { name: string }).name;
  }
  return 'RenderError';
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorReference: null,
      resetCount: 0,
    };
  }

  static getDerivedStateFromError(_error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      errorReference: createSafeErrorReference(),
    };
  }

  componentDidCatch(error: Error, _errorInfo: ErrorInfo): void {
    // Log only a sanitized category and non-sensitive client reference (never raw messages, stacks, or keys).
    const safeErrorName = getSanitizedErrorName(error);
    const refId = this.state.errorReference ?? 'FL-UI';
    console.error(`[FloodLens][ErrorBoundary] Interface error captured (${refId}): ${safeErrorName}`);
  }

  handleReset = (): void => {
    this.setState((prev) => ({
      hasError: false,
      errorReference: null,
      resetCount: prev.resetCount + 1,
    }));
    this.props.onReset?.();
  };

  handleReturnToDashboard = (): void => {
    this.setState((prev) => ({
      hasError: false,
      errorReference: null,
      resetCount: prev.resetCount + 1,
    }));
    this.props.onReturnToDashboard?.();
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return <Fragment key={this.state.resetCount}>{this.props.children}</Fragment>;
    }

    if (this.props.fallback !== undefined) {
      return this.props.fallback;
    }

    const { errorReference } = this.state;
    const { onReturnToDashboard } = this.props;

    return (
      <div className="min-h-screen bg-[#F5F7FA] text-[#0F2740] flex flex-col">
        <header className="bg-[#0F2740] border-b border-[#173A59] px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="flex items-center justify-center w-9 h-9 rounded-lg bg-[#0F9488] text-white shrink-0">
              <Waves className="w-5 h-5" aria-hidden="true" />
            </span>
            <div>
              <span className="block text-base font-bold tracking-tight text-white leading-tight">
                FloodLens
              </span>
              <span className="block text-[11px] font-medium text-slate-300/90 leading-tight">
                Emergency Intelligence
              </span>
            </div>
          </div>
          <span className="text-xs font-medium text-slate-300">Interface Recovery</span>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <section
            role="alert"
            aria-live="assertive"
            aria-labelledby="floodlens-error-heading"
            className="w-full max-w-lg bg-white border border-slate-200/90 rounded-2xl shadow-sm overflow-hidden"
          >
            <div className="h-1.5 bg-[#0F9488]" aria-hidden="true" />

            <div className="p-6 sm:p-8 space-y-5">
              <div className="flex items-start gap-4">
                <span className="flex items-center justify-center w-11 h-11 rounded-xl bg-amber-50 border border-amber-200/90 text-amber-700 shrink-0">
                  <AlertTriangle className="w-5 h-5" aria-hidden="true" />
                </span>
                <div className="space-y-1.5 min-w-0">
                  <h1
                    id="floodlens-error-heading"
                    className="text-xl font-bold tracking-tight text-[#0F2740]"
                  >
                    Something went wrong
                  </h1>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    An unexpected interface error occurred while rendering this view. Your saved
                    incident records were not modified.
                  </p>
                </div>
              </div>

              {errorReference && (
                <div className="rounded-lg bg-[#F5F7FA] border border-slate-200/80 px-4 py-3 flex items-center justify-between gap-3 text-xs">
                  <span className="font-medium text-slate-500">Error Reference</span>
                  <code className="font-mono font-semibold text-[#0F2740]">{errorReference}</code>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={this.handleReset}
                  aria-label="Try again and re-render the FloodLens interface"
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#0F9488] hover:bg-[#0D7F75] text-white text-sm font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F9488]"
                >
                  <RotateCcw className="w-4 h-4" aria-hidden="true" />
                  <span>Try Again</span>
                </button>

                {onReturnToDashboard && (
                  <button
                    type="button"
                    onClick={this.handleReturnToDashboard}
                    aria-label="Return to FloodLens dashboard"
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[#0F2740] text-sm font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F9488]"
                  >
                    <LayoutDashboard className="w-4 h-4 text-[#173A59]" aria-hidden="true" />
                    <span>Return to Dashboard</span>
                  </button>
                )}
              </div>
            </div>
          </section>
        </main>
      </div>
    );
  }
}
