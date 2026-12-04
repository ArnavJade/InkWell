/**
 * Admin console (M2 / N5). Mounted at /admin/* by main.tsx.
 * Metadata-only model (D4): admins manage users, policy and the audit log;
 * they never see document content here.
 */
import { Suspense, lazy, type ReactNode } from 'react';
import { Link, NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { ArrowLeft, FileText, LayoutDashboard, ScrollText, ShieldAlert, SlidersHorizontal, Users } from 'lucide-react';
import { buttonClasses, EmptyState, Logo, Spinner, ThemeToggle, cn } from '@/components/ui';
import { useMe } from '@/lib/auth';

const OverviewPanel = lazy(() => import('./OverviewPanel'));
const UsersPanel = lazy(() => import('./UsersPanel'));
const DocsPanel = lazy(() => import('./DocsPanel'));
const PolicyPanel = lazy(() => import('./PolicyPanel'));
const AuditPanel = lazy(() => import('./AuditPanel'));

const NAV: Array<{ to: string; label: string; icon: ReactNode; end?: boolean }> = [
  { to: '/admin', label: 'Overview', icon: <LayoutDashboard />, end: true },
  { to: '/admin/users', label: 'Users', icon: <Users /> },
  { to: '/admin/documents', label: 'Documents', icon: <FileText /> },
  { to: '/admin/policy', label: 'Sharing & policy', icon: <SlidersHorizontal /> },
  { to: '/admin/audit', label: 'Audit log', icon: <ScrollText /> },
];

function Forbidden() {
  return (
    <main className="grid min-h-dvh place-items-center bg-[var(--app-bg)] px-4">
      <EmptyState
        icon={<ShieldAlert />}
        title="403 · Administrators only"
        description="You don't have permission to open the admin console. Ask an administrator if you need access."
        action={
          <Link to="/" className={buttonClasses('primary')}>
            <ArrowLeft className="size-4" />
            Back to documents
          </Link>
        }
      />
    </main>
  );
}

export default function AdminPage() {
  const { data } = useMe();
  const user = data?.user;
  if (!user?.isAdmin) return <Forbidden />;

  return (
    <div className="flex min-h-dvh flex-col bg-[var(--app-bg)] text-[var(--text)]">
      <a
        href="#admin-main"
        className="sr-only z-50 rounded bg-[var(--surface)] px-3 py-2 focus:not-sr-only focus:fixed focus:left-2 focus:top-2"
      >
        Skip to content
      </a>
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-[var(--border)] bg-[var(--surface)] px-4">
        <Link to="/" aria-label="Inkwell home" className="flex items-center">
          <Logo />
        </Link>
        <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[12px] font-medium text-[var(--accent-soft-fg)]">Admin</span>
        <div className="flex-1" />
        <ThemeToggle />
        <Link to="/" className="text-[13px] font-medium text-[var(--text-2)] hover:text-[var(--text)] hover:underline">
          Back to documents
        </Link>
      </header>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <nav aria-label="Admin sections" className="shrink-0 border-b border-[var(--border)] p-2 md:w-56 md:border-b-0 md:border-r md:p-3">
          <ul className="flex gap-1 overflow-x-auto md:flex-col">
            {NAV.map((n) => (
              <li key={n.to}>
                <NavLink
                  to={n.to}
                  end={n.end}
                  className={({ isActive }) =>
                    cn(
                      'flex items-center gap-2.5 whitespace-nowrap rounded-[var(--radius-md)] px-3 py-2 text-[13.5px] font-medium transition-colors [&_svg]:size-4',
                      'focus-visible:outline-2 focus-visible:outline-[var(--ring)]',
                      isActive
                        ? 'bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                        : 'text-[var(--text-2)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]',
                    )
                  }
                >
                  {n.icon}
                  {n.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <main id="admin-main" tabIndex={-1} className="min-w-0 flex-1 p-4 focus:outline-none md:p-8">
          <div className="mx-auto max-w-6xl">
            <Suspense
              fallback={
                <div className="grid place-items-center py-24">
                  <Spinner size={24} />
                </div>
              }
            >
              <Routes>
                <Route index element={<OverviewPanel />} />
                <Route path="users" element={<UsersPanel />} />
                <Route path="documents" element={<DocsPanel />} />
                <Route path="policy" element={<PolicyPanel />} />
                <Route path="audit" element={<AuditPanel />} />
                <Route path="*" element={<Navigate to="/admin" replace />} />
              </Routes>
            </Suspense>
          </div>
        </main>
      </div>
    </div>
  );
}
