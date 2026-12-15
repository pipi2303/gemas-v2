import webpush from 'web-push';
import { getAllPushSubscriptions, deletePushSubscription } from './jemaatConsent.js';
import { logger } from './logger.js';

function isConfigured() {
  return !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY && process.env.VAPID_EMAIL);
}

export function vapidPublicKey(): string {
  return process.env.VAPID_PUBLIC_KEY?.trim() || '';
}

export async function sendPushToAll(payload: { title: string; body: string; url?: string }) {
  if (!isConfigured()) { logger.warn('Web Push: VAPID belum dikonfigurasi, notifikasi dilewati'); return { sent: 0, failed: 0 }; }

  webpush.setVapidDetails(
    `mailto:${process.env.VAPID_EMAIL}`,
    process.env.VAPID_PUBLIC_KEY!,
    process.env.VAPID_PRIVATE_KEY!,
  );

  const subs = await getAllPushSubscriptions();
  let sent = 0, failed = 0;

  await Promise.allSettled(subs.map(async sub => {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify(payload),
      );
      sent++;
    } catch (err: any) {
      if (err?.statusCode === 410) await deletePushSubscription(sub.endpoint); // subscription expired
      else logger.warn('Push gagal', { endpoint: sub.endpoint.slice(-20), error: String(err?.message) });
      failed++;
    }
  }));

  return { sent, failed };
}
