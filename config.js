// Synchronisation entre appareils (facultatif).
// Colle ici l'adresse de ton projet Supabase et sa clé publique
// (Settings > API Keys : clé « publishable » sb_publishable_... ou ancienne clé « anon »).
// Cette clé est faite pour être publique : ce sont les règles de sécurité de la base
// (script supabase-setup.sql) qui empêchent quiconque de lire tes données.
// Tu peux aussi laisser vide et saisir ces deux valeurs dans l'app (Profil > Synchronisation).
export const SYNC_CONFIG = {
  url: 'https://jjvughizpwqcdnaanche.supabase.co',
  key: 'sb_publishable_7dYEdNLMhGZxXphzkAZOAQ_0Ia2Q2z8',
};

// Rappels (notifications) : clé publique VAPID. Publique par nature ; la clé privée
// associée reste uniquement dans la fonction Supabase « forge-reminders ».
export const PUSH_PUBLIC_KEY = 'BNiBUVPhbeVRzPu2HBpC2sCcU3cRUSlb2ycNHmrn9Wtz09MmouoKrfgSSg9pZyIZt18jdrefj3_wA7oUg8M2BZI';
