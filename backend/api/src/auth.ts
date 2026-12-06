import { Router, type Request, type Response, type NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { dbTopology } from './db.js';
import { ProblemError } from './problem.js';

export interface AuthTokenClaims {
  sub: string;
  username: string;
  email: string;
  name: string;
  role: 'customer' | 'admin';
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthTokenClaims;
    }
  }
}

export function signToken(user: {
  id: number | string;
  username: string;
  email: string;
  display_name: string;
  role: 'customer' | 'admin';
}): string {
  const payload: AuthTokenClaims = {
    sub: String(user.id),
    username: user.username,
    email: user.email,
    name: user.display_name,
    role: user.role,
  };
  return jwt.sign(payload, config.jwtSecret, {
    algorithm: 'HS256',
    expiresIn: config.jwtExpiresInSeconds,
  });
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const auth = req.header('authorization');
  if (!auth || !auth.toLowerCase().startsWith('bearer ')) {
    next(
      new ProblemError(
        401,
        'urn:shop:unauthorized',
        'Authentication Required',
        'A valid Bearer JWT token is required to access this resource.',
      ),
    );
    return;
  }
  const token = auth.slice(7).trim();
  try {
    const decoded = jwt.verify(token, config.jwtSecret, {
      algorithms: ['HS256'],
    }) as AuthTokenClaims;
    req.user = decoded;
    next();
  } catch {
    next(
      new ProblemError(
        401,
        'urn:shop:invalid-token',
        'Invalid or Expired Token',
        'Your session token is invalid or has expired. Please sign in again.',
      ),
    );
  }
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  requireAuth(req, res, (err?: unknown) => {
    if (err) return next(err);
    if (req.user?.role !== 'admin') {
      return next(
        new ProblemError(
          403,
          'urn:shop:forbidden',
          'Administrator Privileges Required',
          'This endpoint requires an administrator role.',
        ),
      );
    }
    next();
  });
}

function deriveUsername(emailOrUsername: string): string {
  const base = emailOrUsername.split('@')[0].toLowerCase().replace(/[^a-z0-9._-]/g, '');
  return base || `user_${Date.now().toString(36)}`;
}

export const authRouter = Router();

