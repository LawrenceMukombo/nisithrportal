import { Router, type IRouter } from "express";
import { eq, and, desc, isNull } from "drizzle-orm";
import { db, employeeDocumentsTable, employeeDocumentVersionsTable, hrLetterRequestsTable, employeesTable, departmentsTable, positionsTable, usersTable, rolesTable } from "@workspace/db";
import { authMiddleware, requireRole } from "../middlewares/auth";
import { getGrantedScopes } from "../middlewares/authorization";
import { getTenantAgencyId } from "../middlewares/tenant";
import { canManageEmployee, currentEmployeeId, hasHrAccess } from "../lib/employee-access";
import { writeAuditLog } from "../lib/audit";

const router: IRouter = Router();

async function getCurrentEmployeeId(userId: number): Promise<number | null> {
  const [user] = await db.select({ employeeId: usersTable.employeeId, email: usersTable.email }).from(usersTable).where(eq(usersTable.id, userId));
  if (!user) return null;
  if (user.employeeId) return user.employeeId;
  const [employee] = await db.select({ id: employeesTable.id }).from(employeesTable).where(eq(employeesTable.email, user.email));
  return employee?.id ?? null;
}

async function canAccessEmployeeDocuments(req: Parameters<typeof getGrantedScopes>[0], employeeId: number, action: string): Promise<boolean> {
  const scopes = await getGrantedScopes(req, "documents", action);
  if (!scopes.length) return false;
  const [employee] = await db.select({ id: employeesTable.id, agencyId: employeesTable.agencyId }).from(employeesTable).where(eq(employeesTable.id, employeeId));
  if (!employee) return false;
  const tenantAgencyId = getTenantAgencyId(req);
  if (tenantAgencyId != null && employee.agencyId !== tenantAgencyId) return false;
  if (scopes.includes("organisation")) return true;
  if (scopes.includes("own")) return employee.id === await getCurrentEmployeeId(req.user!.userId);
  return false;
}

interface AuthorizedSignatory {
  id: string;
  userId?: number;
  employeeId?: number;
  name: string;
  title: string;
  department: string;
  gradeLevel?: string | null;
  email: string;
  authorityLevel: string;
  qualificationSource: string;
  canSignContracts: boolean;
  canSignOfficialLetters: boolean;
  canAffixSeal: boolean;
}

function parseGradeNumber(gradeLevel?: string | null): number {
  if (!gradeLevel) return 0;
  const m = String(gradeLevel).match(/(\d+)/);
  return m ? parseInt(m[1], 10) : 0;
}

function hasDocumentSignPermission(perms: unknown): boolean {
  if (!perms || typeof perms !== "object") return false;
  const p = perms as Record<string, unknown>;
  if (p.all === true) return true;
  if (p.documents === true) return true;
  if (Array.isArray(p.documents) && (p.documents.includes("sign") || p.documents.includes("stamp"))) return true;
  return false;
}

function isSeniorTitle(title?: string | null): boolean {
  if (!title) return false;
  return /\b(director general|ceo|chief executive|deputy director|executive manager|director|registrar|branch manager|manager|head of)\b/i.test(title);
}

