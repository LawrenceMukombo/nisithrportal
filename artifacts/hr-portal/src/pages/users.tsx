import { useState, useMemo, useEffect, useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useGetUsers, useGetRoles, useUpdateUser, useGetAgencies } from "@workspace/api-client-react";
import { Checkbox } from "@/components/ui/checkbox";
import { AppLayout } from "@/layouts/app-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Separator } from "@/components/ui/separator";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/use-auth";
import { Users, Search, UserPlus, AlertTriangle, Shield, Key, User, Check, X, ClipboardList, RefreshCw, Plus, Trash2, Lock, Unlock, LogOut, ShieldCheck } from "lucide-react";
import type { UserWithRole, Role } from "@workspace/api-client-react";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { getToken } from "@/lib/api-config";
import { DataTable } from "@/components/ui/data-table";
import type { DataTableColumn, DataTableBulkAction } from "@/components/ui/data-table";

const ROLE_LABELS: Record<string, string> = {
  admin: "System Admin",
  hr_manager: "HR Manager",
  hr_officer: "HR Officer",
  hiring_manager: "Hiring Manager",
  executive: "Executive",
  employee: "Employee (Staff)",
  applicant: "Applicant",
};

const RESOURCES = [
  { key: "employees", label: "Employees & Records" },
  { key: "leave", label: "Leave Management" },
  { key: "attendance", label: "Attendance & Kiosk" },
  { key: "payroll", label: "Payroll & Benefits" },
  { key: "org_chart", label: "Org Chart & Divisions" },
  { key: "jobs", label: "Job Postings" },
  { key: "applications", label: "Applications & Workflow" },
  { key: "candidates", label: "Candidates" },
  { key: "contracts", label: "Contracts" },
  { key: "documents", label: "Official Documents & HR Letters" },
  { key: "reports", label: "Reports & Exports" },
  { key: "dashboard", label: "Dashboard / Analytics" },
  { key: "users", label: "User & Role Management" },
] as const;

const ACTIONS = [
  { key: "create", label: "Create" },
  { key: "read", label: "View" },
  { key: "update", label: "Edit" },
  { key: "delete", label: "Delete" },
  { key: "review", label: "Review" },
  { key: "sign", label: "Digital Sign" },
  { key: "stamp", label: "Official Stamp" },
] as const;

type PermMap = Record<string, boolean | string[]>;

function hasPermission(permissions: PermMap | null, resource: string, action: string): boolean {
  if (!permissions) return false;
  if ((permissions as { all?: boolean }).all) return true;
  if (resource === "users" && (permissions as { all?: boolean }).all) return true;
  const perm = permissions[resource];
  if (perm === true) return true;
  if (Array.isArray(perm)) return perm.includes(action);
  return false;
}

type UserRow = UserWithRole & {
  agencyName?: string | null;
  employeeId?: number | null;
  lastLoginAt?: string | null;
  failedLoginAttempts?: number;
  lockedUntil?: string | null;
};

type RoleWithStats = Role & {
  permissions?: PermMap | null;
  userCount?: number;
  isSystemRole?: boolean;
};

type FullUser = UserRow & {
  permissions: PermMap | null;
  updatedAt?: string | null;
};

interface AuditLogEntry {
  id: number;
  performedById: number | null;
  performedByEmail: string | null;
  targetUserId: number | null;
  targetEmail: string | null;
  actionType: string;
  outcome: string;
  details: Record<string, unknown> | null;
  agencyId: number | null;
  createdAt: string;
}

async function apiFetch(path: string, opts?: RequestInit) {
  const token = getToken();
  const res = await fetch(`/api${path}`, {
    ...opts,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts?.headers as Record<string, string> ?? {}),
    },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `Request failed (${res.status})`);
  }
  return res.json();
}

function initials(name: string) {
  return name.split(" ").map((w) => w[0]).join("").toUpperCase().slice(0, 2);
}

function permsToMatrix(perms: PermMap | null): Record<string, Set<string>> {
  const result: Record<string, Set<string>> = {};
  for (const r of RESOURCES) result[r.key] = new Set();
  if (!perms) return result;
  for (const r of RESOURCES) {
    const p = perms[r.key];
    if (p === true) {
      ACTIONS.forEach((a) => result[r.key].add(a.key));
    } else if (Array.isArray(p)) {
      p.forEach((a) => result[r.key].add(a));
    }
  }
  return result;
}

function matrixToPerms(matrix: Record<string, Set<string>>): PermMap {
  const result: PermMap = {};
  for (const r of RESOURCES) {
    const set = matrix[r.key];
    if (set.size === ACTIONS.length) result[r.key] = true;
    else if (set.size > 0) result[r.key] = Array.from(set).sort();
  }
  return result;
}

function permsEqual(a: PermMap, b: PermMap): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    const av = a[k];
    const bv = b[k];
    if (av === true && bv === true) continue;
    if (Array.isArray(av) && Array.isArray(bv)) {
      if (av.length !== bv.length) return false;
      const as = [...av].sort().join(",");
      const bs = [...bv].sort().join(",");
      if (as !== bs) return false;
      continue;
    }
    if (av === undefined && (bv === undefined || (Array.isArray(bv) && bv.length === 0))) continue;
    if (bv === undefined && (av === undefined || (Array.isArray(av) && av.length === 0))) continue;
    if (av !== bv) return false;
  }
  return true;
}

