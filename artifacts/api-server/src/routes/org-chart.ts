import { Router, type IRouter } from "express";
import { eq, inArray } from "drizzle-orm";
import { db, departmentsTable, positionsTable, employeesTable, agenciesTable } from "@workspace/db";
import { authMiddleware, requireRole, optionalAuth } from "../middlewares/auth";
import { getTenantAgencyId } from "../middlewares/tenant";
import { writeAuditLog } from "../lib/audit";

const router: IRouter = Router();

export const DEFAULT_NISIT_DIVISIONS = [
  {
    name: "Office Of The Director General",
    code: "DIV-ODG",
    description: "Executive Office, Legal, Internal Audit, Compliance & Enforcement",
  },
  {
    name: "Corporate Service Division",
    code: "DIV-CSD",
    description: "Human Resources, Administration, Finance, IT & Business Development",
  },
  {
    name: "Accreditation Division",
    code: "DIV-ACD",
    description: "Laboratory Accreditation, Quality Assurance & Conformity Assessment Bodies",
  },
  {
    name: "Certification Division",
    code: "DIV-CRD",
    description: "Management Systems Certification, Product Certification & Training",
  },
  {
    name: "Standards Development Division",
    code: "DIV-SDD",
    description: "National Standards Formulation & Technical Committees",
  },
  {
    name: "Metrology Division",
    code: "DIV-MD",
    description: "Legal, Scientific & Industrial Metrology and Calibration Laboratories",
  },
] as const;

