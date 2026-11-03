import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './styles/base.css';

const root = document.getElementById('root');
if (!root) throw new Error('Application root element is missing.');
const queryClient = new QueryClient();

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<main><h1>Plan Pal</h1><p>Your planning workspace is getting ready.</p></main>} />
          <Route path="*" element={<main><h1>Page not found</h1><a href="/">Return to Plan Pal</a></main>} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
