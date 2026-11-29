import prisma from './prisma';
import type { AdminAuthRequest } from '../middleware/auth';

// ─── Effective permissions ────────────────────────────────────────────────────
// SUPER_ADMIN => '*' (unconditional). ADMIN => exactly their role's keys; an
// ADMIN with no role has none (default deny). Use this to embed
// `permissionKeys` in GET /api/auth/me.
export async function getEffectivePermissions(
  adminId: string,
  role: 'SUPER_ADMIN' | 'ADMIN',
): Promise<string[] | '*'> {
  if (role === 'SUPER_ADMIN') return '*';
  const rows = await prisma.rolePermission.findMany({
    where:  { role: { admins: { some: { id: adminId } } } },
    select: { permission: { select: { key: true } } },
  });
  return rows.map((r) => r.permission.key);
}

// ─── Project scoping ──────────────────────────────────────────────────────────
// Prisma `where` fragment restricting projects to those the caller may see.
// Spread it into every project query: { where: { ...projectScope(req.admin!) } }
export function projectScope(admin: NonNullable<AdminAuthRequest['admin']>) {
  return admin.role === 'SUPER_ADMIN'
    ? {}
    : { assignments: { some: { adminId: admin.adminId } } };
}

// Throws 'Project not found' (deliberately indistinguishable from a missing
// ID, so IDs of unassigned projects can't be probed) unless the caller may
// access the project.
export async function assertProjectAccess(
  admin: NonNullable<AdminAuthRequest['admin']>,
  projectId: string,
): Promise<void> {
  const found = await prisma.project.findFirst({
    where:  { id: projectId, ...projectScope(admin) },
    select: { id: true },
  });
  if (!found) throw new Error('Project not found');
}

// ─── Contributor-safe project shape ───────────────────────────────────────────
// Strip commercial fields for non-SUPER_ADMIN callers. Apply to list, detail
// and nested responses. `client` is reduced to a safe label.
const COMMERCIAL_FIELDS = ['totalValue', 'budget', 'currency', 'notes', 'invoices', 'revisionRequests', 'client'] as const;

export function toContributorProject<T extends Record<string, any>>(project: T) {
  const safe: Record<string, any> = { ...project };
  for (const f of COMMERCIAL_FIELDS) delete safe[f];
  const label = project.client?.company || project.client?.name;
  if (label) safe.clientLabel = label;
  return safe;
}
