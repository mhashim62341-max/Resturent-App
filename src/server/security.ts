import crypto from 'node:crypto';
import path from 'node:path';
import type { Request, Response, NextFunction } from 'express';
import { db } from '../db/index.ts';
import { platformAuditLogs } from '../db/schema.ts';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string | null | undefined): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  try {
    const keyBuffer = Buffer.from(keyHex, 'hex');
    const derived = crypto.scryptSync(password, salt, 64);
    if (keyBuffer.length !== derived.length) return false;
    return crypto.timingSafeEqual(keyBuffer, derived);
  } catch {
    return false;
  }
}

export function generateOpaqueToken(prefix = 'rf_tok'): string {
  return `${prefix}_${crypto.randomBytes(32).toString('base64url')}`;
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function sanitizeFilename(name: string): string {
  const base = path.basename(name).replace(/[^a-zA-Z0-9._-]/g, '_');
  return base.slice(0, 120) || 'file';
}

export function resolveSafeUploadPath(baseDir: string, storedFilename: string): string {
  const resolvedBase = path.resolve(baseDir);
  const target = path.resolve(resolvedBase, path.basename(storedFilename));
  if (!target.startsWith(resolvedBase + path.sep)) {
    throw new Error('Invalid file path');
  }
  return target;
}

const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(options: { windowMs: number; max: number; keyPrefix: string }) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${options.keyPrefix}:${ip}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      rateBuckets.set(key, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }
    if (bucket.count >= options.max) {
      res.status(429).json({ error: 'Too many requests. Please try again shortly.' });
      return;
    }
    bucket.count += 1;
    next();
  };
}

export async function writeAuditLog(params: {
  actorUserId?: number | null;
  restaurantId?: number | null;
  branchId?: number | null;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  reference?: string;
  metadata?: Record<string, unknown>;
  ipAddress?: string;
}) {
  try {
    const safeMetadata: Record<string, unknown> = {};
    if (params.metadata) {
      for (const [k, v] of Object.entries(params.metadata)) {
        const lower = k.toLowerCase();
        if (lower.includes('password') || lower.includes('token') || lower.includes('secret')) {
          continue;
        }
        safeMetadata[k] = v;
      }
    }
    await db.insert(platformAuditLogs).values({
      actorUserId: params.actorUserId ?? null,
      restaurantId: params.restaurantId ?? null,
      branchId: params.branchId ?? null,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId != null ? String(params.entityId) : '',
      reference: params.reference ?? '',
      metadataJson: safeMetadata,
      ipAddress: params.ipAddress ?? '',
    });
  } catch (err) {
    console.error('Audit log insert failed:', err);
  }
}
