import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider, Navigate } from 'react-router-dom';
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RequireAuth, FullPageSpinner, signOutOn401 } from './lib/auth';
import { Toaster } from './components/ui/toast';
import './styles.css';

// Route-level code splitting: the editor (Tiptap/Yjs) is only loaded on /d/:id.
const LoginPage = lazy(() => import('./pages/auth/LoginPage'));
const HomePage = lazy(() => import('./pages/home/HomePage'));
const EditorPage = lazy(() => import('./pages/editor/EditorPage'));
const AdminPage = lazy(() => import('./pages/admin/AdminPage'));
const StoragePage = lazy(() => import('./storage/StoragePage'));

const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError: (e) => signOutOn401(queryClient)(e) }),
  mutationCache: new MutationCache({ onError: (e) => signOutOn401(queryClient)(e) }),
  defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } },
});

const page = (el: React.ReactNode) => <Suspense fallback={<FullPageSpinner />}>{el}</Suspense>;

const router = createBrowserRouter([
  { path: '/login', element: page(<LoginPage mode="login" />) },
  { path: '/register', element: page(<LoginPage mode="register" />) },
  { path: '/', element: page(<RequireAuth><HomePage /></RequireAuth>) },
  { path: '/folders/:folderId', element: page(<RequireAuth><HomePage /></RequireAuth>) },
  { path: '/d/:docId', element: page(<RequireAuth><EditorPage /></RequireAuth>) },
  { path: '/admin/*', element: page(<RequireAuth><AdminPage /></RequireAuth>) },
  { path: '/storage', element: page(<RequireAuth><StoragePage /></RequireAuth>) },
  { path: '*', element: <Navigate to="/" replace /> },
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <Toaster />
    </QueryClientProvider>
  </StrictMode>,
);
