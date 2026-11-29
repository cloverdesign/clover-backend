import { z } from 'zod';
import prisma from '../../lib/prisma';
import { recordAudit } from '../../lib/audit';

// ─── Schemas ──────────────────────────────────────────────────────────────────
// Keys are fully data-driven (no code-level enum) — just constrained to a
// consistent `resource.action` shape so they stay readable and groupable.

const permissionKeySchema = z
  .string()
  .min(1)
  .regex(/^[a-z0-9]+(\.[a-z0-9_-]+)+$/, 'Permission key must look like "resource.action" (lowercase, dot-separated)');

// roles.manage is reserved for SUPER_ADMIN and can never be granted via a role.
const grantableKeySchema = permissionKeySchema.refine((k) => k !== 'roles.manage', 'roles.manage cannot be granted to a role');

export const createPermissionSchema = z.object({
  key:         permissionKeySchema,
  description: z.string().optional(),
});

export const createRoleSchema = z.object({
  name:            z.string().min(1, 'Name is required'),
  description:     z.string().optional(),
  permissionKeys:  z.array(grantableKeySchema).optional().default([]),
});

export const updateRoleSchema = z.object({
  name:        z.string().min(1).optional(),
  description: z.string().optional(),
});

export const setRolePermissionsSchema = z.object({
  permissionKeys: z.array(grantableKeySchema),
});

// ─── Helpers ──────────────────────────────────────────────────────────────────

const roleInclude = {
  permissions: { include: { permission: true } },
  _count:      { select: { admins: true } },
} as const;

function serializeRole(role: {
  id: string; name: string; description: string | null;
  createdAt: Date; updatedAt: Date;
  permissions: { permission: { key: string } }[];
  _count: { admins: number };
}) {
  const { permissions, _count, ...rest } = role;
  return {
    ...rest,
    permissionKeys: permissions.map((p) => p.permission.key),
    adminCount:     _count.admins,
  };
}

// Any key not already a known Permission is created on the fly — defining a
// new permission is just a side effect of granting it to a role for the
// first time, no separate step required.
async function upsertPermissionIdsByKeys(keys: string[]): Promise<string[]> {
  const unique = [...new Set(keys)];
  return Promise.all(
    unique.map(async (key) => {
      const permission = await prisma.permission.upsert({
        where:  { key },
        update: {},
        create: { key },
      });
      return permission.id;
    }),
  );
}

// ─── Service ──────────────────────────────────────────────────────────────────

export const rbacService = {

  // ── Permissions ──────────────────────────────────────────────────────────────

  async listPermissions() {
    return prisma.permission.findMany({ orderBy: { key: 'asc' } });
  },

  async createPermission(data: z.infer<typeof createPermissionSchema>) {
    const existing = await prisma.permission.findUnique({ where: { key: data.key } });
    if (existing) throw new Error('Permission key already exists');

    return prisma.permission.create({ data });
  },

  async deletePermission(id: string) {
    const permission = await prisma.permission.findUnique({ where: { id } });
    if (!permission) throw new Error('Permission not found');
    await prisma.permission.delete({ where: { id } }); // cascades RolePermission rows
  },

  // ── Roles ─────────────────────────────────────────────────────────────────────

  async listRoles() {
    const roles = await prisma.role.findMany({ orderBy: { name: 'asc' }, include: roleInclude });
    return roles.map(serializeRole);
  },

  async getRoleById(id: string) {
    const role = await prisma.role.findUnique({ where: { id }, include: roleInclude });
    if (!role) throw new Error('Role not found');
    return serializeRole(role);
  },

  async createRole(data: z.infer<typeof createRoleSchema>, actorId: string) {
    const existing = await prisma.role.findUnique({ where: { name: data.name } });
    if (existing) throw new Error('Role name already exists');

    const permissionIds = await upsertPermissionIdsByKeys(data.permissionKeys);

    const role = await prisma.role.create({
      data: {
        name:        data.name,
        description: data.description,
        permissions: { create: permissionIds.map((permissionId) => ({ permissionId })) },
      },
      include: roleInclude,
    });
    await recordAudit({ actorId, action: 'role.create', targetType: 'Role', targetId: role.id, after: serializeRole(role) });
    return serializeRole(role);
  },

  async updateRole(id: string, data: z.infer<typeof updateRoleSchema>, actorId: string) {
    const existing = await prisma.role.findUnique({ where: { id } });
    if (!existing) throw new Error('Role not found');

    if (data.name && data.name !== existing.name) {
      const nameTaken = await prisma.role.findUnique({ where: { name: data.name } });
      if (nameTaken) throw new Error('Role name already exists');
    }

    const role = await prisma.role.update({ where: { id }, data, include: roleInclude });
    await recordAudit({
      actorId, action: 'role.update', targetType: 'Role', targetId: id,
      before: { name: existing.name, description: existing.description },
      after:  { name: role.name,     description: role.description },
    });
    return serializeRole(role);
  },

  async deleteRole(id: string, actorId: string) {
    const role = await prisma.role.findUnique({ where: { id }, include: roleInclude });
    if (!role) throw new Error('Role not found');
    await prisma.role.delete({ where: { id } }); // admins referencing it get roleId -> null
    await recordAudit({ actorId, action: 'role.delete', targetType: 'Role', targetId: id, before: serializeRole(role) });
  },

  // Replaces the role's full permission set with exactly these keys.
  async setRolePermissions(id: string, keys: string[], actorId: string) {
    const before = await prisma.role.findUnique({ where: { id }, include: roleInclude });
    if (!before) throw new Error('Role not found');

    const permissionIds = await upsertPermissionIdsByKeys(keys);

    await prisma.$transaction([
      prisma.rolePermission.deleteMany({ where: { roleId: id } }),
      prisma.rolePermission.createMany({
        data: permissionIds.map((permissionId) => ({ roleId: id, permissionId })),
      }),
    ]);

    const after = await this.getRoleById(id);
    await recordAudit({
      actorId, action: 'role.set-permissions', targetType: 'Role', targetId: id,
      before: { permissionKeys: serializeRole(before).permissionKeys },
      after:  { permissionKeys: after.permissionKeys },
    });
    return after;
  },
};
