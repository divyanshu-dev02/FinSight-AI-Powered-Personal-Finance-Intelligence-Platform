import {isAxiosError} from 'axios';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from '@/features/auth/AuthContext';
import { App } from '@/app/App';
import '@/styles/globals.css';
import '@/styles/product.css';
import '@/styles/depth.css';
import { watchQuality } from './lib/quality';

const stopQuality = watchQuality();
if (import.meta.hot) import.meta.hot.dispose(stopQuality);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      retry: (attempt,error) => {
        const status=isAxiosError(error)?error.response?.status:undefined;
        return attempt===0 && (status===undefined || status>=500);
      },
      refetchOnWindowFocus: false,
    },
  },
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <App />
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
);

