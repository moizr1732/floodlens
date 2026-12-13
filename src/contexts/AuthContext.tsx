import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onIdTokenChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  updateProfile,
  type AuthCredential,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  extractPendingGoogleLinkFromError,
  FirebaseConfigError,
  getFirebaseClientAuth,
  linkPendingGoogleCredential,
  validateFirebaseClientConfig,
  type PendingGoogleLinkInfo,
} from '../services/firebaseClient.ts';
import {
  fetchCurrentAuthUser,
  IncidentApiError,
  setAuthTokenProvider,
} from '../services/incidentApi.ts';
import type { AuthenticatedUser, UserRole } from '../types/incident.ts';

export type { PendingGoogleLinkInfo };

export interface FirebaseUserLike {
  uid: string;
  email?: string | null;
  displayName?: string | null;
  getIdToken(forceRefresh?: boolean): Promise<string>;
}

export interface PendingGoogleCredentialHandle {
  email: string | null;
  credential: unknown;
}

export interface FirebaseAuthAdapter {
  isConfigured: () => boolean;
  getConfigError: () => string | null;
  getCurrentUser: () => FirebaseUserLike | null;
  onIdTokenChanged: (listener: (user: FirebaseUserLike | null) => void) => () => void;
  signInWithEmail: (email: string, password: string) => Promise<FirebaseUserLike>;
  signUpWithEmail: (
    email: string,
    password: string,
    displayName?: string
  ) => Promise<FirebaseUserLike>;
  signInWithGoogle: () => Promise<FirebaseUserLike>;
  signOut: () => Promise<void>;
  extractPendingGoogleLink?: (error: unknown) => PendingGoogleCredentialHandle | null;
  linkCredential?: (user: FirebaseUserLike, credential: unknown) => Promise<FirebaseUserLike>;
}

export interface AuthSessionState {
  user: AuthenticatedUser | null;
  authLoading: boolean;
  role: UserRole | null;
  isAuthenticated: boolean;
  authError: string | null;
  isAuthConfigured: boolean;
  pendingGoogleLink: PendingGoogleLinkInfo | null;
}

export interface AuthContextValue extends AuthSessionState {
  signInWithEmail: (email: string, password: string) => Promise<AuthenticatedUser>;
  signUpWithEmail: (
    email: string,
    password: string,
    displayName?: string
  ) => Promise<AuthenticatedUser>;
  signInWithGoogle: () => Promise<AuthenticatedUser>;
  signOut: () => Promise<void>;
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
  refreshUserRole: () => Promise<UserRole | null>;
  clearAuthError: () => void;
  cancelPendingGoogleLink: () => void;
}

export interface AuthSessionManagerOptions {
  adapter?: FirebaseAuthAdapter;
  verifyCurrentUser?: (idToken: string) => Promise<AuthenticatedUser>;
  onStateChange?: (state: AuthSessionState) => void;
}

export const AUTH_SERVICE_UNAVAILABLE_USER_MESSAGE =
  'Authentication service is temporarily unavailable. Please try again shortly.';

function extractFirebaseErrorCode(error: unknown): string {
  return error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
    ? error.code.trim()
    : '';
}

function isBrowserNetworkError(error: unknown): boolean {
  if (!(error instanceof TypeError)) {
    return false;
  }
  return /failed to fetch|networkerror|network request failed|load failed|fetch failed/i.test(
    error.message
  );
}

function mapGoogleLinkError(error: unknown): string {
  const code = extractFirebaseErrorCode(error);
  switch (code) {
    case 'auth/credential-already-in-use':
      return 'Signed in with Email & Password, but this Google account is already linked to another FloodLens account.';
    case 'auth/email-already-in-use':
      return 'Signed in with Email & Password, but this Google email is already used by another account.';
    case 'auth/requires-recent-login':
      return 'Signed in with Email & Password, but Google linking requires a fresh sign-in. Please sign out and try again.';
    case 'auth/network-request-failed':
    case 'auth/timeout':
      return 'Signed in with Email & Password, but Google linking failed due to a network error. Please try again.';
    case 'auth/invalid-credential':
    case 'auth/rejected-credential':
      return 'Signed in with Email & Password, but the pending Google sign-in expired. Please try Continue with Google again.';
    default:
      return 'Signed in with Email & Password, but Google account linking could not be completed. Please try again.';
  }
}

