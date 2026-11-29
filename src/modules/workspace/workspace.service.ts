import { z } from 'zod';
import prisma from '../../lib/prisma';
import { recordAudit } from '../../lib/audit';

export const DATE_FORMATS = ['YYYY-MM-DD', 'DD/MM/YYYY', 'MM/DD/YYYY'] as const;

const TIMEZONES = new Set(Intl.supportedValuesOf('timeZone').concat('UTC'));
const CURRENCIES = new Set(Intl.supportedValuesOf('currency'));

export const updateSettingsSchema = z.object({
  version:      z.number().int().positive('version is required'),
  name:         z.string().trim().min(1).max(120).optional(),
  contactEmail: z.string().trim().email().max(254).nullable().optional(),
  timezone:     z.string().refine((v) => TIMEZONES.has(v), 'Unsupported IANA timezone').optional(),
  currency:     z.string().transform((v) => v.toUpperCase()).refine((v) => CURRENCIES.has(v), 'Unsupported currency code').optional(),
  dateFormat:   z.enum(DATE_FORMATS).optional(),
}).strict(); // unknown fields (id, updatedById, role, ...) are rejected, not ignored

const select = {
  name: true, contactEmail: true, timezone: true, currency: true,
  dateFormat: true, version: true, updatedAt: true,
} as const;

export const workspaceService = {

  async get() {
    return prisma.workspaceSettings.upsert({
      where: { id: 'default' }, update: {}, create: { id: 'default' }, select,
    });
  },

  // Atomic, optimistic-concurrency update: succeeds only if `version` still
  // matches, otherwise 409. Settings change and audit entry commit together.
  async update(input: z.infer<typeof updateSettingsSchema>, actorId: string) {
    const { version, ...fields } = input;
    const changes = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));

    return prisma.$transaction(async (tx) => {
      const before = await tx.workspaceSettings.upsert({
        where: { id: 'default' }, update: {}, create: { id: 'default' }, select,
      });

      const { count } = await tx.workspaceSettings.updateMany({
        where: { id: 'default', version },
        data:  { ...changes, version: { increment: 1 }, updatedById: actorId },
      });
      if (count === 0) throw new Error('Settings were modified by someone else — reload and retry');

      const after = await tx.workspaceSettings.findUniqueOrThrow({ where: { id: 'default' }, select });
      await recordAudit({
        actorId, action: 'workspace.settings.update', targetType: 'WorkspaceSettings', targetId: 'default',
        before, after,
      }, tx);
      return after;
    });
  },
};
