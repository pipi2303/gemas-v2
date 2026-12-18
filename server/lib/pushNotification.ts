import * as webpush from 'web-push';
import { getAllPushSubscriptions, getPushSubscriptionsBySectors, deletePushSubscription } from './jemaatConsent.js';
import { logger } from './logger.js';

function isConfigured() {
  return !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY && process.env.VAPID_EMAIL);
}

export function vapidPublicKey(): string {
  return process.env.VAPID_PUBLIC_KEY?.trim() || '';
}

async function sendPushToSubs(subs: { endpoint: string; p256dh: string; auth: string }[], payload: { title: string; body: string; url?: string }) {
  if (!isConfigured()) { logger.warn('Web Push: VAPID belum dikonfigurasi, notifikasi dilewati'); return { sent: 0, failed: 0 }; }

  webpush.setVapidDetails(
    `mailto:${process.env.VAPID_EMAIL}`,
    process.env.VAPID_PUBLIC_KEY!,
    process.env.VAPID_PRIVATE_KEY!,
  );

  let sent = 0, failed = 0;
  await Promise.allSettled(subs.map(async sub => {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify(payload),
      );
      sent++;
    } catch (err: any) {
      if (err?.statusCode === 410) await deletePushSubscription(sub.endpoint);
      else logger.warn('Push gagal', { endpoint: sub.endpoint.slice(-20), error: String(err?.message) });
      failed++;
    }
  }));
  return { sent, failed };
}

export async function sendPushToAll(payload: { title: string; body: string; url?: string }) {
  return sendPushToSubs(await getAllPushSubscriptions(), payload);
}

export async function sendPushToSectors(payload: { title: string; body: string; url?: string }, sectorIds?: string[]) {
  return sendPushToSubs(await getPushSubscriptionsBySectors(sectorIds), payload);
}
