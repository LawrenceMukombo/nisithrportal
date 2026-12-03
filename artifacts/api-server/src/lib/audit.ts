import { db, auditLogTable } from "@workspace/db";
import { logger } from "./logger";

export type AuditActionType =
  | "user_create"
  | "user_delete"
  | "role_change"
  | "status_change"
  | "email_change"
  | "password_reset"
  | "domain_violation"
  | "permissions_change"
  | "application_document_delete"
  | "contract_document_clear"
  | "login_success"
  | "login_failure"
  | "logout"
  | "account_locked"
  | "account_unlocked"
  | "employee_create"
  | "employee_update"
  | "employee_position_change"
  | "position_create"
  | "position_update"
  | "position_delete"
  | "department_create"
  | "department_update"
  | "role_create"
  | "role_delete"
  | "session_revoked"
  | "employee_self_update"
  | "employee_unauthorized_access"
  | "employee_attendance_punch"
  | "employee_leave_request"
  | "employee_document_action";

export type AuditOutcome = "success" | "rejected";

export interface WriteAuditLogParams {
  performedById?: number | null;
  performedByEmail?: string | null;
  targetUserId?: number | null;
  targetEmail?: string | null;
  actionType: AuditActionType;
  outcome: AuditOutcome;
  details?: Record<string, unknown> | null;
  agencyId?: number | null;
}

export async function writeAuditLog(params: WriteAuditLogParams): Promise<void> {
  try {
    await db.insert(auditLogTable).values({
      performedById: params.performedById ?? null,
      performedByEmail: params.performedByEmail ?? null,
      targetUserId: params.targetUserId ?? null,
      targetEmail: params.targetEmail ?? null,
      actionType: params.actionType,
      outcome: params.outcome,
      details: params.details ?? null,
      agencyId: params.agencyId ?? null,
    });
  } catch (err) {
    // Audit log failures must never break the primary operation, but we log them for visibility
    logger.warn({ err, actionType: params.actionType }, "writeAuditLog: failed to persist audit entry");
  }
}
