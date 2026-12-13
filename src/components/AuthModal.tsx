import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Link2,
  Loader2,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldCheck,
  UserPlus,
  Waves,
  X,
} from 'lucide-react';
import {
  useAuth,
  type AuthContextValue,
  type PendingGoogleLinkInfo,
} from '../contexts/AuthContext.tsx';
import type { AuthenticatedUser, UserRole } from '../types/incident.ts';

export type AuthModalMode = 'signin' | 'signup';

export function isReviewerRole(role: UserRole | null | undefined): boolean {
  return role === 'reviewer' || role === 'admin';
}

export function formatUserRoleLabel(role: UserRole | null | undefined): string {
  switch (role) {
    case 'admin':
      return 'Admin';
    case 'reviewer':
      return 'Reviewer';
    case 'citizen':
      return 'Citizen';
    default:
      return 'Guest';
  }
}

export function getRoleBadgeClasses(role: UserRole | null | undefined): string {
  switch (role) {
    case 'admin':
      return 'bg-indigo-50 text-indigo-800 border-indigo-200';
    case 'reviewer':
      return 'bg-[#F0FDFA] text-[#0F766E] border-[#99F6E4]';
    case 'citizen':
      return 'bg-slate-100 text-slate-700 border-slate-200';
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200';
  }
}

function getRolePermissionSummary(role: UserRole | null | undefined): string {
  if (role === 'admin') {
    return 'Full access: submit field reports, use Copilot, verify incidents, resolve duplicates, and run AI analysis.';
  }
  if (role === 'reviewer') {
    return 'Reviewer access: submit field reports, use Copilot, verify incidents, resolve duplicates, and run AI analysis.';
  }
  return 'Citizen access: submit field reports and ask read-only Copilot questions. Reviewer permissions are required to verify incidents or resolve duplicates.';
}

export interface AuthModalViewProps {
  isOpen: boolean;
  onClose: () => void;
  initialMode?: AuthModalMode;
  user: AuthenticatedUser | null;
  role: UserRole | null;
  authLoading: boolean;
  isAuthenticated: boolean;
  authError: string | null;
  isAuthConfigured: boolean;
  pendingGoogleLink?: PendingGoogleLinkInfo | null;
  signInWithEmail: AuthContextValue['signInWithEmail'];
  signUpWithEmail: AuthContextValue['signUpWithEmail'];
  signInWithGoogle: AuthContextValue['signInWithGoogle'];
  signOut: AuthContextValue['signOut'];
  refreshUserRole: AuthContextValue['refreshUserRole'];
  clearAuthError?: AuthContextValue['clearAuthError'];
  cancelPendingGoogleLink?: AuthContextValue['cancelPendingGoogleLink'];
}

