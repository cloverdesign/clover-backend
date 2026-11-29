import { Router, Response } from 'express';
import { requireAdmin, requirePermission, AdminAuthRequest } from '../../middleware/auth';
import { workspaceService, updateSettingsSchema } from './workspace.service';
import { sendSuccess, sendError } from '../../utils/response';

// SUPER_ADMIN bypasses; ADMIN needs the `workspace.settings` permission, which
// deliberately implies nothing else (roles.manage, team.manage, CMS).
const router = Router();
router.use(requireAdmin as any, requirePermission('workspace.settings') as any);

router.get('/settings', async (_req, res: Response) => {
  try {
    sendSuccess(res, await workspaceService.get(), 'Workspace settings retrieved');
  } catch (err: any) {
    sendError(res, err.message || 'Failed to retrieve settings', 500);
  }
});

router.patch('/settings', async (req: AdminAuthRequest, res: Response) => {
  const parsed = updateSettingsSchema.safeParse(req.body);
  if (!parsed.success) { sendError(res, parsed.error.errors[0].message, 400); return; }
  try {
    sendSuccess(res, await workspaceService.update(parsed.data, req.admin!.adminId), 'Workspace settings updated');
  } catch (err: any) {
    sendError(res, err.message || 'Failed to update settings', err.message?.includes('modified by someone') ? 409 : 500);
  }
});

export default router;