/**
 * Maps Firebase Auth and session errors to readable, non-sensitive user messages.
 * Never echoes raw SDK payloads, tokens, or API keys.
 */
export function mapFirebaseAuthError(error: unknown): string {
  if (error instanceof FirebaseConfigError) {
    return error.message;
  }

  if (error instanceof IncidentApiError) {
    if (error.status === 401) {
      return 'Your session could not be verified or has expired. Please sign in again.';
    }
    if (error.status === 403) {
      return 'You do not have permission to perform this action.';
    }
    if (error.status === 503 || error.code === 'AUTH_SERVICE_UNAVAILABLE') {
      return AUTH_SERVICE_UNAVAILABLE_USER_MESSAGE;
    }
    return error.message;
  }

  if (isBrowserNetworkError(error)) {
    return 'Network error while contacting the authentication service. Please check your connection and try again.';
  }

  const code = extractFirebaseErrorCode(error);

  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Sign-in popup was closed before completing authentication.';
    case 'auth/popup-blocked':
      return 'Sign-in popup was blocked by your browser. Please allow popups and try again.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
    case 'auth/invalid-login-credentials':
    case 'auth/rejected-credential':
      return 'Invalid email or password. Please check your credentials and try again.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/email-already-in-use':
      return 'An account with this email address already exists. Please sign in instead, or continue with Google.';
    case 'auth/weak-password':
      return 'Password is too weak. Please use at least 6 characters.';
    case 'auth/too-many-requests':
      return 'Too many authentication attempts. Please wait a moment and try again.';
    case 'auth/network-request-failed':
    case 'auth/timeout':
      return 'Network error while contacting the authentication service. Please check your connection and try again.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Please contact an administrator.';
    case 'auth/operation-not-allowed':
      return 'This sign-in method is not enabled for this project.';
    case 'auth/unauthorized-domain':
      return 'This domain is not authorized for sign-in yet. Add the deployment domain in Firebase Authentication Authorized domains.';
    case 'auth/web-storage-unsupported':
      return 'Browser storage is disabled or unsupported in this window. Enable site storage/cookies or try a standard browser window.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in method. Sign in with your existing Email & Password to link Google.';
    case 'auth/credential-already-in-use':
      return 'This Google account is already linked to a different FloodLens account.';
    case 'auth/provider-already-linked':
      return 'This sign-in provider is already linked to your account.';
    case 'auth/requires-recent-login':
      return 'For security, please sign in again and retry this action.';
    case 'auth/configuration-not-found':
      return 'This sign-in provider is not configured for this Firebase project.';
    case 'auth/invalid-api-key':
    case 'auth/app-not-authorized':
      return 'Authentication is not properly configured for this Firebase project.';
    case 'auth/internal-error':
      return 'The authentication provider encountered a temporary error. Please try again in a moment.';
    default:
      return 'Authentication failed. Please try again.';
  }
}

export function createDefaultFirebaseAuthAdapter(): FirebaseAuthAdapter {
  const ensureAuth = () => getFirebaseClientAuth();

  return {
    isConfigured: () => validateFirebaseClientConfig().valid,
    getConfigError: () => {
      const validation = validateFirebaseClientConfig();
      return validation.valid ? null : validation.message;
    },
    getCurrentUser: () => {
      if (!validateFirebaseClientConfig().valid) {
        return null;
      }
      return ensureAuth().currentUser;
    },
    onIdTokenChanged: (listener) => {
      const auth = ensureAuth();
      return onIdTokenChanged(auth, (fbUser: FirebaseUser | null) => {
        listener(fbUser);
      });
    },
    signInWithEmail: async (email, password) => {
      const auth = ensureAuth();
      const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
      return credential.user;
    },
    signUpWithEmail: async (email, password, displayName) => {
      const auth = ensureAuth();
      const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
      const trimmedName = displayName?.trim();
      if (trimmedName) {
        await updateProfile(credential.user, { displayName: trimmedName });
        await credential.user.getIdToken(true);
      }
      return credential.user;
    },
    signInWithGoogle: async () => {
      const auth = ensureAuth();
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const credential = await signInWithPopup(auth, provider);
      return credential.user;
    },
    signOut: async () => {
      if (!validateFirebaseClientConfig().valid) {
        return;
      }
      const auth = ensureAuth();
      await firebaseSignOut(auth);
    },
    extractPendingGoogleLink: (error) => extractPendingGoogleLinkFromError(error),
    linkCredential: async (user, credential) => {
      return linkPendingGoogleCredential(user as FirebaseUser, credential as AuthCredential);
    },
  };
}

