import prisma from '../../lib/prisma';
import { mailer } from '../../lib/mailer';
import { recordAudit } from '../../lib/audit';

const safeAdminSelect = {
  id:            true,
  email:         true,
  name:          true,
  role:          true,
  emailVerified: true,
  approved:      true,
  createdAt:     true,
  updatedAt:     true,
  roleId:        true,
  assignedRole: {
    select: {
      id:          true,
      name:        true,
      permissions: { select: { permission: { select: { key: true } } } },
    },
  },
} as const;

// Flatten the role's permissions into `permissionKeys` for API consumers.
function serialize<T extends { assignedRole: { permissions: { permission: { key: string } }[] } | null }>(admin: T) {
  if (!admin.assignedRole) return admin;
  const { permissions, ...role } = admin.assignedRole;
  return { ...admin, assignedRole: { ...role, permissionKeys: permissions.map((p) => p.permission.key) } };
}

// The last approved SUPER_ADMIN can never be removed or demoted.
async function assertNotLastSuperAdmin(id: string, action: string) {
  const others = await prisma.admin.count({
    where: { role: 'SUPER_ADMIN', approved: true, id: { not: id } },
  });
  if (others === 0) throw new Error(`Cannot ${action} the last super admin`);
}

export const adminsService = {

  async listAll() {
    const admins = await prisma.admin.findMany({
      orderBy: { createdAt: 'desc' },
      select:  safeAdminSelect,
    });
    return admins.map(serialize);
  },

  async getById(id: string) {
    const admin = await prisma.admin.findUnique({ where: { id }, select: safeAdminSelect });
    if (!admin) throw new Error('Admin not found');
    return serialize(admin);
  },

  async approve(id: string, requestingAdminId: string) {
    if (id === requestingAdminId) throw new Error('You cannot approve your own account');

    const admin = await prisma.admin.findUnique({ where: { id } });
    if (!admin) throw new Error('Admin not found');
    if (admin.approved) throw new Error('Admin is already approved');

    const updated = await prisma.admin.update({
      where:  { id },
      data:   { approved: true },
      select: safeAdminSelect,
    });
    await recordAudit({
      actorId: requestingAdminId, action: 'admin.approve', targetType: 'Admin', targetId: id,
      before: { approved: false }, after: { approved: true },
    });

    // Notify the admin their account is approved
    mailer.sendAdminAccountApproved(admin.email, admin.name).catch(() => {});

    return serialize(updated);
  },

  async revoke(id: string, requestingAdminId: string) {
    if (id === requestingAdminId) throw new Error('You cannot revoke your own account');

    const admin = await prisma.admin.findUnique({ where: { id } });
    if (!admin) throw new Error('Admin not found');
    if (admin.role === 'SUPER_ADMIN') throw new Error('Cannot revoke a super admin account');

    const updated = await prisma.admin.update({
      where:  { id },
      data:   { approved: false },
      select: safeAdminSelect,
    });
    await recordAudit({
      actorId: requestingAdminId, action: 'admin.revoke', targetType: 'Admin', targetId: id,
      before: { approved: admin.approved }, after: { approved: false },
    });
    return serialize(updated);
  },

  async changeRole(id: string, role: 'SUPER_ADMIN' | 'ADMIN', requestingAdminId: string) {
    if (id === requestingAdminId) throw new Error('You cannot change your own role');

    const admin = await prisma.admin.findUnique({ where: { id } });
    if (!admin) throw new Error('Admin not found');
    if (admin.role === 'SUPER_ADMIN' && role !== 'SUPER_ADMIN') {
      await assertNotLastSuperAdmin(id, 'demote');
    }

    const updated = await prisma.admin.update({
      where:  { id },
      data:   { role },
      select: safeAdminSelect,
    });
    await recordAudit({
      actorId: requestingAdminId, action: 'admin.change-role', targetType: 'Admin', targetId: id,
      before: { role: admin.role }, after: { role },
    });
    return serialize(updated);
  },

  async remove(id: string, requestingAdminId: string) {
    if (id === requestingAdminId) throw new Error('You cannot delete your own account');

    const admin = await prisma.admin.findUnique({ where: { id } });
    if (!admin) throw new Error('Admin not found');
    if (admin.role === 'SUPER_ADMIN') throw new Error('Cannot delete a super admin account');

    await prisma.admin.delete({ where: { id } });
    await recordAudit({
      actorId: requestingAdminId, action: 'admin.delete', targetType: 'Admin', targetId: id,
      before: { email: admin.email, role: admin.role },
    });
  },

  // Assigns (or clears, with roleId: null) the admin's dynamic RBAC role.
  // Irrelevant for SUPER_ADMIN accounts — they bypass permission checks
  // regardless of any assigned role.
  async assignRole(id: string, roleId: string | null, actorId: string) {
    const admin = await prisma.admin.findUnique({ where: { id } });
    if (!admin) throw new Error('Admin not found');

    if (roleId) {
      const role = await prisma.role.findUnique({ where: { id: roleId } });
      if (!role) throw new Error('Role not found');
    }

    const updated = await prisma.admin.update({
      where:  { id },
      data:   { roleId },
      select: safeAdminSelect,
    });
    await recordAudit({
      actorId, action: 'admin.assign-role', targetType: 'Admin', targetId: id,
      before: { roleId: admin.roleId }, after: { roleId },
    });
    return serialize(updated);
  },
};
