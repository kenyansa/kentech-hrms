import '@fontsource-variable/inter';
import '@fontsource-variable/montserrat';
import './index.css';
import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Link, Navigate, Outlet, RouterProvider } from 'react-router';
import { AppLayout, SETTINGS_NAV, useSignedIn, visible } from './components/app-layout.tsx';
import { Button, buttonStyle } from './components/button.tsx';
import { Loading, Notice } from './components/notice.tsx';
import { AccountPage } from './features/account/account-page.tsx';
import { AuthPage } from './features/auth/auth-page.tsx';
import { ForgottenPasswordPage, SetPasswordPage, VerifyEmailPage } from './features/auth/password-pages.tsx';
import { SignInPage } from './features/auth/sign-in-page.tsx';
import { SignUpPage } from './features/auth/sign-up-page.tsx';
import { EnterCodePage, SetUpTwoFactorPage } from './features/auth/two-factor.tsx';
import { HomePage } from './features/home/home-page.tsx';
import { LandingPage } from './features/home/landing-page.tsx';
import { AuditPage } from './features/settings/audit-page.tsx';
import { RolesPage } from './features/settings/roles-page.tsx';
import { SettingsLayout } from './features/settings/settings-layout.tsx';
import { SignInsPage } from './features/settings/sign-ins-page.tsx';
import { UsersPage } from './features/settings/users-page.tsx';
import { messageOf } from './lib/api.ts';
import { queryClient, useMe } from './lib/session.ts';

/** Pages for people who are not signed in. Everyone else goes to the app. */
function SignedOutOnly() {
  const me = useMe();
  if (me.isPending) return <Loading />;
  return me.data ? <Navigate to="/app" replace /> : <Outlet />;
}

/** The app itself, once every step of signing in is done. */
function SignedIn() {
  const me = useMe();
  // Kept here because turning on two-factor login finishes the sign-in, and the recovery codes
  // must stay on screen until the person has saved them.
  const [codes, setCodes] = useState<string[]>();

  if (me.isPending) return <Loading />;
  if (me.data === undefined) {
    return (
      <AuthPage title="We cannot load your account">
        <Notice kind="error">{messageOf(me.error)}</Notice>
        <Button onClick={() => void me.refetch()}>Try again</Button>
      </AuthPage>
    );
  }
  if (me.data === null) return <Navigate to="/sign-in" replace />;
  if (me.data.next === 'enter_code') return <EnterCodePage />;
  if (me.data.next === 'set_up_two_factor') return <SetUpTwoFactorPage codes={codes} onCodes={setCodes} />;
  return <AppLayout me={me.data} />;
}

function FirstSetting() {
  const first = visible(SETTINGS_NAV, useSignedIn())[0];
  return <Navigate to={first?.to ?? '/app'} replace />;
}

const NotFoundPage = () => (
  <AuthPage title="Page not found" intro="The address may be wrong, or the page may have moved.">
    <Link to="/" className={buttonStyle()}>
      Go to the start
    </Link>
  </AuthPage>
);

const router = createBrowserRouter([
  {
    element: <SignedOutOnly />,
    children: [
      { path: '/', element: <LandingPage /> },
      { path: '/sign-up', element: <SignUpPage /> },
      { path: '/sign-in', element: <SignInPage /> },
      { path: '/forgotten-password', element: <ForgottenPasswordPage /> },
    ],
  },
  // Email links work whoever is signed in to this browser.
  { path: '/verify-email', element: <VerifyEmailPage /> },
  { path: '/reset-password', element: <SetPasswordPage /> },
  { path: '/accept-invitation', element: <SetPasswordPage /> },
  {
    path: '/app',
    element: <SignedIn />,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'account', element: <AccountPage /> },
      {
        path: 'settings',
        element: <SettingsLayout />,
        children: [
          { index: true, element: <FirstSetting /> },
          { path: 'users', element: <UsersPage /> },
          { path: 'roles', element: <RolesPage /> },
          { path: 'sign-ins', element: <SignInsPage /> },
          { path: 'audit-log', element: <AuditPage /> },
        ],
      },
    ],
  },
  { path: '*', element: <NotFoundPage /> },
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
