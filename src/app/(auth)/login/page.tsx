'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { createClient } from '@/lib/backend/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  ArrowRight,
  Eye,
  EyeOff,
  LoaderCircle,
  MessageSquare,
} from 'lucide-react';
import { InboxPreview } from './inbox-preview';

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginPageInner />
    </Suspense>
  );
}

function LoginPageInner() {
  const searchParams = useSearchParams();
  // Forwarded from `/join/<token>` when the visitor already has an
  // account. After a successful sign-in we send them to the join
  // page to accept rather than to /dashboard.
  const inviteToken = searchParams.get('invite');
  const t = useTranslations('LoginPage');
  // Set by /auth/callback when an emailed link (confirmation, password
  // reset) could not be turned into a session — see src/lib/auth/callback.ts.
  const linkError = searchParams.get('error');
  const linkErrorMessage =
    linkError === 'link_expired'
      ? t('linkExpired')
      : linkError === 'link_invalid'
        ? t('linkInvalid')
        : null;

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [visible, setVisible] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError(null);
    setLoading(true);
    try {
      const result = await createClient().auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (result.error) {
        setError(result.error.message);
        setLoading(false);
        return;
      }
    } catch {
      setError(t('offline'));
      setLoading(false);
      return;
    }
    // A full navigation sends the freshly written Cognito cookies to the protected page.
    const destination = inviteToken
      ? `/join/${encodeURIComponent(inviteToken)}`
      : searchParams.get('setup') === '1'
        ? '/onboarding'
        : '/dashboard';
    window.location.href = destination;
  };

  const inputClass =
    'h-12 rounded-xl border-slate-300 bg-white px-4 text-slate-950 placeholder:text-slate-400 focus-visible:border-violet-600 focus-visible:ring-violet-100 dark:bg-white';
  const linkClass =
    'font-semibold text-violet-700 hover:underline underline-offset-4';
  return (
    <main className="grid min-h-dvh bg-white text-slate-950 [color-scheme:light] lg:grid-cols-2 lg:p-4">
      <section className="mx-auto flex w-full max-w-[480px] flex-col px-6 py-8 sm:px-10">
        <div className="flex items-center gap-2.5 text-xl font-bold tracking-tight">
          <span className="grid size-10 place-items-center rounded-xl bg-violet-600 text-white">
            <MessageSquare aria-hidden className="size-6" />
          </span>
          Atira CRM
        </div>
        <div className="my-auto py-12">
          <h1 className="text-4xl font-semibold tracking-[-.045em]">
            {inviteToken ? t('titleAccept') : t('titleWelcome')}
          </h1>
          <p className="mt-2 text-slate-600">
            {inviteToken ? t('descAccept') : t('descWelcome')}
          </p>
          <form
            onSubmit={handleLogin}
            aria-busy={loading}
            className="mt-8 grid gap-5"
          >
            {(error || linkErrorMessage) && (
              <p
                role="alert"
                className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800"
              >
                {error || linkErrorMessage}
              </p>
            )}
            <div className="grid gap-2">
              <Label htmlFor="email">{t('emailLabel')}</Label>
              <Input
                id="email"
                name="email"
                autoComplete="username"
                autoCapitalize="none"
                type="email"
                placeholder={t('emailPlaceholder')}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className={inputClass}
              />
            </div>
            <div className="grid gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <Label htmlFor="password">{t('passwordLabel')}</Label>
                <Link href="/forgot-password" className={linkClass}>
                  {t('forgotPassword')}
                </Link>
              </div>
              <div className="relative">
                <Input
                  id="password"
                  name="password"
                  autoComplete="current-password"
                  type={visible ? 'text' : 'password'}
                  placeholder={t('passwordPlaceholder')}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className={inputClass + ' pr-12'}
                />
                <button
                  type="button"
                  aria-label={visible ? t('hide') : t('show')}
                  aria-controls="password"
                  onClick={() => setVisible(!visible)}
                  className="absolute inset-y-0 right-0 grid w-12 place-items-center rounded-xl text-slate-500 hover:text-violet-700"
                >
                  {visible ? <EyeOff size={19} /> : <Eye size={19} />}
                </button>
              </div>
            </div>
            <Button
              type="submit"
              disabled={loading}
              className="mt-1 h-12 w-full rounded-xl bg-violet-600 text-base font-semibold text-white shadow-md shadow-violet-200 hover:bg-violet-700"
            >
              {loading ? (
                <>
                  <LoaderCircle className="animate-spin" />
                  {t('signingIn')}
                </>
              ) : (
                <>
                  {t('signIn')}
                  <ArrowRight aria-hidden />
                </>
              )}
            </Button>
          </form>
          <p className="mt-7 text-center text-sm text-slate-600">
            {t('noAccount')}{' '}
            <Link
              href={
                inviteToken
                  ? `/signup?invite=${encodeURIComponent(inviteToken)}`
                  : '/signup'
              }
              className={linkClass}
            >
              {t('createAccount')}
            </Link>
          </p>
        </div>
        <footer className="flex items-center justify-between text-xs text-slate-500">
          <span>© Atira Labs</span>
          <Link href="/privacy" className="hover:underline">
            {t('privacy')}
          </Link>
        </footer>
      </section>
      <InboxPreview />
    </main>
  );
}