authRouter.post('/register', async (req, res, next) => {
  try {
    const rawEmail = String(req.body?.email ?? '').trim().toLowerCase();
    const rawUsername = String(req.body?.username ?? '').trim().toLowerCase();
    const rawName = String(req.body?.name ?? '').trim();
    const password = String(req.body?.password ?? '');

    const email = rawEmail || (rawUsername ? `${rawUsername}@pixeljinx.com` : '');
    const username = rawUsername || deriveUsername(email);
    const displayName = rawName || username;

    if (!email || !email.includes('@')) {
      throw new ProblemError(400, 'urn:shop:invalid-input', 'Invalid Email', 'Please provide a valid email address.');
    }
    if (displayName.length < 2 || displayName.length > 60) {
      throw new ProblemError(400, 'urn:shop:invalid-input', 'Invalid Display Name', 'Display name must be between 2 and 60 characters.');
    }
    if (password.length < 8) {
      throw new ProblemError(400, 'urn:shop:invalid-input', 'Weak Password', 'Password must be at least 8 characters long.');
    }

    const passwordHash = await bcrypt.hash(password, config.bcryptRounds);

    const created = await dbTopology.withWriteClient(res, async (client) => {
      await client.query('BEGIN');
      try {
        const exists = await client.query(
          'SELECT 1 FROM users WHERE lower(email) = $1 OR lower(username) = $2 LIMIT 1',
          [email, username],
        );
        if (exists.rowCount && exists.rowCount > 0) {
          // If username collided on different email, disambiguate username
          const emailExists = await client.query('SELECT 1 FROM users WHERE lower(email) = $1', [email]);
          if (emailExists.rowCount && emailExists.rowCount > 0) {
            throw new ProblemError(
              409,
              'urn:shop:account-exists',
              'Account Already Exists',
              'An account already exists for this email address.',
            );
          }
        }
        const finalUsername =
          exists.rowCount && exists.rowCount > 0
            ? `${username}_${Math.random().toString(36).slice(2, 6)}`
            : username;

        const ins = await client.query<{
          id: string;
          username: string;
          email: string;
          display_name: string;
          role: 'customer' | 'admin';
        }>(
          `INSERT INTO users (username, email, display_name, password_hash, role)
           VALUES ($1, $2, $3, $4, 'customer')
           RETURNING id, username, email, display_name, role`,
          [finalUsername, email, displayName, passwordHash],
        );
        const lsnRes = await client.query<{ lsn: string }>('SELECT pg_current_wal_lsn()::text AS lsn');
        await client.query('COMMIT');
        return { result: ins.rows[0], writeLsn: lsnRes.rows[0]?.lsn };
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      }
    });

    const token = signToken(created);
    res.status(201).json({
      token,
      expires_in: config.jwtExpiresInSeconds,
      user: {
        id: Number(created.id),
        username: created.username,
        email: created.email,
        name: created.display_name,
        role: created.role,
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/login', async (req, res, next) => {
  try {
    const identifier = String(req.body?.email ?? req.body?.username ?? '')
      .trim()
      .toLowerCase();
    const password = String(req.body?.password ?? '');

    if (!identifier || !password) {
      throw new ProblemError(
        400,
        'urn:shop:invalid-credentials',
        'Missing Credentials',
        'Email/username and password are required.',
      );
    }

    // Notice: Login is a pure READ against replicated users table, so users can
    // still sign in and inspect their order history during Primary DB outage!
    const user = await dbTopology.withReadClient(
      res,
      req.header('x-min-lsn'),
      async (client) => {
        const q = await client.query<{
          id: string;
          username: string;
          email: string;
          display_name: string;
          password_hash: string;
          role: 'customer' | 'admin';
        }>(
          `SELECT id, username, email, display_name, password_hash, role
           FROM users
           WHERE lower(email) = $1 OR lower(username) = $1
           LIMIT 1`,
          [identifier],
        );
        return q.rows[0] ?? null;
      },
    );

    if (!user) {
      throw new ProblemError(
        401,
        'urn:shop:invalid-credentials',
        'Invalid Credentials',
        'Email or password is incorrect.',
      );
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      throw new ProblemError(
        401,
        'urn:shop:invalid-credentials',
        'Invalid Credentials',
        'Email or password is incorrect.',
      );
    }

    const token = signToken(user);
    res.json({
      token,
      expires_in: config.jwtExpiresInSeconds,
      user: {
        id: Number(user.id),
        username: user.username,
        email: user.email,
        name: user.display_name,
        role: user.role,
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', requireAuth, async (req, res, next) => {
  try {
    const uid = Number(req.user!.sub);
    const data = await dbTopology.withReadClient(
      res,
      req.header('x-min-lsn'),
      async (client) => {
        const q = await client.query<{
          id: string;
          username: string;
          email: string;
          display_name: string;
          role: 'customer' | 'admin';
          order_count: string;
        }>(
          `SELECT
             u.id, u.username, u.email, u.display_name, u.role,
             (SELECT COUNT(*)::text FROM orders o WHERE o.user_id = u.id AND o.status = 'confirmed') AS order_count
           FROM users u
           WHERE u.id = $1`,
          [uid],
        );
        return q.rows[0] ?? null;
      },
    );
    if (!data) {
      throw new ProblemError(404, 'urn:shop:user-not-found', 'Account Not Found', 'User record no longer exists.');
    }
    res.json({
      user: {
        id: Number(data.id),
        username: data.username,
        email: data.email,
        name: data.display_name,
        role: data.role,
        order_count: Number(data.order_count),
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.put('/profile', requireAuth, async (req, res, next) => {
  try {
    const uid = Number(req.user!.sub);
    const name = String(req.body?.name ?? '').trim();
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const currentPassword = String(req.body?.currentPassword ?? '');
    const newPassword = String(req.body?.newPassword ?? '');

    if (name.length < 2 || name.length > 60 || !email.includes('@') || !currentPassword) {
      throw new ProblemError(400, 'urn:shop:invalid-input', 'Invalid Profile Details', 'Valid name, email, and current password are required.');
    }
    if (newPassword && newPassword.length < 8) {
      throw new ProblemError(400, 'urn:shop:invalid-input', 'Weak New Password', 'New password must be at least 8 characters.');
    }

    const updated = await dbTopology.withWriteClient(res, async (client) => {
      await client.query('BEGIN');
      try {
        const cur = await client.query<{
          id: string;
          username: string;
          password_hash: string;
          role: 'customer' | 'admin';
        }>('SELECT id, username, password_hash, role FROM users WHERE id = $1 FOR UPDATE', [uid]);
        const row = cur.rows[0];
        if (!row) {
          throw new ProblemError(404, 'urn:shop:user-not-found', 'Account Not Found', 'User not found.');
        }

        const ok = await bcrypt.compare(currentPassword, row.password_hash);
        if (!ok) {
          throw new ProblemError(401, 'urn:shop:invalid-password', 'Incorrect Current Password', 'Your current password is incorrect.');
        }

        const conflict = await client.query(
          'SELECT 1 FROM users WHERE lower(email) = $1 AND id <> $2',
          [email, uid],
        );
        if (conflict.rowCount && conflict.rowCount > 0) {
          throw new ProblemError(409, 'urn:shop:email-in-use', 'Email Already In Use', 'That email address is already registered to another account.');
        }

        const nextHash = newPassword
          ? await bcrypt.hash(newPassword, config.bcryptRounds)
          : row.password_hash;

        const upd = await client.query<{
          id: string;
          username: string;
          email: string;
          display_name: string;
          role: 'customer' | 'admin';
        }>(
          `UPDATE users
           SET display_name = $1, email = $2, password_hash = $3, updated_at = now()
           WHERE id = $4
           RETURNING id, username, email, display_name, role`,
          [name, email, nextHash, uid],
        );
        const lsnRes = await client.query<{ lsn: string }>('SELECT pg_current_wal_lsn()::text AS lsn');
        await client.query('COMMIT');
        return { result: upd.rows[0], writeLsn: lsnRes.rows[0]?.lsn };
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      }
    });

    const token = signToken(updated);
    res.json({
      token,
      user: {
        id: Number(updated.id),
        username: updated.username,
        email: updated.email,
        name: updated.display_name,
        role: updated.role,
      },
    });
  } catch (err) {
    next(err);
  }
});
