import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { env } from '../config/env';
import { sendError } from '../utils/response';
import prisma from '../lib/prisma';

// ─── Admin auth (JWT) ─────────────────────────────────────────────────────────

export type AdminRole = 'SUPER_ADMIN' | 'ADMIN';

export interface AdminAuthRequest extends Request {
  admin?: { adminId: string; role: AdminRole };
}

// The JWT only proves who signed in. Role, approval and email verification are
// re-read from the DB on every request, so demotion, revocation or deletion
// takes effect immediately even with an unexpired token. Never trust the
// role claim inside the token.
async function resolveAdminSession(
  req: AdminAuthRequest,
  res: Response,
): Promise<{ adminId: string; role: AdminRole } | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    sendError(res, 'Authorization token required', 401);
    return null;
  }

  let adminId: string;
  try {
    const decoded = jwt.verify(authHeader.split(' ')[1], env.JWT_SECRET) as { adminId?: string };
    if (!decoded?.adminId) throw new Error('missing adminId');
    adminId = decoded.adminId;
  } catch {
    sendError(res, 'Invalid or expired token', 401);
    return null;
  }

  try {
    const admin = await prisma.admin.findUnique({
      where:  { id: adminId },
      select: { id: true, role: true, approved: true, emailVerified: true },
    });

    if (!admin) {
      sendError(res, 'Invalid or expired token', 401);
      return null;
    }
    if (!admin.approved || !admin.emailVerified) {
      sendError(res, 'Account is not approved or email is not verified', 403);
      return null;
    }
    if (admin.role !== 'SUPER_ADMIN' && admin.role !== 'ADMIN') {
      sendError(res, 'Access denied', 403);
      return null;
    }
    return { adminId: admin.id, role: admin.role };
  } catch {
    sendError(res, 'Authentication failed', 401);
    return null;
  }
}

export const requireAdmin = async (
  req: AdminAuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const session = await resolveAdminSession(req, res);
  if (!session) return;

  req.admin = session;
  next();
};

export const requireSuperAdmin = async (
  req: AdminAuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const session = await resolveAdminSession(req, res);
  if (!session) return;

  if (session.role !== 'SUPER_ADMIN') {
    sendError(res, 'Access denied: super admin only', 403);
    return;
  }

  req.admin = session;
  next();
};

export const signAdminToken = (adminId: string, role: AdminRole): string =>
  jwt.sign({ adminId, role }, env.JWT_SECRET, { expiresIn: '7d' });

// ─── Dynamic permission gate ────────────────────────────────────────────────────
// Use after requireAdmin. SUPER_ADMIN always bypasses the check. A regular
// ADMIN must have `key` among their assigned role's permissions — checked
// fresh against the DB on every request, so a permission change takes
// effect immediately without the admin needing to re-authenticate.

export const requirePermission = (key: string) => async (
  req: AdminAuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  if (!req.admin) {
    sendError(res, 'Authorization token required', 401);
    return;
  }
  if (req.admin.role === 'SUPER_ADMIN') {
    next();
    return;
  }

  const grant = await prisma.rolePermission.findFirst({
    where: {
      permission: { key },
      role:       { admins: { some: { id: req.admin.adminId } } },
    },
  });

  if (!grant) {
    sendError(res, `Access denied: missing permission "${key}"`, 403);
    return;
  }

  next();
};

// ─── Client auth (DB session) ─────────────────────────────────────────────────

export interface ClientAuthRequest extends Request {
  client?:  { clientId: string };
  session?: { id: string };
}

export const requireClient = async (
  req: ClientAuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      sendError(res, 'Authorization token required', 401);
      return;
    }

    const token   = authHeader.split(' ')[1];
    const session = await prisma.authSession.findUnique({ where: { token } });

    if (!session) {
      sendError(res, 'Invalid session', 401);
      return;
    }

    if (session.expiresAt < new Date()) {
      await prisma.authSession.delete({ where: { id: session.id } });
      sendError(res, 'Session expired — please sign in again', 401);
      return;
    }

    req.client  = { clientId: session.clientId };
    req.session = { id: session.id };
    next();
  } catch {
    sendError(res, 'Authentication failed', 401);
  }
};

export const createClientSession = async (clientId: string): Promise<string> => {
  const token     = crypto.randomBytes(40).toString('hex');
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days

  await prisma.authSession.create({ data: { clientId, token, expiresAt } });
  return token;
};
