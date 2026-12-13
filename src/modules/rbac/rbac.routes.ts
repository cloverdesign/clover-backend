import { Router } from 'express';
import { rbacController } from './rbac.controller';
import { requireSuperAdmin } from '../../middleware/auth';

// Managing roles and permissions is access-control itself — super admin only.
const router = Router();
router.use(['/permissions', '/roles'], requireSuperAdmin as any);

// GET    /api/permissions
router.get('/permissions', (req, res) => rbacController.listPermissions(req, res));

// POST   /api/permissions
router.post('/permissions', (req, res) => rbacController.createPermission(req, res));

// DELETE /api/permissions/:id
router.delete('/permissions/:id', (req, res) => rbacController.deletePermission(req, res));

// GET    /api/roles
router.get('/roles', (req, res) => rbacController.listRoles(req, res));

// POST   /api/roles
router.post('/roles', (req, res) => rbacController.createRole(req, res));

// GET    /api/roles/:id
router.get('/roles/:id', (req, res) => rbacController.getRoleById(req, res));

// PUT    /api/roles/:id
router.put('/roles/:id', (req, res) => rbacController.updateRole(req, res));

// DELETE /api/roles/:id
router.delete('/roles/:id', (req, res) => rbacController.deleteRole(req, res));

// PUT    /api/roles/:id/permissions
router.put('/roles/:id/permissions', (req, res) => rbacController.setRolePermissions(req, res));

export default router;
