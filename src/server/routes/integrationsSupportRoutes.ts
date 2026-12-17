import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  messageTemplates,
  notifications,
  platformAuditLogs,
  supportMessages,
  supportTickets,
  uploadedFiles,
  users,
  whatsappSettings,
} from '../../db/schema.ts';
import { requireAuth, requireTenantAccess, type AuthRequest } from '../middleware/auth.ts';
import { resolveSafeUploadPath, sanitizeFilename, writeAuditLog } from '../security.ts';

const router = Router({ mergeParams: true });
router.use(requireAuth);

const UPLOAD_ROOT = path.resolve(process.cwd(), 'uploads');

// ============================================================================
// WHATSAPP BUSINESS INTEGRATION (HONEST DISCONNECTED STATE & SECRET PROTECTION)
// ============================================================================

router.get('/whatsapp', requireTenantAccess({ service: 'whatsapp' }), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const rows = await db
    .select({
      id: whatsappSettings.id,
      restaurantId: whatsappSettings.restaurantId,
      providerName: whatsappSettings.providerName,
      phoneNumberId: whatsappSettings.phoneNumberId,
      businessAccountId: whatsappSettings.businessAccountId,
      isConfigured: whatsappSettings.isConfigured,
      connectionStatus: whatsappSettings.connectionStatus,
      updatedAt: whatsappSettings.updatedAt,
    })
    .from(whatsappSettings)
    .where(eq(whatsappSettings.restaurantId, restaurantId))
    .limit(1);

  const templates = await db
    .select()
    .from(messageTemplates)
    .where(eq(messageTemplates.restaurantId, restaurantId));

  res.json({ settings: rows[0] ?? null, templates });
});

