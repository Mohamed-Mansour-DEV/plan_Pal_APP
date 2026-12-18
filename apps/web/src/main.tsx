import { IdentityProvider } from './features/identity/IdentityContext';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '../../../packages/design-tokens/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/shell.css';
import { App } from './App';
import { applyTheme } from './shell/useTheme';
import { THEME_STORAGE_KEY, parseTheme } from './shell/routes';

try {
  applyTheme(parseTheme(window.localStorage.getItem(THEME_STORAGE_KEY)));
} catch {
  /* storage unavailable: follow the device theme */
}

const root = document.getElementById('root');
if (!root) throw new Error('Application root element is missing.');
const queryClient = new QueryClient({
  // Never pause a request on the browser's guess: try it and show the real outcome (DC-039).
  defaultOptions: { queries: { networkMode: 'always' } },
});

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <IdentityProvider><App /></IdentityProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
import './styles/identity.css';
