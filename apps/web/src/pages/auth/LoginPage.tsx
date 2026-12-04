import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import type { User } from '@inkwell/shared';

// zod + schemas are fetched after first paint so they stay out of the initial bundle.
const loadSchemas = () => import('@inkwell/shared').then((m) => ({ loginSchema: m.loginSchema, registerSchema: m.registerSchema }));
import { api, ApiError } from '@/lib/api';
import { useAuthConfig, useMe, useSetMe } from '@/lib/auth';
import { Button, IconButton, Logo, TextField, ThemeToggle, buttonClasses } from '@/components/ui';
import { BrandPanel } from './BrandPanel';

type Mode = 'login' | 'register';
type Field = 'name' | 'email' | 'password';

/** Only allow same-origin absolute paths (blocks `//evil.com` and `/\evil.com`). */
export function safeNext(raw: string | null): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return '/';
  if (raw.startsWith('/login') || raw.startsWith('/register')) return '/';
  return raw;
}

const copy = {
  login: {
    title: 'Welcome back',
    sub: 'Sign in to pick up where you left off.',
    submit: 'Sign in',
    switchText: 'New to Inkwell?',
    switchLink: 'Create an account',
  },
  register: {
    title: 'Create your account',
    sub: 'Write, share and edit together in real time.',
    submit: 'Create account',
    switchText: 'Already have an account?',
    switchLink: 'Sign in',
  },
} as const;