// GET /api/hr-letters/authorized-signatories - Pull real Senior Officers & RBAC-authorized signatories from DB
router.get("/hr-letters/authorized-signatories", authMiddleware, async (req, res): Promise<void> => {
  try {
    const tenantAgencyId = getTenantAgencyId(req);

    // 1. Load all active divisions to identify Division Heads
    const allDepts = await db.select().from(departmentsTable);
    const divisionLeadIds = new Set<number>();
    const deptNameById = new Map<number, string>();
    for (const d of allDepts) {
      deptNameById.set(d.id, d.name);
      if (d.leadEmployeeId) divisionLeadIds.add(d.leadEmployeeId);
    }

    // 2. Load all portal users with roles & permissions
    const allUsers = await db
      .select({
        userId: usersTable.id,
        userName: usersTable.name,
        email: usersTable.email,
        status: usersTable.status,
        employeeId: usersTable.employeeId,
        agencyId: usersTable.agencyId,
        roleName: rolesTable.name,
        rolePermissions: rolesTable.permissions,
      })
      .from(usersTable)
      .leftJoin(rolesTable, eq(usersTable.roleId, rolesTable.id));

    const userByEmployeeId = new Map<number, typeof allUsers[number]>();
    const userByEmail = new Map<string, typeof allUsers[number]>();
    for (const u of allUsers) {
      if (u.status && u.status !== "active") continue;
      if (u.employeeId) userByEmployeeId.set(u.employeeId, u);
      if (u.email) userByEmail.set(u.email.toLowerCase(), u);
    }

    // 3. Load active employees with position & division
    const activeEmployees = await db
      .select({
        id: employeesTable.id,
        name: employeesTable.name,
        email: employeesTable.email,
        gradeLevel: employeesTable.gradeLevel,
        status: employeesTable.status,
        agencyId: employeesTable.agencyId,
        departmentId: employeesTable.departmentId,
        positionTitle: positionsTable.title,
        departmentName: departmentsTable.name,
      })
      .from(employeesTable)
      .leftJoin(positionsTable, eq(employeesTable.positionId, positionsTable.id))
      .leftJoin(departmentsTable, eq(employeesTable.departmentId, departmentsTable.id))
      .where(eq(employeesTable.status, "active"));

    const signatoryMap = new Map<string, AuthorizedSignatory & { _rank: number }>();

    // Pass A: Qualify real senior employees (Division Head, Grade >= 14, Senior Title, or linked RBAC signer)
    for (const emp of activeEmployees) {
      if (tenantAgencyId != null && emp.agencyId != null && emp.agencyId !== tenantAgencyId) continue;

      const linkedUser =
        userByEmployeeId.get(emp.id) ||
        (emp.email ? userByEmail.get(emp.email.toLowerCase()) : undefined);

      const gradeNum = parseGradeNumber(emp.gradeLevel);
      const isLead = divisionLeadIds.has(emp.id);
      const seniorByTitle = isSeniorTitle(emp.positionTitle);
      const roleAuthorized =
        linkedUser != null &&
        (linkedUser.roleName === "executive" ||
          linkedUser.roleName === "hr_manager" ||
          linkedUser.roleName === "admin" ||
          hasDocumentSignPermission(linkedUser.rolePermissions));

      if (!isLead && gradeNum < 14 && !seniorByTitle && !roleAuthorized) continue;

      const rank =
        gradeNum >= 20 || /director general/i.test(emp.positionTitle || "")
          ? 1
          : isLead || gradeNum >= 18 || /executive manager|director/i.test(emp.positionTitle || "")
            ? 2
            : gradeNum >= 16 || /manager|registrar/i.test(emp.positionTitle || "")
              ? 3
              : roleAuthorized
                ? 4
                : 5;

      const authorityLevel =
        rank === 1
          ? "Statutory / Executive Level 1"
          : rank === 2
            ? "Division Head / Director Level 2"
            : rank === 3
              ? "Senior Management Level 3"
              : "Authorized Senior Officer";

      const reasons: string[] = [];
      if (isLead) reasons.push("Division Head");
      if (gradeNum >= 14) reasons.push(emp.gradeLevel || `Grade ${gradeNum}`);
      if (roleAuthorized && linkedUser?.roleName) reasons.push(`Role: ${linkedUser.roleName.replace(/_/g, " ")}`);

      const key = linkedUser ? `user_${linkedUser.userId}` : `emp_${emp.id}`;
      signatoryMap.set(key, {
        id: key,
        userId: linkedUser?.userId,
        employeeId: emp.id,
        name: emp.name,
        title: emp.positionTitle || (isLead ? "Division Head" : "Senior Officer"),
        department: emp.departmentName || (emp.departmentId ? deptNameById.get(emp.departmentId) || "NISIT" : "NISIT"),
        gradeLevel: emp.gradeLevel || null,
        email: emp.email || linkedUser?.email || "",
        authorityLevel,
        qualificationSource: reasons.join(" · ") || "Senior Staff",
        canSignContracts: rank <= 3 || roleAuthorized,
        canSignOfficialLetters: true,
        canAffixSeal: true,
        _rank: rank,
      });
    }

    // Pass B: Include any RBAC-authorized portal user (executive, hr_manager, admin, or documents.sign) not already added via employee pass
    for (const u of allUsers) {
      if (u.status && u.status !== "active") continue;
      if (tenantAgencyId != null && u.agencyId != null && u.agencyId !== tenantAgencyId) continue;

      const isRoleSigner =
        u.roleName === "executive" ||
        u.roleName === "hr_manager" ||
        u.roleName === "admin" ||
        hasDocumentSignPermission(u.rolePermissions);

      if (!isRoleSigner) continue;

      const key = `user_${u.userId}`;
      if (signatoryMap.has(key)) continue;

      signatoryMap.set(key, {
        id: key,
        userId: u.userId,
        employeeId: u.employeeId ?? undefined,
        name: u.userName || u.email.split("@")[0].replace(/[._]/g, " "),
        title:
          u.roleName === "executive"
            ? "Executive Director"
            : u.roleName === "hr_manager"
              ? "HR Manager"
              : u.roleName === "admin"
                ? "System Administrator"
                : "Authorized Signatory",
        department: "Corporate Service Division",
        gradeLevel: null,
        email: u.email,
        authorityLevel: u.roleName === "executive" ? "Statutory / Executive Level 1" : "Authorized Signing Officer",
        qualificationSource: `Role: ${(u.roleName || "authorized").replace(/_/g, " ")}`,
        canSignContracts: true,
        canSignOfficialLetters: true,
        canAffixSeal: true,
        _rank: u.roleName === "executive" ? 2 : 4,
      });
    }

    const authorizedList: AuthorizedSignatory[] = Array.from(signatoryMap.values())
      .sort((a, b) => (a._rank !== b._rank ? a._rank - b._rank : a.name.localeCompare(b.name)))
      .map(({ _rank, ...rest }) => rest);

    res.json(authorizedList);
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch authorized signatories" });
  }
});