function EditablePermissionsMatrix({
  permissions,
  roleId,
  roleName,
  onSaved,
}: {
  permissions: PermMap | null;
  roleId: number | null;
  roleName: string | null;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const isAdmin = roleName === "admin" || !!(permissions as { all?: boolean } | null)?.all;

  const [matrix, setMatrix] = useState<Record<string, Set<string>>>(() => permsToMatrix(permissions));
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    setMatrix(permsToMatrix(permissions));
  }, [permissions, roleId]);

  const dirty = useMemo(() => {
    return !permsEqual(matrixToPerms(matrix), permissions ?? {});
  }, [matrix, permissions]);

  const toggle = (resource: string, action: string) => {
    setMatrix((prev) => {
      const next = { ...prev };
      const set = new Set(next[resource]);
      if (set.has(action)) set.delete(action);
      else set.add(action);
      next[resource] = set;
      return next;
    });
  };

  const toggleRow = (resource: string, allOn: boolean) => {
    setMatrix((prev) => {
      const next = { ...prev };
      next[resource] = allOn ? new Set() : new Set(ACTIONS.map((a) => a.key));
      return next;
    });
  };

  const reset = () => setMatrix(permsToMatrix(permissions));

  const performSave = async () => {
    if (!roleId) return;
    setSaving(true);
    try {
      const matrixPerms = matrixToPerms(matrix);
      const knownKeys = new Set<string>(RESOURCES.map((r) => r.key));
      const preserved: PermMap = {};
      if (permissions) {
        for (const [k, v] of Object.entries(permissions)) {
          if (!knownKeys.has(k)) preserved[k] = v;
        }
      }
      const newPerms: PermMap = { ...preserved, ...matrixPerms };
      await apiFetch(`/roles/${roleId}`, {
        method: "PATCH",
        body: JSON.stringify({ permissions: newPerms }),
      });
      toast({ title: "Permissions updated", description: `Role "${ROLE_LABELS[roleName ?? ""] ?? roleName}" permissions saved.` });
      await queryClient.invalidateQueries({ queryKey: ["/api/roles"] });
      onSaved();
    } catch (err: unknown) {
      toast({ title: "Failed to update permissions", description: (err as Error).message, variant: "destructive" });
    } finally {
      setSaving(false);
      setConfirmOpen(false);
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Permissions are managed at the role level.
        {roleName && <span className="font-medium text-foreground"> Current role: {ROLE_LABELS[roleName] ?? roleName}</span>}
      </p>
      {!isAdmin && (
        <div className="flex items-start gap-2 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
          <span>Changes here apply to <strong>every user</strong> assigned the &ldquo;{ROLE_LABELS[roleName ?? ""] ?? roleName}&rdquo; role.</span>
        </div>
      )}
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-muted/50">
              <th className="text-left px-3 py-2 font-medium text-muted-foreground w-40">Resource</th>
              {ACTIONS.map((a) => (
                <th key={a.key} className="text-center px-2 py-2 font-medium text-muted-foreground">{a.label}</th>
              ))}
              {!isAdmin && <th className="text-center px-2 py-2 font-medium text-muted-foreground w-12">All</th>}
            </tr>
          </thead>
          <tbody>
            {RESOURCES.map((r, i) => {
              const set = matrix[r.key] ?? new Set<string>();
              const allOn = set.size === ACTIONS.length;
              return (
                <tr key={r.key} className={`border-t ${i % 2 === 0 ? "" : "bg-muted/20"}`}>
                  <td className="px-3 py-2 font-medium">{r.label}</td>
                  {ACTIONS.map((a) => {
                    const allowed = isAdmin ? true : set.has(a.key);
                    return (
                      <td key={a.key} className="text-center px-2 py-2">
                        {isAdmin ? (
                          <Check className="h-4 w-4 text-green-600 mx-auto" />
                        ) : (
                          <Checkbox
                            checked={allowed}
                            onCheckedChange={() => toggle(r.key, a.key)}
                            data-testid={`perm-${r.key}-${a.key}`}
                            aria-label={`${a.label} on ${r.label}`}
                          />
                        )}
                      </td>
                    );
                  })}
                  {!isAdmin && (
                    <td className="text-center px-2 py-2">
                      <Checkbox
                        checked={allOn}
                        onCheckedChange={() => toggleRow(r.key, allOn)}
                        aria-label={`Toggle all permissions on ${r.label}`}
                      />
                    </td>
                  )}
                </tr>
              );
            })}
            {isAdmin && (
              <tr className="border-t bg-amber-50">
                <td colSpan={ACTIONS.length + 2} className="px-3 py-2 text-xs text-amber-700 font-medium">
                  System Admin has unrestricted access. These permissions are locked.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {!isAdmin && (
        <div className="flex gap-2 pt-1">
          <Button variant="outline" onClick={reset} disabled={!dirty || saving} className="flex-1">
            Reset
          </Button>
          <Button
            onClick={() => setConfirmOpen(true)}
            disabled={!dirty || saving || !roleId}
            className="flex-1"
            data-testid="button-save-permissions"
          >
            {saving ? "Saving…" : "Save Permissions"}
          </Button>
        </div>
      )}
      <Dialog open={confirmOpen} onOpenChange={(v) => !v && !saving && setConfirmOpen(false)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Update role permissions?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            This will change permissions for <strong>every user</strong> with the &ldquo;{ROLE_LABELS[roleName ?? ""] ?? roleName}&rdquo; role,
            not just this account. Continue?
          </p>
          <div className="flex gap-2 pt-2">
            <Button variant="outline" onClick={() => setConfirmOpen(false)} disabled={saving} className="flex-1">Cancel</Button>
            <Button onClick={performSave} disabled={saving} className="flex-1">
              {saving ? "Saving…" : "Yes, update role"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function UserDetailSheet({
  userId,
  open,
  onClose,
  roles,
  agencies,
  onSaved,
  onDelete,
}: {
  userId: number | null;
  open: boolean;
  onClose: () => void;
  roles: Role[];
  agencies: { id: number; name: string }[];
  onSaved: () => void;
  onDelete?: (id: number) => void;
}) {
  const { toast } = useToast();
  const updateUser = useUpdateUser();

  const [user, setUser] = useState<FullUser | null>(null);
  const [loading, setLoading] = useState(false);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [agencyId, setAgencyId] = useState("");
  const [roleId, setRoleId] = useState("");
  const [status, setStatus] = useState<"active" | "inactive">("active");
  const [newPassword, setNewPassword] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [revokingSessions, setRevokingSessions] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const selectedRole = useMemo(() => roles.find((r) => r.id.toString() === roleId), [roles, roleId]);
  const livePermissions = useMemo(() => {
    if (!selectedRole) return user?.permissions ?? null;
    const fromRoles = roles.find((r) => r.id.toString() === roleId);
    return (fromRoles as { permissions?: PermMap } | undefined)?.permissions ?? null;
  }, [selectedRole, roles, roleId, user]);


  const fetchUser = useCallback(async (id: number) => {
    setLoading(true);
    try {
      const data: FullUser = await apiFetch(`/users/${id}`);
      setUser(data);
      setName(data.name ?? "");
      setEmail(data.email ?? "");
      setAgencyId(data.agencyId?.toString() ?? "");
      setRoleId(data.roleId?.toString() ?? "");
      setStatus(data.status === "active" ? "active" : "inactive");
      setNewPassword("");
    } catch {
      toast({ title: "Failed to load user", variant: "destructive" });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    if (open && userId != null) fetchUser(userId);
  }, [open, userId, fetchUser]);

  const handleSaveProfile = async () => {
    setSavingProfile(true);
    try {
      const payload: Record<string, unknown> = {};
      if (name !== user?.name) payload.name = name;
      if (email !== user?.email) payload.email = email;
      if (roleId !== user?.roleId?.toString()) payload.roleId = parseInt(roleId);
      const newAgencyId = agencyId ? parseInt(agencyId) : null;
      if (newAgencyId !== (user?.agencyId ?? null)) payload.agencyId = newAgencyId;
      if (status !== user?.status) payload.status = status;

      if (Object.keys(payload).length === 0) {
        toast({ title: "No changes to save" });
        return;
      }

      await apiFetch(`/users/${userId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      toast({ title: "User updated successfully" });
      onSaved();
      if (userId != null) fetchUser(userId);
    } catch (err: unknown) {
      toast({ title: "Update failed", description: (err as Error).message, variant: "destructive" });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleResetPassword = async () => {
    if (newPassword.length < 8) {
      toast({ title: "Password too short", description: "Must be at least 8 characters.", variant: "destructive" });
      return;
    }
    setSavingPassword(true);
    try {
      await apiFetch(`/users/${userId}/password`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: newPassword }),
      });
      toast({ title: "Password reset successfully" });
      setNewPassword("");
    } catch (err: unknown) {
      toast({ title: "Failed to reset password", description: (err as Error).message, variant: "destructive" });
    } finally {
      setSavingPassword(false);
    }
  };

  const handleUnlockAccount = async () => {
    if (!userId) return;
    setUnlocking(true);
    try {
      await apiFetch(`/users/${userId}/unlock`, { method: "POST" });
      toast({ title: "Account unlocked", description: "Failed login attempts cleared and account lockout removed." });
      onSaved();
      fetchUser(userId);
    } catch (err: unknown) {
      toast({ title: "Failed to unlock account", description: (err as Error).message, variant: "destructive" });
    } finally {
      setUnlocking(false);
    }
  };

  const handleRevokeSessions = async () => {
    if (!userId) return;
    setRevokingSessions(true);
    try {
      await apiFetch(`/users/${userId}/revoke-sessions`, { method: "POST" });
      toast({ title: "Sessions revoked", description: "All active sessions for this user have been signed out." });
      onSaved();
      fetchUser(userId);
    } catch (err: unknown) {
      toast({ title: "Failed to revoke sessions", description: (err as Error).message, variant: "destructive" });
    } finally {
      setRevokingSessions(false);
    }
  };

  const handleDelete = async () => {
    if (!userId) return;
    setDeleting(true);
    try {
      await apiFetch(`/users/${userId}`, { method: "DELETE" });
      toast({ title: "User deleted", description: `${user?.name ?? "User"} has been permanently deleted.` });
      setDeleteConfirmOpen(false);
      onClose();
      onDelete?.(userId);
    } catch (err: unknown) {
      toast({ title: "Delete failed", description: (err as Error).message, variant: "destructive" });
    } finally {
      setDeleting(false);
    }
  };

  const agencyOptions = useMemo(() => [
    { value: "", label: "— No agency —" },
    ...agencies.map((a) => ({ value: a.id.toString(), label: a.name })),
  ], [agencies]);

  return (
    <Sheet open={open} onOpenChange={(v) => !v && onClose()}>
      <SheetContent side="right" className="w-full sm:w-[560px] sm:max-w-none overflow-y-auto p-0">
        {loading || !user ? (
          <div className="p-6 space-y-4">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-8 w-3/4" />
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
          </div>
        ) : (
          <>
            <SheetHeader className="px-6 pt-6 pb-4 border-b bg-muted/30">
              <div className="flex items-center gap-4">
                <div className="h-14 w-14 rounded-full bg-primary flex items-center justify-center text-primary-foreground font-bold text-lg shrink-0">
                  {initials(user.name ?? "?")}
                </div>
                <div className="min-w-0">
                  <SheetTitle className="text-lg font-bold truncate">{user.name}</SheetTitle>
                  <SheetDescription className="text-sm truncate">{user.email}</SheetDescription>
                  <div className="flex items-center gap-2 mt-1">
                    <Badge variant={user.status === "active" ? "default" : "destructive"} className="text-xs">
                      {user.status}
                    </Badge>
                    {user.roleName && (
                      <Badge variant="outline" className="text-xs">
                        {ROLE_LABELS[user.roleName] ?? user.roleName}
                      </Badge>
                    )}
                    {user.agencyName && (
                      <span className="text-xs text-muted-foreground truncate">{user.agencyName}</span>
                    )}
                  </div>
                </div>
              </div>
            </SheetHeader>

            <Tabs defaultValue="profile" className="px-6 pt-4">
              <TabsList className="mb-4">
                <TabsTrigger value="profile"><User className="h-3.5 w-3.5 mr-1.5" />Profile</TabsTrigger>
                <TabsTrigger value="security"><Key className="h-3.5 w-3.5 mr-1.5" />Security</TabsTrigger>
                <TabsTrigger value="permissions"><Shield className="h-3.5 w-3.5 mr-1.5" />Permissions</TabsTrigger>
              </TabsList>

              <TabsContent value="profile" className="space-y-4 pb-6">
                <div className="space-y-1">
                  <label className="text-sm font-medium">Full Name</label>
                  <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" />
                </div>
                <div className="space-y-1">
                  <label className="text-sm font-medium">Email Address</label>
                  <Input
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    type="email"
                    placeholder="email@example.com"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-sm font-medium">Role</label>
                  <Select value={roleId} onValueChange={setRoleId}>
                    <SelectTrigger>
                      <SelectValue placeholder="Select role" />
                    </SelectTrigger>
                    <SelectContent>
                      {roles.map((r) => (
                        <SelectItem key={r.id} value={r.id.toString()}>
                          {ROLE_LABELS[r.name] ?? r.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <label className="text-sm font-medium">Agency</label>
                  <SearchableSelect
                    value={agencyId}
                    onValueChange={setAgencyId}
                    options={agencyOptions}
                    placeholder="Select agency"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-sm font-medium">Account Status</label>
                  <Select value={status} onValueChange={(v) => setStatus(v as "active" | "inactive")}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="active">Active</SelectItem>
                      <SelectItem value="inactive">Inactive (Deactivated)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <Separator />
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span>ID: #{user.id}</span>
                  <span>·</span>
                  <span>Joined: {user.createdAt ? new Date(user.createdAt).toLocaleDateString() : "—"}</span>
                  {user.updatedAt && <><span>·</span><span>Last updated: {new Date(user.updatedAt).toLocaleDateString()}</span></>}
                </div>
                <div className="flex gap-2 pt-2">
                  <Button variant="outline" onClick={onClose} className="flex-1">Cancel</Button>
                  <Button
                    onClick={handleSaveProfile}
                    disabled={savingProfile}
                    className="flex-1"
                  >
                    {savingProfile ? "Saving…" : "Save Changes"}
                  </Button>
                </div>
                <Separator />
                <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3 space-y-2">
                  <p className="text-xs font-semibold text-destructive">Danger Zone</p>
                  <p className="text-xs text-muted-foreground">Permanently delete this user account. This action cannot be undone.</p>
                  <Button
                    variant="destructive"
                    size="sm"
                    className="w-full"
                    onClick={() => setDeleteConfirmOpen(true)}
                  >
                    Delete User Account
                  </Button>
                </div>
                <Dialog open={deleteConfirmOpen} onOpenChange={(v) => !v && !deleting && setDeleteConfirmOpen(false)}>
                  <DialogContent className="max-w-sm">
                    <DialogHeader>
                      <DialogTitle>Delete user account?</DialogTitle>
                    </DialogHeader>
                    <p className="text-sm text-muted-foreground">
                      This will permanently delete <strong>{user.name}</strong> ({user.email}). All their data will be removed. This cannot be undone.
                    </p>
                    <div className="flex gap-2 pt-2">
                      <Button variant="outline" onClick={() => setDeleteConfirmOpen(false)} disabled={deleting} className="flex-1">Cancel</Button>
                      <Button variant="destructive" onClick={handleDelete} disabled={deleting} className="flex-1">
                        {deleting ? "Deleting…" : "Yes, Delete"}
                      </Button>
                    </div>
                  </DialogContent>
                </Dialog>
              </TabsContent>

              <TabsContent value="security" className="space-y-5 pb-6">
                <div className="rounded-lg border p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold">Account Lockout & Login Health</h3>
                      <p className="text-xs text-muted-foreground">
                        Failed attempts: <strong>{user.failedLoginAttempts ?? 0}</strong>
                        {" · "}
                        Last login: <strong>{user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString() : "Never"}</strong>
                      </p>
                    </div>
                    {user.lockedUntil && new Date(user.lockedUntil) > new Date() ? (
                      <Badge variant="destructive" className="text-xs">
                        <Lock className="h-3 w-3 mr-1" />Locked
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="text-xs text-emerald-700 border-emerald-200 bg-emerald-50">
                        Normal
                      </Badge>
                    )}
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleUnlockAccount}
                    disabled={unlocking}
                    className="w-full"
                  >
                    <Unlock className="h-3.5 w-3.5 mr-1.5" />
                    {unlocking ? "Unlocking…" : "Unlock Account & Clear Failed Attempts"}
                  </Button>
                </div>

                <div className="rounded-lg border p-4 space-y-3">
                  <div>
                    <h3 className="text-sm font-semibold">Session Control</h3>
                    <p className="text-xs text-muted-foreground">
                      Immediately invalidate all active JWT tokens for this user across all browsers and devices.
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleRevokeSessions}
                    disabled={revokingSessions}
                    className="w-full text-amber-700 border-amber-200 hover:bg-amber-50"
                  >
                    <LogOut className="h-3.5 w-3.5 mr-1.5" />
                    {revokingSessions ? "Revoking…" : "Force Sign-Out All Active Sessions"}
                  </Button>
                </div>

                <Separator />

                <div>
                  <h3 className="text-sm font-semibold mb-1">Reset Password</h3>
                  <p className="text-sm text-muted-foreground mb-4">
                    Set a new password for this account. The user will need to use the new password on their next login.
                  </p>
                  <div className="space-y-3">
                    <div className="space-y-1">
                      <label className="text-sm font-medium">New Password</label>
                      <Input
                        type="password"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="Min. 8 characters"
                        autoComplete="new-password"
                      />
                      {newPassword.length > 0 && newPassword.length < 8 && (
                        <p className="text-xs text-destructive">Password must be at least 8 characters.</p>
                      )}
                    </div>
                    <Button
                      onClick={handleResetPassword}
                      disabled={savingPassword || newPassword.length < 8}
                      variant="destructive"
                      className="w-full"
                    >
                      {savingPassword ? "Resetting…" : "Reset Password"}
                    </Button>
                  </div>
                </div>
              </TabsContent>

              <TabsContent value="permissions" className="pb-6">
                <EditablePermissionsMatrix
                  permissions={livePermissions as PermMap | null}
                  roleId={selectedRole?.id ?? user.roleId ?? null}
                  roleName={selectedRole?.name ?? user.roleName ?? null}
                  onSaved={() => {
                    onSaved();
                    if (userId != null) fetchUser(userId);
                  }}
                />
                <p className="text-xs text-muted-foreground mt-4">
                  Tip: To assign a different set of access rights to a single person, change their <strong>Role</strong> in the Profile tab.
                  To change what a role can do across the system, edit the matrix above.
                </p>
              </TabsContent>
            </Tabs>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function CreateUserDialog({
  roles,
  agencies,
  open,
  onClose,
}: {
  roles: Role[];
  agencies: { id: number; name: string }[];
  open: boolean;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [roleId, setRoleId] = useState("");
  const [agencyId, setAgencyId] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [employees, setEmployees] = useState<Array<{ id: number; name: string; email?: string | null; employeeNumber?: string | null }>>([]);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!open) return;
    apiFetch("/employees")
      .then((list) => {
        if (Array.isArray(list)) setEmployees(list);
      })
      .catch(() => {});
  }, [open]);

  const handleCreate = async () => {
    if (!name.trim() || !email.trim() || !password.trim() || !roleId) {
      toast({ title: "All fields are required", variant: "destructive" });
      return;
    }
    setCreating(true);
    try {
      await apiFetch("/users", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          password,
          roleId: parseInt(roleId),
          agencyId: agencyId ? parseInt(agencyId) : null,
          employeeId: employeeId ? parseInt(employeeId) : null,
        }),
      });
      toast({ title: "User created", description: `${name} can now log in with ${email.trim()}.` });
      onClose();
    } catch (err: unknown) {
      toast({ title: "Failed to create user", description: (err as Error).message, variant: "destructive" });
    } finally {
      setCreating(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md w-full overflow-hidden">
        <DialogHeader>
          <DialogTitle>Create User Account</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <label className="text-sm font-medium">Link to Employee (optional)</label>
            <Select
              value={employeeId || "none"}
              onValueChange={(value) => {
                if (value === "none") {
                  setEmployeeId("");
                  return;
                }
                setEmployeeId(value);
                const emp = employees.find((e) => String(e.id) === value);
                if (emp) {
                  if (emp.name) setName(emp.name);
                  if (emp.email) setEmail(emp.email);
                  if (!roleId) {
                    const empRole = roles.find((r) => r.name === "employee");
                    if (empRole) setRoleId(String(empRole.id));
                  }
                }
              }}
            >
              <SelectTrigger><SelectValue placeholder="Select an employee to pre-fill & link" /></SelectTrigger>
              <SelectContent className="max-h-60">
                <SelectItem value="none">No employee link</SelectItem>
                {employees.map((e) => (
                  <SelectItem key={e.id} value={String(e.id)}>
                    {e.name} {e.employeeNumber ? `(${e.employeeNumber})` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <label className="text-sm font-medium">Full Name</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" data-testid="input-create-user-name" />
          </div>
          <div className="space-y-1">
            <label className="text-sm font-medium">Email</label>
            <Input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="user@example.com"
              data-testid="input-create-user-email"
            />
          </div>
          <div className="space-y-1">
            <label className="text-sm font-medium">Password</label>
            <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Min. 8 characters" data-testid="input-create-user-password" />
          </div>
          <div className="space-y-1">
            <label className="text-sm font-medium">Role</label>
            <Select value={roleId} onValueChange={setRoleId}>
              <SelectTrigger data-testid="select-create-user-role">
                <SelectValue placeholder="Select role" />
              </SelectTrigger>
              <SelectContent>
                {roles.map((r) => (
                  <SelectItem key={r.id} value={r.id.toString()}>
                    {ROLE_LABELS[r.name] ?? r.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <label className="text-sm font-medium">Agency (optional)</label>
            <Select value={agencyId || "none"} onValueChange={(value) => setAgencyId(value === "none" ? "" : value)}>
              <SelectTrigger><SelectValue placeholder="Select agency" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No agency</SelectItem>
                {agencies.map((agency) => <SelectItem key={agency.id} value={String(agency.id)}>{agency.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="flex gap-2 pt-1">
            <Button variant="outline" onClick={onClose} className="flex-1">Cancel</Button>
            <Button onClick={handleCreate} disabled={creating} className="flex-1">
              {creating ? "Creating..." : "Create User"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const ACTION_TYPE_LABELS: Record<string, string> = {
  user_create: "User Created",
  role_change: "Role Changed",
  role_create: "Role Created",
  role_delete: "Role Deleted",
  permissions_change: "Permissions Updated",
  status_change: "Status Changed",
  email_change: "Email Changed",
  password_reset: "Password Reset",
  account_unlocked: "Account Unlocked",
  session_revoked: "Sessions Revoked",
  employee_self_update: "Employee Self-Edit",
  employee_unauthorized_access: "Blocked Cross-Employee Access",
  employee_attendance_punch: "Attendance Punch",
  employee_leave_request: "Leave Request",
  employee_document_action: "Document / HR Letter",
  domain_violation: "Domain Violation",
  application_document_delete: "Application Doc Deleted",
  contract_document_clear: "Contract Doc Removed",
};

function formatDetails(entry: AuditLogEntry): string {
  const d = entry.details ?? {};
  switch (entry.actionType) {
    case "role_change":
      return `${d.oldRole ?? "—"} → ${d.newRole ?? "—"}`;
    case "role_create":
      return `Created role "${d.roleName ?? "—"}"`;
    case "role_delete":
      return `Deleted role "${d.roleName ?? "—"}"`;
    case "permissions_change":
      return `Updated permissions for role "${d.roleName ?? "—"}"`;
    case "status_change":
      return `${d.oldStatus ?? "—"} → ${d.newStatus ?? "—"}`;
    case "email_change":
      return `${d.oldEmail ?? "—"} → ${d.newEmail ?? "—"}`;
    case "account_unlocked":
      return "Admin unlocked account & cleared failed attempts";
    case "session_revoked":
      return "Admin forced sign-out of all active sessions";
    case "employee_self_update": {
      const fields = Array.isArray(d.changedFields)
        ? d.changedFields.join(", ")
        : d.changedFields && typeof d.changedFields === "object"
          ? Object.keys(d.changedFields as Record<string, unknown>).join(", ")
          : "profile";
      return `Updated own fields: ${fields}`;
    }
    case "employee_unauthorized_access":
      return `Blocked ${d.attemptedAction ?? "access"} on employee #${d.targetEmployeeId ?? "—"}`;
    case "employee_attendance_punch":
      return `${d.punchType ?? "punch"} (${d.source ?? "portal"}) on ${d.date ?? "—"}${d.location ? ` · ${d.location}` : ""}`;
    case "employee_leave_request":
      return `${d.leaveTypeName ?? "Leave"}: ${d.startDate ?? "—"} to ${d.endDate ?? "—"} (${d.days ?? "—"}d)`;
    case "employee_document_action":
      return d.subAction === "hr_letter_request"
        ? `Requested HR letter (${d.letterType ?? "—"})`
        : `Uploaded document "${d.title ?? "—"}" (${d.category ?? "—"})`;
    case "domain_violation":
      if (d.reason === "non_gov_email_for_staff_role") return `Non-gov email rejected for "${d.attemptedRole}" role`;
      if (d.reason === "gov_email_for_applicant_role") return "Gov email rejected for applicant role";
      if (d.reason === "gov_email_for_applicant_self_registration") return "Gov email blocked at self-registration";
      return String(d.reason ?? "");
    case "user_create":
      return `Role: ${d.roleName ?? "—"}`;
    case "password_reset":
      return "Admin reset password";
    case "application_document_delete": {
      const type = d.documentType ? String(d.documentType) : "document";
      const name = d.fileName ? ` "${d.fileName}"` : "";
      return `Deleted ${type}${name} from application #${d.applicationId ?? "—"}`;
    }
    case "contract_document_clear": {
      const action = d.action === "replaced" ? "Replaced" : "Cleared";
      return `${action} signed document for contract #${d.contractId ?? "—"}`;
    }
    default:
      return "";
  }
}

function RolesAndPermissionsPanel({
  roles,
  onRolesChanged,
}: {
  roles: RoleWithStats[];
  onRolesChanged: () => void;
}) {
  const { toast } = useToast();
  const [selectedRoleId, setSelectedRoleId] = useState<number | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newRoleName, setNewRoleName] = useState("");
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (roles.length > 0 && (selectedRoleId == null || !roles.some((r) => r.id === selectedRoleId))) {
      setSelectedRoleId(roles[0].id);
    }
  }, [roles, selectedRoleId]);

  const selectedRole = useMemo(
    () => roles.find((r) => r.id === selectedRoleId) ?? null,
    [roles, selectedRoleId]
  );

  const handleCreateRole = async () => {
    if (!newRoleName.trim()) {
      toast({ title: "Role name is required", variant: "destructive" });
      return;
    }
    setCreating(true);
    try {
      const created = await apiFetch("/roles", {
        method: "POST",
        body: JSON.stringify({ name: newRoleName.trim(), permissions: { dashboard: ["read"] } }),
      });
      toast({ title: "Role created", description: `Custom role "${created.name}" is ready for permission assignment.` });
      setNewRoleName("");
      setCreateOpen(false);
      onRolesChanged();
      if (created?.id) setSelectedRoleId(created.id);
    } catch (err: unknown) {
      toast({ title: "Failed to create role", description: (err as Error).message, variant: "destructive" });
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteRole = async () => {
    if (!selectedRole) return;
    if (!window.confirm(`Delete custom role "${selectedRole.name}"? This cannot be undone.`)) return;
    setDeleting(true);
    try {
      await apiFetch(`/roles/${selectedRole.id}`, { method: "DELETE" });
      toast({ title: "Role deleted", description: `Custom role "${selectedRole.name}" removed.` });
      setSelectedRoleId(null);
      onRolesChanged();
    } catch (err: unknown) {
      toast({ title: "Cannot delete role", description: (err as Error).message, variant: "destructive" });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <div className="lg:col-span-4 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold">System & Custom Roles</h2>
            <p className="text-xs text-muted-foreground">{roles.length} configured roles</p>
          </div>
          <Button size="sm" onClick={() => setCreateOpen(true)} data-testid="button-create-role">
            <Plus className="h-3.5 w-3.5 mr-1" /> New Role
          </Button>
        </div>

        <div className="rounded-lg border divide-y overflow-hidden bg-card">
          {roles.map((r) => {
            const active = r.id === selectedRoleId;
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => setSelectedRoleId(r.id)}
                className={`w-full text-left px-3.5 py-3 flex items-center justify-between gap-2 transition-colors ${
                  active ? "bg-primary/10 border-l-2 border-l-primary" : "hover:bg-muted/40"
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-sm truncate">
                      {ROLE_LABELS[r.name] ?? r.name}
                    </span>
                    <Badge variant={r.isSystemRole ? "secondary" : "outline"} className="text-[10px] px-1.5 py-0">
                      {r.isSystemRole ? "System" : "Custom"}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground font-mono truncate">{r.name}</p>
                </div>
                <Badge variant="outline" className="text-xs shrink-0">
                  {r.userCount ?? 0} user{(r.userCount ?? 0) === 1 ? "" : "s"}
                </Badge>
              </button>
            );
          })}
        </div>
      </div>

      <div className="lg:col-span-8">
        {selectedRole ? (
          <div className="rounded-lg border bg-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b">
              <div>
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-5 w-5 text-primary" />
                  <h2 className="text-base font-semibold">
                    {ROLE_LABELS[selectedRole.name] ?? selectedRole.name}
                  </h2>
                  <Badge variant={selectedRole.isSystemRole ? "secondary" : "outline"} className="text-xs">
                    {selectedRole.isSystemRole ? "System Role" : "Custom Role"}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Slug: <code className="font-mono">{selectedRole.name}</code> · Assigned to{" "}
                  <strong>{selectedRole.userCount ?? 0}</strong> account{(selectedRole.userCount ?? 0) === 1 ? "" : "s"}
                </p>
              </div>
              {!selectedRole.isSystemRole && (
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={deleting || (selectedRole.userCount ?? 0) > 0}
                  onClick={handleDeleteRole}
                  title={(selectedRole.userCount ?? 0) > 0 ? "Reassign all users before deleting this role" : "Delete custom role"}
                >
                  <Trash2 className="h-3.5 w-3.5 mr-1.5" />
                  {deleting ? "Deleting…" : "Delete Role"}
                </Button>
              )}
            </div>

            <EditablePermissionsMatrix
              permissions={(selectedRole.permissions ?? null) as PermMap | null}
              roleId={selectedRole.id}
              roleName={selectedRole.name}
              onSaved={onRolesChanged}
            />
          </div>
        ) : (
          <div className="rounded-lg border p-12 text-center text-sm text-muted-foreground">
            Select a role on the left to inspect and edit its permissions.
          </div>
        )}
      </div>

      <Dialog open={createOpen} onOpenChange={(v) => !v && !creating && setCreateOpen(false)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Create Custom Role</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <label className="text-sm font-medium">Role Name</label>
              <Input
                value={newRoleName}
                onChange={(e) => setNewRoleName(e.target.value)}
                placeholder="e.g. Payroll Officer or Division Director"
                data-testid="input-create-role-name"
              />
              <p className="text-xs text-muted-foreground">
                Normalized automatically to a safe lowercase slug (e.g. <code>payroll_officer</code>).
              </p>
            </div>
            <div className="flex gap-2 pt-2">
              <Button variant="outline" onClick={() => setCreateOpen(false)} disabled={creating} className="flex-1">
                Cancel
              </Button>
              <Button onClick={handleCreateRole} disabled={creating || !newRoleName.trim()} className="flex-1">
                {creating ? "Creating…" : "Create Role"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function AuditLogPanel() {
  const [entries, setEntries] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionTypeFilter, setActionTypeFilter] = useState("all");
  const [outcomeFilter, setOutcomeFilter] = useState("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [emailQuery, setEmailQuery] = useState("");
  const [emailFilter, setEmailFilter] = useState("");
  const { toast } = useToast();

  const fetchEntries = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ limit: "200" });
      if (actionTypeFilter !== "all") params.set("actionType", actionTypeFilter);
      if (outcomeFilter !== "all") params.set("outcome", outcomeFilter);
      if (fromDate) params.set("fromDate", fromDate);
      if (toDate) params.set("toDate", toDate);
      if (emailFilter.trim()) params.set("email", emailFilter.trim());
      const data: AuditLogEntry[] = await apiFetch(`/audit-log?${params.toString()}`);
      setEntries(data);
    } catch {
      toast({ title: "Failed to load audit log", variant: "destructive" });
    } finally {
      setLoading(false);
    }
  }, [actionTypeFilter, outcomeFilter, fromDate, toDate, emailFilter, toast]);

  useEffect(() => {
    const handle = setTimeout(() => setEmailFilter(emailQuery), 300);
    return () => clearTimeout(handle);
  }, [emailQuery]);

  useEffect(() => {
    fetchEntries();
  }, [fetchEntries]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3 items-center">
        <Select value={actionTypeFilter} onValueChange={setActionTypeFilter}>
          <SelectTrigger className="w-48 h-9 text-sm">
            <SelectValue placeholder="All Action Types" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Action Types</SelectItem>
            {Object.entries(ACTION_TYPE_LABELS).map(([value, label]) => (
              <SelectItem key={value} value={value}>{label}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={outcomeFilter} onValueChange={setOutcomeFilter}>
          <SelectTrigger className="w-36 h-9 text-sm">
            <SelectValue placeholder="All Outcomes" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Outcomes</SelectItem>
            <SelectItem value="success">Success</SelectItem>
            <SelectItem value="rejected">Rejected</SelectItem>
          </SelectContent>
        </Select>

        <div className="flex items-center gap-1.5">
          <label className="text-xs text-muted-foreground whitespace-nowrap">From</label>
          <Input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="h-9 w-[150px] text-sm"
            max={toDate || undefined}
          />
        </div>
        <div className="flex items-center gap-1.5">
          <label className="text-xs text-muted-foreground whitespace-nowrap">To</label>
          <Input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="h-9 w-[150px] text-sm"
            min={fromDate || undefined}
          />
        </div>

        <div className="relative">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            type="search"
            placeholder="Search by email"
            value={emailQuery}
            onChange={(e) => setEmailQuery(e.target.value)}
            className="h-9 w-56 pl-7 text-sm"
          />
        </div>

        {(actionTypeFilter !== "all" || outcomeFilter !== "all" || fromDate || toDate || emailQuery) && (
          <Button
            size="sm"
            variant="ghost"
            className="h-9 text-sm"
            onClick={() => {
              setActionTypeFilter("all");
              setOutcomeFilter("all");
              setFromDate("");
              setToDate("");
              setEmailQuery("");
              setEmailFilter("");
            }}
          >
            Clear filters
          </Button>
        )}

        <Button size="sm" variant="outline" className="h-9 ml-auto" onClick={fetchEntries} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </div>

      {loading ? (
        <div className="space-y-2">
          {[...Array(6)].map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}
        </div>
      ) : entries.length === 0 ? (
        <div className="text-center py-12 text-muted-foreground">
          <ClipboardList className="h-8 w-8 mx-auto mb-2 opacity-30" />
          <p className="text-sm">No audit log entries found.</p>
        </div>
      ) : (
        <div className="rounded-md border overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-muted/50 border-b">
                  <th className="text-left px-3 py-2.5 font-medium text-muted-foreground whitespace-nowrap">Timestamp</th>
                  <th className="text-left px-3 py-2.5 font-medium text-muted-foreground whitespace-nowrap">Action</th>
                  <th className="text-left px-3 py-2.5 font-medium text-muted-foreground whitespace-nowrap">Outcome</th>
                  <th className="text-left px-3 py-2.5 font-medium text-muted-foreground whitespace-nowrap">Performed By</th>
                  <th className="text-left px-3 py-2.5 font-medium text-muted-foreground whitespace-nowrap">Target</th>
                  <th className="text-left px-3 py-2.5 font-medium text-muted-foreground">Details</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry, i) => (
                  <tr key={entry.id} className={`border-t ${i % 2 === 0 ? "" : "bg-muted/20"}`}>
                    <td className="px-3 py-2.5 text-muted-foreground whitespace-nowrap text-xs">
                      {new Date(entry.createdAt).toLocaleString()}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <Badge
                        variant={
                          entry.actionType === "domain_violation" || entry.actionType === "employee_unauthorized_access"
                            ? "destructive"
                            : "outline"
                        }
                        className="text-xs"
                      >
                        {ACTION_TYPE_LABELS[entry.actionType] ?? entry.actionType}
                      </Badge>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <Badge
                        variant={entry.outcome === "success" ? "default" : "destructive"}
                        className="text-xs"
                      >
                        {entry.outcome}
                      </Badge>
                    </td>
                    <td className="px-3 py-2.5 text-sm text-muted-foreground max-w-[180px] truncate" title={entry.performedByEmail ?? undefined}>
                      {entry.performedByEmail ?? <span className="italic text-muted-foreground/60">system</span>}
                    </td>
                    <td className="px-3 py-2.5 text-sm max-w-[180px] truncate" title={entry.targetEmail ?? undefined}>
                      {entry.targetEmail ?? "—"}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-muted-foreground max-w-[240px] truncate" title={formatDetails(entry)}>
                      {formatDetails(entry)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="px-3 py-2 border-t bg-muted/20 text-xs text-muted-foreground">
            {entries.length} entr{entries.length === 1 ? "y" : "ies"}
          </div>
        </div>
      )}
    </div>
  );
}

export default function UsersPage() {
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [pageTab, setPageTab] = useState("users");

  const { toast } = useToast();
  const { user: me } = useAuth();
  const { data: rawUsers = [], isLoading: loadingUsers, refetch } = useGetUsers();
  const users = rawUsers as UserRow[];
  const { data: rawRoles = [], isLoading: loadingRoles, refetch: refetchRoles } = useGetRoles();
  const roles = rawRoles as RoleWithStats[];
  const { data: agenciesRaw = [] } = useGetAgencies();
  const agencies = agenciesRaw as { id: number; name: string }[];

  const userStats = useMemo(() => {
    const now = Date.now();
    let active = 0;
    let inactive = 0;
    let locked = 0;
    for (const u of users) {
      if (u.status === "active") active++;
      else inactive++;
      if (u.lockedUntil && new Date(u.lockedUntil).getTime() > now) locked++;
    }
    return { total: users.length, active, inactive, locked };
  }, [users]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return users.filter((u) => {
      const matchesSearch =
        (u.name ?? "").toLowerCase().includes(q) ||
        (u.email ?? "").toLowerCase().includes(q) ||
        (u.agencyName ?? "").toLowerCase().includes(q);
      const matchesRole = roleFilter === "all" || u.roleName === roleFilter;
      return matchesSearch && matchesRole;
    });
  }, [users, search, roleFilter]);

  const handleBulkAction = useCallback(async (ids: number[], action: string) => {
    const safeIds = (action === "deactivate" || action.startsWith("role_") || action === "delete")
      ? ids.filter((id) => id !== me?.userId)
      : ids;
    if (safeIds.length === 0) {
      toast({ title: "Cannot apply this action to your own account", variant: "destructive" });
      return;
    }
    if (action === "delete") {
      if (!window.confirm(`Permanently delete ${safeIds.length} user${safeIds.length !== 1 ? "s" : ""}? This cannot be undone.`)) return;
      let succeeded = 0;
      for (const id of safeIds) {
        try {
          await apiFetch(`/users/${id}`, { method: "DELETE" });
          succeeded++;
        } catch { /* skip */ }
      }
      await refetch();
      toast({ title: `${succeeded} user${succeeded !== 1 ? "s" : ""} deleted` });
      return;
    }
    if (action === "deactivate") {
      let succeeded = 0;
      for (const id of safeIds) {
        try {
          await apiFetch(`/users/${id}`, {
            method: "PATCH",
            body: JSON.stringify({ status: "inactive" }),
          });
          succeeded++;
        } catch { /* skip */ }
      }
      await refetch();
      toast({ title: `${succeeded} user${succeeded !== 1 ? "s" : ""} deactivated` });
    } else if (action === "activate") {
      let succeeded = 0;
      for (const id of safeIds) {
        try {
          await apiFetch(`/users/${id}`, {
            method: "PATCH",
            body: JSON.stringify({ status: "active" }),
          });
          succeeded++;
        } catch { /* skip */ }
      }
      await refetch();
      toast({ title: `${succeeded} user${succeeded !== 1 ? "s" : ""} activated` });
    } else if (action.startsWith("role_")) {
      const roleId = parseInt(action.replace("role_", ""));
      if (isNaN(roleId)) return;
      const roleName = roles.find((r) => r.id === roleId);
      let succeeded = 0;
      for (const id of safeIds) {
        try {
          await apiFetch(`/users/${id}`, {
            method: "PATCH",
            body: JSON.stringify({ roleId }),
          });
          succeeded++;
        } catch { /* skip */ }
      }
      await refetch();
      const label = roleName ? (ROLE_LABELS[roleName.name] ?? roleName.name) : `role #${roleId}`;
      toast({ title: `${succeeded} user${succeeded !== 1 ? "s" : ""} changed to ${label}` });
    }
  }, [me?.userId, refetch, toast, roles]);

  const BULK_ACTIONS: DataTableBulkAction[] = [
    { label: "Activate Selected", value: "activate" },
    { label: "Deactivate Selected", value: "deactivate", variant: "destructive" },
    ...(roles
      .filter((r) => r.name !== "admin" && r.name !== "applicant")
      .map((r) => ({
        label: `Change Role: ${ROLE_LABELS[r.name] ?? r.name}`,
        value: `role_${r.id}`,
      }))),
    { label: "Delete Selected", value: "delete", variant: "destructive" },
  ];

  const columns: DataTableColumn<UserRow>[] = [
    {
      key: "name",
      label: "Name",
      sortable: true,
      sortValue: (u) => u.name ?? "",
      exportValue: (u) => u.name ?? "",
      render: (u) => <span className="font-medium">{u.name}</span>,
    },
    {
      key: "email",
      label: "Email",
      sortable: true,
      sortValue: (u) => u.email ?? "",
      exportValue: (u) => u.email ?? "",
      render: (u) => <span className="text-muted-foreground text-sm">{u.email}</span>,
    },
    {
      key: "agency",
      label: "Agency",
      sortable: true,
      sortValue: (u) => u.agencyName ?? "",
      exportValue: (u) => u.agencyName ?? "—",
      render: (u) => (
        <span className="text-sm text-muted-foreground max-w-[160px] truncate block" title={u.agencyName ?? "—"}>
          {u.agencyName ?? "—"}
        </span>
      ),
    },
    {
      key: "role",
      label: "Role",
      sortable: true,
      sortValue: (u) => u.roleName ?? "",
      exportValue: (u) => u.roleName ? (ROLE_LABELS[u.roleName] ?? u.roleName) : "No role",
      render: (u) => (
        <Badge variant="outline" className="text-xs">
          {u.roleName ? (ROLE_LABELS[u.roleName] ?? u.roleName) : "No role"}
        </Badge>
      ),
    },
    {
      key: "status",
      label: "Status",
      sortable: true,
      sortValue: (u) => u.status ?? "",
      exportValue: (u) => u.status ?? "—",
      render: (u) => {
        const isLocked = Boolean(u.lockedUntil && new Date(u.lockedUntil) > new Date());
        return (
          <div className="flex items-center gap-1.5">
            <Badge variant={u.status === "active" ? "default" : "destructive"} className="text-xs">
              {u.status}
            </Badge>
            {isLocked && (
              <Badge variant="destructive" className="text-[10px]">
                <Lock className="h-2.5 w-2.5 mr-0.5" />Locked
              </Badge>
            )}
          </div>
        );
      },
    },
    {
      key: "lastLogin",
      label: "Last Login",
      sortable: true,
      sortValue: (u) => u.lastLoginAt ?? "",
      exportValue: (u) => u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : "Never",
      render: (u) => (
        <span className="text-xs text-muted-foreground">
          {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleDateString() : "Never"}
        </span>
      ),
    },
    {
      key: "joined",
      label: "Joined",
      sortable: true,
      sortValue: (u) => u.createdAt ?? "",
      exportValue: (u) => u.createdAt ? new Date(u.createdAt).toLocaleDateString() : "—",
      render: (u) => (
        <span className="text-sm text-muted-foreground">
          {u.createdAt ? new Date(u.createdAt).toLocaleDateString() : "—"}
        </span>
      ),
    },
  ];

  return (
    <AppLayout>
      <div className="p-6 space-y-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-primary" />
            <h1 className="text-2xl font-bold" data-testid="heading-users">User Management</h1>
          </div>
          {pageTab === "users" && (
            <div className="flex items-center gap-3">
              <p className="text-sm text-muted-foreground">
                {filtered.length} of {users.length} user{users.length !== 1 ? "s" : ""}
              </p>
              <Button size="sm" onClick={() => setShowCreate(true)} data-testid="button-create-user">
                <UserPlus className="h-4 w-4 mr-1" /> Create User
              </Button>
            </div>
          )}
        </div>

        {/* Page-level Tabs */}
        <Tabs value={pageTab} onValueChange={setPageTab}>
          <TabsList>
            <TabsTrigger value="users">
              <Users className="h-3.5 w-3.5 mr-1.5" />Users ({users.length})
            </TabsTrigger>
            <TabsTrigger value="roles">
              <Shield className="h-3.5 w-3.5 mr-1.5" />Roles & Permissions ({roles.length})
            </TabsTrigger>
            <TabsTrigger value="audit-log">
              <ClipboardList className="h-3.5 w-3.5 mr-1.5" />Audit Log
            </TabsTrigger>
          </TabsList>

          {/* ── USERS TAB ──────────────────────────────── */}
          <TabsContent value="users" className="space-y-4 mt-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-lg border bg-card p-3">
                <p className="text-xs text-muted-foreground">Total Accounts</p>
                <p className="text-2xl font-bold mt-0.5">{userStats.total}</p>
              </div>
              <div className="rounded-lg border bg-card p-3">
                <p className="text-xs text-muted-foreground">Active</p>
                <p className="text-2xl font-bold text-emerald-600 mt-0.5">{userStats.active}</p>
              </div>
              <div className="rounded-lg border bg-card p-3">
                <p className="text-xs text-muted-foreground">Inactive</p>
                <p className="text-2xl font-bold text-muted-foreground mt-0.5">{userStats.inactive}</p>
              </div>
              <div className="rounded-lg border bg-card p-3">
                <p className="text-xs text-muted-foreground">Locked Out</p>
                <p className={`text-2xl font-bold mt-0.5 ${userStats.locked > 0 ? "text-destructive" : "text-muted-foreground"}`}>
                  {userStats.locked}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-3 items-center">
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  className="pl-9"
                  placeholder="Search name, email or agency..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  data-testid="input-search-users"
                />
              </div>
              <Select value={roleFilter} onValueChange={setRoleFilter}>
                <SelectTrigger className="w-44 h-9 text-sm" data-testid="select-filter-role">
                  <SelectValue placeholder="All Roles" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Roles</SelectItem>
                  {roles.map((r) => (
                    <SelectItem key={r.id} value={r.name}>
                      {ROLE_LABELS[r.name] ?? r.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {(search || roleFilter !== "all") && (
                <Button size="sm" variant="ghost" className="h-9 text-sm" onClick={() => { setSearch(""); setRoleFilter("all"); }}>
                  Clear filters
                </Button>
              )}
            </div>

            {loadingUsers || loadingRoles ? (
              <div className="space-y-2">
                {[...Array(6)].map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}
              </div>
            ) : (
              <DataTable
                columns={columns}
                rows={filtered}
                getRowId={(u) => u.id}
                bulkActions={BULK_ACTIONS}
                onBulkAction={handleBulkAction}
                exportFilename="users"
                tableId="users"
                data-testid="table-users"
                emptyState="No users found"
                rowProps={(u) => ({
                  className: "cursor-pointer",
                  onClick: () => setSelectedUserId(u.id),
                  "data-testid": "row-user",
                } as React.HTMLAttributes<HTMLTableRowElement>)}
              />
            )}
          </TabsContent>

          {/* ── ROLES & PERMISSIONS TAB ────────────────── */}
          <TabsContent value="roles" className="mt-4">
            <RolesAndPermissionsPanel
              roles={roles}
              onRolesChanged={() => {
                refetchRoles();
                refetch();
              }}
            />
          </TabsContent>

          {/* ── AUDIT LOG TAB ───────────────────────────── */}
          <TabsContent value="audit-log" className="mt-4">
            <AuditLogPanel />
          </TabsContent>
        </Tabs>
      </div>

      <UserDetailSheet
        userId={selectedUserId}
        open={selectedUserId != null}
        onClose={() => setSelectedUserId(null)}
        roles={roles}
        agencies={agencies}
        onSaved={() => refetch()}
        onDelete={() => { setSelectedUserId(null); refetch(); }}
      />

      <CreateUserDialog
        roles={roles}
        agencies={agencies}
        open={showCreate}
        onClose={() => { setShowCreate(false); refetch(); }}
      />
    </AppLayout>
  );
}