export default function LoginPage({ mode }: { mode: Mode }) {
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const navigate = useNavigate();
  const me = useMe();
  const config = useAuthConfig();
  const setMe = useSetMe();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const firstRef = useRef<HTMLInputElement>(null);

  const t = copy[mode];
  const isRegister = mode === 'register';
  /** Admin policy turned sign-ups off: explain up-front instead of a form that can only fail. */
  const signupClosed = isRegister && config.data?.signupAllowed === false;
  const nextQs = next !== '/' ? `?next=${encodeURIComponent(next)}` : '';
  const oauthError = params.get('error');

  useEffect(() => {
    document.title = `${t.submit} · Inkwell`;
    setErrors({});
    setFormError(null);
    firstRef.current?.focus();
  }, [mode, t.submit]);

  useEffect(() => {
    void loadSchemas();
  }, []);

  if (me.data?.user) return <Navigate to={next} replace />;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setFormError(null);
    const { loginSchema, registerSchema } = await loadSchemas();
    const parsed = isRegister ? registerSchema.safeParse({ name, email, password }) : loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      const errs: Partial<Record<Field, string>> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as Field;
        if (errs[key]) continue;
        errs[key] =
          key === 'email'
            ? 'Enter a valid email address'
            : key === 'password' && !isRegister
              ? 'Enter your password'
              : issue.message;
      }
      setErrors(errs);
      const firstBad = (['name', 'email', 'password'] as Field[]).find((f) => errs[f]);
      if (firstBad) document.getElementById(`auth-${firstBad}`)?.focus();
      return;
    }
    setErrors({});
    setSubmitting(true);
    try {
      const res = await api.post<{ user: User }>(isRegister ? '/api/auth/register' : '/api/auth/login', parsed.data);
      setMe(res.user);
      navigate(next, { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) setFormError('That email and password don’t match. Try again.');
        else if (err.status === 409) setErrors({ email: 'An account with this email already exists.' });
        else if (err.status === 429) setFormError('Too many attempts. Wait a minute and try again.');
        else if (isRegister && err.status === 403) {
          setFormError('New sign-ups are turned off by your administrator. Ask them for an account, or sign in if you already have one.');
          void config.refetch();
        }
        else setFormError(err.message || 'Something went wrong. Try again.');
      } else {
        setFormError('Can’t reach Inkwell. Check your connection and try again.');
      }
      setSubmitting(false);
    }
  }

  const clearErr = (f: Field) => errors[f] && setErrors((e) => ({ ...e, [f]: undefined }));

  return (
    <div className="grid min-h-dvh bg-[var(--surface)] lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
      <BrandPanel />

      <main className="relative flex min-w-0 flex-col px-5 py-6 sm:px-10">
        <div className="flex items-center justify-between">
          <Link to="/" className="rounded-[var(--radius-sm)] lg:invisible" aria-label="Inkwell home">
            <Logo size={26} />
          </Link>
          <ThemeToggle />
        </div>

        <div className="mx-auto flex w-full max-w-[360px] flex-1 flex-col justify-center py-10">
          <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.025em] text-[var(--text)]">{t.title}</h1>
          <p className="mt-1.5 text-sm text-[var(--muted)]">{t.sub}</p>

          {signupClosed ? (
            <div
              role="status"
              className="mt-7 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-2)] px-4 py-3.5 text-[13.5px] leading-relaxed text-[var(--text)]"
            >
              <p className="font-medium">New sign-ups are turned off</p>
              <p className="mt-1 text-[var(--muted)]">
                Your administrator isn’t accepting new accounts right now. Ask them to create one for you, or sign in if you already have an
                account.
              </p>
              <Link to={`/login${nextQs}`} className={buttonClasses('primary', 'md', 'mt-4 h-10 w-full')}>
                Sign in
              </Link>
            </div>
          ) : (
          <>
          {config.data?.google && (
            <>
              <a
                href={`/api/auth/google?next=${encodeURIComponent(next)}`}
                className={buttonClasses('secondary', 'md', 'mt-7 h-10 w-full')}
              >
                <GoogleIcon />
                Continue with Google
              </a>
              <div className="my-5 flex items-center gap-3 text-xs text-[var(--faint)]" role="separator">
                <span className="h-px flex-1 bg-[var(--border)]" />
                or with email
                <span className="h-px flex-1 bg-[var(--border)]" />
              </div>
            </>
          )}

          {(formError || oauthError) && (
            <div
              role="alert"
              className="mt-6 rounded-[var(--radius-md)] border border-[var(--danger)]/25 bg-[var(--danger-soft)] px-3 py-2.5 text-[13px] text-[var(--danger-fg)]"
            >
              {formError ?? 'Google sign-in didn’t complete. Try again or use email.'}
            </div>
          )}

          <form noValidate onSubmit={onSubmit} className={`flex flex-col gap-4 ${config.data?.google ? '' : 'mt-7'} ${formError || oauthError ? 'mt-4' : ''}`}>
            {isRegister && (
              <TextField
                ref={firstRef}
                id="auth-name"
                label="Name"
                autoComplete="name"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  clearErr('name');
                }}
                error={errors.name}
                className="[&_input]:h-10"
              />
            )}
            <TextField
              ref={isRegister ? undefined : firstRef}
              id="auth-email"
              label="Email"
              type="email"
              inputMode="email"
              autoComplete="email"
              spellCheck={false}
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                clearErr('email');
              }}
              error={errors.email}
              className="[&_input]:h-10"
            />
            <TextField
              id="auth-password"
              label="Password"
              type={showPw ? 'text' : 'password'}
              autoComplete={isRegister ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                clearErr('password');
              }}
              error={errors.password}
              hint={isRegister ? 'At least 8 characters.' : undefined}
              className="[&_input]:h-10"
              trailing={
                <IconButton
                  size="xs"
                  aria-label={showPw ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPw((v) => !v)}
                  className="size-7"
                >
                  {showPw ? <EyeOff /> : <Eye />}
                </IconButton>
              }
            />
            <Button type="submit" variant="primary" loading={submitting} className="mt-2 h-10 w-full">
              {submitting ? (isRegister ? 'Creating account…' : 'Signing in…') : t.submit}
            </Button>
          </form>

          {/* Don't advertise account creation while sign-ups are closed. */}
          {(isRegister || config.data?.signupAllowed !== false) && (
            <p className="mt-6 text-center text-[13px] text-[var(--muted)]">
              {t.switchText}{' '}
              <Link
                to={`${isRegister ? '/login' : '/register'}${nextQs}`}
                className="font-medium text-[var(--accent)] underline-offset-4 hover:underline"
              >
                {t.switchLink}
              </Link>
            </p>
          )}
          </>
          )}
        </div>

        <p className="text-center text-xs text-[var(--faint)]">
          Documents are saved as you type and synced to everyone in the room.
        </p>
      </main>
    </div>
  );
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="size-4">
      <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8Z" />
      <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24Z" />
      <path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8l4-3.1Z" />
      <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9Z" />
    </svg>
  );
}
