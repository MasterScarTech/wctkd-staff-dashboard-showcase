/*
 * The ONLY file to edit when pointing the dashboard at a Supabase project.
 * These values are public by design (they ship to every browser); Row Level Security in
 * supabase/schema.sql is what protects the data. NEVER put a service_role / secret key here.
 *
 * SUPABASE_URL       Project Settings > API > Project URL
 * SUPABASE_ANON_KEY  Project Settings > API Keys > Publishable key (sb_publishable_...)
 *                    (the legacy "anon" JWT also works)
 * TURNSTILE_SITE_KEY Cloudflare Turnstile site key for the "I am human" check on sign-in, password reset
 *                    and change password. EMPTY = CAPTCHA OFF. Turning it on also needs the secret key in
 *                    Supabase (Authentication > Attack Protection) and two CSP additions (DEPLOY.md).
 * IDLE_SIGNOUT_MINUTES  idle LOCK per role, in minutes without activity (on any of the person's tabs on this
 *                    device; also checked when the app is reopened). After this, owner / head / admin see a
 *                    password-only lock screen; the aal2 session stays. Staff are never locked. Admin values
 *                    below 720 (12 h) are raised to 720 by js/auth.js. Full sign-out or the 30-day session
 *                    limit still require 2-step on the next sign-in (the owner, Oct 6 2026).
 * SITE_URL           informational only. Invite and password-reset links always return to the address
 *                    the app was opened from, so they must be listed under Supabase > Authentication >
 *                    URL Configuration > Redirect URLs (see DEPLOY.md).
 */
window.WCT_CONFIG = {
  SUPABASE_URL: 'https://YOUR_PROJECT_REF.supabase.co',
  SUPABASE_ANON_KEY: 'YOUR_SUPABASE_PUBLISHABLE_KEY',
  SITE_URL: 'https://staff.example.com',
  TURNSTILE_SITE_KEY: 'YOUR_TURNSTILE_SITE_KEY',   // public site key, widget "World Class Staff" (managed); '' = CAPTCHA off
  IDLE_SIGNOUT_MINUTES: { owner: 720, head_instructor: 720, administrator: 720 },   // 12 h lock; staff: none
};
