import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  passwordResetTokens,
  restaurantMemberships,
  restaurants,
  restaurantServices,
  roles,
  sessions,
  subscriptionPlans,
  users,
} from '../../db/schema.ts';
import {
  generateOpaqueToken,
  hashPassword,
  hashToken,
  rateLimit,
  verifyPassword,
  writeAuditLog,
} from '../security.ts';
import { requireAuth, resolveUserFromToken, type AuthRequest } from '../middleware/auth.ts';
import { provisionRestaurantDefaults } from '../tenantProvisioner.ts';

const router = Router();

const authLimiter = rateLimit({ windowMs: 60_000, max: 30, keyPrefix: 'auth' });

async function createDbSession(userId: number, ip: string, userAgent: string) {
  const rawToken = generateOpaqueToken('rf_sess');
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + 7 * 24 * 3600_000);
  const [sess] = await db
    .insert(sessions)
    .values({
      userId,
      tokenHash,
      ipAddress: ip,
      userAgent: userAgent.slice(0, 200),
      expiresAt,
    })
    .returning();
  return { rawToken, sessionId: sess.id, expiresAt };
}

async function buildSessionProfile(userId: number) {
  const userRows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  const user = userRows[0];
  if (!user) return null;

  const memberships = await db
    .select({
      membership: restaurantMemberships,
      restaurant: restaurants,
      role: roles,
    })
    .from(restaurantMemberships)
    .innerJoin(restaurants, eq(restaurantMemberships.restaurantId, restaurants.id))
    .leftJoin(roles, eq(restaurantMemberships.roleId, roles.id))
    .where(
      and(
        eq(restaurantMemberships.userId, userId),
        eq(restaurantMemberships.status, 'active'),
        isNull(restaurants.deletedAt)
      )
    );

  const enrichedTenants = [];
  for (const m of memberships) {
    const svcs = await db
      .select()
      .from(restaurantServices)
      .where(eq(restaurantServices.restaurantId, m.restaurant.id));
    const serviceMap: Record<string, boolean> = {};
    for (const s of svcs) serviceMap[s.serviceKey] = s.enabled;

    enrichedTenants.push({
      restaurantId: m.restaurant.id,
      name: m.restaurant.name,
      slug: m.restaurant.slug,
      status: m.restaurant.status,
      currency: m.restaurant.currency,
      timezone: m.restaurant.timezone,
      taxRate: Number(m.restaurant.taxRate),
      serviceChargeRate: Number(m.restaurant.serviceChargeRate),
      taxInclusive: m.restaurant.taxInclusive,
      onboardingCompleted: m.restaurant.onboardingCompleted,
      onboardingStep: m.restaurant.onboardingStep,
      isDemo: m.restaurant.isDemo,
      baseRole: m.membership.baseRole,
      defaultBranchId: m.membership.defaultBranchId,
      roleName: m.role?.name ?? m.membership.baseRole,
      permissions: m.membership.baseRole === 'owner' ? ['*'] : (m.role?.permissionsJson ?? []),
      services: serviceMap,
    });
  }

  return {
    user: {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      phone: user.phone,
      platformRole: user.platformRole,
      status: user.status,
      emailVerified: user.emailVerified,
      isDemo: user.isDemo,
    },
    tenants: enrichedTenants,
  };
}

// Register a new Restaurant Owner + Workspace
const registerSchema = z.object({
  fullName: z.string().min(2).max(100),
  email: z.string().email(),
  password: z.string().min(8).max(128),
  phone: z.string().max(30).optional().default(''),
  restaurantName: z.string().min(2).max(120).optional(),
});

