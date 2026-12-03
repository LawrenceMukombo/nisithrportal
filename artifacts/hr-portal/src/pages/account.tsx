import { useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Bell, Info, Mail, Clock, UserCircle, Building2, Briefcase, Calendar, Timer, ScanFace, Banknote, BadgeCheck, Phone, Pencil, ShieldCheck, History, RefreshCw } from "lucide-react";
import { Link } from "wouter";
import { Badge } from "@/components/ui/badge";
import { AppLayout } from "@/layouts/app-layout";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useAuth, useRole } from "@/contexts/use-auth";
import { isStaffDomain } from "@/lib/emailDomain";
import { getToken } from "@/lib/api-config";
import {
  SESSION_TIMEOUT_OPTIONS,
  getSessionTimeoutMinutes,
  setSessionTimeoutMinutes,
} from "@/lib/session-timeout";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const CLOSING_SOON_DAY_OPTIONS = [3, 7, 14] as const;
type ClosingSoonDays = (typeof CLOSING_SOON_DAY_OPTIONS)[number];

const schema = z.object({
  newEmail: z.string().email("Enter a valid email address"),
  currentPassword: z.string().min(1, "Current password is required"),
});

type FormValues = z.infer<typeof schema>;

type PrefKey = "emailSavedJobClosing" | "emailStaleApplications";

