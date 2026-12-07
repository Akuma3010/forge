// Rappels de repas : notifications envoyées par le serveur Supabase seulement si
// rien n'a été noté pour ce repas. Cet appareil s'abonne aux notifications et
// envoie ses réglages (heures, repas, fuseau horaire) au serveur.
import * as db from './db.js';
import * as sync from './sync.js';
import { PUSH_PUBLIC_KEY } from './config.js';

export const DEFAULT_MEALS = {
  breakfast: { on: true, time: '09:30' },
  lunch: { on: true, time: '13:30' },
  snack: { on: false, time: '17:00' },
  dinner: { on: true, time: '21:00' },
};
let settings = { enabled: false, meals: structuredClone(DEFAULT_MEALS) };

export async function load() {
  const saved = await db.getKV('reminders');
  if (saved) settings = { ...settings, ...saved, meals: { ...DEFAULT_MEALS, ...(saved.meals || {}) } };
  return settings;
}
export const get = () => settings;
const save = () => db.setKV('reminders', settings);

const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

// 'ok' | 'install' (iPhone : installer l'app sur l'écran d'accueil) | 'unsupported' | 'denied'
export function support() {
  if (!PUSH_PUBLIC_KEY) return 'unsupported';
  if (isIOS() && !isStandalone()) return 'install';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  return 'ok';
}

function keyBytes(b64) {
  const s = b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64.length % 4)) % 4);
  return Uint8Array.from(atob(s), c => c.charCodeAt(0));
}
const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Paris';

async function sendToServer(sub) {
  await sync.rpc('save_push_subscription', { sub: sub.toJSON(), settings: { meals: settings.meals }, tz: timeZone() });
}

// À appeler depuis un toucher de l'utilisateur (obligatoire sur iPhone)
export async function enable() {
  if (!sync.isLoggedIn()) throw new Error('Connecte d’abord la synchronisation (Profil > Synchronisation)');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications refusées : autorise-les dans Réglages > Notifications > Forge');
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(PUSH_PUBLIC_KEY) });
  await sendToServer(sub);
  settings.enabled = true;
  settings.endpoint = sub.endpoint;
  await save();
}

export async function disable() {
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      await sync.rpc('delete_push_subscription', { endpoint: sub.endpoint }).catch(() => {});
      await sub.unsubscribe().catch(() => {});
    }
  } finally {
    settings.enabled = false;
    delete settings.endpoint;
    await save();
  }
}

// Changement d'heure ou de repas : on enregistre et on prévient le serveur
export async function setMeal(meal, patch) {
  settings.meals[meal] = { ...settings.meals[meal], ...patch };
  await save();
  if (!settings.enabled) return;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub) await sendToServer(sub);
}

// Notification locale pour vérifier que l'affichage fonctionne sur cet appareil
export async function test() {
  const reg = await navigator.serviceWorker.ready;
  await reg.showNotification('Forge', { body: 'Les rappels fonctionnent sur cet appareil.', icon: './icon-192.png', tag: 'forge-test' });
}