export function AuthModalView({
  isOpen,
  onClose,
  initialMode = 'signin',
  user,
  role,
  authLoading,
  isAuthenticated,
  authError,
  isAuthConfigured,
  pendingGoogleLink = null,
  signInWithEmail,
  signUpWithEmail,
  signInWithGoogle,
  signOut,
  refreshUserRole,
  clearAuthError,
  cancelPendingGoogleLink,
}: AuthModalViewProps) {
  const [mode, setMode] = useState<AuthModalMode>(pendingGoogleLink ? 'signin' : initialMode);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState(pendingGoogleLink?.email ?? '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [refreshingRole, setRefreshingRole] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const emailInputRef = useRef<HTMLInputElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);

  // Reset form state and clear stale errors when modal opens.
  useEffect(() => {
    if (!isOpen) return;
    setMode(pendingGoogleLink ? 'signin' : initialMode);
    setLocalError(null);
    setStatusMessage(null);
    clearAuthError?.();
    if (pendingGoogleLink?.email) {
      setEmail(pendingGoogleLink.email);
    }
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setShowConfirmPassword(false);
    const timer = window.setTimeout(() => {
      if (!isAuthenticated) {
        if (pendingGoogleLink?.email) {
          passwordInputRef.current?.focus();
        } else {
          emailInputRef.current?.focus();
        }
      }
    }, 40);
    return () => window.clearTimeout(timer);
    // Intentionally omit isAuthenticated so post-sign-in account-linking errors stay visible.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialMode]);

  // When a Google provider collision triggers account linking, switch to Sign In and prefill email.
  useEffect(() => {
    if (!isOpen || !pendingGoogleLink) return;
    setMode('signin');
    setConfirmPassword('');
    setShowConfirmPassword(false);
    if (pendingGoogleLink.email) {
      setEmail(pendingGoogleLink.email);
      const timer = window.setTimeout(() => {
        passwordInputRef.current?.focus();
      }, 40);
      return () => window.clearTimeout(timer);
    }
  }, [isOpen, pendingGoogleLink]);

  const handleClose = () => {
    setLocalError(null);
    setStatusMessage(null);
    clearAuthError?.();
    onClose();
  };

  // Escape-key dismissal
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting && !googleLoading && !signingOut) {
        e.preventDefault();
        handleClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, onClose, submitting, googleLoading, signingOut]);

  if (!isOpen) {
    return null;
  }

  const busy = submitting || googleLoading || signingOut || refreshingRole;
  const activeError = localError || authError;

  const handleModeSwitch = (nextMode: AuthModalMode) => {
    if (busy) return;
    setMode(nextMode);
    setConfirmPassword('');
    setShowConfirmPassword(false);
    setLocalError(null);
    setStatusMessage(null);
    clearAuthError?.();
    if (nextMode === 'signup' && pendingGoogleLink) {
      cancelPendingGoogleLink?.();
    }
  };

  const handleCancelGoogleLink = () => {
    if (busy) return;
    setLocalError(null);
    setStatusMessage(null);
    cancelPendingGoogleLink?.();
    clearAuthError?.();
  };

  const handleEmailSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !isAuthConfigured) return;

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setLocalError('Please enter both your email address and password.');
      return;
    }

    if (mode === 'signup') {
      if (password.length < 6) {
        setLocalError('Password must be at least 6 characters.');
        return;
      }
      if (!confirmPassword) {
        setLocalError('Please confirm your password.');
        return;
      }
      if (password !== confirmPassword) {
        setLocalError('Passwords do not match. Please re-enter your password.');
        return;
      }
    }

    setSubmitting(true);
    setLocalError(null);
    setStatusMessage(null);
    clearAuthError?.();
    try {
      if (mode === 'signin') {
        await signInWithEmail(trimmedEmail, password);
      } else {
        await signUpWithEmail(trimmedEmail, password, displayName.trim() || undefined);
      }
      setPassword('');
      setConfirmPassword('');
      handleClose();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Authentication failed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (busy || !isAuthConfigured) return;
    setGoogleLoading(true);
    setLocalError(null);
    setStatusMessage(null);
    clearAuthError?.();
    try {
      await signInWithGoogle();
      handleClose();
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Google sign-in could not be completed.'
      );
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleRefreshRole = async () => {
    if (busy) return;
    setRefreshingRole(true);
    setLocalError(null);
    setStatusMessage(null);
    clearAuthError?.();
    try {
      const updatedRole = await refreshUserRole();
      if (updatedRole) {
        setStatusMessage(`Server-verified role confirmed: ${formatUserRoleLabel(updatedRole)}.`);
      } else {
        setLocalError('Unable to refresh role. Please sign in again.');
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to refresh account role.');
    } finally {
      setRefreshingRole(false);
    }
  };

  const handleSignOut = async () => {
    if (busy) return;
    setSigningOut(true);
    setLocalError(null);
    setStatusMessage(null);
    clearAuthError?.();
    try {
      await signOut();
      handleClose();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Sign-out failed. Please try again.');
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="floodlens-auth-modal-title"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-[#0B1D30]/60 backdrop-blur-[1px]"
        onClick={() => {
          if (!busy) handleClose();
        }}
        aria-hidden="true"
      />

      {/* Modal Panel */}
      <div className="relative z-10 w-full max-w-md max-h-[calc(100dvh-2rem)] bg-white border border-slate-200/90 rounded-xl shadow-2xl overflow-hidden flex flex-col">
        {/* Navy Brand Header */}
        <div className="bg-[#0F2740] text-white px-5 py-4 flex items-center justify-between gap-3 border-b border-white/10 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="flex items-center justify-center w-9 h-9 rounded-lg bg-[#0F9488] text-white shrink-0">
              <Waves className="w-5 h-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2
                id="floodlens-auth-modal-title"
                className="text-base font-bold tracking-tight text-white truncate"
              >
                {isAuthenticated
                  ? 'FloodLens Account'
                  : pendingGoogleLink
                    ? 'Link Your Google Account'
                    : mode === 'signup'
                      ? 'Create FloodLens Account'
                      : 'Sign In to FloodLens'}
              </h2>
              <p className="text-[11px] text-slate-300 truncate">
                {isAuthenticated
                  ? 'Server-verified session & role'
                  : pendingGoogleLink
                    ? 'Verify your existing Email & Password to connect Google'
                    : mode === 'signup'
                      ? 'Open public registration — start reporting immediately'
                      : 'Sign in for incident reporting, Copilot, or review'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={busy}
            aria-label="Close authentication modal"
            className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-[#173A59] disabled:opacity-50 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto fl-scroll">
          {authLoading ? (
            <div
              role="status"
              className="py-8 flex flex-col items-center justify-center gap-2 text-center text-sm text-slate-600"
            >
              <Loader2 className="w-6 h-6 text-[#0F9488] animate-spin" aria-hidden="true" />
              <p className="font-medium text-[#0F2740]">Verifying authentication session...</p>
            </div>
          ) : isAuthenticated && user ? (
            /* Signed-in Account View */
            <div className="space-y-4">
              <div className="rounded-lg bg-[#F8FAFC] border border-slate-200/90 p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    {user.displayName && (
                      <p className="text-sm font-bold text-[#0F2740] truncate">
                        {user.displayName}
                      </p>
                    )}
                    <p
                      className={`text-xs sm:text-sm truncate ${
                        user.displayName
                          ? 'text-slate-600'
                          : 'font-semibold text-[#0F2740]'
                      }`}
                    >
                      {user.email || user.uid}
                    </p>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-xs font-semibold shrink-0 ${getRoleBadgeClasses(
                      role
                    )}`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{formatUserRoleLabel(role)}</span>
                  </span>
                </div>

                <p className="text-xs text-slate-600 leading-relaxed border-t border-slate-200/70 pt-2.5">
                  {getRolePermissionSummary(role)}
                </p>

                {role === 'citizen' && user.emailVerified === false && (
                  <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200/90 rounded-md px-2.5 py-2 leading-relaxed">
                    Email address is not yet verified. Reviewer allowlist permissions require a
                    verified email address.
                  </p>
                )}
              </div>

              {statusMessage && (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-lg bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs font-medium text-emerald-900"
                >
                  <CheckCircle2
                    className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>{statusMessage}</span>
                </div>
              )}

              {activeError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs font-medium text-red-900"
                >
                  <AlertCircle
                    className="w-4 h-4 text-red-600 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>{activeError}</span>
                </div>
              )}

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => void handleRefreshRole()}
                  disabled={busy}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-[#0F2740] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${refreshingRole ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>{refreshingRole ? 'Refreshing Role...' : 'Refresh Role'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  disabled={busy}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F2740] hover:bg-[#173A59] text-white text-xs font-semibold disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {signingOut ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{signingOut ? 'Signing Out...' : 'Sign Out'}</span>
                </button>
              </div>
            </div>
          ) : (
            /* Signed-out Sign-In / Registration View */
            <div className="space-y-4">
              {!isAuthConfigured && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-lg bg-amber-50 border border-amber-200 px-3.5 py-3 text-xs text-amber-950"
                >
                  <AlertCircle
                    className="w-4 h-4 text-amber-700 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>
                    Firebase Authentication is not configured in this environment. Public incident
                    views remain accessible in read-only mode.
                  </span>
                </div>
              )}

              {/* Mode Switcher */}
              <div
                className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100"
                role="tablist"
                aria-label="Authentication mode"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'signin'}
                  onClick={() => handleModeSwitch('signin')}
                  disabled={busy}
                  className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                    mode === 'signin'
                      ? 'bg-[#0F2740] text-white'
                      : 'text-slate-600 hover:text-[#0F2740]'
                  }`}
                >
                  <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Sign In</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'signup'}
                  onClick={() => handleModeSwitch('signup')}
                  disabled={busy}
                  className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                    mode === 'signup'
                      ? 'bg-[#0F2740] text-white'
                      : 'text-slate-600 hover:text-[#0F2740]'
                  }`}
                >
                  <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Create Account</span>
                </button>
              </div>

              {pendingGoogleLink && (
                <div
                  role="status"
                  className="rounded-lg bg-[#F0FDFA] border border-[#99F6E4] px-3.5 py-3 text-xs text-[#0F2740] space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      <Link2
                        className="w-4 h-4 text-[#0F766E] shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <div className="space-y-1">
                        <p className="font-semibold text-[#0F2740]">
                          Sign in to link your Google account
                        </p>
                        <p className="text-slate-700 leading-relaxed">
                          {pendingGoogleLink.email ? (
                            <>
                              An account already exists for{' '}
                              <span className="font-semibold">{pendingGoogleLink.email}</span>.
                              Enter your existing password below to verify ownership and link
                              Google without creating a duplicate account.
                            </>
                          ) : (
                            <>
                              Enter your existing Email &amp; Password below to verify ownership
                              and link your Google account without creating a duplicate account.
                            </>
                          )}
                        </p>
                      </div>
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleCancelGoogleLink}
                      disabled={busy}
                      className="text-[11px] font-semibold text-[#0F766E] hover:text-[#0F2740] underline underline-offset-2 disabled:opacity-50 cursor-pointer"
                    >
                      Cancel Google linking
                    </button>
                  </div>
                </div>
              )}

              {activeError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs font-medium text-red-900"
                >
                  <AlertCircle
                    className="w-4 h-4 text-red-600 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>{activeError}</span>
                </div>
              )}

              {/* Email / Password Form */}
              <form onSubmit={handleEmailSubmit} noValidate className="space-y-3.5">
                {mode === 'signup' && (
                  <div>
                    <label
                      htmlFor="auth-display-name"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Display Name{' '}
                      <span className="font-normal text-slate-400">(Optional)</span>
                    </label>
                    <input
                      id="auth-display-name"
                      type="text"
                      maxLength={80}
                      autoComplete="name"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      disabled={busy || !isAuthConfigured}
                      placeholder="e.g., Jordan Patel"
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-[#0F2740] placeholder:text-slate-400 focus:outline-none focus:border-[#0F9488] disabled:bg-slate-50"
                    />
                  </div>
                )}

                <div>
                  <label
                    htmlFor="auth-email"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Email Address
                  </label>
                  <input
                    ref={emailInputRef}
                    id="auth-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={busy || !isAuthConfigured}
                    placeholder="name@example.com"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-[#0F2740] placeholder:text-slate-400 focus:outline-none focus:border-[#0F9488] disabled:bg-slate-50"
                  />
                </div>

                <div>
                  <label
                    htmlFor="auth-password"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Password
                  </label>
                  <div className="relative">
                    <input
                      ref={passwordInputRef}
                      id="auth-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      disabled={busy || !isAuthConfigured}
                      placeholder={
                        mode === 'signup' ? 'At least 6 characters' : 'Enter your password'
                      }
                      className="w-full pl-3 pr-10 py-2 text-sm bg-white border border-slate-200 rounded-lg text-[#0F2740] placeholder:text-slate-400 focus:outline-none focus:border-[#0F9488] disabled:bg-slate-50"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      disabled={busy || !isAuthConfigured}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-md text-slate-400 hover:text-[#0F2740] disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                {mode === 'signup' && (
                  <div>
                    <label
                      htmlFor="auth-confirm-password"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Confirm Password
                    </label>
                    <div className="relative">
                      <input
                        id="auth-confirm-password"
                        type={showConfirmPassword ? 'text' : 'password'}
                        required
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        disabled={busy || !isAuthConfigured}
                        placeholder="Re-enter your password"
                        className="w-full pl-3 pr-10 py-2 text-sm bg-white border border-slate-200 rounded-lg text-[#0F2740] placeholder:text-slate-400 focus:outline-none focus:border-[#0F9488] disabled:bg-slate-50"
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirmPassword((prev) => !prev)}
                        disabled={busy || !isAuthConfigured}
                        aria-label={
                          showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'
                        }
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-md text-slate-400 hover:text-[#0F2740] disabled:opacity-50 transition-colors cursor-pointer"
                      >
                        {showConfirmPassword ? (
                          <EyeOff className="w-4 h-4" aria-hidden="true" />
                        ) : (
                          <Eye className="w-4 h-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={busy || !isAuthConfigured}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#0F9488] hover:bg-[#0D7F75] disabled:opacity-55 text-white text-sm font-semibold transition-colors cursor-pointer"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                  <span>
                    {submitting
                      ? mode === 'signin'
                        ? pendingGoogleLink
                          ? 'Signing In & Linking...'
                          : 'Signing In...'
                        : 'Creating Account...'
                      : mode === 'signin'
                        ? pendingGoogleLink
                          ? 'Sign In & Link Google Account'
                          : 'Sign In with Email'
                        : 'Create Citizen Account'}
                  </span>
                </button>
              </form>

              {!pendingGoogleLink && (
                <>
                  {/* Divider */}
                  <div className="relative flex items-center py-0.5">
                    <div className="flex-1 border-t border-slate-200" />
                    <span className="px-3 text-[11px] font-medium text-slate-400 uppercase tracking-wider">
                      or
                    </span>
                    <div className="flex-1 border-t border-slate-200" />
                  </div>

                  {/* Google Popup Sign-In */}
                  <button
                    type="button"
                    onClick={() => void handleGoogleSignIn()}
                    disabled={busy || !isAuthConfigured}
                    className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-55 text-sm font-semibold text-[#0F2740] transition-colors cursor-pointer"
                  >
                    {googleLoading ? (
                      <Loader2 className="w-4 h-4 animate-spin text-[#0F9488]" aria-hidden="true" />
                    ) : (
                      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                        <path
                          fill="#4285F4"
                          d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                        />
                        <path
                          fill="#34A853"
                          d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
                        />
                        <path
                          fill="#FBBC05"
                          d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
                        />
                        <path
                          fill="#EA4335"
                          d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                        />
                      </svg>
                    )}
                    <span>
                      {googleLoading ? 'Opening Google Sign-In...' : 'Continue with Google'}
                    </span>
                  </button>
                </>
              )}

              <div className="pt-1 text-center text-xs text-slate-600">
                {mode === 'signin' ? (
                  <p>
                    Don&apos;t have an account?{' '}
                    <button
                      type="button"
                      onClick={() => handleModeSwitch('signup')}
                      disabled={busy}
                      className="font-semibold text-[#0F9488] hover:text-[#0D7F75] underline underline-offset-2 disabled:opacity-50 cursor-pointer"
                    >
                      Create Account
                    </button>
                  </p>
                ) : (
                  <p>
                    Already have an account?{' '}
                    <button
                      type="button"
                      onClick={() => handleModeSwitch('signin')}
                      disabled={busy}
                      className="font-semibold text-[#0F9488] hover:text-[#0D7F75] underline underline-offset-2 disabled:opacity-50 cursor-pointer"
                    >
                      Sign In
                    </button>
                  </p>
                )}
              </div>

              <p className="text-[11px] text-slate-500 text-center leading-relaxed">
                Anyone can register with an email and password to submit reports and use AI
                Copilot immediately. New accounts receive the Citizen role by default; reviewer
                permissions are verified strictly on the server.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialMode?: AuthModalMode;
}

export function AuthModal({ isOpen, onClose, initialMode = 'signin' }: AuthModalProps) {
  const auth = useAuth();
  return (
    <AuthModalView
      isOpen={isOpen}
      onClose={onClose}
      initialMode={initialMode}
      user={auth.user}
      role={auth.role}
      authLoading={auth.authLoading}
      isAuthenticated={auth.isAuthenticated}
      authError={auth.authError}
      isAuthConfigured={auth.isAuthConfigured}
      pendingGoogleLink={auth.pendingGoogleLink}
      signInWithEmail={auth.signInWithEmail}
      signUpWithEmail={auth.signUpWithEmail}
      signInWithGoogle={auth.signInWithGoogle}
      signOut={auth.signOut}
      refreshUserRole={auth.refreshUserRole}
      clearAuthError={auth.clearAuthError}
      cancelPendingGoogleLink={auth.cancelPendingGoogleLink}
    />
  );
}
