import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './styles/base.css';
import './styles/identity.css';
import { AuthScreen } from './features/identity/AuthScreen';

const root = document.getElementById('root');
if (!root) throw new Error('Application root element is missing.');
const queryClient = new QueryClient();

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<AuthScreen />} />
          <Route path="/auth/recovery" element={<AuthScreen />} />
          <Route path="*" element={<main><h1>Page not found</h1><a href="/">Return to Plan Pal</a></main>} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
