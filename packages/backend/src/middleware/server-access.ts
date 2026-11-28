import { Request, Response, NextFunction } from 'express';
import { AppError } from './error-handler.js';

/**
 * Roles:
 *  - admin:   everything, all servers, users, connections, settings
 *  - manager: full control, but ONLY on servers assigned to them (UserServerAccess)
 *  - viewer:  read-only on assigned servers
 */
export const MANAGE_ROLES = ['admin', 'manager'] as const;

export function isAdmin(req: Request): boolean {
  return req.user?.role === 'admin';
}

/** Server config IDs the user may access. `null` = all (admin). */
export async function getAllowedServerIds(req: Request): Promise<number[] | null> {
  if (isAdmin(req)) return null;
  if (!req.user) return [];
  const rows = await req.app.locals.prisma.userServerAccess.findMany({
    where: { userId: req.user.id },
    select: { serverConfigId: true },
  });
  return rows.map((r: { serverConfigId: number }) => r.serverConfigId);
}

export async function hasServerAccess(req: Request, configId: number): Promise<boolean> {
  if (isAdmin(req)) return true;
  if (!req.user || isNaN(configId)) return false;
  const access = await req.app.locals.prisma.userServerAccess.findUnique({
    where: { userId_serverConfigId: { userId: req.user.id, serverConfigId: configId } },
  });
  return !!access;
}

/** Throws 403 if the user may not access the given server config. */
export async function assertServerAccess(req: Request, configId: number): Promise<void> {
  if (!(await hasServerAccess(req, configId))) throw new AppError(403, 'No access to this server');
}

/** Prisma `where` fragment restricting to allowed servers (empty object for admins). */
export async function serverScopeWhere(req: Request, field = 'serverConfigId'): Promise<Record<string, any>> {
  const ids = await getAllowedServerIds(req);
  return ids === null ? {} : { [field]: { in: ids } };
}

/**
 * H9: Middleware to enforce per-server access control on :configId routes.
 * Admins bypass this check. Managers/viewers must have a UserServerAccess record.
 */
export function requireServerAccess() {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (isAdmin(req)) return next();

    const configId = parseInt(req.params.configId as string);
    if (isNaN(configId)) {
      res.status(400).json({ error: 'Invalid server config ID' });
      return;
    }
    try {
      if (!(await hasServerAccess(req, configId))) {
        res.status(403).json({ error: 'No access to this server' });
        return;
      }
      next();
    } catch (err) { next(err); }
  };
}
