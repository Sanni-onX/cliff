import { Route, Routes, useLocation } from 'react-router-dom';
import { Shell } from './components/Shell';
import { HomePage } from './pages/HomePage';
import { TokenPage } from './pages/TokenPage';
import { WalletPage } from './pages/WalletPage';
import { TxPage } from './pages/TxPage';
import { SmartMoneyPage } from './pages/SmartMoneyPage';
import { TokenizedPage } from './pages/TokenizedPage';
import { SavedPage } from './pages/SavedPage';
import { MethodologyPage } from './pages/MethodologyPage';
import { SharePage } from './pages/SharePage';
import { WorkspacePage } from './workspace/WorkspacePage';
import { useConfig } from './lib/config';

export function App() {
  useConfig();
  const loc = useLocation();
  if (loc.pathname.startsWith('/s/')) {
    return (
      <Routes>
        <Route path="/s/:slug" element={<SharePage />} />
      </Routes>
    );
  }
  return (
    <Shell>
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
    </Shell>
  );
}
