import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { db, usersTable, rolesTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { logger } from "../lib/logger";

const JWT_SECRET = process.env.JWT_SECRET ?? process.env.SESSION_SECRET;

if (!JWT_SECRET) {
  logger.error("Neither JWT_SECRET nor SESSION_SECRET environment variable is set — cannot start the server");
  process.exit(1);
}

if (!process.env.JWT_SECRET && process.env.SESSION_SECRET) {
  logger.warn("JWT_SECRET not set — falling back to SESSION_SECRET. Set JWT_SECRET for production.");
}

const effectiveSecret: string = JWT_SECRET;

export interface JwtPayload {
  userId: number;
  email: string;
  roleId: number | null;
  agencyId: number | null;
  roleName: string | null;
  rolePermissions?: Record<string, boolean | string[]> | null;
  tokenVersion: number;
}

declare global {
  namespace Express {
    interface Request {
      user?: JwtPayload;
    }
  }
}

export function optionalAuth(req: Request, _res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith("Bearer ")) {
    try {
      const token = authHeader.slice(7);
      const payload = jwt.verify(token, effectiveSecret) as JwtPayload;
      req.user = payload;
    } catch {
      // Token invalid — proceed unauthenticated
    }
  }
  next();
}

export async function authMiddleware(req: Request, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;
  let token: string | null = null;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    token = authHeader.slice(7);
  } else if (
    req.method === "GET" &&
    typeof req.query.token === "string" &&
    req.query.token.trim().length > 0 &&
    /(\/pdf|\/download|\/document|\/payslip|\/export|\/letter|\/storage)/i.test(req.path)
  ) {
    // Restrict query-string JWTs strictly to GET file/PDF download endpoints
    token = req.query.token.trim();
  }

  if (!token) {
    res.status(401).json({ error: "Unauthorized: No token provided" });
    return;
  }

  try {
    const payload = jwt.verify(token, effectiveSecret) as JwtPayload;

    // Check if user is active and load current role from DB
    const [userRecord] = await db
      .select({
        id: usersTable.id,
        status: usersTable.status,
        tokenVersion: usersTable.tokenVersion,
        roleId: usersTable.roleId,
        agencyId: usersTable.agencyId,
      })
      .from(usersTable)
      .where(eq(usersTable.id, payload.userId));

    if (!userRecord || userRecord.status === "inactive" || payload.tokenVersion !== userRecord.tokenVersion) {
      res.status(401).json({ error: "Unauthorized: Account is deactivated or does not exist" });
      return;
    }

    let roleName = payload.roleName;
    let rolePermissions: Record<string, boolean | string[]> | null = null;
    if (userRecord.roleId != null) {
      const [role] = await db
        .select({ name: rolesTable.name, permissions: rolesTable.permissions })
        .from(rolesTable)
        .where(eq(rolesTable.id, userRecord.roleId));
      if (role?.name) {
        roleName = role.name;
      }
      if (role?.permissions && typeof role.permissions === "object") {
        rolePermissions = role.permissions as Record<string, boolean | string[]>;
      }
    }

    req.user = {
      ...payload,
      roleId: userRecord.roleId,
      agencyId: userRecord.agencyId ?? payload.agencyId ?? 1,
      roleName,
      rolePermissions,
    };
    next();
  } catch {
    res.status(401).json({ error: "Unauthorized: Invalid or expired token" });
  }
}

export function hasRolePermission(
  permissions: Record<string, boolean | string[]> | null | undefined,
  resource: string,
  action: string
): boolean {
  if (!permissions) return false;
  if (permissions.all === true) return true;
  const entry = permissions[resource];
  if (entry === true) return true;
  if (Array.isArray(entry)) return entry.includes(action);
  return false;
}

export function requireRole(...roles: string[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    if (req.user.rolePermissions?.all === true) {
      next();
      return;
    }
    if (!req.user.roleName || !roles.includes(req.user.roleName)) {
      res.status(403).json({ error: `Forbidden: Requires one of roles: ${roles.join(", ")}` });
      return;
    }
    next();
  };
}

export function requireRoleOrPermission(roles: string[], resource: string, action: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    if (
      (req.user.roleName && roles.includes(req.user.roleName)) ||
      hasRolePermission(req.user.rolePermissions, resource, action)
    ) {
      next();
      return;
    }
    res.status(403).json({ error: `Forbidden: Requires ${resource}.${action} permission` });
  };
}

export function generateToken(payload: JwtPayload): string {
  const expiresIn = (process.env.JWT_EXPIRES_IN ?? "8h") as jwt.SignOptions["expiresIn"];
  return jwt.sign(payload, effectiveSecret, { expiresIn });
}

export function parseIntParam(raw: string | string[]): number {
  const str = Array.isArray(raw) ? raw[0] : raw;
  const n = parseInt(str, 10);
  return n;
}
