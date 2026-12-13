import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  ArrowUpRight,
  CornerDownLeft,
  Info,
  Loader2,
  Lock,
  LogIn,
  MessageSquareText,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  COPILOT_QUOTA_ERROR_MESSAGE,
  CopilotApiError,
  sendCopilotMessage,
} from '../services/incidentApi.ts';
import { getSeverityColor } from './SeverityIndicator.tsx';
import type { CopilotHistoryMessage, Incident } from '../types/incident.ts';

export const COPILOT_SUGGESTED_QUESTIONS: readonly string[] = [
  'Which incidents need urgent attention?',
  'Show critical Field Reports.',
  'Which incidents remain unverified?',
  'Summarize possible duplicate reports.',
  'What are the main evidence gaps?',
];

const MAX_INPUT_LENGTH = 1000;
const MAX_HISTORY_TURNS = 8;
const MAX_HISTORY_ITEM_LENGTH = 1800;

function trimHistoryContent(value: string, maxLen: number = MAX_HISTORY_ITEM_LENGTH): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxLen) return trimmed;
  const sliceLimit = maxLen - 1;
  const sliced = trimmed.slice(0, sliceLimit);
  const lastSpace = sliced.lastIndexOf(' ');
  const cleanCut =
    lastSpace > Math.floor(sliceLimit * 0.75) ? sliced.slice(0, lastSpace) : sliced;
  return `${cleanCut.trimEnd()}…`;
}

interface ChatMessageItem {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  referencedIncidentIds?: string[];
  incidentCountAnalyzed?: number;
  generatedAt?: string;
  timestamp: string;
}

interface CopilotDrawerProps {
  incidents: Incident[];
  geminiConfigured: boolean;
  onSelectIncident: (id: string) => void;
  defaultOpen?: boolean;
  isOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  isAuthenticated?: boolean;
  onRequireAuth?: () => void;
}

function formatMessageTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/**
 * Safely renders plain-text assistant responses as React paragraph and bullet elements
 * without any raw HTML injection.
 */
function FormattedAnswerText({ text }: { text?: string | null }) {
  const safeText = typeof text === 'string' ? text : '';
  const lines = safeText.split(/\r?\n/);

  return (
    <div className="space-y-1.5 text-[13px] leading-relaxed text-[#0F2740] break-words">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) {
          return <div key={idx} className="h-1" aria-hidden="true" />;
        }

        const bulletMatch = line.match(/^[-•*]\s+(.*)$/);
        if (bulletMatch) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-0.5">
              <span
                className="w-1.5 h-1.5 rounded-full bg-[#0F9488] shrink-0 mt-[7px]"
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1">{bulletMatch[1]}</span>
            </div>
          );
        }

        return (
          <p key={idx} className="whitespace-pre-wrap">
            {line}
          </p>
        );
      })}
    </div>
  );
}

