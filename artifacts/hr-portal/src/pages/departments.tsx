import { useState } from "react";
import { Plus, Edit3, Eye, EyeOff, ArrowUp, ArrowDown, RefreshCw, Building2, Save } from "lucide-react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { getGetDepartmentsQueryKey } from "@workspace/api-client-react";
import { AppLayout } from "@/layouts/app-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { getAuthHeader } from "@/lib/api-config";

interface DivisionRow {
  id: number;
  name: string;
  code: string | null;
  description: string | null;
  status: string;
  agencyId: number;
}

function CreateDivisionDialog() {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [description, setDescription] = useState("");
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const createMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/org-chart/departments", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeader() },
        body: JSON.stringify({
          name: name.trim(),
          code: code.trim() || undefined,
          description: description.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to create division");
      return json;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/departments", "all"] });
      queryClient.invalidateQueries({ queryKey: getGetDepartmentsQueryKey() });
      queryClient.invalidateQueries({ queryKey: ["/api/org-chart"] });
      toast({ title: "Division created", description: "New division is now selectable across the portal." });
      setOpen(false);
      setName("");
      setCode("");
      setDescription("");
    },
    onError: (err: any) => toast({ title: "Failed", description: err.message, variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button data-testid="button-create-department"><Plus className="h-4 w-4 mr-2" /> New Division</Button>
      </DialogTrigger>
      <DialogContent>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            createMutation.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>Create Division</DialogTitle>
            <DialogDescription>Add a new organizational division to the NISIT hierarchy and dropdowns.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div>
              <label className="text-sm font-medium block mb-1">Division Name *</label>
              <Input
                placeholder="e.g. Metrology Division"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                data-testid="input-dept-name"
              />
            </div>
            <div>
              <label className="text-sm font-medium block mb-1">Division Code (Optional)</label>
              <Input
                placeholder="e.g. DIV-MD"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </div>
            <div>
              <label className="text-sm font-medium block mb-1">Mandate / Description (Optional)</label>
              <Input
                placeholder="Core divisional responsibilities..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={createMutation.isPending} data-testid="button-save-department">
              {createMutation.isPending ? "Creating..." : "Create Division"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function DepartmentsPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState("");
  const [editCode, setEditCode] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editStatus, setEditStatus] = useState<"active" | "inactive">("active");

  const divisions = useQuery<DivisionRow[]>({
    queryKey: ["/api/departments", "all"],
    queryFn: async () => {
      const res = await fetch("/api/departments?include_inactive=true", { headers: getAuthHeader() });
      if (!res.ok) throw new Error("Failed to load divisions");
      return res.json();
    },
  });

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/departments", "all"] });
    queryClient.invalidateQueries({ queryKey: getGetDepartmentsQueryKey() });
    queryClient.invalidateQueries({ queryKey: ["/api/org-chart"] });
  };

  const updateMutation = useMutation({
    mutationFn: async (payload: { id: number; data: Record<string, any> }) => {
      const res = await fetch(`/api/org-chart/departments/${payload.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...getAuthHeader() },
        body: JSON.stringify(payload.data),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to update division");
      return json;
    },
    onSuccess: () => {
      invalidateAll();
      toast({ title: "Division updated" });
      setEditingId(null);
    },
    onError: (err: any) => toast({ title: "Update failed", description: err.message, variant: "destructive" }),
  });

  const reorderMutation = useMutation({
    mutationFn: async (divisionOrder: number[]) => {
      const res = await fetch("/api/org-chart/divisions/order", {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...getAuthHeader() },
        body: JSON.stringify({ divisionOrder }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to save order");
      return json;
    },
    onSuccess: () => {
      invalidateAll();
      toast({ title: "Division order updated" });
    },
  });

  const syncDefaultsMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/org-chart/divisions/sync-defaults", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeader() },
        body: JSON.stringify({ hideOthers: true }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load standard divisions");
      return json;
    },
    onSuccess: () => {
      invalidateAll();
      toast({
        title: "6 Standard NISIT Divisions Loaded",
        description: "Official divisions are active and ordered across the Org Chart and all dropdowns.",
      });
    },
    onError: (err: any) => toast({ title: "Sync failed", description: err.message, variant: "destructive" }),
  });

  const handleMove = (id: number, direction: "up" | "down") => {
    const list = divisions.data ?? [];
    const ids = list.map((d) => d.id);
    const idx = ids.indexOf(id);
    const target = direction === "up" ? idx - 1 : idx + 1;
    if (idx === -1 || target < 0 || target >= ids.length) return;
    const next = [...ids];
    [next[idx], next[target]] = [next[target], next[idx]];
    reorderMutation.mutate(next);
  };

  const activeCount = (divisions.data ?? []).filter((d) => d.status === "active").length;

  return (
    <AppLayout>
      <div className="p-6 max-w-4xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2" data-testid="heading-departments">
              <Building2 className="h-6 w-6 text-primary" />
              Divisions Configuration
            </h1>
            <p className="text-sm text-muted-foreground mt-1">
              {activeCount} active selectable divisions ({divisions.data?.length ?? 0} total configured)
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              onClick={() => syncDefaultsMutation.mutate()}
              disabled={syncDefaultsMutation.isPending}
            >
              <RefreshCw className={`h-4 w-4 mr-2 ${syncDefaultsMutation.isPending ? "animate-spin" : ""}`} />
              Load 6 Standard Divisions
            </Button>
            <CreateDivisionDialog />
          </div>
        </div>

        {editingId !== null && (
          <Card className="border-2 border-primary/40 bg-primary/5">
            <CardContent className="p-4">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!editName.trim()) return;
                  updateMutation.mutate({
                    id: editingId,
                    data: {
                      name: editName.trim(),
                      code: editCode.trim(),
                      description: editDesc.trim(),
                      status: editStatus,
                    },
                  });
                }}
                className="space-y-3"
              >
                <div className="flex items-center justify-between">
                  <p className="font-semibold text-sm">Edit Division</p>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setEditingId(null)}>Cancel</Button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="text-xs font-medium block mb-1">Division Name *</label>
                    <Input value={editName} onChange={(e) => setEditName(e.target.value)} required />
                  </div>
                  <div>
                    <label className="text-xs font-medium block mb-1">Code</label>
                    <Input value={editCode} onChange={(e) => setEditCode(e.target.value)} />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="text-xs font-medium block mb-1">Description</label>
                    <Input value={editDesc} onChange={(e) => setEditDesc(e.target.value)} />
                  </div>
                  <div>
                    <label className="text-xs font-medium block mb-1">Status</label>
                    <Select value={editStatus} onValueChange={(v) => setEditStatus(v as "active" | "inactive")}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="active">Active (Selectable)</SelectItem>
                        <SelectItem value="inactive">Hidden (Archived)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="flex justify-end">
                  <Button type="submit" size="sm" disabled={updateMutation.isPending}>
                    <Save className="h-3.5 w-3.5 mr-1.5" />
                    {updateMutation.isPending ? "Saving..." : "Save Changes"}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardContent className="p-0">
            {divisions.isLoading ? (
              <div className="p-4 space-y-3">
                {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-14 w-full" />)}
              </div>
            ) : (
              <div data-testid="list-departments">
                {(divisions.data ?? []).map((div, index, arr) => {
                  const isActive = (div.status || "active") === "active";
                  return (
                    <div
                      key={div.id}
                      className={`flex items-center justify-between px-4 py-3 border-b border-border last:border-0 ${!isActive ? "opacity-65 bg-muted/20" : ""}`}
                      data-testid={`row-department-${div.id}`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="flex flex-col gap-0.5">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-5 w-5"
                            disabled={index === 0 || reorderMutation.isPending}
                            onClick={() => handleMove(div.id, "up")}
                            title="Move up"
                          >
                            <ArrowUp className="h-3 w-3" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-5 w-5"
                            disabled={index === arr.length - 1 || reorderMutation.isPending}
                            onClick={() => handleMove(div.id, "down")}
                            title="Move down"
                          >
                            <ArrowDown className="h-3 w-3" />
                          </Button>
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="font-semibold text-sm">{div.name}</p>
                            {div.code && <Badge variant="outline" className="text-[10px] font-mono">{div.code}</Badge>}
                            <Badge variant={isActive ? "default" : "secondary"} className="text-[10px]">
                              {isActive ? "Active" : "Hidden"}
                            </Badge>
                          </div>
                          {div.description && <p className="text-xs text-muted-foreground mt-0.5">{div.description}</p>}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-8 px-2 text-xs"
                          onClick={() => {
                            setEditingId(div.id);
                            setEditName(div.name);
                            setEditCode(div.code || "");
                            setEditDesc(div.description || "");
                            setEditStatus(isActive ? "active" : "inactive");
                          }}
                        >
                          <Edit3 className="h-3.5 w-3.5 mr-1" /> Edit
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-8 px-2 text-xs"
                          onClick={() =>
                            updateMutation.mutate({
                              id: div.id,
                              data: { status: isActive ? "inactive" : "active" },
                            })
                          }
                          title={isActive ? "Hide from dropdowns (preserves data)" : "Activate in dropdowns"}
                        >
                          {isActive ? (
                            <>
                              <EyeOff className="h-3.5 w-3.5 mr-1 text-muted-foreground" /> Hide
                            </>
                          ) : (
                            <>
                              <Eye className="h-3.5 w-3.5 mr-1 text-emerald-600" /> Activate
                            </>
                          )}
                        </Button>
                      </div>
                    </div>
                  );
                })}
                {divisions.data?.length === 0 && (
                  <p className="text-center py-12 text-muted-foreground text-sm">No divisions found</p>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </AppLayout>
  );
}
