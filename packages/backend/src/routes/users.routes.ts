import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { requireRole } from '../middleware/rbac.js';
import { AppError } from '../middleware/error-handler.js';
import { validatePassword } from '../utils/validate-password.js';

const VALID_ROLES = ['admin', 'manager', 'viewer'];

/** Replace the set of TS servers a user may access. */
async function setServerAccess(prisma: any, userId: number, serverIds: unknown) {
  if (!Array.isArray(serverIds)) throw new AppError(400, 'serverIds must be an array');
  const ids = [...new Set(serverIds.map((x) => parseInt(String(x))).filter((x) => !isNaN(x)))];
  const existing = await prisma.tsServerConfig.findMany({ where: { id: { in: ids } }, select: { id: true } });
  const valid = existing.map((e: { id: number }) => e.id);
  await prisma.$transaction([
    prisma.userServerAccess.deleteMany({ where: { userId } }),
    ...valid.map((serverConfigId: number) => prisma.userServerAccess.create({ data: { userId, serverConfigId } })),
  ]);
}

export const userRoutes: Router = Router();

userRoutes.use(requireRole('admin'));

userRoutes.get('/', async (req: Request, res: Response, next) => {
  try {
    const prisma = req.app.locals.prisma;
    const users = await prisma.user.findMany({
      select: {
        id: true, username: true, displayName: true, role: true, enabled: true, createdAt: true, lastLoginAt: true,
        serverAccess: { select: { serverConfigId: true } },
      },
      orderBy: { id: 'asc' },
    });
    res.json(users.map(({ serverAccess, ...u }: any) => ({
      ...u,
      serverIds: serverAccess.map((a: { serverConfigId: number }) => a.serverConfigId),
    })));
  } catch (err) { next(err); }
});

userRoutes.post('/', async (req: Request, res: Response, next) => {
  try {
    const { username, password, displayName, role } = req.body;
    if (!username || !password || !displayName) throw new AppError(400, 'Username, password, and display name required');

    const pwError = validatePassword(password);
    if (pwError) throw new AppError(400, pwError);

    const assignedRole = role || 'viewer';
    if (!VALID_ROLES.includes(assignedRole)) throw new AppError(400, `Invalid role. Must be one of: ${VALID_ROLES.join(', ')}`);

    const prisma = req.app.locals.prisma;
    const passwordHash = await bcrypt.hash(password, 12);
    const user = await prisma.user.create({
      data: { username, passwordHash, displayName, role: assignedRole },
    });
    if (req.body.serverIds !== undefined) await setServerAccess(prisma, user.id, req.body.serverIds);

    res.status(201).json({ id: user.id, username: user.username });
  } catch (err) { next(err); }
});

userRoutes.put('/:userId', async (req: Request, res: Response, next) => {
  try {
    const prisma = req.app.locals.prisma;
    const id = parseInt(String(req.params.userId));
    const data: any = {};

    if (req.body.displayName !== undefined) data.displayName = req.body.displayName;
    if (req.body.role !== undefined) {
      if (!VALID_ROLES.includes(req.body.role)) throw new AppError(400, `Invalid role. Must be one of: ${VALID_ROLES.join(', ')}`);
      data.role = req.body.role;
    }
    if (req.body.enabled !== undefined) data.enabled = req.body.enabled;
    if (req.body.password) {
      const pwError = validatePassword(req.body.password);
      if (pwError) throw new AppError(400, pwError);
      data.passwordHash = await bcrypt.hash(req.body.password, 12);
    }

    if (id === req.user!.id && data.role !== undefined && data.role !== 'admin') {
      throw new AppError(400, 'You cannot remove your own admin role');
    }
    if (Object.keys(data).length) await prisma.user.update({ where: { id }, data });
    if (req.body.serverIds !== undefined) await setServerAccess(prisma, id, req.body.serverIds);
    res.status(204).send();
  } catch (err) { next(err); }
});

userRoutes.delete('/:userId', async (req: Request, res: Response, next) => {
  try {
    const prisma = req.app.locals.prisma;
    const id = parseInt(String(req.params.userId));
    if (id === req.user!.id) throw new AppError(400, 'Cannot delete your own account');
    await prisma.user.delete({ where: { id } });
    res.status(204).send();
  } catch (err) { next(err); }
});
