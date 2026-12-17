import type { Request, Response, NextFunction } from 'express';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { adminAuth } from '../../lib/firebase-admin.ts';
import { db } from '../../db/index.ts';
import {
  restaurantMemberships,
  restaurants,
  restaurantServices,
  roles,
  sessions,
  subscriptions,
  users,
} from '../../db/schema.ts';
import { hashToken } from '../security.ts';
import type { PermissionKey, ServiceKey } from '../constants.ts';

export interface AuthenticatedUser {
  id: number;
  uid: string | null;
  email: string;
  fullName: string;
  platformRole: string;
  status: string;
  isDemo: boolean;
  sessionId?: number;
}

export interface TenantContext {
  restaurant: typeof restaurants.$inferSelect;
  membership: typeof restaurantMemberships.$inferSelect;
  permissions: string[];
  services: Record<string, boolean>;
  subscriptionStatus: string;
}

export interface AuthRequest extends Request {
  authUser?: AuthenticatedUser;
  tenant?: TenantContext;
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    const token = header.slice('Bearer '.length).trim();
    if (token) return token;
  }
  const cookieHeader = req.headers.cookie;
  if (cookieHeader) {
    for (const part of cookieHeader.split(';')) {
      const [k, ...rest] = part.trim().split('=');
      if (k === 'rf_session') {
        const val = decodeURIComponent(rest.join('='));
        if (val) return val;
      }
    }
  }
  return null;
}

export async function resolveUserFromToken(token: string): Promise<AuthenticatedUser | null> {
  // 1. Check opaque DB session tokens first
  if (token.startsWith('rf_sess_')) {
    const tokenHash = hashToken(token);
    const rows = await db
      .select({
        sessionId: sessions.id,
        user: users,
      })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(
        and(
          eq(sessions.tokenHash, tokenHash),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, new Date())
        )
      )
      .limit(1);

    const match = rows[0];
    if (!match || match.user.status === 'suspended') {
      return null;
    }
    return {
      id: match.user.id,
      uid: match.user.uid,
      email: match.user.email,
      fullName: match.user.fullName,
      platformRole: match.user.platformRole,
      status: match.user.status,
      isDemo: match.user.isDemo,
      sessionId: match.sessionId,
    };
  }

  // 2. Otherwise verify Firebase ID token cryptographically
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const email = (decoded.email ?? `${decoded.uid}@firebase.local`).toLowerCase();
    const displayName = decoded.name || email.split('@')[0] || 'RestoForge User';

    // Determine if this user should be bootstrapped as initial Super Admin
    const configuredSuperAdmin = (process.env['SUPER_ADMIN_EMAIL'] || '').trim().toLowerCase();
    const existingSuperAdmins = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.platformRole, 'super_admin'), eq(users.isDemo, false)))
      .limit(1);

    const existingByUidOrEmail = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    let dbUser = existingByUidOrEmail[0];
    if (!dbUser) {
      const shouldBeSuperAdmin =
        (configuredSuperAdmin && configuredSuperAdmin === email) ||
        existingSuperAdmins.length === 0;

      const inserted = await db
        .insert(users)
        .values({
          uid: decoded.uid,
          email,
          fullName: displayName,
          platformRole: shouldBeSuperAdmin ? 'super_admin' : 'user',
          emailVerified: Boolean(decoded.email_verified),
          status: 'active',
          lastLoginAt: new Date(),
        })
        .onConflictDoUpdate({
          target: users.email,
          set: {
            uid: decoded.uid,
            lastLoginAt: new Date(),
          },
        })
        .returning();
      dbUser = inserted[0];
    } else if (!dbUser.uid || dbUser.uid !== decoded.uid) {
      const updated = await db
        .update(users)
        .set({
          uid: decoded.uid,
          lastLoginAt: new Date(),
          emailVerified: Boolean(decoded.email_verified),
        })
        .where(eq(users.id, dbUser.id))
        .returning();
      dbUser = updated[0];
    }

    if (!dbUser || dbUser.status === 'suspended') {
      return null;
    }

    return {
      id: dbUser.id,
      uid: dbUser.uid,
      email: dbUser.email,
      fullName: dbUser.fullName,
      platformRole: dbUser.platformRole,
      status: dbUser.status,
      isDemo: dbUser.isDemo,
    };
  } catch {
    return null;
  }
}

