import type { Server as HttpServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { and, eq } from 'drizzle-orm';
import { resolveUserFromToken } from './middleware/auth.ts';
import { db } from '../db/index.ts';
import { restaurantMemberships } from '../db/schema.ts';

interface ClientMeta {
  ws: WebSocket;
  restaurantId?: number;
  trackingToken?: string;
}

const clients = new Set<ClientMeta>();

export function setupWebSocketServer(httpServer: HttpServer) {
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

  wss.on('connection', (ws) => {
    const meta: ClientMeta = { ws };
    clients.add(meta);

    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          token?: string;
          restaurantId?: number;
          trackingToken?: string;
        };

        if (msg.type === 'subscribe_tenant' && msg.token && msg.restaurantId) {
          const user = await resolveUserFromToken(msg.token);
          if (!user) {
            ws.send(JSON.stringify({ type: 'error', message: 'Unauthorized WebSocket subscription' }));
            return;
          }
          const mem = await db
            .select()
            .from(restaurantMemberships)
            .where(
              and(
                eq(restaurantMemberships.restaurantId, msg.restaurantId),
                eq(restaurantMemberships.userId, user.id),
                eq(restaurantMemberships.status, 'active')
              )
            )
            .limit(1);

          if (!mem[0]) {
            ws.send(JSON.stringify({ type: 'error', message: 'Forbidden tenant room' }));
            return;
          }
          meta.restaurantId = msg.restaurantId;
          meta.trackingToken = undefined;
          ws.send(JSON.stringify({ type: 'subscribed', restaurantId: msg.restaurantId }));
        } else if (msg.type === 'subscribe_tracking' && msg.trackingToken) {
          meta.trackingToken = msg.trackingToken;
          meta.restaurantId = undefined;
          ws.send(JSON.stringify({ type: 'subscribed_tracking', trackingToken: msg.trackingToken }));
        } else if (msg.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
        }
      } catch {
        // Ignore malformed messages
      }
    });

    ws.on('close', () => {
      clients.delete(meta);
    });
  });

  return wss;
}

export function broadcastToRestaurant(restaurantId: number, event: string, payload: unknown) {
  const serialized = JSON.stringify({ type: event, restaurantId, payload, ts: Date.now() });
  for (const client of clients) {
    if (client.restaurantId === restaurantId && client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(serialized);
    }
  }
}

export function broadcastOrderTracking(trackingToken: string, payload: unknown) {
  const serialized = JSON.stringify({ type: 'tracking:updated', trackingToken, payload, ts: Date.now() });
  for (const client of clients) {
    if (client.trackingToken === trackingToken && client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(serialized);
    }
  }
}
