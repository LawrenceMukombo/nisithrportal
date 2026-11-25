import { Router, type IRouter } from "express";
import { eq, and } from "drizzle-orm";
import { db, departmentsTable, agenciesTable } from "@workspace/db";
import {
  CreateDepartmentBody,
  GetDepartmentParams,
  UpdateDepartmentParams,
  UpdateDepartmentBody,
  GetDepartmentsQueryParams,
} from "@workspace/api-zod";
import { authMiddleware, optionalAuth, requireRole, parseIntParam } from "../middlewares/auth";
import { getTenantAgencyId, assertTenantAccess } from "../middlewares/tenant";
import { DEFAULT_NISIT_DIVISIONS } from "./org-chart";

const router: IRouter = Router();

router.get("/departments", optionalAuth, async (req, res): Promise<void> => {
  const query = GetDepartmentsQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: "Invalid query parameters", details: query.error.issues });
    return;
  }
  const includeInactive = req.query.include_inactive === "true";
  const conditions = [];

  const agencyId = getTenantAgencyId(req);
  if (agencyId != null) {
    conditions.push(eq(departmentsTable.agencyId, agencyId));
  } else if (query.data.agency_id != null) {
    conditions.push(eq(departmentsTable.agencyId, query.data.agency_id));
  }

  const rawResults = conditions.length > 0
    ? await db.select().from(departmentsTable).where(and(...conditions)).orderBy(departmentsTable.name)
    : await db.select().from(departmentsTable).orderBy(departmentsTable.name);

  const filtered = includeInactive
    ? rawResults.filter((d) => d.code !== "DIV-ADM")
    : rawResults.filter((d) => (d.status || "active") === "active" && d.code !== "DIV-ADM");

  // Sort by configured divisionOrder on agency, falling back to official 6-division order then name
  const [agency] = await db.select().from(agenciesTable).limit(1);
  const config = (agency?.configuration as Record<string, any> | null) ?? {};
  const customOrder: number[] | null = Array.isArray(config.divisionOrder) && config.divisionOrder.length > 0 ? config.divisionOrder : null;
  const defaultCodeOrder = DEFAULT_NISIT_DIVISIONS.map((d) => d.code);

  const sorted = [...filtered].sort((a, b) => {
    if (customOrder) {
      const idxA = customOrder.indexOf(a.id);
      const idxB = customOrder.indexOf(b.id);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
    }
    const defA = a.code ? defaultCodeOrder.indexOf(a.code as any) : -1;
    const defB = b.code ? defaultCodeOrder.indexOf(b.code as any) : -1;
    if (defA !== -1 && defB !== -1) return defA - defB;
    if (defA !== -1) return -1;
    if (defB !== -1) return 1;
    return a.name.localeCompare(b.name);
  });

  res.json(sorted);
});

router.post("/departments", authMiddleware, requireRole("admin", "hr_officer"), async (req, res): Promise<void> => {
  const parsed = CreateDepartmentBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const agencyId = getTenantAgencyId(req) ?? parsed.data.agencyId ?? null;
  if (agencyId == null) {
    res.status(403).json({ error: "Forbidden: no agency context — cannot create division" });
    return;
  }
  const rawCode = typeof req.body.code === "string" && req.body.code.trim() ? req.body.code.trim().toUpperCase() : `DIV-${parsed.data.name.trim().slice(0, 3).toUpperCase()}`;
  const rawDesc = typeof req.body.description === "string" ? req.body.description.trim() || null : null;
  const rawStatus = req.body.status === "inactive" ? "inactive" : "active";
  const [dept] = await db.insert(departmentsTable).values({
    name: parsed.data.name.trim(),
    code: rawCode,
    description: rawDesc,
    status: rawStatus,
    agencyId,
  }).returning();
  res.status(201).json(dept);
});

router.get("/departments/:id", authMiddleware, async (req, res): Promise<void> => {
  const params = GetDepartmentParams.safeParse({ id: parseIntParam(req.params.id) });
  if (!params.success) {
    res.status(400).json({ error: "Invalid department id" });
    return;
  }
  const [dept] = await db.select().from(departmentsTable).where(eq(departmentsTable.id, params.data.id));
  if (!dept) {
    res.status(404).json({ error: "Department not found" });
    return;
  }
  if (!assertTenantAccess(res, dept.agencyId, getTenantAgencyId(req))) return;
  res.json(dept);
});

router.put("/departments/:id", authMiddleware, requireRole("admin", "hr_officer"), async (req, res): Promise<void> => {
  const params = UpdateDepartmentParams.safeParse({ id: parseIntParam(req.params.id) });
  if (!params.success) {
    res.status(400).json({ error: "Invalid department id" });
    return;
  }
  const [existing] = await db.select().from(departmentsTable).where(eq(departmentsTable.id, params.data.id));
  if (!existing) {
    res.status(404).json({ error: "Department not found" });
    return;
  }
  if (!assertTenantAccess(res, existing.agencyId, getTenantAgencyId(req))) return;
  const body = UpdateDepartmentBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  const updateFields: Record<string, any> = { name: body.data.name.trim(), updatedAt: new Date() };
  if (typeof req.body.code === "string") updateFields.code = req.body.code.trim() ? req.body.code.trim().toUpperCase() : null;
  if (typeof req.body.description === "string") updateFields.description = req.body.description.trim() || null;
  if (req.body.status === "active" || req.body.status === "inactive") updateFields.status = req.body.status;
  if (req.body.leadEmployeeId !== undefined) updateFields.leadEmployeeId = req.body.leadEmployeeId ? Number(req.body.leadEmployeeId) : null;

  const [dept] = await db.update(departmentsTable)
    .set(updateFields)
    .where(eq(departmentsTable.id, params.data.id))
    .returning();
  res.json(dept);
});

router.delete("/departments/:id", authMiddleware, requireRole("admin", "hr_officer"), async (req, res): Promise<void> => {
  const id = parseIntParam(req.params.id);
  if (Number.isNaN(id) || id <= 0) {
    res.status(400).json({ error: "Invalid department id" });
    return;
  }
  const [existing] = await db.select().from(departmentsTable).where(eq(departmentsTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Department not found" });
    return;
  }
  if (!assertTenantAccess(res, existing.agencyId, getTenantAgencyId(req))) return;
  // Non-destructive soft-deactivation preserves historical positions, staff & audit references
  await db
    .update(departmentsTable)
    .set({ status: "inactive", updatedAt: new Date() })
    .where(eq(departmentsTable.id, id));
  res.sendStatus(204);
});

export default router;
