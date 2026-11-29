import { Prisma } from '@prisma/client';
import prisma from './prisma';

type Db = Prisma.TransactionClient | typeof prisma;

// Append an audit entry. Pass `tx` to make it atomic with the change itself.
export async function recordAudit(
  entry: {
    actorId:    string;
    action:     string;
    targetType: string;
    targetId:   string;
    before?:    unknown;
    after?:     unknown;
  },
  db: Db = prisma,
): Promise<void> {
  await db.auditLog.create({
    data: {
      actorId:    entry.actorId,
      action:     entry.action,
      targetType: entry.targetType,
      targetId:   entry.targetId,
      before:     (entry.before ?? undefined) as Prisma.InputJsonValue | undefined,
      after:      (entry.after  ?? undefined) as Prisma.InputJsonValue | undefined,
    },
  });
}