export default function AccountPage() {
  const { user, updateEmail } = useAuth();
  const { isApplicant, isAdmin, isHrOfficer, isHiringManager } = useRole();
  const showStaleAppPref = isAdmin || isHrOfficer || isHiringManager;
  const showSavedJobPref = isApplicant;
  const { toast } = useToast();
  const [isPending, setIsPending] = useState(false);
  const [prefs, setPrefs] = useState<{ emailSavedJobClosing: boolean; emailStaleApplications: boolean }>({
    emailSavedJobClosing: true,
    emailStaleApplications: true,
  });
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [prefsSaving, setPrefsSaving] = useState(false);
  const [closingSoonDays, setClosingSoonDays] = useState<ClosingSoonDays | null>(null);
  const [closingPrefsLoading, setClosingPrefsLoading] = useState(false);
  const [closingPrefsSaving, setClosingPrefsSaving] = useState(false);
  const [sessionTimeout, setSessionTimeout] = useState<number>(() => getSessionTimeoutMinutes());
  const [employeeProfile, setEmployeeProfile] = useState<{
    id: number;
    employeeNumber?: string | null;
    name?: string | null;
    email?: string | null;
    phone?: string | null;
    maritalStatus?: string | null;
    residentialAddress?: string | null;
    postalAddress?: string | null;
    city?: string | null;
    province?: string | null;
    emergencyContactName?: string | null;
    emergencyContactRelationship?: string | null;
    emergencyContactPhone?: string | null;
    emergencyContactAddress?: string | null;
    divisionName?: string | null;
    positionTitle?: string | null;
    gradeLevel?: string | null;
    employmentType?: string | null;
    startDate?: string | null;
    status?: string | null;
  } | null>(null);
  const [employeeLoading, setEmployeeLoading] = useState(false);
  const [selfEditForm, setSelfEditForm] = useState({
    phone: "",
    maritalStatus: "",
    residentialAddress: "",
    postalAddress: "",
    city: "",
    province: "",
    emergencyContactName: "",
    emergencyContactRelationship: "",
    emergencyContactPhone: "",
    emergencyContactAddress: "",
  });
  const [savingSelfEdit, setSavingSelfEdit] = useState(false);
  const [myActivity, setMyActivity] = useState<Array<{
    id: number;
    actionType: string;
    outcome: string;
    details: Record<string, unknown> | null;
    createdAt: string;
  }>>([]);
  const [activityLoading, setActivityLoading] = useState(false);

  const loadMyActivity = async () => {
    setActivityLoading(true);
    try {
      const token = getToken();
      const res = await fetch("/api/employees/me/activity", {
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        credentials: "include",
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) setMyActivity(data);
      }
    } catch {
      // ignore
    } finally {
      setActivityLoading(false);
    }
  };

  useEffect(() => {
    if (isApplicant) return;
    let cancelled = false;
    setEmployeeLoading(true);
    (async () => {
      try {
        const token = getToken();
        const res = await fetch("/api/employees/me", {
          headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          credentials: "include",
        });
        if (res.ok && !cancelled) {
          const data = await res.json();
          setEmployeeProfile(data);
          setSelfEditForm({
            phone: data.phone ?? "",
            maritalStatus: data.maritalStatus ?? "",
            residentialAddress: data.residentialAddress ?? "",
            postalAddress: data.postalAddress ?? "",
            city: data.city ?? "",
            province: data.province ?? "",
            emergencyContactName: data.emergencyContactName ?? "",
            emergencyContactRelationship: data.emergencyContactRelationship ?? "",
            emergencyContactPhone: data.emergencyContactPhone ?? "",
            emergencyContactAddress: data.emergencyContactAddress ?? "",
          });
        }
      } catch {
        // ignore if no linked employee profile
      } finally {
        if (!cancelled) setEmployeeLoading(false);
      }
    })();
    loadMyActivity();
    return () => { cancelled = true; };
  }, [isApplicant]);

  const handleSaveSelfEdit = async () => {
    setSavingSelfEdit(true);
    try {
      const token = getToken();
      const res = await fetch("/api/employees/me", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(selfEditForm),
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast({
          title: "Could not save profile changes",
          description: data.error ?? "Please check your inputs and try again.",
          variant: "destructive",
        });
        return;
      }
      if (data.employee) {
        setEmployeeProfile((prev) => ({ ...(prev ?? data.employee), ...data.employee }));
      }
      const changedCount = Array.isArray(data.changedFields)
        ? data.changedFields.length
        : data.changedFields && typeof data.changedFields === "object"
          ? Object.keys(data.changedFields).length
          : 0;
      toast({
        title: "Personal details updated",
        description: changedCount > 0
          ? `Updated ${changedCount} field(s). Change recorded in the audit log.`
          : "No changes were detected.",
      });
      loadMyActivity();
    } catch {
      toast({
        title: "Update failed",
        description: "Unable to reach the server. Please try again.",
        variant: "destructive",
      });
    } finally {
      setSavingSelfEdit(false);
    }
  };

  const onSessionTimeoutChange = (value: string) => {
    const minutes = Number(value);
    setSessionTimeout(minutes);
    setSessionTimeoutMinutes(minutes);
    toast({
      title: "Session timeout updated",
      description:
        minutes === 0
          ? "You will stay signed in until you log out manually."
          : `You'll be signed out after ${minutes} minute${minutes === 1 ? "" : "s"} of inactivity.`,
    });
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const token = getToken();
        const res = await fetch("/api/auth/me/preferences", {
          headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          credentials: "include",
        });
        if (res.ok) {
          const data = await res.json();
          if (!cancelled) setPrefs({
            emailSavedJobClosing: Boolean(data.emailSavedJobClosing),
            emailStaleApplications: Boolean(data.emailStaleApplications),
          });
        }
      } catch {
        // ignore — leave defaults
      } finally {
        if (!cancelled) setPrefsLoaded(true);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!isApplicant) return;
    let cancelled = false;
    setClosingPrefsLoading(true);
    (async () => {
      try {
        const token = getToken();
        const res = await fetch("/api/auth/me/notification-preferences", {
          headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          credentials: "include",
        });
        if (!res.ok) return;
        const data = await res.json();
        if (cancelled) return;
        const value = (CLOSING_SOON_DAY_OPTIONS as readonly number[]).includes(data.closingSoonDays)
          ? (data.closingSoonDays as ClosingSoonDays)
          : 7;
        setClosingSoonDays(value);
      } finally {
        if (!cancelled) setClosingPrefsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isApplicant]);

  const updatePref = async (key: PrefKey, next: boolean, labels: { onTitle: string; offTitle: string; onDesc: string; offDesc: string }) => {
    const previous = prefs[key];
    setPrefs((p) => ({ ...p, [key]: next }));
    setPrefsSaving(true);
    try {
      const token = getToken();
      const res = await fetch("/api/auth/me/preferences", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ [key]: next }),
        credentials: "include",
      });
      if (!res.ok) {
        setPrefs((p) => ({ ...p, [key]: previous }));
        const data = await res.json().catch(() => ({}));
        toast({
          title: "Could not save preference",
          description: data.error ?? "Please try again.",
          variant: "destructive",
        });
        return;
      }
      toast({
        title: next ? labels.onTitle : labels.offTitle,
        description: next ? labels.onDesc : labels.offDesc,
      });
    } catch {
      setPrefs((p) => ({ ...p, [key]: previous }));
      toast({
        title: "Could not save preference",
        description: "Unable to reach the server. Please try again.",
        variant: "destructive",
      });
    } finally {
      setPrefsSaving(false);
    }
  };

  const updateClosingSoonDays = async (next: ClosingSoonDays) => {
    if (next === closingSoonDays) return;
    const previous = closingSoonDays;
    setClosingSoonDays(next);
    setClosingPrefsSaving(true);
    try {
      const token = getToken();
      const res = await fetch("/api/auth/me/notification-preferences", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ closingSoonDays: next }),
        credentials: "include",
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setClosingSoonDays(previous);
        toast({
          title: "Couldn't save preference",
          description: data?.error ?? "Please try again.",
          variant: "destructive",
        });
        return;
      }
      toast({
        title: "Preference saved",
        description: `You'll be alerted ${next} days before a saved job closes.`,
      });
    } catch {
      setClosingSoonDays(previous);
      toast({
        title: "Couldn't save preference",
        description: "Unable to reach the server. Please try again.",
        variant: "destructive",
      });
    } finally {
      setClosingPrefsSaving(false);
    }
  };

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { newEmail: "", currentPassword: "" },
  });

  const newEmailValue = useWatch({ control: form.control, name: "newEmail" });
  const showGovWarning = isStaffDomain(newEmailValue ?? "");

  const onSubmit = async (values: FormValues) => {
    setIsPending(true);
    try {
      const token = getToken();
      const res = await fetch("/api/auth/me/email", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(values),
        credentials: "include",
      });
      const data = await res.json();
      if (!res.ok) {
        toast({
          title: "Update failed",
          description: data.error ?? "Something went wrong. Please try again.",
          variant: "destructive",
        });
        return;
      }
      toast({ title: "Email updated", description: `Your email has been changed to ${data.email}.` });
      form.reset();
      updateEmail(data.email);
    } catch {
      toast({ title: "Update failed", description: "Unable to reach the server. Please try again.", variant: "destructive" });
    } finally {
      setIsPending(false);
    }
  };

  return (
    <AppLayout>
      <div className="p-6 max-w-4xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-foreground">My Profile &amp; Account</h1>
          <p className="text-muted-foreground text-sm mt-1">View your employment details, access staff self-service tools, and manage your account.</p>
        </div>

        {!isApplicant && (
          <Card className="border-primary/25 bg-gradient-to-r from-primary/5 via-card to-card" data-testid="card-employee-self-service">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center justify-between gap-2 text-base">
                <span className="flex items-center gap-2">
                  <BadgeCheck className="h-4 w-4 text-primary" />
                  My Employee Details &amp; Quick Actions
                </span>
                {employeeProfile?.status && (
                  <Badge variant="outline" className="border-emerald-400 text-emerald-700 dark:text-emerald-400 capitalize">
                    {employeeProfile.status}
                  </Badge>
                )}
              </CardTitle>
              <CardDescription>
                Quickly check your NISIT employment record, view leave balances, or register your daily attendance.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {employeeLoading ? (
                <p className="text-xs text-muted-foreground">Loading your employee record…</p>
              ) : employeeProfile ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-sm p-3.5 rounded-xl bg-muted/30 border border-border/60">
                  <div>
                    <p className="text-muted-foreground text-xs">Full Name</p>
                    <p className="font-semibold">{employeeProfile.name || "—"}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">Employee Number</p>
                    <p className="font-mono font-semibold text-primary">{employeeProfile.employeeNumber || `EMP-${employeeProfile.id}`}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs flex items-center gap-1"><Building2 className="h-3 w-3" /> Division</p>
                    <p className="font-medium">{employeeProfile.divisionName || "—"}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs flex items-center gap-1"><Briefcase className="h-3 w-3" /> Position Title</p>
                    <p className="font-medium">{employeeProfile.positionTitle || "—"}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">Substantive Grade</p>
                    <p className="font-medium">{employeeProfile.gradeLevel || "—"}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs flex items-center gap-1"><Phone className="h-3 w-3" /> Phone / Contact</p>
                    <p className="font-medium">{employeeProfile.phone || employeeProfile.email || user?.email || "—"}</p>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Signed in as <strong>{user?.email}</strong>. Contact HR if your employee master file has not been linked yet.
                </p>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <Link href="/attendance">
                  <Button variant="default" className="w-full h-10 text-xs font-semibold gap-1.5" data-testid="button-self-service-attendance">
                    <Timer className="h-4 w-4" />
                    Register Attendance
                  </Button>
                </Link>
                <Link href="/kiosk">
                  <Button variant="outline" className="w-full h-10 text-xs font-semibold gap-1.5 border-primary/40 text-primary hover:bg-primary/10" data-testid="button-self-service-kiosk">
                    <ScanFace className="h-4 w-4" />
                    Attendance Kiosk
                  </Button>
                </Link>
                <Link href="/leave">
                  <Button variant="outline" className="w-full h-10 text-xs font-semibold gap-1.5" data-testid="button-self-service-leave">
                    <Calendar className="h-4 w-4" />
                    My Leave
                  </Button>
                </Link>
                <Link href="/payroll">
                  <Button variant="outline" className="w-full h-10 text-xs font-semibold gap-1.5" data-testid="button-self-service-payroll">
                    <Banknote className="h-4 w-4" />
                    My Payslips
                  </Button>
                </Link>
              </div>
            </CardContent>
          </Card>
        )}

        {!isApplicant && employeeProfile && (
          <Card data-testid="card-employee-self-edit">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Pencil className="h-4 w-4 text-primary" />
                Update My Personal &amp; Emergency Details
              </CardTitle>
              <CardDescription>
                Keep your contact details, address, and emergency contact up to date. HR-controlled fields (Division, Position, Grade, Salary) are read-only.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-start gap-2 rounded-md border border-blue-200 bg-blue-50/70 dark:bg-blue-950/30 dark:border-blue-900 px-3 py-2 text-xs text-blue-800 dark:text-blue-200">
                <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5" />
                <span>Every update you submit is permanently logged with before/after values in the NISIT HR Audit Trail.</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="self-phone" className="text-xs">Phone Number</Label>
                  <Input
                    id="self-phone"
                    value={selfEditForm.phone}
                    onChange={(e) => setSelfEditForm((f) => ({ ...f, phone: e.target.value }))}
                    placeholder="+675 7xxx xxxx"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="self-marital" className="text-xs">Marital Status</Label>
                  <Select
                    value={selfEditForm.maritalStatus || "unspecified"}
                    onValueChange={(v) => setSelfEditForm((f) => ({ ...f, maritalStatus: v === "unspecified" ? "" : v }))}
                  >
                    <SelectTrigger id="self-marital">
                      <SelectValue placeholder="Select marital status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="unspecified">— Select —</SelectItem>
                      <SelectItem value="Single">Single</SelectItem>
                      <SelectItem value="Married">Married</SelectItem>
                      <SelectItem value="Divorced">Divorced</SelectItem>
                      <SelectItem value="Widowed">Widowed</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="self-res-addr" className="text-xs">Residential Address</Label>
                  <Input
                    id="self-res-addr"
                    value={selfEditForm.residentialAddress}
                    onChange={(e) => setSelfEditForm((f) => ({ ...f, residentialAddress: e.target.value }))}
                    placeholder="Street / Section / Lot / Suburb"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="self-postal" className="text-xs">Postal Address</Label>
                  <Input
                    id="self-postal"
                    value={selfEditForm.postalAddress}
                    onChange={(e) => setSelfEditForm((f) => ({ ...f, postalAddress: e.target.value }))}
                    placeholder="P.O. Box ..."
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="self-city" className="text-xs">City / Town</Label>
                    <Input
                      id="self-city"
                      value={selfEditForm.city}
                      onChange={(e) => setSelfEditForm((f) => ({ ...f, city: e.target.value }))}
                      placeholder="Port Moresby"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="self-province" className="text-xs">Province</Label>
                    <Input
                      id="self-province"
                      value={selfEditForm.province}
                      onChange={(e) => setSelfEditForm((f) => ({ ...f, province: e.target.value }))}
                      placeholder="NCD"
                    />
                  </div>
                </div>
              </div>

              <div className="pt-2 border-t">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">Emergency Contact</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="self-ec-name" className="text-xs">Contact Full Name</Label>
                    <Input
                      id="self-ec-name"
                      value={selfEditForm.emergencyContactName}
                      onChange={(e) => setSelfEditForm((f) => ({ ...f, emergencyContactName: e.target.value }))}
                      placeholder="Full name"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="self-ec-rel" className="text-xs">Relationship</Label>
                    <Input
                      id="self-ec-rel"
                      value={selfEditForm.emergencyContactRelationship}
                      onChange={(e) => setSelfEditForm((f) => ({ ...f, emergencyContactRelationship: e.target.value }))}
                      placeholder="Spouse, Parent, Sibling..."
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="self-ec-phone" className="text-xs">Emergency Phone</Label>
                    <Input
                      id="self-ec-phone"
                      value={selfEditForm.emergencyContactPhone}
                      onChange={(e) => setSelfEditForm((f) => ({ ...f, emergencyContactPhone: e.target.value }))}
                      placeholder="+675 7xxx xxxx"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="self-ec-addr" className="text-xs">Emergency Contact Address</Label>
                    <Input
                      id="self-ec-addr"
                      value={selfEditForm.emergencyContactAddress}
                      onChange={(e) => setSelfEditForm((f) => ({ ...f, emergencyContactAddress: e.target.value }))}
                      placeholder="Address"
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <Button onClick={handleSaveSelfEdit} disabled={savingSelfEdit} data-testid="button-save-self-edit">
                  {savingSelfEdit ? "Saving…" : "Save Personal Details"}
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {!isApplicant && (
          <Card data-testid="card-my-activity">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <History className="h-4 w-4 text-primary" />
                    My Recent Activity (Audited)
                  </CardTitle>
                  <CardDescription>
                    A transparent record of all actions performed under your account.
                  </CardDescription>
                </div>
                <Button size="sm" variant="outline" onClick={loadMyActivity} disabled={activityLoading}>
                  <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${activityLoading ? "animate-spin" : ""}`} />
                  Refresh
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {activityLoading ? (
                <p className="text-xs text-muted-foreground">Loading your activity history…</p>
              ) : myActivity.length === 0 ? (
                <p className="text-xs text-muted-foreground">No audited actions recorded yet.</p>
              ) : (
                <div className="rounded-md border divide-y max-h-72 overflow-y-auto">
                  {myActivity.map((item) => (
                    <div key={item.id} className="px-3 py-2.5 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <Badge variant={item.outcome === "rejected" ? "destructive" : "outline"} className="text-[11px]">
                            {item.actionType.replace(/_/g, " ")}
                          </Badge>
                          <span className="text-muted-foreground">
                            {new Date(item.createdAt).toLocaleString()}
                          </span>
                        </div>
                        {item.details && (
                          <p className="text-muted-foreground truncate">
                            {item.actionType === "employee_self_update" && (item.details as Record<string, unknown>).changedFields
                              ? `Updated fields: ${(Array.isArray((item.details as Record<string, unknown>).changedFields)
                                  ? ((item.details as Record<string, unknown>).changedFields as string[])
                                  : Object.keys((item.details as Record<string, unknown>).changedFields as Record<string, unknown>)
                                ).join(", ")}`
                              : item.actionType === "employee_attendance_punch"
                                ? `${String((item.details as Record<string, unknown>).punchType ?? "punch")} · ${String((item.details as Record<string, unknown>).location ?? "")}`
                                : item.actionType === "employee_leave_request"
                                  ? `${String((item.details as Record<string, unknown>).leaveTypeName ?? "Leave")} (${String((item.details as Record<string, unknown>).days ?? "")}d)`
                                  : JSON.stringify(item.details)}
                          </p>
                        )}
                      </div>
                      <Badge variant={item.outcome === "success" ? "secondary" : "destructive"} className="text-[10px] shrink-0">
                        {item.outcome}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        )}

        <Card data-testid="card-logged-in-profile">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base"><UserCircle className="h-4 w-4" /> Signed-in profile</CardTitle>
            <CardDescription>Your current portal identity and access level.</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
            <div><p className="text-muted-foreground text-xs">Email</p><p className="font-medium truncate">{user?.email ?? "—"}</p></div>
            <div><p className="text-muted-foreground text-xs">Role</p><p className="font-medium capitalize">{user?.role?.replace(/_/g, " ") ?? "—"}</p></div>
            <div><p className="text-muted-foreground text-xs">User ID</p><p className="font-medium">{user?.userId ?? "—"}</p></div>
          </CardContent>
        </Card>

        {(showSavedJobPref || showStaleAppPref) && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Bell className="h-4 w-4" />
                Email Notifications
              </CardTitle>
              <CardDescription>
                Choose which alerts you want to receive by email. In-app notifications stay on either way.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              {showSavedJobPref && (
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-1">
                    <Label htmlFor="pref-saved-job-closing" className="text-sm font-medium">
                      Email me when a saved job is closing soon
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      We'll still show closing-soon alerts in your notifications panel.
                    </p>
                  </div>
                  <Switch
                    id="pref-saved-job-closing"
                    checked={prefs.emailSavedJobClosing}
                    onCheckedChange={(next) => updatePref("emailSavedJobClosing", next, {
                      onTitle: "Email alerts on",
                      offTitle: "Email alerts off",
                      onDesc: "You'll get an email when a saved job is closing soon.",
                      offDesc: "You'll only see closing-soon alerts in the portal.",
                    })}
                    disabled={!prefsLoaded || prefsSaving}
                    data-testid="switch-email-saved-job-closing"
                  />
                </div>
              )}
              {showStaleAppPref && (
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-1">
                    <Label htmlFor="pref-stale-applications" className="text-sm font-medium">
                      Email me when an application has stalled
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      We'll still show stalled-application alerts in your notifications panel.
                    </p>
                  </div>
                  <Switch
                    id="pref-stale-applications"
                    checked={prefs.emailStaleApplications}
                    onCheckedChange={(next) => updatePref("emailStaleApplications", next, {
                      onTitle: "Stalled-application emails on",
                      offTitle: "Stalled-application emails off",
                      onDesc: "You'll get an email when an application has been stuck in a stage too long.",
                      offDesc: "You'll only see stalled-application alerts in the portal.",
                    })}
                    disabled={!prefsLoaded || prefsSaving}
                    data-testid="switch-email-stale-applications"
                  />
                </div>
              )}
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Mail className="h-4 w-4" />
              Change Email Address
            </CardTitle>
            <CardDescription>
              Current email:{" "}
              <span className="font-medium text-foreground" data-testid="current-email">
                {user?.email ?? "—"}
              </span>
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Form {...form}>
              <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
                <FormField
                  control={form.control}
                  name="newEmail"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>New Email Address</FormLabel>
                      <FormControl>
                        <Input
                          type="email"
                          placeholder="new@example.com"
                          data-testid="input-new-email"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                      {showGovWarning && (
                        <div
                          className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800"
                          data-testid="gov-email-warning"
                        >
                          <Info className="mt-0.5 h-4 w-4 shrink-0" />
                          <span>
                            Government email addresses (@gov.pg) are for staff only and cannot be used for applicant accounts.
                          </span>
                        </div>
                      )}
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="currentPassword"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Current Password</FormLabel>
                      <FormControl>
                        <Input
                          type="password"
                          placeholder="Enter your current password to confirm"
                          data-testid="input-current-password"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <Button
                  type="submit"
                  disabled={isPending || showGovWarning}
                  data-testid="button-update-email"
                >
                  {isPending ? "Saving…" : "Update Email"}
                </Button>
              </form>
            </Form>
          </CardContent>
        </Card>

        {!isApplicant && (
          <Card data-testid="card-session-timeout">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Clock className="h-4 w-4" />
                Session Timeout
              </CardTitle>
              <CardDescription>
                Automatically sign you out after a period of inactivity. This is a personal setting stored on this device.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="max-w-xs space-y-2">
                <Label htmlFor="session-timeout-select" className="text-sm">
                  Sign me out after
                </Label>
                <Select
                  value={String(sessionTimeout)}
                  onValueChange={onSessionTimeoutChange}
                >
                  <SelectTrigger id="session-timeout-select" data-testid="select-session-timeout">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SESSION_TIMEOUT_OPTIONS.map((opt) => (
                      <SelectItem
                        key={opt.value}
                        value={String(opt.value)}
                        data-testid={`option-session-timeout-${opt.value}`}
                      >
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  Any mouse movement, keystroke, or scroll resets the timer. Choosing "Never" keeps you signed in indefinitely on this browser.
                </p>
              </div>
            </CardContent>
          </Card>
        )}

        {isApplicant && (
          <Card data-testid="card-notification-preferences">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Bell className="h-4 w-4" />
                Saved Job Closing Alerts
              </CardTitle>
              <CardDescription>
                Choose how many days before a saved job's closing date you want to be notified.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {closingPrefsLoading || closingSoonDays == null ? (
                <p className="text-sm text-muted-foreground">Loading preference…</p>
              ) : (
                <RadioGroup
                  value={String(closingSoonDays)}
                  onValueChange={(v) => updateClosingSoonDays(Number(v) as ClosingSoonDays)}
                  disabled={closingPrefsSaving}
                  className="space-y-2"
                  data-testid="radio-closing-soon-days"
                >
                  {CLOSING_SOON_DAY_OPTIONS.map((opt) => (
                    <div key={opt} className="flex items-center gap-2">
                      <RadioGroupItem
                        value={String(opt)}
                        id={`closing-soon-${opt}`}
                        data-testid={`radio-closing-soon-${opt}`}
                      />
                      <Label htmlFor={`closing-soon-${opt}`} className="cursor-pointer text-sm font-normal">
                        {opt} days before closing
                        {opt === 7 ? " (default)" : ""}
                      </Label>
                    </div>
                  ))}
                </RadioGroup>
              )}
              {closingPrefsSaving && (
                <p className="mt-3 text-xs text-muted-foreground">Saving…</p>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </AppLayout>
  );
}