/**
 * Framework-agnostic session coordinator used by AuthProvider so token lifecycle,
 * server-verified role syncing, controlled single-refresh recovery, safe account linking,
 * and sign-out clearing are deterministic and testable.
 */
export class AuthSessionManager {
  private readonly adapter: FirebaseAuthAdapter;
  private readonly verifyCurrentUser: (idToken: string) => Promise<AuthenticatedUser>;
  private readonly onStateChange?: (state: AuthSessionState) => void;
  private state: AuthSessionState;
  private currentFirebaseUser: FirebaseUserLike | null = null;
  private syncSequence = 0;
  private explicitSignInInFlight = false;
  private activeVerificationUid: string | null = null;
  private lastForcedRefreshToken: { uid: string; token: string } | null = null;
  private rejectedSessionUid: string | null = null;
  private preserveErrorOnNextNullEvent = false;
  private pendingGoogleCredential: PendingGoogleCredentialHandle | null = null;
  private unsubscribeTokenListener: (() => void) | null = null;

  constructor(options: AuthSessionManagerOptions = {}) {
    this.adapter = options.adapter ?? createDefaultFirebaseAuthAdapter();
    this.verifyCurrentUser =
      options.verifyCurrentUser ?? ((token) => fetchCurrentAuthUser(token));
    this.onStateChange = options.onStateChange;

    const configured = this.adapter.isConfigured();
    this.state = {
      user: null,
      authLoading: configured,
      role: null,
      isAuthenticated: false,
      authError: configured ? null : this.adapter.getConfigError(),
      isAuthConfigured: configured,
      pendingGoogleLink: null,
    };
  }

  getState(): AuthSessionState {
    return this.state;
  }

  private getPendingGoogleLinkInfo(): PendingGoogleLinkInfo | null {
    if (!this.pendingGoogleCredential) {
      return null;
    }
    return {
      email: this.pendingGoogleCredential.email,
      providerName: 'Google',
    };
  }

  private setState(next: AuthSessionState): void {
    this.state = next;
    this.onStateChange?.(next);
  }

  private clearAuthenticatedState(authError: string | null = null): void {
    this.setState({
      user: null,
      authLoading: false,
      role: null,
      isAuthenticated: false,
      authError,
      isAuthConfigured: this.adapter.isConfigured(),
      pendingGoogleLink: this.getPendingGoogleLinkInfo(),
    });
  }

  clearAuthError(): void {
    if (this.state.authError !== null) {
      this.setState({
        ...this.state,
        authError: null,
      });
    }
  }

  cancelPendingGoogleLink(): void {
    if (!this.pendingGoogleCredential && !this.state.pendingGoogleLink) {
      return;
    }
    this.pendingGoogleCredential = null;
    this.setState({
      ...this.state,
      pendingGoogleLink: null,
      authError: null,
    });
  }

  start(): () => void {
    if (!this.adapter.isConfigured()) {
      this.clearAuthenticatedState(this.adapter.getConfigError());
      return () => {};
    }

    try {
      this.unsubscribeTokenListener = this.adapter.onIdTokenChanged((firebaseUser) => {
        void this.handleFirebaseUserChanged(firebaseUser);
      });
    } catch (error) {
      this.clearAuthenticatedState(mapFirebaseAuthError(error));
      return () => {};
    }

    return () => {
      this.stop();
    };
  }

  stop(): void {
    this.syncSequence += 1;
    this.activeVerificationUid = null;
    this.lastForcedRefreshToken = null;
    this.rejectedSessionUid = null;
    this.pendingGoogleCredential = null;
    this.preserveErrorOnNextNullEvent = false;
    if (this.unsubscribeTokenListener) {
      this.unsubscribeTokenListener();
      this.unsubscribeTokenListener = null;
    }
  }

