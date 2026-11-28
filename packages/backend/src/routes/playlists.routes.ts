import { Router, Request, Response } from 'express';
import { requireRole } from '../middleware/rbac.js';
import { AppError } from '../middleware/error-handler.js';
import { assertServerAccess, getAllowedServerIds, isAdmin } from '../middleware/server-access.js';

export const playlistRoutes: Router = Router();

// Admins: all playlists. Managers: only playlists of servers assigned to them.
playlistRoutes.use(requireRole('admin', 'manager'));

playlistRoutes.param('id', async (req, _res, next, rawId) => {
  try {
    const id = parseInt(String(rawId));
    if (isNaN(id)) throw new AppError(400, 'Invalid playlist ID');
    const pl = await req.app.locals.prisma.playlist.findUnique({ where: { id }, select: { serverConfigId: true } });
    if (!pl) throw new AppError(404, 'Playlist not found');
    if (pl.serverConfigId === null) {
      if (!isAdmin(req)) throw new AppError(403, 'No access to this playlist');
    } else {
      await assertServerAccess(req, pl.serverConfigId);
    }
    next();
  } catch (err) { next(err); }
});

async function checkBotOnServer(req: Request, musicBotId: number | null, serverConfigId: number | null) {
  if (!musicBotId) return;
  const bot = await req.app.locals.prisma.musicBot.findUnique({ where: { id: musicBotId }, select: { serverConfigId: true } });
  if (!bot) throw new AppError(404, 'Music bot not found');
  await assertServerAccess(req, bot.serverConfigId);
  if (serverConfigId !== null && bot.serverConfigId !== serverConfigId) throw new AppError(400, 'Music bot belongs to another server');
}

// GET / — List playlists
playlistRoutes.get('/', async (req: Request, res: Response, next) => {
  try {
    const prisma = req.app.locals.prisma;
    const musicBotId = req.query.musicBotId ? parseInt(String(req.query.musicBotId)) : undefined;
    const serverConfigId = req.query.serverConfigId ? parseInt(String(req.query.serverConfigId)) : undefined;
    const allowed = await getAllowedServerIds(req);
    const where: any = {};
    if (musicBotId) where.musicBotId = musicBotId;
    if (allowed === null) {
      // Admin: playlists of the selected server plus legacy global ones
      if (serverConfigId) where.OR = [{ serverConfigId }, { serverConfigId: null }];
    } else {
      where.serverConfigId = serverConfigId ? (allowed.includes(serverConfigId) ? serverConfigId : -1) : { in: allowed };
    }
    const playlists = await prisma.playlist.findMany({
      where,
      include: { _count: { select: { songs: true } } },
      orderBy: { createdAt: 'desc' },
    });
    res.json(playlists.map((p: any) => ({
      id: p.id,
      name: p.name,
      musicBotId: p.musicBotId,
      serverConfigId: p.serverConfigId,
      songCount: p._count.songs,
      createdAt: p.createdAt,
    })));
  } catch (err) { next(err); }
});

// GET /:id — Get playlist with songs
playlistRoutes.get('/:id', async (req: Request, res: Response, next) => {
  try {
    const prisma = req.app.locals.prisma;
    const id = parseInt(req.params.id as string);
    const playlist = await prisma.playlist.findUnique({
      where: { id },
      include: {
        songs: {
          include: { song: true },
          orderBy: { position: 'asc' },
        },
      },
    });
    if (!playlist) throw new AppError(404, 'Playlist not found');

    res.json({
      id: playlist.id,
      name: playlist.name,
      musicBotId: playlist.musicBotId,
      songCount: playlist.songs.length,
      createdAt: playlist.createdAt,
      songs: playlist.songs.map((ps: any) => ({
        id: ps.song.id,
        title: ps.song.title,
        artist: ps.song.artist,
        duration: ps.song.duration,
        source: ps.song.source,
        sourceUrl: ps.song.sourceUrl,
        fileSize: ps.song.fileSize,
        createdAt: ps.song.createdAt,
        position: ps.position,
      })),
    });
  } catch (err) { next(err); }
});

