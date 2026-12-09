// POST /api/waitlist  { email, form?, heard?, utm_*?, ref?, lang?, consent?, invite?, hp?, t? }
//   Adds the email (or fills in "heard" / consent for an email already on the
//   list). A valid email always gets { ok: true, code, position }: the
//   person's own referral code and their place in the queue. The same answer
//   shape comes back for new and existing emails.
//   Queue place = sign-up order, moved up REFERRAL_BOOST places for each
//   friend who joined with their code.
// GET /api/waitlist?format=csv  with  Authorization: Bearer <EXPORT_TOKEN>
//   Downloads the list as CSV.

interface D1Stmt { bind(...v: unknown[]): D1Stmt; run(): Promise<unknown>; all<T>(): Promise<{ results: T[] }>; first<T>(): Promise<T | null> }
interface Env { DB: { prepare(sql: string): D1Stmt }; EXPORT_TOKEN?: string }
type Ctx = { request: Request; env: Env };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const HEARD = new Set(["tiktok", "instagram", "friend", "search", "other"]);
const CODE = /^[a-z0-9]{6,12}$/;
export const REFERRAL_BOOST = 50;
// No 0/o/1/l/i, so a code read aloud or retyped still works.
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
function newCode(): string {
  const b = crypto.getRandomValues(new Uint8Array(7));
  return Array.from(b, (x) => ALPHABET[x % ALPHABET.length]).join("");
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const clip = (v: unknown, n: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null);

function refHost(v: unknown): string | null {
  const s = clip(v, 500);
  if (!s) return null;
  try { return new URL(s).hostname.slice(0, 100) || null; } catch { return null; }
}

export async function onRequestPost({ request, env }: Ctx): Promise<Response> {
  if (!(request.headers.get("content-type") || "").includes("application/json")) return json({ ok: false, error: "bad_request" }, 415);
  let b: Record<string, unknown>;
  try { b = await request.json(); } catch { return json({ ok: false, error: "bad_request" }, 400); }
  if (!b || typeof b !== "object") return json({ ok: false, error: "bad_request" }, 400);

  const email = typeof b.email === "string" ? b.email.trim().toLowerCase() : "";
  if (email.length > 254 || !EMAIL.test(email)) return json({ ok: false, error: "invalid_email" }, 400);

  // Bots: a filled hidden field, or a form sent within a second of the page
  // loading. Pretend it worked and store nothing.
  if (clip(b.hp, 200) || (typeof b.t === "number" && b.t < 1000)) return json({ ok: true });

  const heard = typeof b.heard === "string" && HEARD.has(b.heard) ? b.heard : null;
  const consent = b.consent === true ? 1 : 0;
  const invite = typeof b.invite === "string" && CODE.test(b.invite.trim().toLowerCase()) ? b.invite.trim().toLowerCase() : null;
  const country = clip(request.headers.get("cf-ipcountry"), 2);
  // Consent only ever goes from 0 to 1 here; leaving is by email (see privacy page).
  await env.DB.prepare(
    `INSERT INTO signups (email, created_at, form, heard, utm_source, utm_medium, utm_campaign, utm_content, referrer, country, lang, consent, code, invited_by)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
     ON CONFLICT(email) DO UPDATE SET heard = COALESCE(excluded.heard, signups.heard),
       consent = MAX(signups.consent, excluded.consent),
       code = COALESCE(signups.code, excluded.code)`,
  ).bind(
    email, new Date().toISOString(), clip(b.form, 20), heard,
    clip(b.utm_source, 60), clip(b.utm_medium, 60), clip(b.utm_campaign, 60), clip(b.utm_content, 60),
    refHost(b.ref), country, clip(b.lang, 20), consent, newCode(), invite,
  ).run();
  return json({ ok: true, ...(await place(env, email)) });
}

// The person's referral code and queue place. Friends who signed up with
// your code move you up; you never go above #1. A self-referral (your own
// code on your own sign-up) can't happen: the code only exists after you join.
async function place(env: Env, email: string): Promise<{ code: string | null; position: number | null }> {
  const me = await env.DB.prepare(
    `SELECT code,
       (SELECT COUNT(*) FROM signups o WHERE o.created_at <= s.created_at) AS joined,
       (SELECT COUNT(*) FROM signups f WHERE f.invited_by = s.code AND f.email <> s.email) AS friends
     FROM signups s WHERE email = ?1`,
  ).bind(email).first<{ code: string | null; joined: number; friends: number }>();
  if (!me) return { code: null, position: null };
  return { code: me.code, position: Math.max(1, me.joined - REFERRAL_BOOST * me.friends) };
}

const csvCell = (v: unknown) => {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // keep spreadsheets from running it as a formula
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export async function onRequestGet({ request, env }: Ctx): Promise<Response> {
  const auth = request.headers.get("authorization") || "";
  if (!env.EXPORT_TOKEN || auth !== `Bearer ${env.EXPORT_TOKEN}`) return json({ ok: false }, 401);
  const cols = ["email", "created_at", "form", "heard", "utm_source", "utm_medium", "utm_campaign", "utm_content", "referrer", "country", "lang", "consent", "code", "invited_by", "friends"];
  const { results } = await env.DB.prepare(`SELECT ${cols.slice(0, -1).map((c) => "s." + c).join(", ")},
       (SELECT COUNT(*) FROM signups f WHERE f.invited_by = s.code AND f.email <> s.email) AS friends
     FROM signups s ORDER BY s.created_at`).all<Record<string, unknown>>();
  const body = [cols.join(","), ...results.map((r) => cols.map((c) => csvCell(r[c])).join(","))].join("\n") + "\n";
  return new Response(body, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="waitlist.csv"', "cache-control": "no-store" } });
}