  private async verifyWithSingleRefresh(
    firebaseUser: FirebaseUserLike,
    forceInitialRefresh: boolean
  ): Promise<AuthenticatedUser> {
    const initialToken = await firebaseUser.getIdToken(forceInitialRefresh);
    if (forceInitialRefresh && initialToken && initialToken.trim().length > 0) {
      this.lastForcedRefreshToken = { uid: firebaseUser.uid, token: initialToken };
    }

    if (!initialToken || initialToken.trim().length === 0) {
      throw new IncidentApiError(
        'Your session could not be verified or has expired. Please sign in again.',
        401,
        'AUTH_EXPIRED'
      );
    }

    try {
      return await this.verifyCurrentUser(initialToken);
    } catch (err) {
      // Allow at most ONE forced token refresh ONLY when a cached token returns HTTP 401.
      // Never force-refresh on HTTP 503 (service unavailable), 403, or network failures.
      if (err instanceof IncidentApiError && err.status === 401 && !forceInitialRefresh) {
        const refreshedToken = await firebaseUser.getIdToken(true);
        if (refreshedToken && refreshedToken.trim().length > 0) {
          this.lastForcedRefreshToken = { uid: firebaseUser.uid, token: refreshedToken };
        }
        if (refreshedToken && refreshedToken.trim().length > 0 && refreshedToken !== initialToken) {
          return await this.verifyCurrentUser(refreshedToken);
        }
      }
      throw err;
    }
  }

  private async handleSessionVerificationError(
    firebaseUser: FirebaseUserLike,
    error: unknown
  ): Promise<string> {
    const readableError = mapFirebaseAuthError(error);
    const isRejectedCredential = error instanceof IncidentApiError && error.status === 401;

    if (isRejectedCredential) {
      // Mark UID as rejected before signing out so delayed onIdTokenChanged callbacks cannot loop.
      this.rejectedSessionUid = firebaseUser.uid;
      this.currentFirebaseUser = null;
      this.preserveErrorOnNextNullEvent = true;
      this.clearAuthenticatedState(readableError);
      try {
        await this.adapter.signOut();
      } catch {
        // Ignore sign-out cleanup failures.
      } finally {
        this.preserveErrorOnNextNullEvent = false;
      }
    } else {
      // Preserve Firebase's persistent browser session on transient 503/network outages
      // while keeping the app safely unauthenticated until verification succeeds.
      this.currentFirebaseUser = firebaseUser;
      this.clearAuthenticatedState(readableError);
    }

    return readableError;
  }

  private async handleFirebaseUserChanged(firebaseUser: FirebaseUserLike | null): Promise<void> {
    if (!firebaseUser) {
      this.rejectedSessionUid = null;
      this.lastForcedRefreshToken = null;
      if (this.explicitSignInInFlight) {
        return;
      }
      this.syncSequence += 1;
      this.activeVerificationUid = null;
      this.currentFirebaseUser = null;
      const preservedError = this.preserveErrorOnNextNullEvent ? this.state.authError : null;
      this.preserveErrorOnNextNullEvent = false;
      this.clearAuthenticatedState(preservedError);
      return;
    }

    // Avoid racing with an active signInWithEmail / signUpWithEmail / signInWithGoogle flow.
    if (this.explicitSignInInFlight) {
      this.currentFirebaseUser = firebaseUser;
      return;
    }

    // Do not re-verify a session that was just rejected with 401 and is being signed out.
    if (this.rejectedSessionUid === firebaseUser.uid) {
      return;
    }

    // Guard against re-entrant onIdTokenChanged fired synchronously/asynchronously when
    // verifyWithSingleRefresh or refreshUserRole calls firebaseUser.getIdToken(true).
    if (this.activeVerificationUid === firebaseUser.uid) {
      this.currentFirebaseUser = firebaseUser;
      return;
    }

    // Suppress a delayed microtask onIdTokenChanged triggered by our own forced token refresh.
    if (this.lastForcedRefreshToken && this.lastForcedRefreshToken.uid === firebaseUser.uid) {
      const expectedSelfToken = this.lastForcedRefreshToken.token;
      this.lastForcedRefreshToken = null;
      const cachedToken = await firebaseUser.getIdToken(false).catch(() => '');
      if (cachedToken && cachedToken === expectedSelfToken) {
        this.currentFirebaseUser = firebaseUser;
        return;
      }
    }

    const seq = ++this.syncSequence;
    this.currentFirebaseUser = firebaseUser;
    this.activeVerificationUid = firebaseUser.uid;

    try {
      const verifiedUser = await this.verifyWithSingleRefresh(firebaseUser, false);
      if (seq !== this.syncSequence) {
        return;
      }
      this.rejectedSessionUid = null;
      this.setState({
        user: verifiedUser,
        authLoading: false,
        role: verifiedUser.role,
        isAuthenticated: true,
        authError: null,
        isAuthConfigured: true,
        pendingGoogleLink: this.getPendingGoogleLinkInfo(),
      });
    } catch (error) {
      if (seq !== this.syncSequence) {
        return;
      }
      await this.handleSessionVerificationError(firebaseUser, error);
    } finally {
      if (this.activeVerificationUid === firebaseUser.uid) {
        this.activeVerificationUid = null;
      }
    }
  }