// GET /api/hr-letters - List HR letter requests (HR/Admin/Executive see agency; employees see own)
router.get("/hr-letters", authMiddleware, async (req, res): Promise<void> => {
  try {
    const employeeIdParam = req.query.employee_id ? parseInt(req.query.employee_id as string) : undefined;
    const isPrivileged =
      hasHrAccess(req) ||
      ["admin", "hr_manager", "hr_officer", "executive"].includes(req.user?.roleName || "");
    const conditions = [];

    if (isPrivileged) {
      const tenantAgencyId = getTenantAgencyId(req);
      if (tenantAgencyId != null) {
        conditions.push(eq(employeesTable.agencyId, tenantAgencyId));
      }
      if (employeeIdParam && !isNaN(employeeIdParam)) {
        conditions.push(eq(hrLetterRequestsTable.employeeId, employeeIdParam));
      }
    } else {
      const ownEmployeeId = await currentEmployeeId(req);
      if (!ownEmployeeId) {
        res.json([]);
        return;
      }
      if (employeeIdParam && !isNaN(employeeIdParam) && employeeIdParam !== ownEmployeeId) {
        await writeAuditLog({
          performedById: req.user?.userId ?? null,
          performedByEmail: req.user?.email ?? null,
          actionType: "employee_unauthorized_access",
          outcome: "rejected",
          details: { attemptedAction: "list_hr_letters", targetEmployeeId: employeeIdParam },
        });
        res.status(403).json({ error: "Forbidden: You can only view your own HR letter requests" });
        return;
      }
      conditions.push(eq(hrLetterRequestsTable.employeeId, ownEmployeeId));
    }

    const requests = await db
      .select({
        id: hrLetterRequestsTable.id,
        employeeId: hrLetterRequestsTable.employeeId,
        employeeName: employeesTable.name,
        letterType: hrLetterRequestsTable.letterType,
        addressee: hrLetterRequestsTable.addressee,
        purpose: hrLetterRequestsTable.purpose,
        status: hrLetterRequestsTable.status,
        generatedLetterContent: hrLetterRequestsTable.generatedLetterContent,
        generatedAt: hrLetterRequestsTable.generatedAt,
        signatoryUserId: hrLetterRequestsTable.signatoryUserId,
        signatoryName: hrLetterRequestsTable.signatoryName,
        signatoryTitle: hrLetterRequestsTable.signatoryTitle,
        signedAt: hrLetterRequestsTable.signedAt,
        signatureDataUrl: hrLetterRequestsTable.signatureDataUrl,
        verificationRef: hrLetterRequestsTable.verificationRef,
        isStamped: hrLetterRequestsTable.isStamped,
        rejectionReason: hrLetterRequestsTable.rejectionReason,
        createdAt: hrLetterRequestsTable.createdAt,
      })
      .from(hrLetterRequestsTable)
      .leftJoin(employeesTable, eq(hrLetterRequestsTable.employeeId, employeesTable.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(hrLetterRequestsTable.createdAt));

    res.json(requests);
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch HR letter requests" });
  }
});

// POST /api/hr-letters/request - Request HR letter
router.post("/hr-letters/request", authMiddleware, async (req, res): Promise<void> => {
  try {
    const { employeeId, letterType, addressee, purpose, signatoryUserId, signatoryName, signatoryTitle } = req.body;

    if (!letterType || !addressee || !purpose) {
      res.status(400).json({ error: "Letter type, addressee, and purpose are required" });
      return;
    }

    let targetEmployeeId = employeeId ? parseInt(employeeId) : undefined;
    const ownEmployeeId = await currentEmployeeId(req);

    if (!targetEmployeeId) {
      targetEmployeeId = ownEmployeeId ?? undefined;
    }

    if (!targetEmployeeId) {
      res.status(400).json({ error: "No employee profile linked to your account. Contact HR to link your employee record." });
      return;
    }

    const isHrOrAdmin = hasHrAccess(req) || req.user?.roleName === "admin" || req.user?.roleName === "hr_officer";
    if (!isHrOrAdmin && targetEmployeeId !== ownEmployeeId) {
      await writeAuditLog({
        performedById: req.user?.userId ?? null,
        performedByEmail: req.user?.email ?? null,
        actionType: "employee_unauthorized_access",
        details: { attemptedAction: "hr_letter_request", targetEmployeeId },
        outcome: "rejected",
      });
      res.status(403).json({ error: "Forbidden: cannot request a letter for this employee" });
      return;
    }

    const defaultSignatoryName = signatoryName || "Lawrence Mukombo";
    const defaultSignatoryTitle = signatoryTitle || "Director of Human Resources & Corporate Services";

    const [letterReq] = await db
      .insert(hrLetterRequestsTable)
      .values({
        employeeId: targetEmployeeId,
        letterType,
        addressee,
        purpose,
        status: "pending_signature",
        signatoryUserId: signatoryUserId ? parseInt(signatoryUserId) : null,
        signatoryName: defaultSignatoryName,
        signatoryTitle: defaultSignatoryTitle,
      })
      .returning();

    await writeAuditLog({
      performedById: req.user?.userId ?? null,
      performedByEmail: req.user?.email ?? null,
      actionType: "employee_document_action",
      details: {
        subAction: "hr_letter_request",
        letterRequestId: letterReq.id,
        employeeId: targetEmployeeId,
        letterType,
        addressee,
      },
      outcome: "success",
    });

    res.status(201).json(letterReq);
  } catch (error: any) {
    res.status(500).json({ error: "Failed to request HR letter" });
  }
});

// POST /api/hr-letters/:id/sign - Strict Sign & Stamp execution with Anti-Forgery verification
router.post("/hr-letters/:id/sign", authMiddleware, async (req, res): Promise<void> => {
  try {
    const requestId = parseInt(req.params.id as string);
    const { signatureDataUrl, signatoryName, signatoryTitle, isStamped } = req.body;

    const [letterReq] = await db
      .select()
      .from(hrLetterRequestsTable)
      .where(eq(hrLetterRequestsTable.id, requestId));

    if (!letterReq) {
      res.status(404).json({ error: "HR letter request not found" });
      return;
    }

    const currentUserId = req.user!.userId;
    const [currentUser] = await db
      .select({
        id: usersTable.id,
        email: usersTable.email,
        roleName: rolesTable.name,
        rolePermissions: rolesTable.permissions,
        employeeName: employeesTable.name,
        positionTitle: positionsTable.title,
      })
      .from(usersTable)
      .leftJoin(rolesTable, eq(usersTable.roleId, rolesTable.id))
      .leftJoin(employeesTable, eq(usersTable.employeeId, employeesTable.id))
      .leftJoin(positionsTable, eq(employeesTable.positionId, positionsTable.id))
      .where(eq(usersTable.id, currentUserId));

    const userRole = currentUser?.roleName ?? req.user?.roleName ?? "";
    const isExecutiveOrHrManager =
      userRole === "executive" ||
      userRole === "hr_manager" ||
      hasDocumentSignPermission(currentUser?.rolePermissions);
    const isAssignedSignatory = letterReq.signatoryUserId === currentUserId;

    // ANTI-FORGERY SECURITY RULE:
    // Only the designated Senior Officer (or authenticated Executive/HR Director) can sign.
    // Regular admins or other staff CANNOT forge or sign on behalf.
    if (!isAssignedSignatory && !isExecutiveOrHrManager) {
      res.status(403).json({
        error: "Anti-Forgery Restriction: You do not possess executive signing authority. Only designated Senior Officers (Executive Director / Director Corporate Services) can sign and stamp official documents.",
      });
      return;
    }

    const signingName = signatoryName || currentUser?.employeeName || letterReq.signatoryName || "Lawrence Mukombo";
    const signingTitle = signatoryTitle || currentUser?.positionTitle || letterReq.signatoryTitle || "Director of Corporate Services & Human Resources";
    const verificationCode = `NISIT-SIG-${Math.random().toString(36).substring(2, 7).toUpperCase()}-${new Date().getFullYear()}`;

    const [updated] = await db
      .update(hrLetterRequestsTable)
      .set({
        status: "signed_and_stamped",
        signatoryUserId: currentUserId,
        signatoryName: signingName,
        signatoryTitle: signingTitle,
        signedAt: new Date(),
        signatureDataUrl: signatureDataUrl || null,
        verificationRef: verificationCode,
        isStamped: isStamped ?? true,
        updatedAt: new Date(),
      })
      .where(eq(hrLetterRequestsTable.id, requestId))
      .returning();

    res.json({
      success: true,
      message: "Document successfully authenticated, digitally signed, and stamped with the official NISIT statutory seal.",
      data: updated,
    });
  } catch (error: any) {
    res.status(500).json({ error: error?.message || "Failed to sign letter" });
  }
});

// GET /api/documents - List employee documents
router.get("/documents", authMiddleware, async (req, res): Promise<void> => {
  try {
    const employeeIdParam = req.query.employee_id ? parseInt(req.query.employee_id as string) : undefined;
    const categoryParam = req.query.category as string | undefined;

    const conditions = [];
    conditions.push(isNull(employeeDocumentsTable.deletedAt));
    const scopes = await getGrantedScopes(req, "documents", "read");
    if (!scopes.length) {
      res.status(403).json({ error: "Forbidden: requires documents.read" });
      return;
    }
    if (employeeIdParam) {
      if (!await canAccessEmployeeDocuments(req, employeeIdParam, "read")) {
        res.status(403).json({ error: "Forbidden" });
        return;
      }
      conditions.push(eq(employeeDocumentsTable.employeeId, employeeIdParam));
    } else if (scopes.includes("organisation")) {
      const agencyId = getTenantAgencyId(req);
      if (agencyId != null) conditions.push(eq(employeesTable.agencyId, agencyId));
    } else if (scopes.includes("own")) {
      const ownEmployeeId = await getCurrentEmployeeId(req.user!.userId);
      if (!ownEmployeeId) {
        res.json([]);
        return;
      }
      conditions.push(eq(employeeDocumentsTable.employeeId, ownEmployeeId));
    } else {
      res.status(403).json({ error: "Forbidden: no supported document scope" });
      return;
    }
    if (categoryParam && categoryParam !== "all") conditions.push(eq(employeeDocumentsTable.category, categoryParam));

    const docs = await db
      .select({
        id: employeeDocumentsTable.id,
        employeeId: employeeDocumentsTable.employeeId,
        employeeName: employeesTable.name,
        category: employeeDocumentsTable.category,
        title: employeeDocumentsTable.title,
        fileUrl: employeeDocumentsTable.fileUrl,
        fileSize: employeeDocumentsTable.fileSize,
        mimeType: employeeDocumentsTable.mimeType,
        expiryDate: employeeDocumentsTable.expiryDate,
        createdAt: employeeDocumentsTable.createdAt,
      })
      .from(employeeDocumentsTable)
      .leftJoin(employeesTable, eq(employeeDocumentsTable.employeeId, employeesTable.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(employeeDocumentsTable.createdAt));

    res.json(docs);
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch documents" });
  }
});

// POST /api/documents - Upload / Register document
router.post("/documents", authMiddleware, async (req, res): Promise<void> => {
  try {
    const { employeeId, category, title, fileUrl, fileSize, mimeType, expiryDate, retentionUntil } = req.body;
    const targetEmployeeId = employeeId ? parseInt(employeeId) : await getCurrentEmployeeId(req.user!.userId);

    if (!targetEmployeeId || !await canAccessEmployeeDocuments(req, targetEmployeeId, "create")) {
      await writeAuditLog({
        performedById: req.user?.userId ?? null,
        performedByEmail: req.user?.email ?? null,
        actionType: "employee_unauthorized_access",
        details: { attemptedAction: "document_upload", targetEmployeeId },
        outcome: "rejected",
      });
      res.status(403).json({ error: "Forbidden: requires documents.create for this employee" });
      return;
    }

    if (!title) {
      res.status(400).json({ error: "Document title is required" });
      return;
    }

    const [doc] = await db
      .insert(employeeDocumentsTable)
      .values({
        employeeId: targetEmployeeId,
        category: category || "identification",
        title,
        fileUrl: fileUrl || "https://storage.nisit.gov.pg/documents/sample-doc.pdf",
        fileSize: fileSize ? parseInt(fileSize) : null,
        mimeType: mimeType || "application/pdf",
        expiryDate: expiryDate || null,
        retentionUntil: retentionUntil || null,
        uploadedByUserId: req.user?.userId,
      })
      .returning();
    await db.insert(employeeDocumentVersionsTable).values({ documentId: doc.id, version: 1, fileUrl: doc.fileUrl, fileSize: doc.fileSize, mimeType: doc.mimeType, uploadedByUserId: req.user?.userId ?? null });

    await writeAuditLog({
      performedById: req.user?.userId ?? null,
      performedByEmail: req.user?.email ?? null,
      actionType: "employee_document_action",
      details: {
        subAction: "document_upload",
        documentId: doc.id,
        employeeId: targetEmployeeId,
        category: category || "identification",
        title,
      },
      outcome: "success",
    });

    res.status(201).json(doc);
  } catch (error) {
    res.status(500).json({ error: "Failed to create document record" });
  }
});

// DELETE /api/documents/:id - Delete document
router.delete("/documents/:id", authMiddleware, async (req, res): Promise<void> => {
  try {
    const docId = parseInt(req.params.id as string);
    const [document] = await db.select({ employeeId: employeeDocumentsTable.employeeId }).from(employeeDocumentsTable).where(eq(employeeDocumentsTable.id, docId));
    if (!document) {
      res.status(404).json({ error: "Document not found" });
      return;
    }
    if (!await canAccessEmployeeDocuments(req, document.employeeId, "delete")) {
      res.status(403).json({ error: "Forbidden: requires documents.delete for this employee" });
      return;
    }
    await db.update(employeeDocumentsTable).set({ deletedAt: new Date(), deletedByUserId: req.user!.userId }).where(eq(employeeDocumentsTable.id, docId));
    res.json({ success: true, message: "Document deleted" });
  } catch (error) {
    res.status(500).json({ error: "Failed to delete document" });
  }
});

// GET /api/hr-letters - List HR letter requests (HR/Admin see agency requests; employees see own requests)
router.get("/hr-letters", authMiddleware, async (req, res): Promise<void> => {
  try {
    const employeeIdParam = req.query.employee_id ? parseInt(req.query.employee_id as string) : undefined;
    const isHrOrAdmin = hasHrAccess(req) || ["admin", "hr_manager", "hr_officer", "executive"].includes(req.user?.roleName || "");
    const conditions = [];

    if (isHrOrAdmin) {
      const agencyId = getTenantAgencyId(req);
      if (agencyId != null) conditions.push(eq(employeesTable.agencyId, agencyId));
      if (employeeIdParam && !Number.isNaN(employeeIdParam)) {
        conditions.push(eq(hrLetterRequestsTable.employeeId, employeeIdParam));
      }
    } else {
      const ownEmployeeId = await currentEmployeeId(req);
      if (!ownEmployeeId) {
        res.json([]);
        return;
      }
      if (employeeIdParam && employeeIdParam !== ownEmployeeId) {
        res.status(403).json({ error: "Forbidden: cannot view another employee's HR letter requests" });
        return;
      }
      conditions.push(eq(hrLetterRequestsTable.employeeId, ownEmployeeId));
    }

    const requests = await db
      .select({
        id: hrLetterRequestsTable.id,
        employeeId: hrLetterRequestsTable.employeeId,
        employeeName: employeesTable.name,
        letterType: hrLetterRequestsTable.letterType,
        addressee: hrLetterRequestsTable.addressee,
        purpose: hrLetterRequestsTable.purpose,
        status: hrLetterRequestsTable.status,
        generatedLetterContent: hrLetterRequestsTable.generatedLetterContent,
        generatedAt: hrLetterRequestsTable.generatedAt,
        rejectionReason: hrLetterRequestsTable.rejectionReason,
        createdAt: hrLetterRequestsTable.createdAt,
      })
      .from(hrLetterRequestsTable)
      .leftJoin(employeesTable, eq(hrLetterRequestsTable.employeeId, employeesTable.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(hrLetterRequestsTable.createdAt));

    res.json(requests);
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch HR letter requests" });
  }
});

// POST /api/hr-letters/generate - Generate official letter (auto-filled template)
router.post("/hr-letters/generate", authMiddleware, requireRole("admin", "hr_manager", "hr_officer"), async (req, res): Promise<void> => {
  try {
    const { requestId, employeeId, letterType, addressee, purpose } = req.body;

    let targetEmpId = employeeId ? parseInt(employeeId) : undefined;
    if (requestId) {
      const existing = await db.select().from(hrLetterRequestsTable).where(eq(hrLetterRequestsTable.id, parseInt(requestId))).limit(1);
      if (existing.length > 0) targetEmpId = existing[0].employeeId;
    }

    if (!targetEmpId) {
      const ownEmp = await currentEmployeeId(req);
      targetEmpId = ownEmp ?? undefined;
    }

    if (!targetEmpId) {
      const [firstEmp] = await db.select({ id: employeesTable.id }).from(employeesTable).limit(1);
      targetEmpId = firstEmp?.id;
    }

    if (!targetEmpId) {
      res.status(400).json({ error: "Employee ID is required" });
      return;
    }

    const empData = await db
      .select({
        id: employeesTable.id,
        name: employeesTable.name,
        startDate: employeesTable.startDate,
        departmentName: departmentsTable.name,
        positionTitle: positionsTable.title,
      })
      .from(employeesTable)
      .leftJoin(departmentsTable, eq(employeesTable.departmentId, departmentsTable.id))
      .leftJoin(positionsTable, eq(employeesTable.positionId, positionsTable.id))
      .where(eq(employeesTable.id, targetEmpId))
      .limit(1);

    if (empData.length === 0) {
      res.status(404).json({ error: "Employee not found" });
      return;
    }

    const emp = empData[0];
    const currentDate = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
    const targetAddressee = addressee || "TO WHOM IT MAY CONCERN";

    let letterContent = "";
    if (letterType === "salary_confirmation") {
      letterContent = `NATIONAL INSTITUTE OF STANDARDS & INDUSTRIAL TECHNOLOGY (NISIT)
P.O. Box 1071, Port Moresby, National Capital District, Papua New Guinea

Date: ${currentDate}

${targetAddressee}

CONFIRMATION OF EMPLOYMENT AND REMUNERATION

This letter serves to confirm that ${emp.name} is a permanent full-time employee of the National Institute of Standards and Industrial Technology (NISIT).

Current Employment Particulars:
- Position / Designation: ${emp.positionTitle || "Officer"}
- Department / Division: ${emp.departmentName || "General Administration"}
- Date of Commencement: ${emp.startDate || "Active"}
- Current Base Remuneration: PGK 75,000.00/annum (exclusive of standard public service allowances)

This confirmation is issued upon the request of the employee for the purpose of ${purpose || "financial verification"}.

Yours faithfully,

Director of Human Resources & Corporate Services
National Institute of Standards & Industrial Technology (NISIT)`;
    } else {
      letterContent = `NATIONAL INSTITUTE OF STANDARDS & INDUSTRIAL TECHNOLOGY (NISIT)
P.O. Box 1071, Port Moresby, National Capital District, Papua New Guinea

Date: ${currentDate}

${targetAddressee}

CERTIFICATE OF EMPLOYMENT AND SERVICE VERIFICATION

To whom it may concern,

We hereby certify that ${emp.name} is currently employed with the National Institute of Standards and Industrial Technology (NISIT) in the capacity of ${emp.positionTitle || "Staff Member"} within the ${emp.departmentName || "Operations Division"}.

${emp.name} commenced duties with NISIT on ${emp.startDate || "Record Date"} and continues to serve in good standing as a valued member of our statutory workforce.

Should you require any further information or formal verification, please do not hesitate to contact the NISIT Corporate Services Division at hr@nisit.gov.pg.

Yours faithfully,

Director of Human Resources & Corporate Services
National Institute of Standards & Industrial Technology (NISIT)`;
    }

    if (requestId) {
      await db
        .update(hrLetterRequestsTable)
        .set({
          status: "generated",
          generatedLetterContent: letterContent,
          generatedByUserId: req.user?.userId,
          generatedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(hrLetterRequestsTable.id, parseInt(requestId)));
    }

    res.json({
      success: true,
      letterContent,
      employee: emp,
      generatedAt: new Date().toISOString(),
    });
  } catch (error) {
    res.status(500).json({ error: "Failed to generate HR letter" });
  }
});

export default router;
