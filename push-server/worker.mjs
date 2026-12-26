import { DurableObject } from 'cloudflare:workers';
import { buildPushPayload } from '@block65/webcrypto-web-push';
import { nextDelivery, notificationFor } from './planner.mjs';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const base64url = /^[A-Za-z0-9_-]+$/;
const within = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const empty = status => new Response(null, { status });

function validSubscription(subscription) {
  try {
    const endpoint = new URL(subscription.endpoint);
    return endpoint.origin === 'https://fcm.googleapis.com'
      && !endpoint.username && !endpoint.password
      && endpoint.pathname.startsWith('/fcm/send/')
      && [subscription.keys.p256dh, subscription.keys.auth].every(key =>
        typeof key === 'string' && key.length <= 128 && base64url.test(key));
  } catch {
    return false;
  }
}

function validState(state) {
  const settings = state?.settings;
  if (!settings || typeof settings.exact !== 'boolean' || typeof settings.quarterHour !== 'boolean'
    || !within(state.revision, 0, Number.MAX_SAFE_INTEGER) || !validSubscription(state.subscription)) return false;
  const schedule = globalThis.ParkingSchedule;
  const validWindow = settings.range === undefined
    ? within(settings.day, 0, 6) && within(settings.start, 0, 1439)
      && within(settings.end, 0, 1439) && within(schedule.endDay(settings), 0, 6) && schedule.weeklyDuration(settings) > 0
    : schedule.validRange(settings.range);
  if (!validWindow) return false;
  const hasSlots = settings.slots !== undefined;
  const slots = hasSlots ? settings.slots : settings.times;
  if (!Array.isArray(slots) || slots.length !== 3) return false;
  // Older clients may still sync saved slots outside the 24-hour window.
  // The planner ignores those slots without dropping their other reminders or SOS.
  const validSlot = hasSlots ? (slot) => schedule.validReminder(settings, slot, Infinity) : (slot) => within(slot, 0, 1439);
  if (!slots.every(slot => slot === null || validSlot(slot))) return false;
  const now = schedule.currentMinute();
  if (state.parkedAt === null) return state.sosFrom === null;
  return within(state.parkedAt, 0, now + 2) && within(state.sosFrom, state.parkedAt, now + 2);
}

async function readBody(request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const bytes = new Uint8Array(4096);
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (size + value.length > bytes.length) {
      await reader.cancel();
      return null;
    }
    bytes.set(value, size);
    size += value.length;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes.subarray(0, size)));
  } catch {
    return null;
  }
}

export default {
  async fetch(request, env) {
    if (request.headers.get('Origin') !== env.APP_ORIGIN) return empty(403);
    const cors = {
      'Access-Control-Allow-Origin': env.APP_ORIGIN,
      'Access-Control-Allow-Methods': 'GET, PUT, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Cache-Control': 'no-store',
      Vary: 'Origin',
    };
    const path = new URL(request.url).pathname;
    let response;
    if (request.method === 'OPTIONS') response = empty(204);
    else if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY || !env.VAPID_SUBJECT) response = empty(503);
    else if (path === '/config' && request.method === 'GET') {
      response = Response.json({ publicKey: env.VAPID_PUBLIC_KEY });
    } else if (path.startsWith('/device/') && uuid.test(path.slice(8)) && ['PUT', 'POST', 'DELETE'].includes(request.method)) {
      const device = env.PUSH_DEVICES.get(env.PUSH_DEVICES.idFromName(path.slice(8)));
      response = await device.fetch(request);
    } else response = empty(404);
    const headers = new Headers(response.headers);
    for (const [key, value] of Object.entries(cors)) headers.set(key, value);
    return new Response(response.body, { status: response.status, headers });
  },
};

export class PushDevice extends DurableObject {
  async fetch(request) {
    const token = request.headers.get('Authorization')?.slice(7);
    if (!request.headers.get('Authorization')?.startsWith('Bearer ')
      || !token || !uuid.test(token.slice(0, 36)) || !uuid.test(token.slice(36))) return empty(401);
    const next = request.method === 'PUT' ? await readBody(request) : null;
    if (request.method === 'PUT' && !validState(next)) return empty(400);
    return this.ctx.blockConcurrencyWhile(async () => {
      const previous = await this.ctx.storage.get('device');
      if (previous && previous.token !== token) return empty(403);
      if (request.method === 'DELETE') {
        await this.ctx.storage.deleteAlarm();
        await this.ctx.storage.delete('device');
        return empty(204);
      }
      if (request.method === 'POST') {
        if (!previous) return empty(404);
        const now = Date.now();
        if (previous.lastTestAt && previous.lastTestAt + 60_000 > now) return empty(429);
        previous.lastTestAt = now;
        previous.test = { due: now + 30_000, expires: now + 150_000, event: { kind: 'test', time: now } };
        await this.saveAlarm(previous);
        return Response.json({ due: previous.test.due });
      }
      if (previous && next.revision < previous.state.revision) return empty(204);
      const device = { ...previous, token, state: next, lastTime: previous?.lastTime ?? null };
      await this.plan(device);
      return Response.json({ due: device.next?.due ?? null, kind: device.next?.event.kind ?? null });
    });
  }

  async plan(device) {
    device.next = nextDelivery(device.state, Date.now(), device.lastTime ?? -Infinity);
    await this.saveAlarm(device);
  }

  pending(device) {
    if (!device.test) return device.next;
    if (!device.next) return device.test;
    return device.next.due <= device.test.due ? device.next : device.test;
  }

  async saveAlarm(device) {
    const pending = this.pending(device);
    await this.ctx.storage.put('device', device);
    if (pending) await this.ctx.storage.setAlarm(pending.due);
    else await this.ctx.storage.deleteAlarm();
    console.info('push_schedule', { kind: pending?.event.kind ?? null, due: pending?.due ?? null });
  }

  async alarm() {
    await this.ctx.blockConcurrencyWhile(async () => {
      const device = await this.ctx.storage.get('device');
      if (!device) return;
      const pending = this.pending(device);
      if (!pending) return;
      const now = Date.now();
      const { due, expires, event } = pending;
      if (now < due) {
        await this.ctx.storage.setAlarm(due);
        return;
      }
      if (now < expires) {
        const subscription = device.state.subscription;
        const payload = await buildPushPayload({
          data: notificationFor(event),
          options: {
            ttl: Math.max(0, Math.floor((expires - now) / 1000)),
            urgency: event.kind === 'sos' ? 'high' : 'normal',
          },
        }, subscription, {
          subject: this.env.VAPID_SUBJECT,
          publicKey: this.env.VAPID_PUBLIC_KEY,
          privateKey: this.env.VAPID_PRIVATE_KEY,
        });
        const response = await fetch(subscription.endpoint, {
          ...payload, redirect: 'error', signal: AbortSignal.timeout(8000),
        });
        console.info('push_delivery', { kind: event.kind, status: response.status, due });
        if ([404, 410].includes(response.status)) {
          await this.ctx.storage.delete('device');
          return;
        }
        if (!response.ok && (response.status === 429 || response.status >= 500)) {
          throw new Error('Temporary delivery failure');
        }
        if (!response.ok) console.warn('Push service rejected a notification', response.status);
      } else console.info('push_expired', { kind: event.kind, due });
      if (event.kind === 'test') {
        device.test = null;
        await this.saveAlarm(device);
      } else {
        device.lastTime = event.time;
        await this.plan(device);
      }
    });
  }
}