function sortDivisionsByConfig<T extends { id: number; name: string; code?: string | null }>(
  list: T[],
  divisionOrder?: number[]
): T[] {
  const defaultCodeOrder = DEFAULT_NISIT_DIVISIONS.map((d) => d.code);
  const customOrder = Array.isArray(divisionOrder) && divisionOrder.length > 0 ? divisionOrder : null;

  return [...list].sort((a, b) => {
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
}

// GET /api/org-chart - Generate full organizational hierarchy tree (authenticated staff only)
router.get("/org-chart", authMiddleware, async (req, res): Promise<void> => {
  try {
    const tenantAgencyId = getTenantAgencyId(req);
    const agencies = tenantAgencyId != null
      ? await db.select().from(agenciesTable).where(eq(agenciesTable.id, tenantAgencyId)).limit(1)
      : await db.select().from(agenciesTable).limit(1);
    const agency = agencies[0] || { id: tenantAgencyId ?? 1, name: "National Institute of Standards & Industrial Technology (NISIT)", configuration: null };
    const config = (agency.configuration as Record<string, any> | null) ?? {};
    const divisionOrder: number[] | undefined = Array.isArray(config.divisionOrder) ? config.divisionOrder : undefined;

    const depts = await db.select().from(departmentsTable).where(eq(departmentsTable.agencyId, agency.id)).orderBy(departmentsTable.name);
    const allAgencyDepts = depts.length > 0 ? depts : await db.select().from(departmentsTable).orderBy(departmentsTable.name);
    const sortedAllDepts = sortDivisionsByConfig(allAgencyDepts, divisionOrder);
    // Active divisions shown in the org chart & dropdowns
    const activeDepts = sortedAllDepts.filter((d) => (d.status || "active") === "active" && d.code !== "DIV-ADM");

    const positions = await db.select().from(positionsTable).where(eq(positionsTable.status, "active")).orderBy(positionsTable.title);
    const allActiveEmployees = await db.select().from(employeesTable).where(eq(employeesTable.status, "active")).orderBy(employeesTable.name);
    const employees = tenantAgencyId != null
      ? allActiveEmployees.filter((e) => e.agencyId == null || e.agencyId === tenantAgencyId)
      : allActiveEmployees;

    const mapDivisionRecord = (d: typeof sortedAllDepts[number]) => {
      const deptEmployees = employees.filter((e) => e.departmentId === d.id);
      const deptPositions = positions.filter((p) => p.departmentId === d.id);

      const configuredLead = d.leadEmployeeId ? employees.find((e) => e.id === d.leadEmployeeId) : null;
      const lead = configuredLead || deptEmployees[0] || null;

      const positionsWithIncumbents = deptPositions.map((p) => {
        const assignedEmps = deptEmployees.filter((e) => e.positionId === p.id);
        const filledCount = assignedEmps.length;
        const totalCount = p.totalCount || 1;
        const vacantCount = Math.max(0, totalCount - filledCount);

        const parentPos = positions.find((parent) => parent.id === p.parentPositionId);

        return {
          id: p.id,
          title: p.title,
          code: p.positionCode || `POS-${String(p.id).padStart(3, "0")}`,
          positionCode: p.positionCode || `POS-${String(p.id).padStart(3, "0")}`,
          departmentId: p.departmentId,
          gradeLevel: p.gradeLevel || "Grade 10",
          parentPositionId: p.parentPositionId ?? null,
          parentPositionCode: parentPos?.positionCode ?? null,
          parentPositionTitle: parentPos?.title ?? p.reportsToTitle ?? null,
          reportsToTitle: p.reportsToTitle ?? parentPos?.title ?? null,
          jobDescription: p.jobDescription,
          filledCount,
          totalCount,
          vacantCount,
          isVacant: vacantCount > 0,
          incumbents: assignedEmps.map((e) => ({
            id: e.id,
            employeeNumber: e.employeeNumber || `EMP-${e.id}`,
            name: e.name,
            email: e.email,
            phone: e.phone,
            gradeLevel: e.gradeLevel || "Grade 10",
            status: e.status,
            photoUrl: e.photoUrl,
            startDate: e.startDate,
          })),
        };
      });

      return {
        id: d.id,
        name: d.name,
        code: d.code || `DIV-${d.id}`,
        status: d.status || "active",
        description: d.description || null,
        leadEmployeeId: d.leadEmployeeId ?? null,
        parentDepartmentId: d.parentDepartmentId ?? null,
        headcount: deptEmployees.length,
        positionsCount: deptPositions.length,
        lead: lead ? { id: lead.id, name: lead.name, email: lead.email } : null,
        members: deptEmployees.map((e) => {
          const empPos = positions.find((p) => p.id === e.positionId);
          return {
            id: e.id,
            employeeNumber: e.employeeNumber || `EMP-${e.id}`,
            name: e.name,
            title: empPos?.title || "Officer",
            gradeLevel: e.gradeLevel || "Grade 10",
            email: e.email,
            phone: e.phone,
            startDate: e.startDate,
          };
        }),
        positions: positionsWithIncumbents,
      };
    };

    const deptsWithStaff = activeDepts.map(mapDivisionRecord);
    const allDivisionsSummary = sortedAllDepts
      .filter((d) => d.code !== "DIV-ADM")
      .map((d) => {
        const deptEmployees = employees.filter((e) => e.departmentId === d.id);
        const deptPositions = positions.filter((p) => p.departmentId === d.id);
        const configuredLead = d.leadEmployeeId ? employees.find((e) => e.id === d.leadEmployeeId) : null;
        return {
          id: d.id,
          name: d.name,
          code: d.code || `DIV-${d.id}`,
          status: d.status || "active",
          description: d.description || null,
          leadEmployeeId: d.leadEmployeeId ?? null,
          leadName: configuredLead?.name ?? null,
          parentDepartmentId: d.parentDepartmentId ?? null,
          headcount: deptEmployees.length,
          positionsCount: deptPositions.length,
        };
      });

    const totalHeadcount = employees.length;
    const totalApprovedPositions = deptsWithStaff.reduce(
      (sum, d) => sum + d.positions.reduce((psum, p) => psum + p.totalCount, 0),
      0
    );
    const totalFilledPositions = deptsWithStaff.reduce(
      (sum, d) => sum + d.positions.reduce((psum, p) => psum + p.filledCount, 0),
      0
    );
    const totalVacancies = Math.max(0, totalApprovedPositions - totalFilledPositions);

    // Resolve Director General live from employee register when employeeId is linked
    const savedDg = config.directorGeneral || null;
    const linkedDgEmp = savedDg?.employeeId
      ? employees.find((e) => e.id === Number(savedDg.employeeId)) ?? null
      : null;

    // Fallback: if no saved DG exists, look for the active employee holding the Director General position
    const dgPosition = positions.find(
      (p) => p.positionCode === "NISIT-POS-ODG-001" || p.title.toLowerCase().includes("director general")
    );
    const posDgEmp = !savedDg && dgPosition
      ? employees.find((e) => e.positionId === dgPosition.id) ?? null
      : null;

    const resolvedDgEmp = linkedDgEmp ?? posDgEmp;
    const directorGeneral = savedDg
      ? {
          title: savedDg.title || "Director General, NISIT",
          name: resolvedDgEmp?.name || savedDg.name,
          email: resolvedDgEmp?.email ?? savedDg.email ?? "",
          gradeLevel: resolvedDgEmp?.gradeLevel || savedDg.gradeLevel || "Grade 20",
          employeeId: resolvedDgEmp?.id ?? (savedDg.employeeId ? Number(savedDg.employeeId) : null),
        }
      : {
          title: dgPosition?.title || "Director General, NISIT",
          name: resolvedDgEmp?.name || "Unassigned",
          email: resolvedDgEmp?.email || "",
          gradeLevel: resolvedDgEmp?.gradeLevel || "Grade 20",
          employeeId: resolvedDgEmp?.id ?? null,
        };

    res.json({
      agency: {
        id: agency.id || 1,
        name: agency.name || "National Institute of Standards & Industrial Technology (NISIT)",
        totalHeadcount,
        totalDepartments: activeDepts.length,
        totalDivisions: activeDepts.length,
        totalPositions: totalApprovedPositions,
        totalFilledPositions,
        totalVacancies,
      },
      directorGeneral,
      executiveOffice: {
        title: "Office Of The Director General",
        headcount: deptsWithStaff.find((d) => d.code === "DIV-ODG" || d.name.toLowerCase().includes("director general"))?.headcount || 0,
      },
      departments: deptsWithStaff,
      divisions: deptsWithStaff,
      allDivisions: allDivisionsSummary,
      defaultDivisions: DEFAULT_NISIT_DIVISIONS,
      allActiveStaff: employees.map((e) => ({
        id: e.id,
        name: e.name,
        employeeNumber: e.employeeNumber || `EMP-${e.id}`,
        gradeLevel: e.gradeLevel || "Grade 10",
        email: e.email,
        phone: e.phone,
        departmentId: e.departmentId,
        positionId: e.positionId,
      })),
    });
  } catch (error) {
    res.status(500).json({ error: "Failed to build organizational chart" });
  }
});

// PUT /api/org-chart/executive - Update Director General / CEO details (persisted from employee register)
router.put("/org-chart/executive", authMiddleware, requireRole("admin", "hr_manager", "hr_officer"), async (req, res): Promise<void> => {
  try {
    const { name, title, email, gradeLevel, employeeId } = req.body;
    const parsedEmployeeId = employeeId ? Number(employeeId) : null;

    let linkedEmp = null;
    if (parsedEmployeeId && !Number.isNaN(parsedEmployeeId)) {
      [linkedEmp] = await db
        .select()
        .from(employeesTable)
        .where(eq(employeesTable.id, parsedEmployeeId))
        .limit(1);
    }

    const resolvedName = linkedEmp?.name || (name ? String(name).trim() : "");
    const resolvedTitle = title ? String(title).trim() : "Director General, NISIT";
    if (!resolvedName || !resolvedTitle) {
      res.status(400).json({ error: "Name and title are required for the executive position" });
      return;
    }

    const [agency] = await db.select().from(agenciesTable).limit(1);
    if (!agency) {
      res.status(404).json({ error: "Agency record not found" });
      return;
    }

    const existingConfig = (agency.configuration as Record<string, any> | null) ?? {};
    const updatedDirectorGeneral = {
      name: resolvedName,
      title: resolvedTitle,
      email: linkedEmp?.email ?? (email ? String(email).trim() : ""),
      gradeLevel: linkedEmp?.gradeLevel || (gradeLevel ? String(gradeLevel).trim() : "Grade 20"),
      employeeId: linkedEmp?.id ?? parsedEmployeeId,
    };

    const updatedConfig = {
      ...existingConfig,
      directorGeneral: updatedDirectorGeneral,
    };

    await db.update(agenciesTable)
      .set({ configuration: updatedConfig, updatedAt: new Date() })
      .where(eq(agenciesTable.id, agency.id));

    await writeAuditLog({
      performedById: req.user?.userId ?? null,
      performedByEmail: req.user?.email ?? null,
      targetUserId: employeeId ? Number(employeeId) : null,
      targetEmail: updatedDirectorGeneral.email,
      actionType: "employee_update",
      outcome: "success",
      details: { directorGeneral: updatedDirectorGeneral },
      agencyId: agency.id,
    });

    res.json({ success: true, directorGeneral: updatedDirectorGeneral });
  } catch (error) {
    res.status(500).json({ error: "Failed to update executive position" });
  }
});

// PUT /api/org-chart/structure - Persist drag and drop reassignments and structure updates
router.put("/org-chart/structure", authMiddleware, requireRole("admin", "hr_officer"), async (req, res): Promise<void> => {
  try {
    const { departments } = req.body as {
      departments?: Array<{
        id: number;
        name: string;
        code?: string;
        positions?: Array<{ id: number; title: string; gradeLevel?: string; totalCount?: number }>;
        members?: Array<{ id: number; name: string }>;
      }>;
    };

    if (!Array.isArray(departments)) {
      res.status(400).json({ error: "Invalid structure data: departments array required" });
      return;
    }

    const [agency] = await db.select().from(agenciesTable).limit(1);
    const agencyId = agency?.id || 1;

    for (const dept of departments) {
      let targetDeptId = dept.id;

      // Check if department is newly created (e.g. timestamp ID > 1000000000)
      if (targetDeptId > 1000000000) {
        const [createdDept] = await db.insert(departmentsTable).values({
          name: dept.name,
          code: dept.code || `DIV-${dept.name.slice(0, 3).toUpperCase()}`,
          agencyId,
        }).returning();
        targetDeptId = createdDept.id;
      }

      // Reassign or create positions for this department
      if (Array.isArray(dept.positions)) {
        for (const pos of dept.positions) {
          if (pos.id > 1000000000) {
            // Newly created position
            await db.insert(positionsTable).values({
              title: pos.title,
              departmentId: targetDeptId,
              gradeLevel: pos.gradeLevel || "Grade 10",
              totalCount: pos.totalCount || 1,
            });
          } else {
            // Existing position moved to this department
            await db.update(positionsTable)
              .set({ departmentId: targetDeptId, updatedAt: new Date() })
              .where(eq(positionsTable.id, pos.id));
          }
        }
      }

      // Reassign staff members for this department
      if (Array.isArray(dept.members)) {
        for (const member of dept.members) {
          await db.update(employeesTable)
            .set({ departmentId: targetDeptId, updatedAt: new Date() })
            .where(eq(employeesTable.id, member.id));
        }
      }
    }

    await writeAuditLog({
      performedById: req.user?.userId ?? null,
      performedByEmail: req.user?.email ?? null,
      targetUserId: null,
      targetEmail: null,
      actionType: "employee_position_change",
      outcome: "success",
      details: { departmentCount: departments.length },
      agencyId,
    });

    res.json({ success: true, message: "Hierarchy structure saved successfully" });
  } catch (error) {
    res.status(500).json({ error: "Failed to save organizational structure" });
  }
});

// POST /api/org-chart/positions - Create new establishment position
router.post("/org-chart/positions", authMiddleware, requireRole("admin", "hr_officer"), async (req, res): Promise<void> => {
  try {
    const { title, positionCode, departmentId, gradeLevel, totalCount, reportsToTitle, parentPositionId, jobDescription } = req.body;
    if (!title || !title.trim()) {
      res.status(400).json({ error: "Position title is required" });
      return;
    }

    const deptId = departmentId ? Number(departmentId) : null;
    const count = Math.max(1, Number(totalCount) || 1);
    const code = positionCode?.trim() || `NISIT-POS-${Math.floor(100 + Math.random() * 900)}`;

    let resolvedParentId: number | null = parentPositionId ? Number(parentPositionId) : null;
    let resolvedReportsToTitle: string | null = reportsToTitle?.trim() || null;

    if (resolvedParentId && !resolvedReportsToTitle) {
      const [parent] = await db.select().from(positionsTable).where(eq(positionsTable.id, resolvedParentId));
      if (parent) resolvedReportsToTitle = parent.title;
    } else if (!resolvedParentId && resolvedReportsToTitle && resolvedReportsToTitle.toLowerCase() !== "nisit council") {
      const [parent] = await db.select().from(positionsTable).where(eq(positionsTable.title, resolvedReportsToTitle));
      if (parent) resolvedParentId = parent.id;
    }

    const [created] = await db.insert(positionsTable).values({
      title: title.trim(),
      positionCode: code,
      departmentId: deptId,
      gradeLevel: gradeLevel || "Grade 10",
      parentPositionId: resolvedParentId,
      totalCount: count,
      filledCount: 0,
      reportsToTitle: resolvedReportsToTitle,
      jobDescription: jobDescription?.trim() || null,
      status: "active",
    }).returning();

    await writeAuditLog({
      performedById: req.user?.userId ?? null,
      performedByEmail: req.user?.email ?? null,
      targetUserId: null,
      targetEmail: null,
      actionType: "position_create",
      outcome: "success",
      details: { positionId: created.id, title: created.title, departmentId: created.departmentId, parentPositionId: created.parentPositionId },
      agencyId: req.user?.agencyId || 1,
    });

    res.status(201).json({ success: true, position: created });
  } catch (error) {
    res.status(500).json({ error: "Failed to create position" });
  }
});

// PUT /api/org-chart/positions/:id - Update existing position details & establishment ceiling
router.put("/org-chart/positions/:id", authMiddleware, requireRole("admin", "hr_officer"), async (req, res): Promise<void> => {
  try {
    const posId = Number(req.params.id);
    if (!posId || isNaN(posId)) {
      res.status(400).json({ error: "Invalid position ID" });
      return;
    }

    const { title, positionCode, departmentId, gradeLevel, totalCount, reportsToTitle, parentPositionId, jobDescription } = req.body;
    const [existing] = await db.select().from(positionsTable).where(eq(positionsTable.id, posId));
    if (!existing) {
      res.status(404).json({ error: "Position not found" });
      return;
    }

    const updateFields: Record<string, any> = {
      updatedAt: new Date(),
    };

    if (title && title.trim()) updateFields.title = title.trim();
    if (positionCode !== undefined) updateFields.positionCode = positionCode?.trim() || null;
    if (departmentId !== undefined) updateFields.departmentId = departmentId ? Number(departmentId) : null;
    if (gradeLevel) updateFields.gradeLevel = gradeLevel;
    if (totalCount !== undefined) updateFields.totalCount = Math.max(1, Number(totalCount) || 1);
    if (jobDescription !== undefined) updateFields.jobDescription = jobDescription?.trim() || null;

    if (parentPositionId !== undefined) {
      updateFields.parentPositionId = parentPositionId ? Number(parentPositionId) : null;
      if (updateFields.parentPositionId) {
        const [parent] = await db.select().from(positionsTable).where(eq(positionsTable.id, updateFields.parentPositionId));
        if (parent) updateFields.reportsToTitle = parent.title;
      } else {
        updateFields.reportsToTitle = "NISIT Council";
      }
    } else if (reportsToTitle !== undefined) {
      updateFields.reportsToTitle = reportsToTitle?.trim() || null;
      if (updateFields.reportsToTitle && updateFields.reportsToTitle.toLowerCase() !== "nisit council") {
        const [parent] = await db.select().from(positionsTable).where(eq(positionsTable.title, updateFields.reportsToTitle));
        if (parent) updateFields.parentPositionId = parent.id;
      } else if (updateFields.reportsToTitle?.toLowerCase() === "nisit council") {
        updateFields.parentPositionId = null;
      }
    }

    const [updated] = await db.update(positionsTable)
      .set(updateFields)
      .where(eq(positionsTable.id, posId))
      .returning();

    // Optionally keep assigned employees' grade levels updated
    if (gradeLevel) {
      await db.update(employeesTable)
        .set({ gradeLevel, updatedAt: new Date() })
        .where(eq(employeesTable.positionId, posId));
    }

    await writeAuditLog({
      performedById: req.user?.userId ?? null,
      performedByEmail: req.user?.email ?? null,
      targetUserId: null,
      targetEmail: null,
      actionType: "position_update",
      outcome: "success",
      details: { positionId: posId, changes: updateFields },
      agencyId: req.user?.agencyId || 1,
    });

    res.json({ success: true, position: updated });
  } catch (error) {
    res.status(500).json({ error: "Failed to update position" });
  }
});

// DELETE /api/org-chart/positions/:id - Delete an empty establishment position
router.delete("/org-chart/positions/:id", authMiddleware, requireRole("admin", "hr_officer"), async (req, res): Promise<void> => {
  try {
    const posId = Number(req.params.id);
    if (!posId || isNaN(posId)) {
      res.status(400).json({ error: "Invalid position ID" });
      return;
    }

    const assignedEmployees = await db.select().from(employeesTable).where(eq(employeesTable.positionId, posId));
    if (assignedEmployees.length > 0) {
      res.status(400).json({
        error: `Cannot delete position with ${assignedEmployees.length} active incumbent(s). Please reassign officers before deleting.`,
      });
      return;
    }

    await db
      .update(positionsTable)
      .set({ status: "archived", updatedAt: new Date() })
      .where(eq(positionsTable.id, posId));

    await writeAuditLog({
      performedById: req.user?.userId ?? null,
      performedByEmail: req.user?.email ?? null,
      targetUserId: null,
      targetEmail: null,
      actionType: "position_delete",
      outcome: "success",
      details: { positionId: posId, mode: "soft_archive" },
      agencyId: req.user?.agencyId || 1,
    });

    res.json({ success: true, message: "Position archived successfully" });
  } catch (error) {
    res.status(500).json({ error: "Failed to delete position" });
  }
});

// POST /api/org-chart/departments - Create a new organizational division
router.post("/org-chart/departments", authMiddleware, requireRole("admin", "hr_officer"), async (req, res): Promise<void> => {
  try {
    const { name, code, description, leadEmployeeId, parentDepartmentId, status } = req.body;
    if (!name || !String(name).trim()) {
      res.status(400).json({ error: "Division name is required" });
      return;
    }

    const [agency] = await db.select().from(agenciesTable).limit(1);
    const agencyId = agency?.id || 1;
    const trimmedName = String(name).trim();
    const deptCode = code && String(code).trim()
      ? String(code).trim().toUpperCase()
      : `DIV-${trimmedName.replace(/[^A-Za-z0-9]/g, "").slice(0, 4).toUpperCase()}`;

    const [created] = await db.insert(departmentsTable).values({
      name: trimmedName,
      code: deptCode,
      description: description !== undefined ? (String(description).trim() || null) : null,
      leadEmployeeId: leadEmployeeId ? Number(leadEmployeeId) : null,
      parentDepartmentId: parentDepartmentId ? Number(parentDepartmentId) : null,
      status: status === "inactive" ? "inactive" : "active",
      agencyId,
    }).returning();

    await writeAuditLog({
      performedById: req.user?.userId ?? null,
      performedByEmail: req.user?.email ?? null,
      targetUserId: null,
      targetEmail: null,
      actionType: "department_create",
      outcome: "success",
      details: { divisionId: created.id, name: created.name, code: created.code },
      agencyId,
    });

    res.status(201).json({ success: true, department: created, division: created });
  } catch (error) {
    res.status(500).json({ error: "Failed to create division" });
  }
});

// PUT /api/org-chart/departments/:id - Update an organizational division (name, code, description, lead, status)
router.put("/org-chart/departments/:id", authMiddleware, requireRole("admin", "hr_officer"), async (req, res): Promise<void> => {
  try {
    const deptId = Number(req.params.id);
    if (!deptId || Number.isNaN(deptId)) {
      res.status(400).json({ error: "Invalid division ID" });
      return;
    }

    const [existing] = await db.select().from(departmentsTable).where(eq(departmentsTable.id, deptId));
    if (!existing) {
      res.status(404).json({ error: "Division not found" });
      return;
    }

    const { name, code, description, leadEmployeeId, parentDepartmentId, status } = req.body;
    const updateFields: Record<string, any> = { updatedAt: new Date() };

    if (name !== undefined && String(name).trim()) updateFields.name = String(name).trim();
    if (code !== undefined) updateFields.code = String(code).trim() ? String(code).trim().toUpperCase() : null;
    if (description !== undefined) updateFields.description = String(description).trim() || null;
    if (leadEmployeeId !== undefined) updateFields.leadEmployeeId = leadEmployeeId ? Number(leadEmployeeId) : null;
    if (parentDepartmentId !== undefined) {
      const parentId = parentDepartmentId ? Number(parentDepartmentId) : null;
      if (parentId === deptId) {
        res.status(400).json({ error: "A division cannot be its own parent" });
        return;
      }
      updateFields.parentDepartmentId = parentId;
    }
    if (status === "active" || status === "inactive") {
      updateFields.status = status;
    }

    const [updated] = await db.update(departmentsTable)
      .set(updateFields)
      .where(eq(departmentsTable.id, deptId))
      .returning();

    await writeAuditLog({
      performedById: req.user?.userId ?? null,
      performedByEmail: req.user?.email ?? null,
      targetUserId: null,
      targetEmail: null,
      actionType: "department_update",
      outcome: "success",
      details: { divisionId: deptId, changes: updateFields },
      agencyId: existing.agencyId,
    });

    res.json({ success: true, department: updated, division: updated });
  } catch (error) {
    res.status(500).json({ error: "Failed to update division" });
  }
});

// PUT /api/org-chart/divisions/order - Persist custom display order of divisions
router.put("/org-chart/divisions/order", authMiddleware, requireRole("admin", "hr_officer"), async (req, res): Promise<void> => {
  try {
    const { divisionOrder } = req.body as { divisionOrder?: number[] };
    if (!Array.isArray(divisionOrder) || divisionOrder.some((id) => typeof id !== "number" || Number.isNaN(id))) {
      res.status(400).json({ error: "divisionOrder must be an array of division IDs" });
      return;
    }

    const [agency] = await db.select().from(agenciesTable).limit(1);
    if (!agency) {
      res.status(404).json({ error: "Agency record not found" });
      return;
    }

    const existingConfig = (agency.configuration as Record<string, any> | null) ?? {};
    const updatedConfig = {
      ...existingConfig,
      divisionOrder,
    };

    await db.update(agenciesTable)
      .set({ configuration: updatedConfig, updatedAt: new Date() })
      .where(eq(agenciesTable.id, agency.id));

    await writeAuditLog({
      performedById: req.user?.userId ?? null,
      performedByEmail: req.user?.email ?? null,
      targetUserId: null,
      targetEmail: null,
      actionType: "department_update",
      outcome: "success",
      details: { divisionOrder },
      agencyId: agency.id,
    });

    res.json({ success: true, divisionOrder });
  } catch (error) {
    res.status(500).json({ error: "Failed to save division order" });
  }
});

// POST /api/org-chart/divisions/sync-defaults - Non-destructive upsert of the 6 standard NISIT divisions
router.post("/org-chart/divisions/sync-defaults", authMiddleware, requireRole("admin", "hr_officer"), async (req, res): Promise<void> => {
  try {
    const hideOthers = Boolean(req.body?.hideOthers);
    const [agency] = await db.select().from(agenciesTable).limit(1);
    const agencyId = agency?.id || 1;

    const existingDepts = await db.select().from(departmentsTable).where(eq(departmentsTable.agencyId, agencyId));
    const orderedIds: number[] = [];

    for (const def of DEFAULT_NISIT_DIVISIONS) {
      const match = existingDepts.find(
        (d) =>
          (d.code && d.code.toUpperCase() === def.code.toUpperCase()) ||
          d.name.trim().toLowerCase() === def.name.trim().toLowerCase()
      );
      if (match) {
        const [updated] = await db.update(departmentsTable)
          .set({
            name: def.name,
            code: def.code,
            description: match.description || def.description,
            status: "active",
            updatedAt: new Date(),
          })
          .where(eq(departmentsTable.id, match.id))
          .returning();
        orderedIds.push(updated.id);
      } else {
        const [created] = await db.insert(departmentsTable).values({
          name: def.name,
          code: def.code,
          description: def.description,
          status: "active",
          agencyId,
        }).returning();
        orderedIds.push(created.id);
      }
    }

    if (hideOthers) {
      for (const d of existingDepts) {
        if (!orderedIds.includes(d.id) && d.status !== "inactive") {
          await db.update(departmentsTable)
            .set({ status: "inactive", updatedAt: new Date() })
            .where(eq(departmentsTable.id, d.id));
        }
      }
    }

    if (agency) {
      const existingConfig = (agency.configuration as Record<string, any> | null) ?? {};
      await db.update(agenciesTable)
        .set({
          configuration: { ...existingConfig, divisionOrder: orderedIds },
          updatedAt: new Date(),
        })
        .where(eq(agenciesTable.id, agency.id));
    }

    await writeAuditLog({
      performedById: req.user?.userId ?? null,
      performedByEmail: req.user?.email ?? null,
      targetUserId: null,
      targetEmail: null,
      actionType: "department_update",
      outcome: "success",
      details: { action: "sync_default_divisions", orderedIds, hideOthers },
      agencyId,
    });

    res.json({ success: true, divisionOrder: orderedIds, message: "Standard NISIT divisions synchronized successfully" });
  } catch (error) {
    res.status(500).json({ error: "Failed to synchronize default divisions" });
  }
});

export default router;

