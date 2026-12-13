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
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  FirebaseConfigError,
  getFirebaseClientAuth,
  validateFirebaseClientConfig,
} from '../services/firebaseClient.ts';
import {
  fetchCurrentAuthUser,
  IncidentApiError,
  setAuthTokenProvider,
} from '../services/incidentApi.ts';
import type { AuthenticatedUser, UserRole } from '../types/incident.ts';

export interface FirebaseUserLike {
  uid: string;
  email?: string | null;
  displayName?: string | null;
  getIdToken(forceRefresh?: boolean): Promise<string>;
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
}

export interface AuthSessionState {
  user: AuthenticatedUser | null;
  authLoading: boolean;
  role: UserRole | null;
  isAuthenticated: boolean;
  authError: string | null;
  isAuthConfigured: boolean;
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
}

export interface AuthSessionManagerOptions {
  adapter?: FirebaseAuthAdapter;
  verifyCurrentUser?: (idToken: string) => Promise<AuthenticatedUser>;
  onStateChange?: (state: AuthSessionState) => void;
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
    return error.message;
  }

  const code =
    error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
      ? error.code
      : '';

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
      return 'Invalid email or password. Please check your credentials and try again.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/email-already-in-use':
      return 'An account with this email address already exists.';
    case 'auth/weak-password':
      return 'Password is too weak. Please use at least 6 characters.';
    case 'auth/too-many-requests':
      return 'Too many authentication attempts. Please wait a moment and try again.';
    case 'auth/network-request-failed':
      return 'Network error while contacting the authentication service. Please check your connection and try again.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Please contact an administrator.';
    case 'auth/operation-not-allowed':
      return 'This sign-in method is not enabled for this project.';
    case 'auth/unauthorized-domain':
      return 'This domain is not authorized for sign-in yet. Add the deployment domain in Firebase Authentication Authorized domains.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in method.';
    case 'auth/configuration-not-found':
      return 'This sign-in provider is not configured for this Firebase project.';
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
  };
}

/**
 * Framework-agnostic session coordinator used by AuthProvider so token lifecycle,
 * server-verified role syncing, refresh, and sign-out clearing are deterministic and testable.
 */