export const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  try {
    const user = await resolveUserFromToken(token);
    if (!user) {
      res.status(401).json({ error: 'Invalid or expired session' });
      return;
    }
    req.authUser = user;
    next();
  } catch (err) {
    console.error('Auth verification error:', err);
    res.status(401).json({ error: 'Authentication failed' });
  }
};

export const requireSuperAdmin = (req: AuthRequest, res: Response, next: NextFunction) => {
  if (!req.authUser) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (req.authUser.platformRole !== 'super_admin') {
    res.status(403).json({ error: 'Forbidden: Super Admin privileges required' });
    return;
  }
  next();
};

export function requireTenantAccess(options?: {
  permission?: PermissionKey;
  service?: ServiceKey;
  allowSuspendedRead?: boolean;
}) {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const restaurantId = Number(req.params['restaurantId']);
    if (!Number.isInteger(restaurantId) || restaurantId <= 0) {
      res.status(400).json({ error: 'Invalid restaurant ID' });
      return;
    }

    try {
      const restRows = await db
        .select()
        .from(restaurants)
        .where(and(eq(restaurants.id, restaurantId), isNull(restaurants.deletedAt)))
        .limit(1);

      const restaurant = restRows[0];
      if (!restaurant) {
        res.status(404).json({ error: 'Restaurant not found' });
        return;
      }

      if (restaurant.status === 'suspended' && !options?.allowSuspendedRead) {
        res.status(403).json({ error: 'This restaurant account is currently suspended.' });
        return;
      }

      // Strict tenant isolation: user MUST hold an active membership for THIS restaurant
      const memRows = await db
        .select()
        .from(restaurantMemberships)
        .where(
          and(
            eq(restaurantMemberships.restaurantId, restaurantId),
            eq(restaurantMemberships.userId, req.authUser.id),
            eq(restaurantMemberships.status, 'active')
          )
        )
        .limit(1);

      const membership = memRows[0];
      if (!membership) {
        res.status(403).json({ error: 'Forbidden: You do not have access to this restaurant.' });
        return;
      }

      let permissions: string[] = [];
      if (membership.baseRole === 'owner') {
        permissions = ['*'];
      } else if (membership.roleId) {
        const roleRows = await db
          .select()
          .from(roles)
          .where(and(eq(roles.id, membership.roleId), eq(roles.restaurantId, restaurantId)))
          .limit(1);
        permissions = roleRows[0]?.permissionsJson ?? [];
      }

      if (
        options?.permission &&
        !permissions.includes('*') &&
        !permissions.includes(options.permission)
      ) {
        res.status(403).json({ error: `Forbidden: Missing permission ${options.permission}` });
        return;
      }

      const svcRows = await db
        .select()
        .from(restaurantServices)
        .where(eq(restaurantServices.restaurantId, restaurantId));

      const services: Record<string, boolean> = {};
      for (const s of svcRows) {
        services[s.serviceKey] = s.enabled;
      }

      if (options?.service && services[options.service] === false) {
        res.status(403).json({
          error: `Service '${options.service}' is disabled for this restaurant.`,
        });
        return;
      }

      const subRows = await db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.restaurantId, restaurantId))
        .limit(1);
      const subscriptionStatus = subRows[0]?.status ?? 'trial';

      if (
        (subscriptionStatus === 'expired' || subscriptionStatus === 'cancelled') &&
        req.method !== 'GET' &&
        !options?.allowSuspendedRead
      ) {
        res.status(402).json({
          error: 'Subscription expired. Please renew your plan to continue modifying records.',
        });
        return;
      }

      // Enforce branch-level restriction if staff membership specifies a defaultBranchId
      if (membership.baseRole === 'staff' && membership.defaultBranchId) {
        const requestedBranchId =
          Number(req.query['branchId'] ?? (req.body as Record<string, unknown> | undefined)?.['branchId']);
        if (
          Number.isInteger(requestedBranchId) &&
          requestedBranchId > 0 &&
          requestedBranchId !== membership.defaultBranchId
        ) {
          res.status(403).json({ error: 'Forbidden: Branch access restricted to your assigned branch.' });
          return;
        }
      }

      req.tenant = {
        restaurant,
        membership,
        permissions,
        services,
        subscriptionStatus,
      };
      next();
    } catch (err) {
      console.error('Tenant authorization error:', err);
      res.status(500).json({ error: 'Failed to verify restaurant access' });
    }
  };
}
