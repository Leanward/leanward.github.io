// Leanward — reminders sender (ACC-5, PRD §12). A Supabase Edge Function with two callers:
//  * pg_cron, every 15 minutes, with the shared CRON_SECRET (setup: README.md, "Reminders"). It asks the
//    database which reminders are due (lw_reminders_claim, which also records them so none goes twice),
//    sends each with Web Push, and forgets phones Apple reports as gone.
//  * the app's "Send a test from the server" button (Settings › Reminders), with the person's own sign-in.
//    It sends a test reminder to that person's phones only, at most once a minute per phone, and returns
//    what Apple answered so the screen can say where a reminder gets lost.
// A push holds only which reminder it is; the words are fixed in the app's service worker (sw.js), and no
// health data ever leaves the database.
//
// Secrets (Supabase → Edge Functions → Secrets): VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT,
// CRON_SECRET. SUPABASE_URL and the server key are provided by Supabase itself.
import { send } from './webpush.mjs';

const env = (k: string) => Deno.env.get(k) ?? '';
const KINDS = new Set(['log', 'weigh', 'checkin']);
const ORIGINS = new Set(['https://leanward.github.io', 'http://localhost:8001']);
type Sub = { endpoint: string; p256dh: string; auth: string };

function serverHeaders(): Record<string, string> {
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  const h: Record<string, string> = { apikey: key, 'Content-Type': 'application/json' };
  if (key.startsWith('eyJ')) h.Authorization = `Bearer ${key}`;   // legacy JWT keys also go here
  return h;
}
async function rpc(name: string, args: Record<string, unknown> = {}) {
  const res = await fetch(`${env('SUPABASE_URL')}/rest/v1/rpc/${name}`, { method: 'POST', headers: serverHeaders(), body: JSON.stringify(args) });
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  return res.status === 204 ? null : res.json();
}
function vapid() {
  return { subject: env('VAPID_SUBJECT'), publicKey: env('VAPID_PUBLIC_KEY'), privateKey: env('VAPID_PRIVATE_KEY') };
}
// Sends to each phone, a few at a time; counts only, plus the push service's short reasons for refusals.
async function sendAll(list: (Sub & { kind: string | null })[]) {
  const v = vapid(), gone: string[] = [], statuses: number[] = [], reasons: string[] = [];
  let sent = 0, failed = 0;
  for (let i = 0; i < list.length; i += 20) {
    await Promise.all(list.slice(i, i + 20).map(async (d) => {
      try {
        const r = await send(d, d.kind == null ? null : JSON.stringify({ t: d.kind }), v, { withReason: true }) as { status: number; reason: string };
        statuses.push(r.status);
        if (r.status === 404 || r.status === 410) gone.push(d.endpoint);
        else if (r.status >= 200 && r.status < 300) sent++;
        else { failed++; if (r.reason) reasons.push(r.reason); }
      } catch (e) { failed++; statuses.push(0); reasons.push(String((e as Error).message || e).slice(0, 120)); }
    }));
  }
  if (gone.length) await rpc('lw_push_gone', { endpoints: gone });
  return { sent, gone: gone.length, failed, statuses, reasons };
}

function cors(req: Request): Record<string, string> {
  const o = req.headers.get('origin') ?? '';
  return ORIGINS.has(o) ? {
    'Access-Control-Allow-Origin': o, Vary: 'Origin',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
  } : {};
}

Deno.serve(async (req) => {
  const secret = env('CRON_SECRET');
  const v = vapid();
  if (!v.subject || !v.publicKey || !v.privateKey) return new Response('VAPID secrets missing', { status: 500 });

  // The 15-minute schedule.
  if (req.method === 'POST' && secret && req.headers.get('x-lw-cron') === secret) {
    const due: (Sub & { kind: string })[] = await rpc('lw_reminders_claim');
    const r = await sendAll(due.filter((d) => KINDS.has(d.kind)));
    // Counts and the push service's reasons only: no endpoints or user ids in the logs.
    return Response.json({ due: due.length, sent: r.sent, gone: r.gone, failed: r.failed, reasons: r.reasons });
  }

  // The app's test button.
  const h = cors(req);
  if (req.method === 'OPTIONS' && h['Access-Control-Allow-Origin']) return new Response(null, { status: 204, headers: h });
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (req.method === 'POST' && token && h['Access-Control-Allow-Origin']) {
    let body: { test?: boolean } = {};
    try { body = await req.json(); } catch (_e) { body = {}; }
    if (body.test === true) {
      const who = await fetch(`${env('SUPABASE_URL')}/auth/v1/user`, { headers: { apikey: serverHeaders().apikey, Authorization: `Bearer ${token}` } });
      const user = who.ok ? await who.json() : null;
      if (!user || !user.id) return Response.json({ error: 'Sign in again, then try the test.' }, { status: 401, headers: h });
      const phones: Sub[] = await rpc('lw_push_test_targets', { p_user: user.id });
      if (!phones.length) return Response.json({ phones: 0, sent: 0, gone: 0, failed: 0, statuses: [], note: 'none saved, or tested in the last minute' }, { headers: h });
      // Two pushes: A with no contents (nothing for the phone to decrypt), then B, the normal encrypted test.
      // If only A shows, the encryption is the problem; if neither, delivery to the phone is.
      const a = await sendAll(phones.map((p) => ({ ...p, kind: null })));
      await new Promise((ok) => setTimeout(ok, 4000));
      const r = await sendAll(phones.map((p) => ({ ...p, kind: 'test' })));
      return Response.json({ phones: phones.length, ...r, statuses: a.statuses.concat(r.statuses), detail: a.reasons.concat(r.reasons).join(' ') }, { headers: h });
    }
  }
  return new Response('Not found', { status: 404, headers: h });
});
