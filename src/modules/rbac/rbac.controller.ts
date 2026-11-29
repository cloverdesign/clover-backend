import { Response } from 'express';
import { AdminAuthRequest } from '../../middleware/auth';
type Request = AdminAuthRequest;
import {
  rbacService,
  createPermissionSchema,
  createRoleSchema,
  updateRoleSchema,
  setRolePermissionsSchema,
} from './rbac.service';
import { sendSuccess, sendError } from '../../utils/response';

const param = (v: string | string[]): string => (Array.isArray(v) ? v[0] : v);

const notFound = (msg: string) => msg.endsWith('not found');
const conflict = (msg: string) => msg.includes('already exists');

export const rbacController = {

  // ── Permissions ──────────────────────────────────────────────────────────────

  async listPermissions(_req: Request, res: Response): Promise<void> {
    try {
      sendSuccess(res, await rbacService.listPermissions(), 'Permissions retrieved');
    } catch (err: any) {
      sendError(res, err.message || 'Failed to retrieve permissions', 500);
    }
  },

  async createPermission(req: Request, res: Response): Promise<void> {
    try {
      const parsed = createPermissionSchema.safeParse(req.body);
      if (!parsed.success) { sendError(res, parsed.error.errors[0].message, 400); return; }

      sendSuccess(res, await rbacService.createPermission(parsed.data), 'Permission created', 201);
    } catch (err: any) {
      sendError(res, err.message || 'Failed to create permission', conflict(err.message) ? 409 : 500);
    }
  },

  async deletePermission(req: Request, res: Response): Promise<void> {
    try {
      await rbacService.deletePermission(param(req.params.id));
      sendSuccess(res, null, 'Permission deleted');
    } catch (err: any) {
      sendError(res, err.message || 'Failed to delete permission', notFound(err.message) ? 404 : 500);
    }
  },

  // ── Roles ─────────────────────────────────────────────────────────────────────

  async listRoles(_req: Request, res: Response): Promise<void> {
    try {
      sendSuccess(res, await rbacService.listRoles(), 'Roles retrieved');
    } catch (err: any) {
      sendError(res, err.message || 'Failed to retrieve roles', 500);
    }
  },

  async getRoleById(req: Request, res: Response): Promise<void> {
    try {
      sendSuccess(res, await rbacService.getRoleById(param(req.params.id)), 'Role retrieved');
    } catch (err: any) {
      sendError(res, err.message || 'Failed to retrieve role', notFound(err.message) ? 404 : 500);
    }
  },

  async createRole(req: Request, res: Response): Promise<void> {
    try {
      const parsed = createRoleSchema.safeParse(req.body);
      if (!parsed.success) { sendError(res, parsed.error.errors[0].message, 400); return; }

      sendSuccess(res, await rbacService.createRole(parsed.data, req.admin!.adminId), 'Role created', 201);
    } catch (err: any) {
      sendError(res, err.message || 'Failed to create role', conflict(err.message) ? 409 : 500);
    }
  },

  async updateRole(req: Request, res: Response): Promise<void> {
    try {
      const parsed = updateRoleSchema.safeParse(req.body);
      if (!parsed.success) { sendError(res, parsed.error.errors[0].message, 400); return; }

      sendSuccess(res, await rbacService.updateRole(param(req.params.id), parsed.data, req.admin!.adminId), 'Role updated');
    } catch (err: any) {
      sendError(res, err.message || 'Failed to update role', notFound(err.message) ? 404 : conflict(err.message) ? 409 : 500);
    }
  },

  async deleteRole(req: Request, res: Response): Promise<void> {
    try {
      await rbacService.deleteRole(param(req.params.id), req.admin!.adminId);
      sendSuccess(res, null, 'Role deleted');
    } catch (err: any) {
      sendError(res, err.message || 'Failed to delete role', notFound(err.message) ? 404 : 500);
    }
  },

  async setRolePermissions(req: Request, res: Response): Promise<void> {
    try {
      const parsed = setRolePermissionsSchema.safeParse(req.body);
      if (!parsed.success) { sendError(res, parsed.error.errors[0].message, 400); return; }

      sendSuccess(
        res,
        await rbacService.setRolePermissions(param(req.params.id), parsed.data.permissionKeys, req.admin!.adminId),
        'Role permissions updated',
      );
    } catch (err: any) {
      sendError(res, err.message || 'Failed to update role permissions', notFound(err.message) ? 404 : 500);
    }
  },
};