  private async syncExplicitSignIn(
    firebaseUser: FirebaseUserLike,
    postSignInError: string | null = null
  ): Promise<AuthenticatedUser> {
    const seq = ++this.syncSequence;
    this.currentFirebaseUser = firebaseUser;
    this.activeVerificationUid = firebaseUser.uid;

    try {
      const verifiedUser = await this.verifyWithSingleRefresh(firebaseUser, false);
      if (seq === this.syncSequence) {
        this.rejectedSessionUid = null;
        this.setState({
          user: verifiedUser,
          authLoading: false,
          role: verifiedUser.role,
          isAuthenticated: true,
          authError: postSignInError,
          isAuthConfigured: true,
          pendingGoogleLink: this.getPendingGoogleLinkInfo(),
        });
      }
      return verifiedUser;
    } catch (error) {
      if (seq === this.syncSequence) {
        await this.handleSessionVerificationError(firebaseUser, error);
      }
      // Rethrow original error so callers map it once without losing IncidentApiError/Firebase codes.
      throw error;
    } finally {
      if (this.activeVerificationUid === firebaseUser.uid) {
        this.activeVerificationUid = null;
      }
    }
  }

  async signInWithEmail(email: string, password: string): Promise<AuthenticatedUser> {
    if (!this.adapter.isConfigured()) {
      throw new Error(this.adapter.getConfigError() ?? 'Firebase Authentication is not configured.');
    }
    if (!email.trim() || !password) {
      throw new Error('Email and password are required.');
    }

    this.clearAuthError();
    this.rejectedSessionUid = null;
    this.explicitSignInInFlight = true;
    try {
      let firebaseUser = await this.adapter.signInWithEmail(email, password);
      let postLinkError: string | null = null;

      // If a pending Google credential is held in memory from an earlier provider collision,
      // link it only after the user proves ownership of the matching existing email/password account.
      const pending = this.pendingGoogleCredential;
      if (pending && this.adapter.linkCredential) {
        const signedInEmail = firebaseUser.email?.trim().toLowerCase() || null;
        const pendingEmail = pending.email?.trim().toLowerCase() || null;

        if (pendingEmail && signedInEmail && pendingEmail !== signedInEmail) {
          this.pendingGoogleCredential = null;
          postLinkError =
            'Signed in with Email & Password, but Google linking was cancelled because the signed-in email does not match the Google account.';
        } else {
          try {
            firebaseUser = await this.adapter.linkCredential(firebaseUser, pending.credential);
            this.pendingGoogleCredential = null;
            const linkedToken = await firebaseUser.getIdToken(true);
            if (linkedToken && linkedToken.trim().length > 0) {
              this.lastForcedRefreshToken = { uid: firebaseUser.uid, token: linkedToken };
            }
          } catch (linkError) {
            const linkCode = extractFirebaseErrorCode(linkError);
            this.pendingGoogleCredential = null;
            if (linkCode !== 'auth/provider-already-linked') {
              postLinkError = mapGoogleLinkError(linkError);
            }
          }
        }
      }

      const verifiedUser = await this.syncExplicitSignIn(firebaseUser, postLinkError);
      if (postLinkError) {
        throw new Error(postLinkError);
      }
      return verifiedUser;
    } catch (error) {
      const message =
        error instanceof Error && this.state.authError === error.message
          ? error.message
          : mapFirebaseAuthError(error);
      this.setState({
        ...this.state,
        authError: message,
        pendingGoogleLink: this.getPendingGoogleLinkInfo(),
      });
      throw new Error(message);
    } finally {
      this.explicitSignInInFlight = false;
    }
  }