export class AuthSessionManager {
  private readonly adapter: FirebaseAuthAdapter;
  private readonly verifyCurrentUser: (idToken: string) => Promise<AuthenticatedUser>;
  private readonly onStateChange?: (state: AuthSessionState) => void;
  private state: AuthSessionState;
  private currentFirebaseUser: FirebaseUserLike | null = null;
  private syncSequence = 0;
  private explicitSignInInFlight = false;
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
    };
  }

  getState(): AuthSessionState {
    return this.state;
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
      // Allow at most ONE forced token refresh when a cached token returns HTTP 401.
      if (err instanceof IncidentApiError && err.status === 401 && !forceInitialRefresh) {
        const refreshedToken = await firebaseUser.getIdToken(true);
        if (refreshedToken && refreshedToken.trim().length > 0 && refreshedToken !== initialToken) {
          return await this.verifyCurrentUser(refreshedToken);
        }
      }
      throw err;
    }
  }

  private async handleFirebaseUserChanged(firebaseUser: FirebaseUserLike | null): Promise<void> {
    // Avoid racing with an active signInWithEmail / signUpWithEmail / signInWithGoogle call
    // that is already verifying the exact same Firebase user with /api/auth/me.
    if (this.explicitSignInInFlight && firebaseUser) {
      this.currentFirebaseUser = firebaseUser;
      return;
    }

    const seq = ++this.syncSequence;
    this.currentFirebaseUser = firebaseUser;

    if (!firebaseUser) {
      this.clearAuthenticatedState(null);
      return;
    }

    try {
      const verifiedUser = await this.verifyWithSingleRefresh(firebaseUser, false);
      if (seq !== this.syncSequence) {
        return;
      }
      this.setState({
        user: verifiedUser,
        authLoading: false,
        role: verifiedUser.role,
        isAuthenticated: true,
        authError: null,
        isAuthConfigured: true,
      });
    } catch (error) {
      if (seq !== this.syncSequence) {
        return;
      }
      const readableError = mapFirebaseAuthError(error);
      this.currentFirebaseUser = null;
      this.clearAuthenticatedState(readableError);

      // If the backend rejected the session with 401 even after refresh, clear the stale client session.
      if (error instanceof IncidentApiError && error.status === 401) {
        await this.adapter.signOut().catch(() => {});
      }
    }
  }

  private async syncExplicitSignIn(firebaseUser: FirebaseUserLike): Promise<AuthenticatedUser> {
    const seq = ++this.syncSequence;
    this.currentFirebaseUser = firebaseUser;

    try {
      const verifiedUser = await this.verifyWithSingleRefresh(firebaseUser, false);
      if (seq === this.syncSequence) {
        this.setState({
          user: verifiedUser,
          authLoading: false,
          role: verifiedUser.role,
          isAuthenticated: true,
          authError: null,
          isAuthConfigured: true,
        });
      }
      return verifiedUser;
    } catch (error) {
      if (seq === this.syncSequence) {
        this.currentFirebaseUser = null;
        this.clearAuthenticatedState(mapFirebaseAuthError(error));
        if (error instanceof IncidentApiError && error.status === 401) {
          await this.adapter.signOut().catch(() => {});
        }
      }
      // Rethrow original error so callers map it once without losing IncidentApiError/Firebase codes.
      throw error;
    }
  }

  async signInWithEmail(email: string, password: string): Promise<AuthenticatedUser> {
    if (!this.adapter.isConfigured()) {
      throw new Error(this.adapter.getConfigError() ?? 'Firebase Authentication is not configured.');
    }
    if (!email.trim() || !password) {
      throw new Error('Email and password are required.');
    }

    this.explicitSignInInFlight = true;
    try {
      const firebaseUser = await this.adapter.signInWithEmail(email, password);
      return await this.syncExplicitSignIn(firebaseUser);
    } catch (error) {
      const message = mapFirebaseAuthError(error);
      this.setState({ ...this.state, authError: message });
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

    this.explicitSignInInFlight = true;
    try {
      const firebaseUser = await this.adapter.signUpWithEmail(email, password, displayName);
      return await this.syncExplicitSignIn(firebaseUser);
    } catch (error) {
      const message = mapFirebaseAuthError(error);
      this.setState({ ...this.state, authError: message });
      throw new Error(message);
    } finally {
      this.explicitSignInInFlight = false;
    }
  }

  async signInWithGoogle(): Promise<AuthenticatedUser> {
    if (!this.adapter.isConfigured()) {
      throw new Error(this.adapter.getConfigError() ?? 'Firebase Authentication is not configured.');
    }

    this.explicitSignInInFlight = true;
    try {
      const firebaseUser = await this.adapter.signInWithGoogle();
      return await this.syncExplicitSignIn(firebaseUser);
    } catch (error) {
      const message = mapFirebaseAuthError(error);
      this.setState({ ...this.state, authError: message });
      throw new Error(message);
    } finally {
      this.explicitSignInInFlight = false;
    }
  }

  async signOut(): Promise<void> {
    // Invalidate any in-flight verification and immediately clear role/user state so no stale role lingers.
    this.syncSequence += 1;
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
    try {
      const verifiedUser = await this.verifyWithSingleRefresh(activeUser, true);
      if (seq !== this.syncSequence) {
        return this.state.role;
      }
      this.setState({
        user: verifiedUser,
        authLoading: false,
        role: verifiedUser.role,
        isAuthenticated: true,
        authError: null,
        isAuthConfigured: true,
      });
      return verifiedUser.role;
    } catch (error) {
      if (seq === this.syncSequence) {
        const message = mapFirebaseAuthError(error);
        this.currentFirebaseUser = null;
        this.clearAuthenticatedState(message);
        if (error instanceof IncidentApiError && error.status === 401) {
          await this.adapter.signOut().catch(() => {});
        }
      }
      return null;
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

  const contextValue = useMemo<AuthContextValue>(
    () => ({
      ...authState,
      signInWithEmail,
      signUpWithEmail,
      signInWithGoogle,
      signOut,
      getIdToken,
      refreshUserRole,
    }),
    [
      authState,
      signInWithEmail,
      signUpWithEmail,
      signInWithGoogle,
      signOut,
      getIdToken,
      refreshUserRole,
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
