import './lib/zod-setup.ts';
import '@fontsource-variable/inter';
import '@fontsource-variable/montserrat';
import './index.css';
import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Link, Navigate, Outlet, type RouteObject, RouterProvider } from 'react-router';
import { AppLayout, SETTINGS_NAV, useSignedIn, visible } from './components/app-layout.tsx';
import { Button, buttonStyle } from './components/button.tsx';
import { Loading, Notice } from './components/notice.tsx';
import { AccountPage } from './features/account/account-page.tsx';
import { ApprovalPage } from './features/approvals/approval-page.tsx';
import { ApprovalsPage, StandInPage } from './features/approvals/approvals-page.tsx';
import { AuthPage } from './features/auth/auth-page.tsx';
import { ForgottenPasswordPage, SetPasswordPage, VerifyEmailPage } from './features/auth/password-pages.tsx';
import { SignInPage } from './features/auth/sign-in-page.tsx';
import { SignUpPage } from './features/auth/sign-up-page.tsx';
import { EnterCodePage, SetUpTwoFactorPage } from './features/auth/two-factor.tsx';
import { ClaimPage } from './features/claims/claim-page.tsx';
import { AllClaimsPage, MyClaimsPage } from './features/claims/claims-page.tsx';
import { BatchPage, PaymentsPage } from './features/claims/payments-page.tsx';
import { HomePage } from './features/home/home-page.tsx';
import { LandingPage } from './features/home/landing-page.tsx';
import { BalancesPage, LeaveRequestsPage } from './features/leave/balances-page.tsx';
import { AwayPage } from './features/leave/away-page.tsx';
import { GrantsPage, NewGrantPage } from './features/leave/grants-page.tsx';
import { LeaveTab, MyLeavePage } from './features/leave/my-leave-page.tsx';
import { LeaveRequestPage } from './features/leave/request-page.tsx';
import { NotificationsPage } from './features/notifications/notifications.tsx';
import { DirectoryPage, OrgChartPage } from './features/people/directory-page.tsx';
import { DocumentsTab } from './features/people/documents-tab.tsx';
import { FamilyTab } from './features/people/family-tab.tsx';
import { HistoryTab } from './features/people/history-tab.tsx';
import { DocumentsToCheckPage, MissingDocumentsPage, PeoplePage } from './features/people/people-page.tsx';
import { OverviewTab, RecordLayout } from './features/people/record-page.tsx';
import { BuilderPage } from './features/reports/builder-page.tsx';
import { ReportPage } from './features/reports/report-page.tsx';
import { SchedulesPage } from './features/reports/schedules-page.tsx';
import { ReportFilesPage, ReportsPage } from './features/reports/reports-page.tsx';
import { AuditPage } from './features/settings/audit-page.tsx';
import { ClaimSettingsPage } from './features/settings/claims-page.tsx';
import { CompanyPage } from './features/settings/company-page.tsx';
import { DocumentTypesPage } from './features/settings/document-types-page.tsx';
import { LeaveSettingsPage } from './features/settings/leave-page.tsx';
import { OrganisationPage } from './features/settings/organisation-page.tsx';
import { RolesPage } from './features/settings/roles-page.tsx';
import { SettingsLayout } from './features/settings/settings-layout.tsx';
import { SignInsPage } from './features/settings/sign-ins-page.tsx';
import { UsersPage } from './features/settings/users-page.tsx';
import { WorkflowsPage } from './features/settings/workflows-page.tsx';
import { WorkingDaysPage } from './features/settings/working-days-page.tsx';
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

/** Instead of the router's own page, which is meant for developers. */
const BrokenPage = () => (
  <AuthPage title="Something went wrong" intro="It is our mistake, not yours. Nothing you saved is lost.">
    <a href="/app" className={buttonStyle()}>
      Go to the start
    </a>
  </AuthPage>
);

const recordTabs = [
  { index: true, element: <OverviewTab /> },
  { path: 'history', element: <HistoryTab /> },
  { path: 'leave', element: <LeaveTab /> },
  { path: 'documents', element: <DocumentsTab /> },
  { path: 'family', element: <FamilyTab /> },
];

const pages: RouteObject[] = [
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
      { path: 'directory', element: <DirectoryPage /> },
      { path: 'directory/chart', element: <OrgChartPage /> },
      { path: 'people', element: <PeoplePage /> },
      { path: 'people/to-check', element: <DocumentsToCheckPage /> },
      { path: 'people/missing', element: <MissingDocumentsPage /> },
      { path: 'people/:id', element: <RecordLayout />, children: recordTabs },
      { path: 'profile', element: <RecordLayout mine />, children: recordTabs },
      { path: 'leave', element: <MyLeavePage /> },
      { path: 'leave/away', element: <AwayPage /> },
      { path: 'leave/requests', element: <LeaveRequestsPage /> },
      { path: 'leave/requests/:id', element: <LeaveRequestPage /> },
      { path: 'leave/balances', element: <BalancesPage /> },
      { path: 'leave/grants', element: <GrantsPage /> },
      { path: 'leave/grants/new', element: <NewGrantPage /> },
      // Keyed, because the lists share one component but not their page or search.
      { path: 'approvals', element: <ApprovalsPage key="inbox" view="inbox" /> },
      { path: 'approvals/mine', element: <ApprovalsPage key="mine" view="mine" /> },
      { path: 'approvals/all', element: <ApprovalsPage key="all" view="all" /> },
      { path: 'approvals/stand-in', element: <StandInPage /> },
      { path: 'approvals/:id', element: <ApprovalPage /> },
      { path: 'claims', element: <MyClaimsPage /> },
      { path: 'claims/all', element: <AllClaimsPage /> },
      { path: 'claims/payments', element: <PaymentsPage /> },
      { path: 'claims/payments/:id', element: <BatchPage /> },
      { path: 'claims/:id', element: <ClaimPage /> },
      { path: 'reports', element: <ReportsPage /> },
      { path: 'reports/files', element: <ReportFilesPage /> },
      { path: 'reports/schedules', element: <SchedulesPage /> },
      { path: 'reports/build', element: <BuilderPage /> },
      { path: 'reports/build/:id', element: <BuilderPage /> },
      { path: 'reports/standard/:key', element: <ReportPage kind="standard" /> },
      { path: 'reports/saved/:key', element: <ReportPage kind="saved" /> },
      { path: 'notifications', element: <NotificationsPage /> },
      {
        path: 'settings',
        element: <SettingsLayout />,
        children: [
          { index: true, element: <FirstSetting /> },
          { path: 'users', element: <UsersPage /> },
          { path: 'roles', element: <RolesPage /> },
          { path: 'company', element: <CompanyPage /> },
          { path: 'organisation', element: <OrganisationPage /> },
          { path: 'working-days', element: <WorkingDaysPage /> },
          { path: 'leave', element: <LeaveSettingsPage /> },
          { path: 'claims', element: <ClaimSettingsPage /> },
          { path: 'documents', element: <DocumentTypesPage /> },
          { path: 'approvals', element: <WorkflowsPage /> },
          { path: 'sign-ins', element: <SignInsPage /> },
          { path: 'audit-log', element: <AuditPage /> },
        ],
      },
    ],
  },
  { path: '*', element: <NotFoundPage /> },
];
const router = createBrowserRouter([{ errorElement: <BrokenPage />, children: pages }]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