  async signUpWithEmail(
    email: string,
    password: string,
    displayName?: string
  ): Promise<AuthenticatedUser> {
    if (!this.adapter.isConfigured()) {
      throw new Error(this.adapter.getConfigError() ?? 'Firebase Authentication is not configured.');
    }
    if (!email.trim() || !password) {
      throw new Error('Email and password are required.');
    }

    // Starting fresh account registration clears any pending Google link and stale errors.
    this.pendingGoogleCredential = null;
    this.clearAuthError();
    this.rejectedSessionUid = null;
    this.explicitSignInInFlight = true;
    try {
      const firebaseUser = await this.adapter.signUpWithEmail(email, password, displayName);
      return await this.syncExplicitSignIn(firebaseUser);
    } catch (error) {
      const message = mapFirebaseAuthError(error);
      this.setState({
        ...this.state,
        authError: message,
        pendingGoogleLink: this.getPendingGoogleLinkInfo(),
      });
      throw new Error(message);
    } finally {
      this.explicitSignInInFlight = false;
    }
  }

  async signInWithGoogle(): Promise<AuthenticatedUser> {
    if (!this.adapter.isConfigured()) {
      throw new Error(this.adapter.getConfigError() ?? 'Firebase Authentication is not configured.');
    }

    this.clearAuthError();
    this.rejectedSessionUid = null;
    this.explicitSignInInFlight = true;
    try {
      const firebaseUser = await this.adapter.signInWithGoogle();
      this.pendingGoogleCredential = null;
      return await this.syncExplicitSignIn(firebaseUser);
    } catch (error) {
      const pendingRecord = this.adapter.extractPendingGoogleLink?.(error) ?? null;
      if (pendingRecord) {
        this.pendingGoogleCredential = pendingRecord;
        const message = pendingRecord.email
          ? `An account already exists for ${pendingRecord.email} using Email & Password. Sign in with your existing password below to link your Google account.`
          : 'An account already exists with this email using a different sign-in method. Sign in with your existing Email & Password below to link your Google account.';
        this.setState({
          ...this.state,
          authError: message,
          pendingGoogleLink: this.getPendingGoogleLinkInfo(),
        });
        throw new Error(message);
      }

      const message = mapFirebaseAuthError(error);
      this.setState({
        ...this.state,
        authError: message,
        pendingGoogleLink: this.getPendingGoogleLinkInfo(),
      });
      throw new Error(message);
    } finally {
      this.explicitSignInInFlight = false;
    }
  }

  async signOut(): Promise<void> {
    // Invalidate any in-flight verification and immediately clear role/user/pending link state.
    this.syncSequence += 1;
    this.activeVerificationUid = null;
    this.lastForcedRefreshToken = null;
    this.rejectedSessionUid = null;
    this.pendingGoogleCredential = null;
    this.preserveErrorOnNextNullEvent = false;
    this.currentFirebaseUser = null;
    this.clearAuthenticatedState(null);

    try {
      await this.adapter.signOut();
    } catch (error) {
      const message = mapFirebaseAuthError(error);
      this.clearAuthenticatedState(message);
      throw new Error(message);
    }
  }

  async getIdToken(forceRefresh = false): Promise<string | null> {
    const activeUser = this.currentFirebaseUser ?? this.adapter.getCurrentUser();
    if (!activeUser) {
      return null;
    }
    try {
      const token = await activeUser.getIdToken(forceRefresh);
      if (forceRefresh && token && token.trim().length > 0) {
        this.lastForcedRefreshToken = { uid: activeUser.uid, token };
      }
      return token && token.trim().length > 0 ? token : null;
    } catch {
      return null;
    }
  }

