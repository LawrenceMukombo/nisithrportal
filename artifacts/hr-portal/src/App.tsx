import { Switch, Route, Router as WouterRouter, useLocation } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider } from "@/contexts/auth-context";
import { useAuth } from "@/contexts/use-auth";
import { useEffect, lazy, Suspense } from "react";
import NotFound from "@/pages/not-found";
import LandingPage from "@/pages/landing";
import LoginPage from "@/pages/login";

const ApplicantRegisterPage = lazy(() => import("@/pages/applicant-register"));
const DashboardPage = lazy(() => import("@/pages/dashboard"));
const JobsPage = lazy(() => import("@/pages/jobs"));
const JobDetailPage = lazy(() => import("@/pages/job-detail"));
const JobFormPage = lazy(() => import("@/pages/job-form"));
const CandidatesPage = lazy(() => import("@/pages/candidates"));
const CandidateDetailPage = lazy(() => import("@/pages/candidate-detail"));
const ApplicationsPage = lazy(() => import("@/pages/applications"));
const ApplicationDetailPage = lazy(() => import("@/pages/application-detail"));
const EmployeesPage = lazy(() => import("@/pages/employees"));
const EmployeeDetailPage = lazy(() => import("@/pages/employee-detail"));
const ContractsPage = lazy(() => import("@/pages/contracts"));
const ContractDetailPage = lazy(() => import("@/pages/contract-detail"));
const AgenciesPage = lazy(() => import("@/pages/agencies"));
const DepartmentsPage = lazy(() => import("@/pages/departments"));
const UsersPage = lazy(() => import("@/pages/users"));
const ContractFormPage = lazy(() => import("@/pages/contract-form"));
const EmployeeFormPage = lazy(() => import("@/pages/employee-form"));
const MyApplicationsPage = lazy(() => import("@/pages/my-applications"));
const AccountPage = lazy(() => import("@/pages/account"));
const TrackApplicationPage = lazy(() => import("@/pages/track-application"));
const ShortlistedPage = lazy(() => import("@/pages/shortlisted"));
const RecruitmentWorkflowPage = lazy(() => import("@/pages/recruitment-workflow"));
const IntegrationBuilderPage = lazy(() => import("@/pages/integration-builder"));
const ResetRequestPage = lazy(() => import("@/pages/reset-request"));
const ResetPasswordPage = lazy(() => import("@/pages/reset-password"));
const UnsubscribedPage = lazy(() => import("@/pages/unsubscribed"));
const PipelineSlaSettingsPage = lazy(() => import("@/pages/pipeline-sla-settings"));
const OrgChartPage = lazy(() => import("@/pages/org-chart"));
const LeaveManagementPage = lazy(() => import("@/pages/leave"));
const AttendancePage = lazy(() => import("@/pages/attendance"));
const OnboardingPage = lazy(() => import("@/pages/onboarding"));
const OffboardingPage = lazy(() => import("@/pages/offboarding"));
const PerformancePage = lazy(() => import("@/pages/performance"));
const TrainingPage = lazy(() => import("@/pages/training"));
const BenefitsPage = lazy(() => import("@/pages/benefits"));
const HousingPage = lazy(() => import("@/pages/housing"));
const DocumentsVaultPage = lazy(() => import("@/pages/documents"));
const HRLettersPage = lazy(() => import("@/pages/hr-letters"));
const ReportsPage = lazy(() => import("@/pages/reports"));
const ExecutiveDashboardPage = lazy(() => import("@/pages/executive-dashboard"));
const HelpGuidePage = lazy(() => import("@/pages/help-guide"));
const MessagesPage = lazy(() => import("@/pages/messages"));
const PayrollPage = lazy(() => import("@/pages/payroll"));
const TimeHistoryPage = lazy(() => import("@/pages/time-history"));
const KioskPage = lazy(() => import("@/pages/kiosk"));

function RouteLoadingFallback() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-background">
      <div className="flex flex-col items-center gap-2 text-muted-foreground">
        <div className="h-7 w-7 rounded-full border-2 border-primary border-t-transparent animate-spin" />
        <p className="text-xs font-medium">Loading module…</p>
      </div>
    </div>
  );
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30_000,
    },
  },
});

function ThemeInit() {
  useEffect(() => {
    const stored = localStorage.getItem("theme");
    if (stored === "dark") {
      document.documentElement.classList.add("dark");
    }
  }, []);
  return null;
}