router.post('/register', authLimiter, async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid registration data', details: parsed.error.flatten() });
    return;
  }

  const email = parsed.data.email.trim().toLowerCase();
  const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  if (existing.length > 0) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }

  try {
    const result = await db.transaction(async (tx) => {
      const configuredSuperAdmin = (process.env['SUPER_ADMIN_EMAIL'] || '').trim().toLowerCase();
      const existingAdmins = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.platformRole, 'super_admin'), eq(users.isDemo, false)))
        .limit(1);

      const isSuperAdmin =
        (configuredSuperAdmin && configuredSuperAdmin === email) || existingAdmins.length === 0;

      const [createdUser] = await tx
        .insert(users)
        .values({
          email,
          fullName: parsed.data.fullName.trim(),
          phone: parsed.data.phone,
          passwordHash: hashPassword(parsed.data.password),
          platformRole: isSuperAdmin ? 'super_admin' : 'user',
          status: 'active',
          emailVerified: false,
          lastLoginAt: new Date(),
        })
        .returning();

      if (parsed.data.restaurantName) {
        const baseSlug = parsed.data.restaurantName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 48) || 'restaurant';
        const slug = `${baseSlug}-${crypto.randomBytes(2).toString('hex')}`;
        const starterPlan = await tx
          .select()
          .from(subscriptionPlans)
          .where(eq(subscriptionPlans.code, 'professional'))
          .limit(1);

        const [rest] = await tx
          .insert(restaurants)
          .values({
            name: parsed.data.restaurantName.trim(),
            slug,
            ownerUserId: createdUser.id,
            email,
            phone: parsed.data.phone,
            currency: 'PKR',
            timezone: 'Asia/Karachi',
            country: 'Pakistan',
            status: 'trial',
            onboardingStep: 2,
            onboardingCompleted: false,
          })
          .returning();

        await provisionRestaurantDefaults(tx as unknown as typeof db, {
          restaurantId: rest.id,
          ownerUserId: createdUser.id,
          planId: starterPlan[0]?.id,
        });
      }

      return createdUser;
    });

    const session = await createDbSession(result.id, req.ip || '', req.headers['user-agent'] || '');
    await writeAuditLog({
      actorUserId: result.id,
      action: 'auth.register',
      entityType: 'user',
      entityId: result.id,
      ipAddress: req.ip || '',
    });

    const profile = await buildSessionProfile(result.id);
    res.status(201).json({ token: session.rawToken, ...profile });
  } catch (err) {
    console.error('Registration error:', err);
    res.status(500).json({ error: 'Registration failed. Please try again.' });
  }
});

// Login with email & password
const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

router.post('/login', authLimiter, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }

  const email = parsed.data.email.trim().toLowerCase();
  const rows = await db.select().from(users).where(eq(users.email, email)).limit(1);
  const user = rows[0];

  if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  if (user.status === 'suspended') {
    res.status(403).json({ error: 'Account is suspended. Contact platform administration.' });
    return;
  }

  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
  const session = await createDbSession(user.id, req.ip || '', req.headers['user-agent'] || '');

  await writeAuditLog({
    actorUserId: user.id,
    action: 'auth.login',
    entityType: 'user',
    entityId: user.id,
    ipAddress: req.ip || '',
  });

  const profile = await buildSessionProfile(user.id);
  res.json({ token: session.rawToken, ...profile });
});

// Sync Firebase Google Sign-In user & return profile
router.post('/firebase-sync', authLimiter, async (req, res) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing Firebase ID token' });
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  const authUser = await resolveUserFromToken(token);
  if (!authUser) {
    res.status(401).json({ error: 'Invalid Firebase ID token' });
    return;
  }
  await writeAuditLog({
    actorUserId: authUser.id,
    action: 'auth.firebase_login',
    entityType: 'user',
    entityId: authUser.id,
    ipAddress: req.ip || '',
  });
  const profile = await buildSessionProfile(authUser.id);
  res.json(profile);
});

// Development Demo Mode quick sign-in (only for isDemo=true accounts when DEMO_MODE !== 'false')
router.post('/demo-login', authLimiter, async (req, res) => {
  if (process.env['DEMO_MODE'] === 'false') {
    res.status(403).json({ error: 'Demo mode is disabled in this environment.' });
    return;
  }
  const roleSchema = z.object({
    demoEmail: z.enum([
      'superadmin@restoforge.demo',
      'owner@saffronhearth.demo',
      'manager@saffronhearth.demo',
      'staff@saffronhearth.demo',
      'owner@lahoreterrace.demo',
    ]),
  });
  const parsed = roleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid demo persona' });
    return;
  }

  const rows = await db
    .select()
    .from(users)
    .where(and(eq(users.email, parsed.data.demoEmail), eq(users.isDemo, true)))
    .limit(1);
  const demoUser = rows[0];
  if (!demoUser) {
    res.status(404).json({ error: 'Demo accounts not initialized yet.' });
    return;
  }

  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, demoUser.id));
  const session = await createDbSession(demoUser.id, req.ip || '', req.headers['user-agent'] || '');
  const profile = await buildSessionProfile(demoUser.id);
  res.json({ token: session.rawToken, ...profile });
});