  async refreshUserRole(): Promise<UserRole | null> {
    const activeUser = this.currentFirebaseUser ?? this.adapter.getCurrentUser();
    if (!activeUser) {
      this.clearAuthenticatedState(null);
      return null;
    }

    const seq = ++this.syncSequence;
    this.activeVerificationUid = activeUser.uid;
    try {
      const verifiedUser = await this.verifyWithSingleRefresh(activeUser, true);
      if (seq !== this.syncSequence) {
        return this.state.role;
      }
      this.rejectedSessionUid = null;
      this.setState({
        user: verifiedUser,
        authLoading: false,
        role: verifiedUser.role,
        isAuthenticated: true,
        authError: null,
        isAuthConfigured: true,
        pendingGoogleLink: this.getPendingGoogleLinkInfo(),
      });
      return verifiedUser.role;
    } catch (error) {
      if (seq === this.syncSequence) {
        await this.handleSessionVerificationError(activeUser, error);
      }
      return null;
    } finally {
      if (this.activeVerificationUid === activeUser.uid) {
        this.activeVerificationUid = null;
      }
    }
  }
}

const AuthContext = createContext<AuthContextValue | null>(null);

export interface AuthProviderProps {
  children: ReactNode;
  adapter?: FirebaseAuthAdapter;
  verifyCurrentUser?: (idToken: string) => Promise<AuthenticatedUser>;
}

export function AuthProvider({ children, adapter, verifyCurrentUser }: AuthProviderProps) {
  const managerRef = useRef<AuthSessionManager | null>(null);
  const [authState, setAuthState] = useState<AuthSessionState>(() => {
    const initialManager = new AuthSessionManager({ adapter, verifyCurrentUser });
    return initialManager.getState();
  });

  useEffect(() => {
    const manager = new AuthSessionManager({
      adapter,
      verifyCurrentUser,
      onStateChange: (nextState) => {
        setAuthState(nextState);
      },
    });
    managerRef.current = manager;
    setAuthState(manager.getState());

    setAuthTokenProvider((forceRefresh = false) => manager.getIdToken(forceRefresh));
    const unsubscribe = manager.start();

    return () => {
      unsubscribe();
      setAuthTokenProvider(null);
      if (managerRef.current === manager) {
        managerRef.current = null;
      }
    };
  }, [adapter, verifyCurrentUser]);

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    if (!managerRef.current) {
      throw new Error('Authentication provider is not ready.');
    }
    return managerRef.current.signInWithEmail(email, password);
  }, []);

  const signUpWithEmail = useCallback(
    async (email: string, password: string, displayName?: string) => {
      if (!managerRef.current) {
        throw new Error('Authentication provider is not ready.');
      }
      return managerRef.current.signUpWithEmail(email, password, displayName);
    },
    []
  );

  const signInWithGoogle = useCallback(async () => {
    if (!managerRef.current) {
      throw new Error('Authentication provider is not ready.');
    }
    return managerRef.current.signInWithGoogle();
  }, []);

  const signOut = useCallback(async () => {
    if (!managerRef.current) {
      return;
    }
    await managerRef.current.signOut();
  }, []);

  const getIdToken = useCallback(async (forceRefresh = false) => {
    if (!managerRef.current) {
      return null;
    }
    return managerRef.current.getIdToken(forceRefresh);
  }, []);

  const refreshUserRole = useCallback(async () => {
    if (!managerRef.current) {
      return null;
    }
    return managerRef.current.refreshUserRole();
  }, []);

  const clearAuthError = useCallback(() => {
    managerRef.current?.clearAuthError();
  }, []);

  const cancelPendingGoogleLink = useCallback(() => {
    managerRef.current?.cancelPendingGoogleLink();
  }, []);

  const contextValue = useMemo<AuthContextValue>(
    () => ({
      ...authState,
      signInWithEmail,
      signUpWithEmail,
      signInWithGoogle,
      signOut,
      getIdToken,
      refreshUserRole,
      clearAuthError,
      cancelPendingGoogleLink,
    }),
    [
      authState,
      signInWithEmail,
      signUpWithEmail,
      signInWithGoogle,
      signOut,
      getIdToken,
      refreshUserRole,
      clearAuthError,
      cancelPendingGoogleLink,
    ]
  );

  return <AuthContext.Provider value={contextValue}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider.');
  }
  return ctx;
}