function RedirectToLogin() {
  const [, setLocation] = useLocation();
  useEffect(() => { setLocation("/login"); }, [setLocation]);
  return null;
}

function RecruitmentRoute() {
  const [, setLocation] = useLocation();
  useEffect(() => {
    if (typeof window !== "undefined") {
      const searchParams = new URLSearchParams(window.location.search);
      if (searchParams.has("positionId")) {
        setLocation(`/jobs/new${window.location.search}`);
      }
    }
  }, [setLocation]);
  return <JobsPage />;
}

function ProtectedRoute({ component: Component, roles }: { component: React.ComponentType; roles?: string[] }) {
  const { isAuthenticated, isLoading, user } = useAuth();
  const [, setLocation] = useLocation();

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      setLocation("/login");
    }
  }, [isAuthenticated, isLoading, setLocation]);

  if (isLoading) return null;
  if (!isAuthenticated) return null;

  if (roles && user && !roles.includes(user.role)) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen gap-3 text-center px-4">
        <h2 className="text-xl font-semibold">Access Restricted</h2>
        <p className="text-muted-foreground text-sm max-w-xs">
          You don't have permission to view this page. Contact your HR administrator if you believe this is an error.
        </p>
        <a href="/" className="text-primary text-sm underline">Return to Home</a>
      </div>
    );
  }

  return <Component />;
}