router.get('/me', requireAuth, async (req: AuthRequest, res) => {
  const profile = await buildSessionProfile(req.authUser!.id);
  if (!profile) {
    res.status(404).json({ error: 'User not found' });
    return;
  }
  res.json(profile);
});

router.post('/logout', requireAuth, async (req: AuthRequest, res) => {
  if (req.authUser?.sessionId) {
    await db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(eq(sessions.id, req.authUser.sessionId));
  }
  await writeAuditLog({
    actorUserId: req.authUser!.id,
    action: 'auth.logout',
    entityType: 'user',
    entityId: req.authUser!.id,
    ipAddress: req.ip || '',
  });
  res.json({ ok: true });
});

// Active Sessions & Revocation
router.get('/sessions', requireAuth, async (req: AuthRequest, res) => {
  const rows = await db
    .select({
      id: sessions.id,
      ipAddress: sessions.ipAddress,
      userAgent: sessions.userAgent,
      expiresAt: sessions.expiresAt,
      revokedAt: sessions.revokedAt,
      createdAt: sessions.createdAt,
    })
    .from(sessions)
    .where(eq(sessions.userId, req.authUser!.id))
    .orderBy(desc(sessions.createdAt))
    .limit(20);
  res.json({ sessions: rows, currentSessionId: req.authUser?.sessionId ?? null });
});

router.post('/sessions/:sessionId/revoke', requireAuth, async (req: AuthRequest, res) => {
  const sessionId = Number(req.params['sessionId']);
  if (!Number.isInteger(sessionId) || sessionId <= 0) {
    res.status(400).json({ error: 'Invalid session ID' });
    return;
  }
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.id, sessionId), eq(sessions.userId, req.authUser!.id)));
  res.json({ ok: true });
});

// Password Reset request & confirmation (generates secure hashed reset token)
router.post('/forgot-password', authLimiter, async (req, res) => {
  const parsed = z.object({ email: z.string().email() }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid email required' });
    return;
  }
  const email = parsed.data.email.trim().toLowerCase();
  const userRows = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (userRows[0]) {
    const rawReset = generateOpaqueToken('rf_rst');
    await db.insert(passwordResetTokens).values({
      userId: userRows[0].id,
      tokenHash: hashToken(rawReset),
      expiresAt: new Date(Date.now() + 3600_000),
    });
    // Email provider is modular/unconfigured in preview; never expose token in production logs
  }
  res.json({
    ok: true,
    message: 'If an account matches that email, password reset instructions apply once email delivery is configured.',
  });
});

router.post('/reset-password', authLimiter, async (req, res) => {
  const parsed = z
    .object({ token: z.string().min(10), newPassword: z.string().min(8).max(128) })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid reset token and new password (min 8 chars) required' });
    return;
  }
  const tokenHash = hashToken(parsed.data.token);
  const rows = await db
    .select()
    .from(passwordResetTokens)
    .where(and(eq(passwordResetTokens.tokenHash, tokenHash), isNull(passwordResetTokens.usedAt)))
    .limit(1);
  const record = rows[0];
  if (!record || record.expiresAt <= new Date()) {
    res.status(400).json({ error: 'Reset token is invalid or expired.' });
    return;
  }

  await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({ passwordHash: hashPassword(parsed.data.newPassword), updatedAt: new Date() })
      .where(eq(users.id, record.userId));
    await tx
      .update(passwordResetTokens)
      .set({ usedAt: new Date() })
      .where(eq(passwordResetTokens.id, record.id));
    await tx.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.userId, record.userId));
  });

  res.json({ ok: true });
});

export default router;
