import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { createSafeErrorReference, ErrorBoundary, type ErrorBoundaryState } from './ErrorBoundary.tsx';

function attachTestSetState(instance: ErrorBoundary): void {
  instance.setState = ((
    updater:
      | Partial<ErrorBoundaryState>
      | ((prev: ErrorBoundaryState) => Partial<ErrorBoundaryState> | null)
      | null,
    callback?: () => void
  ) => {
    const nextPatch =
      typeof updater === 'function' ? updater(instance.state) : updater;
    if (nextPatch) {
      instance.state = { ...instance.state, ...nextPatch };
    }
    callback?.();
  }) as ErrorBoundary['setState'];
}

test('ErrorBoundary renders children unchanged when no rendering error occurs', () => {
  const html = renderToStaticMarkup(
    <ErrorBoundary>
      <div data-testid="healthy-app">FloodLens Command Workspace</div>
    </ErrorBoundary>
  );

  assert.ok(html.includes('FloodLens Command Workspace'));
  assert.equal(html.includes('Something went wrong'), false);
});

test('ErrorBoundary catches rendering error, shows FloodLens fallback, hides sensitive details, and makes zero backend calls', () => {
  const originalFetch = globalThis.fetch;
  const originalError = console.error;
  let fetchCalls = 0;
  const loggedLines: string[] = [];

  globalThis.fetch = (async () => {
    fetchCalls += 1;
    throw new Error('Fallback must never call fetch');
  }) as typeof fetch;
  console.error = (...args: unknown[]) => {
    loggedLines.push(args.map((a) => String(a)).join(' '));
  };

  try {
    const sensitiveError = new Error(
      'Render failed with GEMINI_API_KEY=AIzaSensitiveSecretKey98765 Authorization: Bearer secret_jwt_token header x-goog-api-key'
    );
    sensitiveError.name = 'TypeError';
    sensitiveError.stack =
      'TypeError: secret stack\n    at SecretInternalComponent (/app/applet/src/App.tsx:99:12)';

    const instance = new ErrorBoundary({
      children: <div>Normal FloodLens Content</div>,
    });

    // Simulate React lifecycle: getDerivedStateFromError -> state update -> componentDidCatch -> render
    const derived = ErrorBoundary.getDerivedStateFromError(sensitiveError);
    instance.state = { ...instance.state, ...derived };
    instance.componentDidCatch(sensitiveError, {
      componentStack: '\n    in BrokenPanel\n    in App',
    });

    const fallbackHtml = renderToStaticMarkup(instance.render());

    // Verify required branding, heading, recovery action, accessibility, and non-sensitive reference
    assert.ok(fallbackHtml.includes('FloodLens'));
    assert.ok(fallbackHtml.includes('Something went wrong'));
    assert.ok(fallbackHtml.includes('Try Again'));
    assert.ok(fallbackHtml.includes('role="alert"'));
    assert.ok(instance.state.errorReference && /^FL-UI-[A-Z0-9]+$/.test(instance.state.errorReference));
    assert.ok(fallbackHtml.includes(instance.state.errorReference));

    // "Return to Dashboard" is omitted when no safe navigation callback is supplied
    assert.equal(fallbackHtml.includes('Return to Dashboard'), false);

    // Verify sensitive error details, API keys, headers, env vars, and stack traces never leak
    const forbiddenSubstrings = [
      'AIzaSensitiveSecretKey98765',
      'GEMINI_API_KEY',
      'Authorization',
      'secret_jwt_token',
      'x-goog-api-key',
      'SecretInternalComponent',
      '/app/applet',
      'BrokenPanel',
    ];
    for (const secret of forbiddenSubstrings) {
      assert.equal(
        fallbackHtml.includes(secret),
        false,
        `Fallback UI must not expose "${secret}"`
      );
      for (const line of loggedLines) {
        assert.equal(
          line.includes(secret),
          false,
          `Sanitized console.error log must not expose "${secret}"`
        );
      }
    }

    assert.equal(loggedLines.length, 1);
    assert.ok(loggedLines[0].includes('[FloodLens][ErrorBoundary]'));
    assert.ok(loggedLines[0].includes('TypeError'));
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
    console.error = originalError;
  }
});

test('ErrorBoundary "Try Again" resets boundary state and re-renders application children cleanly', () => {
  let resetHookCalls = 0;
  const instance = new ErrorBoundary({
    children: <div>Recovered FloodLens Dashboard</div>,
    onReset: () => {
      resetHookCalls += 1;
    },
  });
  attachTestSetState(instance);

  // Trigger error state
  const derived = ErrorBoundary.getDerivedStateFromError(new Error('Simulated render crash'));
  instance.state = { ...instance.state, ...derived };
  assert.equal(instance.state.hasError, true);
  assert.equal(instance.state.resetCount, 0);

  const errorHtml = renderToStaticMarkup(instance.render());
  assert.ok(errorHtml.includes('Something went wrong'));

  // Trigger "Try Again"
  instance.handleReset();
  assert.equal(instance.state.hasError, false);
  assert.equal(instance.state.errorReference, null);
  assert.equal(instance.state.resetCount, 1);
  assert.equal(resetHookCalls, 1);

  const recoveredHtml = renderToStaticMarkup(instance.render());
  assert.ok(recoveredHtml.includes('Recovered FloodLens Dashboard'));
  assert.equal(recoveredHtml.includes('Something went wrong'), false);
});

test('ErrorBoundary optionally renders "Return to Dashboard" only when a safe navigation callback is supplied', () => {
  let dashboardCalls = 0;
  const instance = new ErrorBoundary({
    children: <div>Dashboard Content</div>,
    onReturnToDashboard: () => {
      dashboardCalls += 1;
    },
  });
  attachTestSetState(instance);

  instance.state = {
    ...instance.state,
    ...ErrorBoundary.getDerivedStateFromError(new Error('Simulated view failure')),
  };

  const fallbackHtml = renderToStaticMarkup(instance.render());
  assert.ok(fallbackHtml.includes('Return to Dashboard'));
  assert.ok(fallbackHtml.includes('Try Again'));

  instance.handleReturnToDashboard();
  assert.equal(dashboardCalls, 1);
  assert.equal(instance.state.hasError, false);
  assert.equal(instance.state.errorReference, null);
});

test('createSafeErrorReference produces non-sensitive FL-UI formatted references and src/main.tsx wraps App in ErrorBoundary', () => {
  const ref = createSafeErrorReference();
  assert.match(ref, /^FL-UI-[A-Z0-9]{6}$/);

  const mainSource = fs.readFileSync(path.resolve(process.cwd(), 'src', 'main.tsx'), 'utf8');
  assert.ok(mainSource.includes("import {ErrorBoundary} from './components/ErrorBoundary.tsx'"));
  assert.ok(mainSource.includes('<ErrorBoundary>'));
  assert.ok(mainSource.includes('<App />'));
  assert.ok(mainSource.includes('</ErrorBoundary>'));
});