function Router() {
  return (
    <Switch>
      <Route path="/" component={LandingPage} />
      <Route path="/login" component={LoginPage} />
      <Route path="/register" component={RedirectToLogin} />
      <Route path="/applicant-register" component={ApplicantRegisterPage} />
      <Route path="/reset-request" component={ResetRequestPage} />
      <Route path="/reset-password" component={ResetPasswordPage} />
      <Route path="/unsubscribed" component={UnsubscribedPage} />
      <Route path="/dashboard">
        {() => <ProtectedRoute component={DashboardPage} />}
      </Route>
      <Route path="/executive-dashboard">
        {() => <ProtectedRoute component={ExecutiveDashboardPage} roles={["admin", "executive", "hr_officer"]} />}
      </Route>
      <Route path="/org-chart">
        {() => <ProtectedRoute component={OrgChartPage} />}
      </Route>
      <Route path="/recruitment">
        {() => <ProtectedRoute component={RecruitmentRoute} roles={["admin", "hr_officer", "hiring_manager", "executive"]} />}
      </Route>
      <Route path="/recruitment/new">
        {() => <ProtectedRoute component={JobFormPage} roles={["admin", "hr_officer"]} />}
      </Route>
      <Route path="/help">
        {() => <ProtectedRoute component={HelpGuidePage} />}
      </Route>
      <Route path="/jobs" component={JobsPage} />
      <Route path="/jobs/new">
        {() => <ProtectedRoute component={JobFormPage} roles={["admin", "hr_officer"]} />}
      </Route>
      <Route path="/jobs/:id/edit">
        {() => <ProtectedRoute component={JobFormPage} roles={["admin", "hr_officer"]} />}
      </Route>
      <Route path="/jobs/:id" component={JobDetailPage} />
      <Route path="/candidates">
        {() => <ProtectedRoute component={CandidatesPage} roles={["admin", "hr_officer", "hiring_manager"]} />}
      </Route>
      <Route path="/shortlisted">
        {() => <ProtectedRoute component={ShortlistedPage} roles={["admin", "hr_officer", "hiring_manager"]} />}
      </Route>
      <Route path="/candidates/:id">
        {() => <ProtectedRoute component={CandidateDetailPage} roles={["admin", "hr_officer", "hiring_manager"]} />}
      </Route>
      <Route path="/applications">
        {() => <ProtectedRoute component={ApplicationsPage} roles={["admin", "hr_officer", "hiring_manager"]} />}
      </Route>
      <Route path="/applications/:id">
        {() => <ProtectedRoute component={ApplicationDetailPage} roles={["admin", "hr_officer", "hiring_manager"]} />}
      </Route>
      <Route path="/employees">
        {() => <ProtectedRoute component={EmployeesPage} roles={["admin", "hr_officer", "executive"]} />}
      </Route>
      <Route path="/employees/new">
        {() => <ProtectedRoute component={EmployeeFormPage} roles={["admin", "hr_manager", "hr_officer"]} />}
      </Route>
      <Route path="/employees/edit/:id">
        {() => <ProtectedRoute component={EmployeeFormPage} roles={["admin", "hr_manager", "hr_officer"]} />}
      </Route>
      <Route path="/employees/:id/edit">
        {() => <ProtectedRoute component={EmployeeFormPage} roles={["admin", "hr_officer"]} />}
      </Route>
      <Route path="/employees/:id">
        {() => <ProtectedRoute component={EmployeeDetailPage} roles={["admin", "hr_officer"]} />}
      </Route>
      <Route path="/onboarding">
        {() => <ProtectedRoute component={OnboardingPage} roles={["admin", "hr_officer", "hiring_manager"]} />}
      </Route>
      <Route path="/contracts">
        {() => <ProtectedRoute component={ContractsPage} roles={["admin", "hr_officer"]} />}
      </Route>
      <Route path="/contracts/new">
        {() => <ProtectedRoute component={ContractFormPage} roles={["admin", "hr_officer"]} />}
      </Route>
      <Route path="/contracts/:id">
        {() => <ProtectedRoute component={ContractDetailPage} roles={["admin", "hr_officer"]} />}
      </Route>
      <Route path="/offboarding">
        {() => <ProtectedRoute component={OffboardingPage} roles={["admin", "hr_officer"]} />}
      </Route>
      <Route path="/leave">
        {() => <ProtectedRoute component={LeaveManagementPage} />}
      </Route>
      <Route path="/attendance">
        {() => <ProtectedRoute component={AttendancePage} />}
      </Route>
      <Route path="/kiosk" component={KioskPage} />
      <Route path="/documents">
        {() => <ProtectedRoute component={DocumentsVaultPage} />}
      </Route>
      <Route path="/hr-letters">
        {() => <ProtectedRoute component={HRLettersPage} />}
      </Route>
      <Route path="/performance">
        {() => <ProtectedRoute component={PerformancePage} />}
      </Route>
      <Route path="/training">
        {() => <ProtectedRoute component={TrainingPage} />}
      </Route>
      <Route path="/benefits">
        {() => <ProtectedRoute component={BenefitsPage} />}
      </Route>
      <Route path="/housing">
        {() => <ProtectedRoute component={HousingPage} />}
      </Route>
      <Route path="/payroll">
        {() => <ProtectedRoute component={PayrollPage} />}
      </Route>
      <Route path="/time-history">
        {() => <ProtectedRoute component={TimeHistoryPage} />}
      </Route>
      <Route path="/messages/:id?">
        {() => <ProtectedRoute component={MessagesPage} />}
      </Route>
      <Route path="/reports">
        {() => <ProtectedRoute component={ReportsPage} roles={["admin", "hr_officer", "executive"]} />}
      </Route>
      <Route path="/agencies">
        {() => <ProtectedRoute component={AgenciesPage} roles={["admin"]} />}
      </Route>
      <Route path="/departments">
        {() => <ProtectedRoute component={DepartmentsPage} roles={["admin", "hr_officer"]} />}
      </Route>
      <Route path="/users">
        {() => <ProtectedRoute component={UsersPage} roles={["admin"]} />}
      </Route>
      <Route path="/my-applications">
        {() => <ProtectedRoute component={MyApplicationsPage} roles={["applicant"]} />}
      </Route>
      <Route path="/account">
        {() => <ProtectedRoute component={AccountPage} />}
      </Route>
      <Route path="/track-application" component={TrackApplicationPage} />
      <Route path="/workflow">
        {() => <ProtectedRoute component={RecruitmentWorkflowPage} roles={["admin", "hr_officer"]} />}
      </Route>
      <Route path="/integrations">
        {() => <ProtectedRoute component={IntegrationBuilderPage} roles={["admin"]} />}
      </Route>
      <Route path="/settings/pipeline-sla">
        {() => <ProtectedRoute component={PipelineSlaSettingsPage} roles={["admin", "hr_officer", "hiring_manager"]} />}
      </Route>
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <TooltipProvider>
          <ThemeInit />
          <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
            <Suspense fallback={<RouteLoadingFallback />}>
              <Router />
            </Suspense>
          </WouterRouter>
          <Toaster />
        </TooltipProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