// POST / — Create playlist
playlistRoutes.post('/', async (req: Request, res: Response, next) => {
  try {
    const prisma = req.app.locals.prisma;
    const { name, musicBotId } = req.body;
    if (!name) throw new AppError(400, 'name is required');
    const serverConfigId = req.body.serverConfigId ? parseInt(req.body.serverConfigId) : null;
    if (serverConfigId === null && !isAdmin(req)) throw new AppError(400, 'serverConfigId is required');
    if (serverConfigId !== null) await assertServerAccess(req, serverConfigId);
    const botId = musicBotId ? parseInt(musicBotId) : null;
    await checkBotOnServer(req, botId, serverConfigId);

    const playlist = await prisma.playlist.create({
      data: {
        name,
        musicBotId: botId,
        serverConfigId,
      },
    });

    res.status(201).json({ id: playlist.id, name: playlist.name });
  } catch (err) { next(err); }
});

// PUT /:id — Update playlist
playlistRoutes.put('/:id', async (req: Request, res: Response, next) => {
  try {
    const prisma = req.app.locals.prisma;
    const id = parseInt(req.params.id as string);
    const { name, musicBotId } = req.body;
    if (musicBotId) {
      const pl = await prisma.playlist.findUnique({ where: { id }, select: { serverConfigId: true } });
      await checkBotOnServer(req, parseInt(musicBotId), pl?.serverConfigId ?? null);
    }

    await prisma.playlist.update({
      where: { id },
      data: {
        ...(name != null && { name }),
        ...(musicBotId !== undefined && { musicBotId: musicBotId ? parseInt(musicBotId) : null }),
      },
    });

    res.json({ success: true });
  } catch (err) { next(err); }
});

// DELETE /:id — Delete playlist
playlistRoutes.delete('/:id', async (req: Request, res: Response, next) => {
  try {
    const prisma = req.app.locals.prisma;
    await prisma.playlist.delete({ where: { id: parseInt(req.params.id as string) } });
    res.json({ success: true });
  } catch (err) { next(err); }
});

// POST /:id/songs — Add song to playlist
playlistRoutes.post('/:id/songs', async (req: Request, res: Response, next) => {
  try {
    const prisma = req.app.locals.prisma;
    const playlistId = parseInt(req.params.id as string);
    const { songId } = req.body;
    if (!songId) throw new AppError(400, 'songId is required');
    const song = await prisma.song.findUnique({ where: { id: parseInt(songId) }, select: { serverConfigId: true } });
    if (!song) throw new AppError(404, 'Song not found');
    await assertServerAccess(req, song.serverConfigId);

    // Get next position
    const maxPos = await prisma.playlistSong.aggregate({
      where: { playlistId },
      _max: { position: true },
    });
    const nextPosition = (maxPos._max.position ?? -1) + 1;

    await prisma.playlistSong.create({
      data: {
        playlistId,
        songId: parseInt(songId),
        position: nextPosition,
      },
    });

    res.status(201).json({ success: true });
  } catch (err) { next(err); }
});

// DELETE /:id/songs/:songId — Remove song from playlist
playlistRoutes.delete('/:id/songs/:songId', async (req: Request, res: Response, next) => {
  try {
    const prisma = req.app.locals.prisma;
    const playlistId = parseInt(req.params.id as string);
    const songId = parseInt(req.params.songId as string);

    await prisma.playlistSong.deleteMany({
      where: { playlistId, songId },
    });

    res.json({ success: true });
  } catch (err) { next(err); }
});

// PUT /:id/songs/reorder — Reorder songs
playlistRoutes.put('/:id/songs/reorder', async (req: Request, res: Response, next) => {
  try {
    const prisma = req.app.locals.prisma;
    const playlistId = parseInt(req.params.id as string);
    const { songIds } = req.body;
    if (!Array.isArray(songIds)) throw new AppError(400, 'songIds array is required');

    // Update positions in a transaction
    await prisma.$transaction(
      songIds.map((songId: number, index: number) =>
        prisma.playlistSong.updateMany({
          where: { playlistId, songId },
          data: { position: index },
        })
      )
    );

    res.json({ success: true });
  } catch (err) { next(err); }
});