export function CopilotDrawer({
  incidents,
  geminiConfigured,
  onSelectIncident,
  defaultOpen = false,
  isOpen,
  onOpenChange,
  isAuthenticated = false,
  onRequireAuth,
}: CopilotDrawerProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const open = isOpen !== undefined ? isOpen : uncontrolledOpen;
  const setOpen = useCallback(
    (next: boolean) => {
      if (isOpen === undefined) {
        setUncontrolledOpen(next);
      }
      onOpenChange?.(next);
    },
    [isOpen, onOpenChange]
  );
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorState, setErrorState] = useState<{
    message: string;
    retryPrompt: string;
    isQuotaLimit: boolean;
  } | null>(null);

  const launcherRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollEndRef = useRef<HTMLDivElement>(null);
  const inFlightRef = useRef(false);

  const incidentsById = useMemo(
    () => new Map(incidents.map((inc) => [inc.id, inc])),
    [incidents]
  );

  const demoCount = useMemo(() => incidents.filter((i) => i.isDemo).length, [incidents]);
  const fieldCount = incidents.length - demoCount;

  const closeDrawer = useCallback(() => {
    setOpen(false);
    // Return keyboard focus to the floating launcher button
    requestAnimationFrame(() => {
      launcherRef.current?.focus();
    });
  }, [setOpen]);

  // Escape-key dismissal when open
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeDrawer();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, closeDrawer]);

  // Focus text input when opened
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [open]);

  // Auto-scroll conversation log when new messages or loading state appear
  useEffect(() => {
    if (!open) return;
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [open, messages.length, loading, errorState]);

  const sendQuestion = useCallback(
    async (rawQuestion: string, options?: { isRetry?: boolean }) => {
      if (!isAuthenticated) {
        onRequireAuth?.();
        return;
      }

      const trimmed = rawQuestion.trim();
      if (!trimmed || inFlightRef.current) return;

      if (trimmed.length > MAX_INPUT_LENGTH) {
        setErrorState({
          message: `Question must not exceed ${MAX_INPUT_LENGTH} characters.`,
          retryPrompt: trimmed.slice(0, MAX_INPUT_LENGTH),
          isQuotaLimit: false,
        });
        return;
      }

      inFlightRef.current = true;
      setLoading(true);
      setErrorState(null);

      // Build bounded history snapshot prior to this question (excluding duplicate retry prompt and empty items)
      const historyToSend: CopilotHistoryMessage[] = (
        options?.isRetry &&
        messages.length > 0 &&
        messages[messages.length - 1].role === 'user' &&
        messages[messages.length - 1].content === trimmed
          ? messages.slice(0, -1)
          : messages
      )
        .filter((m) => typeof m.content === 'string' && m.content.trim().length > 0)
        .slice(-MAX_HISTORY_TURNS)
        .map((m) => ({
          role: m.role,
          content: trimHistoryContent(m.content, MAX_HISTORY_ITEM_LENGTH),
        }));

      if (!options?.isRetry) {
        const userMessage: ChatMessageItem = {
          id: `usr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role: 'user',
          content: trimmed,
          timestamp: new Date().toISOString(),
        };
        setMessages((prev) => [...prev, userMessage]);
        setInputValue('');
      }

      try {
        const response = await sendCopilotMessage({
          message: trimmed,
          history: historyToSend,
        });

        const answerText = typeof response?.answer === 'string' ? response.answer.trim() : '';
        if (!answerText) {
          throw new Error('Copilot returned an empty response. Please try again.');
        }

        const assistantMessage: ChatMessageItem = {
          id: `ast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role: 'assistant',
          content: answerText,
          referencedIncidentIds: Array.isArray(response.referencedIncidentIds)
            ? response.referencedIncidentIds.filter((id): id is string => typeof id === 'string')
            : [],
          incidentCountAnalyzed: response.incidentCountAnalyzed,
          generatedAt: response.generatedAt,
          timestamp: response.generatedAt || new Date().toISOString(),
        };
        setMessages((prev) => [...prev, assistantMessage]);
      } catch (err) {
        const isQuotaLimit =
          err instanceof CopilotApiError &&
          (err.status === 429 || err.code === 'GEMINI_RATE_LIMITED');
        const message = isQuotaLimit
          ? COPILOT_QUOTA_ERROR_MESSAGE
          : err instanceof Error
            ? err.message
            : 'Unable to reach FloodLens Intelligence Copilot. Please try again.';
        setErrorState({
          message,
          retryPrompt: trimmed,
          isQuotaLimit,
        });
      } finally {
        inFlightRef.current = false;
        setLoading(false);
      }
    },
    [isAuthenticated, messages, onRequireAuth]
  );

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendQuestion(inputValue);
  };

  const handleTextareaKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (isAuthenticated && inputValue.trim().length > 0 && !loading) {
        void sendQuestion(inputValue);
      }
    }
  };

  const handleClearConversation = () => {
    if (loading) return;
    setMessages([]);
    setErrorState(null);
    inputRef.current?.focus();
  };

  const handleIncidentClick = (incidentId: string) => {
    onSelectIncident(incidentId);
    setOpen(false);
  };

  return (
    <>
      {/* Global Floating Copilot Launcher */}
      {!open && (
        <button
          ref={launcherRef}
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open FloodLens Intelligence Copilot"
          aria-haspopup="dialog"
          aria-expanded={open}
          className="fixed bottom-4 right-4 sm:bottom-5 sm:right-5 z-40 inline-flex items-center gap-2.5 pl-3 pr-3.5 sm:pl-3.5 sm:pr-4 py-2.5 sm:py-3 min-h-[44px] rounded-xl bg-[#0F2740] hover:bg-[#173A59] text-white border border-white/15 shadow-lg shadow-[#0F2740]/25 transition-colors duration-150 cursor-pointer"
        >
          <span className="flex items-center justify-center w-8 h-8 rounded-lg bg-[#0F9488] text-white shrink-0">
            <Sparkles className="w-4 h-4" aria-hidden="true" />
          </span>
          <span className="text-left leading-tight">
            <span className="block text-xs sm:text-sm font-semibold tracking-tight whitespace-nowrap">
              AI Copilot
            </span>
            <span className="hidden sm:block text-[10px] text-slate-300 font-medium whitespace-nowrap">
              FloodLens Intelligence
            </span>
          </span>
        </button>
      )}

      {/* Slide-Over Chat Drawer */}
      <AnimatePresence>
        {open && (
          <div
            className="fixed inset-0 z-50 flex justify-end"
            role="dialog"
            aria-modal="true"
            aria-label="FloodLens Intelligence Copilot"
          >
            {/* Backdrop */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={closeDrawer}
              className="fixed inset-0 bg-[#0B1D30]/55 backdrop-blur-[1px]"
              aria-hidden="true"
            />

            {/* Right-Side Panel (full-screen on mobile, 456px drawer on tablet/desktop) */}
            <motion.aside
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="relative z-10 w-full sm:w-[456px] max-w-full h-[100dvh] bg-[#F5F7FA] border-l border-[#173A59]/20 shadow-2xl flex flex-col"
            >
              {/* Navy Brand Header */}
              <div className="bg-[#0F2740] text-white px-4 sm:px-5 py-3.5 border-b border-white/10 shrink-0">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="flex items-center justify-center w-9 h-9 rounded-lg bg-[#0F9488] text-white shrink-0">
                      <Sparkles className="w-4 h-4" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <h2 className="text-sm sm:text-base font-bold tracking-tight text-white truncate">
                        FloodLens Intelligence
                      </h2>
                      <p className="text-[11px] text-slate-300 truncate">
                        Advisory Copilot · Read-Only · {incidents.length} record
                        {incidents.length === 1 ? '' : 's'}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={handleClearConversation}
                      disabled={loading || (messages.length === 0 && !errorState)}
                      title="Clear conversation"
                      aria-label="Clear conversation"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-200 hover:text-white hover:bg-[#173A59] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span className="hidden sm:inline">Clear</span>
                    </button>
                    <button
                      type="button"
                      onClick={closeDrawer}
                      aria-label="Close Copilot panel"
                      className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-[#173A59] transition-colors cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Advisory & Configuration Strip */}
              <div className="px-4 sm:px-5 py-2.5 bg-white border-b border-slate-200/90 flex items-center justify-between gap-2 text-[11px] text-slate-600 shrink-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <ShieldAlert
                    className="w-3.5 h-3.5 text-[#0F9488] shrink-0"
                    aria-hidden="true"
                  />
                  <span className="truncate">
                    Advisory triage only · {fieldCount} Field Report{fieldCount === 1 ? '' : 's'} ·{' '}
                    {demoCount} DEMO
                  </span>
                </div>
                <span className="font-mono text-[10px] text-slate-500 uppercase tracking-wider shrink-0">
                  Esc to close
                </span>
              </div>

              {!isAuthenticated && (
                <div
                  role="status"
                  className="mx-4 sm:mx-5 mt-3 rounded-lg bg-amber-50 border border-amber-200 px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-xs text-amber-950 shrink-0"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                    <p className="leading-relaxed">
                      Sign in as a citizen or reviewer to ask FloodLens Copilot questions.
                    </p>
                  </div>
                  {onRequireAuth && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onRequireAuth();
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#0F2740] hover:bg-[#173A59] text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Sign In</span>
                    </button>
                  )}
                </div>
              )}

              {!geminiConfigured && (
                <div
                  role="status"
                  className="mx-4 sm:mx-5 mt-3 rounded-lg bg-amber-50 border border-amber-200 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-amber-900 shrink-0"
                >
                  <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <p className="leading-relaxed">
                    Gemini API is not currently configured on the server. Copilot responses will be
                    unavailable until a server API key secret is configured.
                  </p>
                </div>
              )}

              {/* Scrollable Conversation Area */}
              <div
                className="flex-1 overflow-y-auto fl-scroll px-4 sm:px-5 py-4 space-y-4"
                aria-live="polite"
              >
                {/* Welcome Card */}
                <div className="bg-white border border-slate-200/90 rounded-xl p-4 space-y-3">
                  <div className="flex items-start gap-2.5">
                    <span className="flex items-center justify-center w-7 h-7 rounded-lg bg-[#0F9488]/10 text-[#0F9488] shrink-0 mt-0.5">
                      <MessageSquareText className="w-4 h-4" aria-hidden="true" />
                    </span>
                    <div className="space-y-1 min-w-0">
                      <p className="text-xs font-bold text-[#0F2740]">
                        Welcome to FloodLens Intelligence Copilot
                      </p>
                      <p className="text-xs text-slate-600 leading-relaxed">
                        Ask questions about current incident records in Firestore. I can prioritize
                        unverified reports, distinguish Field Reports from synthetic DEMO data,
                        summarize duplicate candidates, and flag evidence gaps. I cannot verify
                        incidents, edit records, or dispatch responders.
                      </p>
                    </div>
                  </div>

                  {/* Suggested Questions */}
                  <div className="pt-2 border-t border-slate-100 space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Suggested Questions
                    </p>
                    <div className="flex flex-col gap-1.5">
                      {COPILOT_SUGGESTED_QUESTIONS.map((question) => (
                        <button
                          key={question}
                          type="button"
                          disabled={loading || !isAuthenticated}
                          onClick={() => void sendQuestion(question)}
                          className="w-full text-left px-3 py-2 rounded-lg bg-[#F5F7FA] hover:bg-[#0F9488]/10 border border-slate-200/90 hover:border-[#0F9488]/40 text-xs font-medium text-[#0F2740] transition-colors flex items-center justify-between gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                        >
                          <span className="min-w-0">{question}</span>
                          <ArrowUpRight
                            className="w-3.5 h-3.5 text-[#0F9488] shrink-0"
                            aria-hidden="true"
                          />
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Conversation History Bubbles */}
                {messages.map((msg) => {
                  if (msg.role === 'user') {
                    return (
                      <div key={msg.id} className="flex justify-end">
                        <div className="max-w-[88%] rounded-xl rounded-tr-xs bg-[#0F2740] text-white px-3.5 py-2.5 shadow-xs space-y-1">
                          <p className="text-[13px] leading-relaxed whitespace-pre-wrap break-words">
                            {msg.content}
                          </p>
                          <p className="text-[10px] text-slate-300/80 text-right tabular-nums">
                            {formatMessageTime(msg.timestamp)}
                          </p>
                        </div>
                      </div>
                    );
                  }

                  const linkedIncidents = (msg.referencedIncidentIds ?? [])
                    .map((id) => ({ id, record: incidentsById.get(id) }))
                    .filter((item) => Boolean(item.id));

                  return (
                    <div key={msg.id} className="flex justify-start">
                      <div className="max-w-[95%] w-full rounded-xl rounded-tl-xs bg-white border border-slate-200/90 px-4 py-3 shadow-xs space-y-3">
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                          <span className="font-semibold text-[#0F2740] flex items-center gap-1.5">
                            <Sparkles className="w-3.5 h-3.5 text-[#0F9488]" aria-hidden="true" />
                            <span>FloodLens Copilot</span>
                          </span>
                          <span className="font-mono text-[10px] tabular-nums">
                            {formatMessageTime(msg.timestamp)}
                          </span>
                        </div>

                        <FormattedAnswerText text={msg.content} />

                        {/* Clickable Referenced Incident Links */}
                        {linkedIncidents.length > 0 && (
                          <div className="pt-2.5 border-t border-slate-100 space-y-1.5">
                            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                              Referenced Incidents ({linkedIncidents.length})
                            </p>
                            <div className="space-y-1.5">
                              {linkedIncidents.map(({ id, record }) => (
                                <button
                                  key={id}
                                  type="button"
                                  onClick={() => handleIncidentClick(id)}
                                  className="w-full text-left px-2.5 py-2 rounded-lg bg-[#F5F7FA] hover:bg-[#0F9488]/10 border border-slate-200/90 hover:border-[#0F9488]/40 transition-colors flex items-center justify-between gap-2 cursor-pointer"
                                >
                                  <div className="min-w-0 flex items-center gap-2">
                                    {record && (
                                      <span
                                        className="w-2 h-2 rounded-full shrink-0"
                                        style={{
                                          backgroundColor: getSeverityColor(record.severity),
                                        }}
                                        aria-hidden="true"
                                      />
                                    )}
                                    <div className="min-w-0">
                                      <div className="flex items-center gap-1.5">
                                        <span className="font-mono text-[11px] font-semibold text-[#0F2740]">
                                          {id}
                                        </span>
                                        {record && (
                                          <span
                                            className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                                              record.isDemo
                                                ? 'bg-slate-200/80 text-slate-700'
                                                : 'bg-[#0F9488]/15 text-[#0F9488]'
                                            }`}
                                          >
                                            {record.isDemo ? 'DEMO' : 'Field'}
                                          </span>
                                        )}
                                      </div>
                                      {record && (
                                        <p className="text-[11px] text-slate-600 truncate">
                                          {record.title}
                                        </p>
                                      )}
                                    </div>
                                  </div>
                                  <ArrowUpRight
                                    className="w-3.5 h-3.5 text-[#0F9488] shrink-0"
                                    aria-hidden="true"
                                  />
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {typeof msg.incidentCountAnalyzed === 'number' && (
                          <p className="text-[10px] text-slate-400">
                            Advisory analysis grounded in {msg.incidentCountAnalyzed} current
                            incident record{msg.incidentCountAnalyzed === 1 ? '' : 's'}. Human
                            review required for verification.
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}

                {/* Loading Indicator */}
                {loading && (
                  <div
                    role="status"
                    aria-label="FloodLens Copilot is generating a response"
                    className="flex justify-start"
                  >
                    <div className="rounded-xl rounded-tl-xs bg-white border border-slate-200/90 px-4 py-3 flex items-center gap-2.5 text-xs text-slate-600 shadow-xs">
                      <Loader2
                        className="w-4 h-4 text-[#0F9488] animate-spin shrink-0"
                        aria-hidden="true"
                      />
                      <span>Reviewing current Firestore incident records with Gemini…</span>
                    </div>
                  </div>
                )}

                {/* Error & Usage-Limit Card */}
                {errorState && !loading && (
                  <div
                    role="alert"
                    className={`rounded-xl border p-3.5 space-y-2.5 text-xs ${
                      errorState.isQuotaLimit
                        ? 'bg-amber-50 border-amber-200 text-amber-950'
                        : 'bg-red-50 border-red-200 text-red-900'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      {errorState.isQuotaLimit ? (
                        <Info
                          className="w-4 h-4 text-amber-700 shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                      ) : (
                        <AlertCircle
                          className="w-4 h-4 text-red-600 shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                      )}
                      <div className="min-w-0 space-y-0.5">
                        {!errorState.isQuotaLimit && (
                          <p className="font-semibold text-red-950">Copilot request failed</p>
                        )}
                        <p
                          className={`leading-relaxed ${
                            errorState.isQuotaLimit ? 'text-amber-900 font-medium' : 'text-red-800'
                          }`}
                        >
                          {errorState.message}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {!errorState.isQuotaLimit && (
                        <button
                          type="button"
                          onClick={() =>
                            void sendQuestion(errorState.retryPrompt, { isRetry: true })
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-red-200 hover:bg-red-100/60 text-xs font-semibold text-red-800 transition-colors cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Retry Question</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setErrorState(null)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                          errorState.isQuotaLimit
                            ? 'text-amber-800 hover:bg-amber-100/80'
                            : 'text-red-700 hover:bg-red-100/60'
                        }`}
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                )}

                <div ref={scrollEndRef} />
              </div>

              {/* Composer Footer */}
              <form
                onSubmit={handleSubmit}
                className="bg-white border-t border-slate-200/90 p-3.5 sm:p-4 space-y-2 shrink-0"
              >
                <label htmlFor="floodlens-copilot-input" className="sr-only">
                  Ask FloodLens Intelligence Copilot a question
                </label>
                <div className="relative">
                  <textarea
                    id="floodlens-copilot-input"
                    ref={inputRef}
                    rows={2}
                    maxLength={MAX_INPUT_LENGTH}
                    value={inputValue}
                    onChange={(e) => setInputValue(e.target.value)}
                    onKeyDown={handleTextareaKeyDown}
                    disabled={loading || !isAuthenticated}
                    placeholder={
                      isAuthenticated
                        ? 'Ask about urgent reports, Field vs. DEMO status, duplicates, or evidence gaps…'
                        : 'Sign in to ask Copilot questions about current incidents…'
                    }
                    className="w-full resize-none rounded-lg border border-slate-300 bg-[#F5F7FA] focus:bg-white px-3 py-2.5 pr-12 text-xs sm:text-sm text-[#0F2740] placeholder:text-slate-400 focus:border-[#0F9488] focus:outline-none disabled:opacity-60"
                  />
                  <button
                    type="submit"
                    disabled={loading || !isAuthenticated || inputValue.trim().length === 0}
                    aria-label="Send question to Copilot"
                    className="absolute right-2 bottom-2 inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[#0F9488] hover:bg-[#0D7F75] disabled:bg-slate-300 text-white transition-colors cursor-pointer disabled:cursor-not-allowed"
                  >
                    {loading ? (
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <CornerDownLeft className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500">
                  <span>Advisory only · Read-only · Does not verify or dispatch</span>
                  <span className="font-mono tabular-nums shrink-0">
                    {inputValue.length}/{MAX_INPUT_LENGTH}
                  </span>
                </div>
              </form>
            </motion.aside>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
