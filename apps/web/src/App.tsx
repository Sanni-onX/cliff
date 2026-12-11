import { lazy, Suspense } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Shell } from './components/Shell';
import { HomePage } from './pages/HomePage';
import { useConfig } from './lib/config';

// Each page loads on first visit, so the home page does not wait for the canvas, charts or layout engine.
const TokenPage = lazy(() => import('./pages/TokenPage').then((m) => ({ default: m.TokenPage })));
const WalletPage = lazy(() => import('./pages/WalletPage').then((m) => ({ default: m.WalletPage })));
const TxPage = lazy(() => import('./pages/TxPage').then((m) => ({ default: m.TxPage })));
const SmartMoneyPage = lazy(() =>
  import('./pages/SmartMoneyPage').then((m) => ({ default: m.SmartMoneyPage })),
);
const TokenizedPage = lazy(() => import('./pages/TokenizedPage').then((m) => ({ default: m.TokenizedPage })));
const SavedPage = lazy(() => import('./pages/SavedPage').then((m) => ({ default: m.SavedPage })));
const MethodologyPage = lazy(() =>
  import('./pages/MethodologyPage').then((m) => ({ default: m.MethodologyPage })),
);
const SharePage = lazy(() => import('./pages/SharePage').then((m) => ({ default: m.SharePage })));
const WorkspacePage = lazy(() =>
  import('./workspace/WorkspacePage').then((m) => ({ default: m.WorkspacePage })),
);

export function App() {
  useConfig();
  const loc = useLocation();
  if (loc.pathname.startsWith('/s/')) {
    return (
      <ErrorBoundary>
        <Suspense fallback={null}>
          <Routes>
            <Route path="/s/:slug" element={<SharePage />} />
          </Routes>
        </Suspense>
      </ErrorBoundary>
    );
  }
  return (
    <Shell>
      <ErrorBoundary key={loc.pathname.split('/')[1]}>
        <Suspense fallback={<div className="p-8 text-sm text-ink3">Loading…</div>}>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/investigate" element={<WorkspacePage />} />
            <Route path="/investigate/:id" element={<WorkspacePage />} />
            <Route path="/token/:mint" element={<TokenPage />} />
            <Route path="/wallet/:addr" element={<WalletPage />} />
            <Route path="/tx/:sig" element={<TxPage />} />
            <Route path="/smart-money" element={<SmartMoneyPage />} />
            <Route path="/tokenized" element={<TokenizedPage />} />
            <Route path="/saved" element={<SavedPage />} />
            <Route path="/methodology" element={<MethodologyPage />} />
            <Route path="*" element={<div className="p-8 text-ink2">Page not found.</div>} />
          </Routes>
        </Suspense>
      </ErrorBoundary>
    </Shell>
  );
}
