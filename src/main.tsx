import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { initAppUpdater } from './utils/appUpdater.ts';
import './index.css';

declare global {
  interface Window {
    gm_authFailure?: () => void;
  }
}

if (typeof window !== 'undefined') {
  window.gm_authFailure = () => {
    window.dispatchEvent(new CustomEvent('gmp-auth-error'));
  };

  const origConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    const joined = args.map(String).join(' ');
    if (
      /BillingNotEnabledMapError|ApiNotActivatedMapError|RefererNotAllowedMapError|InvalidKeyMapError/i.test(
        joined
      )
    ) {
      window.dispatchEvent(new CustomEvent('gmp-auth-error'));
    } else if (/OverQuotaMapError|QuotaExceededError/i.test(joined)) {
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    }
    origConsoleError.apply(console, args);
  };
}

initAppUpdater();

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
