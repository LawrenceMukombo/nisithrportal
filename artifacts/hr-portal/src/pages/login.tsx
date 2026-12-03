import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useLocation } from "wouter";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAuth } from "@/contexts/use-auth";
import { decodeToken } from "@/lib/api-config";
import { useLogin } from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";

const schema = z.object({
  email: z.string().email("Enter a valid email"),
  password: z.string().min(1, "Password is required"),
});

type FormValues = z.infer<typeof schema>;

export default function LoginPage() {
  const [, setLocation] = useLocation();
  const { login } = useAuth();
  const { toast } = useToast();
  const [activateOpen, setActivateOpen] = useState(false);
  const [staffEmail, setStaffEmail] = useState("");
  const [staffEmpNumber, setStaffEmpNumber] = useState("");
  const [staffPassword, setStaffPassword] = useState("");
  const [activating, setActivating] = useState(false);

  const handleStaffActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    setActivating(true);
    try {
      const res = await fetch("/api/auth/employee-register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: staffEmail.trim(),
          employeeNumber: staffEmpNumber.trim(),
          password: staffPassword,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast({ title: "Activation failed", description: data.error || "Could not activate account.", variant: "destructive" });
        return;
      }
      toast({ title: "Staff account activated!", description: "You can now sign in with your work email and password." });
      form.setValue("email", staffEmail.trim());
      form.setValue("password", staffPassword);
      setActivateOpen(false);
      setStaffPassword("");
    } catch {
      toast({ title: "Activation failed", description: "Unable to reach the server.", variant: "destructive" });
    } finally {
      setActivating(false);
    }
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("reason") === "idle") {
      toast({
        title: "Signed out",
        description: "You were signed out due to inactivity. Please sign in again.",
      });
      const url = new URL(window.location.href);
      url.searchParams.delete("reason");
      window.history.replaceState({}, "", url.pathname + (url.search ? url.search : ""));
    }
  }, [toast]);

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { email: "", password: "" },
  });

  const loginMutation = useLogin({
    mutation: {
      onSuccess: (data) => {
        login(data.token);
        const payload = decodeToken(data.token);
        const dest = payload?.roleName === "applicant" ? "/my-applications" : "/dashboard";
        setLocation(dest);
      },
      onError: (err: any) => {
        const status = err?.response?.status;
        const serverError = err?.response?.data?.error;
        let title = "Login failed";
        let errorMsg = serverError || err?.message || "Invalid email or password.";

        if (status === 503 || err?.response?.data?.code === "DATABASE_UNAVAILABLE") {
          title = "Service Reconnecting";
          errorMsg = "The database service is currently reconnecting. Please wait a few seconds and try again.";
        } else if (status === 500) {
          title = "Service Busy";
          errorMsg = serverError || "Unable to sign in at this moment. The system is self-healing; please try again.";
        }

        toast({ title, description: errorMsg, variant: "destructive" });
      },
    },
  });

  const onSubmit = (values: FormValues) => {
    loginMutation.mutate({ data: values });
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <div className="w-full max-w-sm space-y-6">
        <div className="text-center">
          <img src="/nisit-logo.png" alt="PNG NISIT Logo" className="w-16 h-16 object-contain mx-auto mb-4 rounded-xl shadow-md" />
          <h1 className="text-2xl font-bold text-foreground">PNG NISIT</h1>
          <p className="text-muted-foreground text-sm mt-1">HR Portal — Staff Login</p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Sign in to your account</CardTitle>
            <CardDescription>Enter your credentials to access the HR Portal</CardDescription>
          </CardHeader>
          <CardContent>
            <Form {...form}>
              <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
                <FormField
                  control={form.control}
                  name="email"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Email</FormLabel>
                      <FormControl>
                        <Input
                          type="email"
                          placeholder="you@agency.gov.pg"
                          data-testid="input-email"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="password"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Password</FormLabel>
                      <FormControl>
                        <Input
                          type="password"
                          placeholder="••••••••"
                          data-testid="input-password"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <Button
                  type="submit"
                  className="w-full"
                  disabled={loginMutation.isPending}
                  data-testid="button-submit"
                >
                  {loginMutation.isPending ? "Signing in..." : "Sign in"}
                </Button>
              </form>
            </Form>
          </CardContent>
          <CardFooter className="flex-col gap-2 items-center">
            <a href="/reset-request" className="text-sm text-primary font-medium hover:underline" data-testid="link-forgot-password">
              Forgot password?
            </a>
            <p className="text-sm text-muted-foreground">
              NISIT Employee?{" "}
              <button
                type="button"
                onClick={() => setActivateOpen(true)}
                className="text-primary font-medium hover:underline"
                data-testid="button-activate-staff-account"
              >
                Activate staff account
              </button>
            </p>
            <p className="text-sm text-muted-foreground">
              Applying for a job?{" "}
              <a href="/applicant-register" className="text-primary font-medium hover:underline">
                Register as applicant
              </a>
            </p>
          </CardFooter>
        </Card>

        <Dialog open={activateOpen} onOpenChange={setActivateOpen}>
          <DialogContent className="sm:max-w-md">
            <form onSubmit={handleStaffActivate}>
              <DialogHeader>
                <DialogTitle>Activate Staff Portal Account</DialogTitle>
                <DialogDescription>
                  Enter your official NISIT work email and employee number to create your login password.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3 py-4">
                <div>
                  <label className="text-sm font-medium block mb-1">Employee Number *</label>
                  <Input
                    value={staffEmpNumber}
                    onChange={(e) => setStaffEmpNumber(e.target.value)}
                    placeholder="e.g. NISIT-EMP-10001"
                    required
                  />
                </div>
                <div>
                  <label className="text-sm font-medium block mb-1">Work Email *</label>
                  <Input
                    type="email"
                    value={staffEmail}
                    onChange={(e) => setStaffEmail(e.target.value)}
                    placeholder="you@nisit.gov.pg"
                    required
                  />
                </div>
                <div>
                  <label className="text-sm font-medium block mb-1">Create Password (min 8 chars) *</label>
                  <Input
                    type="password"
                    value={staffPassword}
                    onChange={(e) => setStaffPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    minLength={8}
                    required
                  />
                </div>
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setActivateOpen(false)}>Cancel</Button>
                <Button type="submit" disabled={activating}>
                  {activating ? "Activating..." : "Activate Account"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        <p className="text-center text-xs text-muted-foreground">
          Papua New Guinea National Information Systems and IT Dept.
        </p>
      </div>
    </div>
  );
}