router.put(
  '/whatsapp',
  requireTenantAccess({ permission: 'settings:manage', service: 'whatsapp' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const parsed = z
      .object({
        providerName: z.string().min(2).max(60).default('Meta Cloud API'),
        phoneNumberId: z.string().max(100).optional().default(''),
        businessAccountId: z.string().max(100).optional().default(''),
        accessToken: z.string().max(500).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid WhatsApp configuration' });
      return;
    }

    const hasCreds = Boolean(parsed.data.phoneNumberId && parsed.data.accessToken);
    const updateData: Record<string, unknown> = {
      providerName: parsed.data.providerName,
      phoneNumberId: parsed.data.phoneNumberId,
      businessAccountId: parsed.data.businessAccountId,
      isConfigured: hasCreds,
      connectionStatus: hasCreds ? 'connected' : 'disconnected',
      updatedAt: new Date(),
    };
    if (parsed.data.accessToken) {
      updateData['accessTokenSecret'] = parsed.data.accessToken;
    }

    await db
      .insert(whatsappSettings)
      .values({
        restaurantId,
        providerName: parsed.data.providerName,
        phoneNumberId: parsed.data.phoneNumberId,
        businessAccountId: parsed.data.businessAccountId,
        isConfigured: hasCreds,
        connectionStatus: hasCreds ? 'connected' : 'disconnected',
        accessTokenSecret: parsed.data.accessToken ?? '',
      })
      .onConflictDoUpdate({
        target: whatsappSettings.restaurantId,
        set: updateData,
      });

    await writeAuditLog({
      actorUserId: req.authUser!.id,
      restaurantId,
      action: 'whatsapp.settings.updated',
      entityType: 'whatsapp_settings',
      entityId: restaurantId,
    });

    res.json({ ok: true, isConfigured: hasCreds, connectionStatus: hasCreds ? 'connected' : 'disconnected' });
  }
);

router.put(
  '/whatsapp/templates/:templateId',
  requireTenantAccess({ permission: 'settings:manage', service: 'whatsapp' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const templateId = Number(req.params['templateId']);
    const parsed = z
      .object({
        bodyTemplate: z.string().min(5).max(1000),
        isActive: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!Number.isInteger(templateId) || !parsed.success) {
      res.status(400).json({ error: 'Invalid template update' });
      return;
    }

    const [updated] = await db
      .update(messageTemplates)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(and(eq(messageTemplates.id, templateId), eq(messageTemplates.restaurantId, restaurantId)))
      .returning();
    res.json({ template: updated });
  }
);

// ============================================================================
// IN-APP NOTIFICATIONS
// ============================================================================

router.get('/notifications', requireTenantAccess(), async (req: AuthRequest, res) => {
  const rows = await db
    .select()
    .from(notifications)
    .where(eq(notifications.restaurantId, req.tenant!.restaurant.id))
    .orderBy(desc(notifications.createdAt))
    .limit(40);
  res.json({ notifications: rows });
});

router.post('/notifications/read-all', requireTenantAccess(), async (req: AuthRequest, res) => {
  await db
    .update(notifications)
    .set({ isRead: true })
    .where(eq(notifications.restaurantId, req.tenant!.restaurant.id));
  res.json({ ok: true });
});

// ============================================================================
// SUPPORT TICKETS
// ============================================================================

router.get('/support', requireTenantAccess(), async (req: AuthRequest, res) => {
  const rows = await db
    .select()
    .from(supportTickets)
    .where(eq(supportTickets.restaurantId, req.tenant!.restaurant.id))
    .orderBy(desc(supportTickets.updatedAt));
  res.json({ tickets: rows });
});

router.post('/support', requireTenantAccess(), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const parsed = z
    .object({
      subject: z.string().min(4).max(160),
      category: z.string().min(2).max(50).default('technical'),
      priority: z.enum(['low', 'medium', 'high', 'urgent']).default('medium'),
      message: z.string().min(5).max(2000),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid support ticket payload' });
    return;
  }

  const created = await db.transaction(async (tx) => {
    const [ticket] = await tx
      .insert(supportTickets)
      .values({
        restaurantId,
        createdByUserId: req.authUser!.id,
        subject: parsed.data.subject,
        category: parsed.data.category,
        priority: parsed.data.priority,
        status: 'open',
      })
      .returning();

    await tx.insert(supportMessages).values({
      ticketId: ticket.id,
      senderUserId: req.authUser!.id,
      message: parsed.data.message,
      isInternalNote: false,
    });
    return ticket;
  });

  res.status(201).json({ ticket: created });
});

router.get('/support/:ticketId/messages', requireTenantAccess(), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const ticketId = Number(req.params['ticketId']);
  const tRows = await db
    .select()
    .from(supportTickets)
    .where(and(eq(supportTickets.id, ticketId), eq(supportTickets.restaurantId, restaurantId)))
    .limit(1);
  if (!tRows[0]) {
    res.status(404).json({ error: 'Support ticket not found' });
    return;
  }

  const msgs = await db
    .select({
      msg: supportMessages,
      senderName: users.fullName,
    })
    .from(supportMessages)
    .innerJoin(users, eq(supportMessages.senderUserId, users.id))
    .where(and(eq(supportMessages.ticketId, ticketId), eq(supportMessages.isInternalNote, false)))
    .orderBy(supportMessages.createdAt);

  res.json({ ticket: tRows[0], messages: msgs });
});

router.post('/support/:ticketId/reply', requireTenantAccess(), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const ticketId = Number(req.params['ticketId']);
  const parsed = z.object({ message: z.string().min(1).max(2000) }).safeParse(req.body);
  if (!Number.isInteger(ticketId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid reply' });
    return;
  }

  const tRows = await db
    .select()
    .from(supportTickets)
    .where(and(eq(supportTickets.id, ticketId), eq(supportTickets.restaurantId, restaurantId)))
    .limit(1);
  if (!tRows[0]) {
    res.status(404).json({ error: 'Ticket not found' });
    return;
  }

  await db.insert(supportMessages).values({
    ticketId,
    senderUserId: req.authUser!.id,
    message: parsed.data.message,
    isInternalNote: false,
  });
  await db.update(supportTickets).set({ updatedAt: new Date() }).where(eq(supportTickets.id, ticketId));
  res.json({ ok: true });
});

// ============================================================================
// TENANT AUDIT LOGS
// ============================================================================

router.get('/audit-logs', requireTenantAccess({ permission: 'settings:manage' }), async (req: AuthRequest, res) => {
  const rows = await db
    .select({
      log: platformAuditLogs,
      actorName: users.fullName,
      actorEmail: users.email,
    })
    .from(platformAuditLogs)
    .leftJoin(users, eq(platformAuditLogs.actorUserId, users.id))
    .where(eq(platformAuditLogs.restaurantId, req.tenant!.restaurant.id))
    .orderBy(desc(platformAuditLogs.createdAt))
    .limit(100);
  res.json({ logs: rows });
});

// ============================================================================
// SECURE FILE STORAGE (VALIDATED BASE64 UPLOADS WITH PATH CONFINEMENT)
// ============================================================================

const ALLOWED_MIMES: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
};

router.post('/uploads', requireTenantAccess(), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const parsed = z
    .object({
      category: z.enum(['logo', 'cover', 'menu_image', 'expense_receipt', 'supplier_doc']).default('menu_image'),
      originalName: z.string().min(1).max(160),
      mimeType: z.string().min(3).max(80),
      dataBase64: z.string().min(10).max(4_500_000), // ~3MB binary cap
    })
    .safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid upload payload or file too large (max 3MB)' });
    return;
  }

  const ext = ALLOWED_MIMES[parsed.data.mimeType];
  if (!ext) {
    res.status(400).json({ error: 'Unsupported file type. Allowed: JPEG, PNG, WebP, PDF.' });
    return;
  }

  const cleanBase64 = parsed.data.dataBase64.replace(/^data:[^;]+;base64,/, '');
  const buffer = Buffer.from(cleanBase64, 'base64');
  if (buffer.length === 0 || buffer.length > 3 * 1024 * 1024) {
    res.status(400).json({ error: 'File exceeds 3MB limit.' });
    return;
  }

  const tenantDir = path.resolve(UPLOAD_ROOT, `t_${restaurantId}`);
  fs.mkdirSync(tenantDir, { recursive: true });
  const storedFilename = `${crypto.randomUUID()}${ext}`;
  const targetPath = resolveSafeUploadPath(tenantDir, storedFilename);
  fs.writeFileSync(targetPath, buffer);

  const [record] = await db
    .insert(uploadedFiles)
    .values({
      restaurantId,
      uploadedByUserId: req.authUser!.id,
      category: parsed.data.category,
      originalName: sanitizeFilename(parsed.data.originalName),
      storedFilename,
      mimeType: parsed.data.mimeType,
      sizeBytes: buffer.length,
      storageDriver: 'local',
    })
    .returning();

  res.status(201).json({
    file: record,
    url: `/api/uploads/${restaurantId}/${storedFilename}`,
  });
});

export default router;
