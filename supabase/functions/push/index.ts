// =====================================================================
// 지후 English — 푸시 알림 발송 (Supabase Edge Function, 이름: push)
//  · 지후 독려: 매일 07:30, 21:00 (그날 학습을 아직 안 했을 때만)
//  · 부모 알림: 지후가 하루치를 통과하면 바로 / 21:00까지 안 했으면 한 번
//  · 대시보드 > Edge Functions > Deploy a new function > Via Editor 에 이 파일 전체를 붙여넣기
//  · 함수 설정에서 "Verify JWT" 는 끄기 (예약 실행이 JWT 없이 부르기 때문. 대신 비밀값으로 확인)
//  · 따로 넣을 비밀값 없음 — 알림 서명 키(VAPID)는 처음 실행할 때 스스로 만들어 DB에 보관
// =====================================================================
// @ts-nocheck — 대시보드에 붙여넣어 바로 배포하기 위해 타입 검사는 끔
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

// ── webpush core (표준 WebCrypto 만 사용: RFC 8291 암호화 + RFC 8292 VAPID) ──
const te = new TextEncoder();
const b64u = (buf) => {
  const a = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const unb64u = (s) => {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
};
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) { out.set(p, i); i += p.length; }
  return out;
};
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, len * 8));
}
async function generateVapidKeys() {
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return {
    privateJwk: await crypto.subtle.exportKey("jwk", kp.privateKey),
    publicKey: b64u(await crypto.subtle.exportKey("raw", kp.publicKey)),
  };
}
async function vapidAuth(endpoint, vapid, subject) {
  const head = b64u(te.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const body = b64u(te.encode(JSON.stringify({
    aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject,
  })));
  const key = await crypto.subtle.importKey("jwk", vapid.privateJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, te.encode(`${head}.${body}`));
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${vapid.publicKey}`;
}
async function encryptPayload(p256dh, authSecret, plaintext) {
  const uaPub = unb64u(p256dh), auth = unb64u(authSecret);
  const as = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPub = new Uint8Array(await crypto.subtle.exportKey("raw", as.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, as.privateKey, 256));
  const ikm = await hkdf(auth, shared, concat(te.encode("WebPush: info\0"), uaPub, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, te.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, te.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, concat(plaintext, new Uint8Array([2]))));
  return concat(salt, new Uint8Array([0, 0, 16, 0]), new Uint8Array([asPub.length]), asPub, ct);
}
async function sendPush(sub, message, vapid, subject) {
  const body = await encryptPayload(sub.p256dh, sub.auth, te.encode(JSON.stringify(message)));
  const res = await fetch(sub.endpoint, {
    method: "POST",
    headers: {
      "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream",
      TTL: "43200", Urgency: "high", Authorization: await vapidAuth(sub.endpoint, vapid, subject),
    },
    body,
  });
  return res.status;
}
// ── end core ──

const SUPA_URL = Deno.env.get("SUPABASE_URL")!;
const SECRET = (() => {
  try {
    const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
    return k.default || Object.values(k)[0];
  } catch { return null; }
})() || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const db = createClient(SUPA_URL, SECRET as string, { auth: { persistSession: false } });
const APP = "https://kstrikeouts.github.io/Jihoo_english/";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { ...CORS, "Content-Type": "application/json" } });

let vapidCache: any = null;
async function vapidKeys() {
  if (vapidCache) return vapidCache;
  const cur = await db.from("push_config").select("value").eq("key", "vapid").maybeSingle();
  if (cur.error) throw new Error("push_config: " + cur.error.message);
  if (cur.data) return (vapidCache = cur.data.value);
  const v = await generateVapidKeys();
  const ins = await db.from("push_config").insert({ key: "vapid", value: v });
  if (ins.error) { // 동시에 만들어진 경우 저장된 쪽을 사용
    const again = await db.from("push_config").select("value").eq("key", "vapid").single();
    return (vapidCache = again.data!.value);
  }
  return (vapidCache = v);
}

async function sendTo(subs: any[], message: any) {
  if (!subs.length) return 0;
  const vapid = await vapidKeys();
  let sent = 0;
  for (const s of subs) {
    try {
      const st = await sendPush(s, message, vapid, APP);
      if (st === 404 || st === 410) await db.from("push_subscriptions").delete().eq("endpoint", s.endpoint);
      else if (st >= 200 && st < 300) { sent++; await db.from("push_subscriptions").update({ last_ok_at: new Date().toISOString() }).eq("endpoint", s.endpoint); }
      else console.log("push status", st, s.endpoint.slice(0, 40));
    } catch (e) { console.log("push error", String(e)); }
  }
  return sent;
}

// ── 학습 상태 (한국 시간 기준) ──
const kst = (d = new Date()) => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 10);
const shortName = (n = "지후") => (n.length === 3 ? n.slice(1) : n);
async function learnerState(lid: string) {
  const { data } = await db.from("day_progress").select("day, status, passed_at").eq("learner_id", lid);
  const passed = (data || []).filter((r: any) => r.status === "passed" && r.passed_at);
  const today = kst();
  const dates = new Set(passed.map((r: any) => kst(new Date(r.passed_at))));
  let d = new Date(), streak = 0;
  if (!dates.has(today)) d = new Date(d.getTime() - 86400e3);
  while (dates.has(kst(d))) { streak++; d = new Date(d.getTime() - 86400e3); }
  const next = passed.length ? Math.max(...passed.map((r: any) => r.day)) + 1 : 1;
  return { doneToday: dates.has(today), next, streak, review: next % 6 === 0 };
}

async function remind(slot: "morning" | "night") {
  const { data: subs } = await db.from("push_subscriptions").select("*");
  const byLearner = new Map<string, any[]>();
  for (const s of subs || []) byLearner.set(s.learner_id, [...(byLearner.get(s.learner_id) || []), s]);
  let sent = 0;
  for (const [lid, list] of byLearner) {
    const st = await learnerState(lid);
    if (st.doneToday) continue;
    const { data: L } = await db.from("learners").select("name").eq("id", lid).maybeSingle();
    const name = shortName(L?.name);
    const kid = list.filter((s) => s.role === "kid"), parent = list.filter((s) => s.role === "parent");
    const dayTxt = st.review ? `복습 Day ${st.next} 🌟` : `Day ${st.next}`;
    if (slot === "morning") {
      sent += await sendTo(kid, {
        title: `☀️ 좋은 아침, ${name}!`,
        body: st.review ? `오늘은 ${dayTxt} — 지난 5일 단어를 확인해 보자!` : `오늘은 ${dayTxt} 단어 7개! 아침에 끝내면 하루가 가벼워 🦊`,
        url: APP + "index.html", tag: "je-remind",
      });
    } else {
      sent += await sendTo(kid, {
        title: st.streak >= 2 ? `🔥 연속 ${st.streak}일 기록이 끊기기 직전!` : `🦊 ${name}야, 오늘 영어 아직이야!`,
        body: `${dayTxt} — 자기 전에 15분만 하자. 끝내면 도장 쾅!`,
        url: APP + "index.html", tag: "je-remind",
      });
      sent += await sendTo(parent, {
        title: `📌 ${name}가 오늘 학습을 아직 안 했어요`,
        body: `${dayTxt} · 밤 9시 기준${st.streak >= 2 ? ` (연속 ${st.streak}일째 도전 중)` : ""}`,
        url: APP + "parent.html", tag: "je-parent-remind",
      });
    }
  }
  return sent;
}

async function passed(lid: string, day: number) {
  const { data: r } = await db.from("day_progress")
    .select("kind, started_at, passed_at, first_correct, first_total, test_rounds")
    .eq("learner_id", lid).eq("day", day).maybeSingle();
  const { data: L } = await db.from("learners").select("name").eq("id", lid).maybeSingle();
  const { data: subs } = await db.from("push_subscriptions").select("*").eq("learner_id", lid).eq("role", "parent");
  const name = shortName(L?.name);
  const parts: string[] = [];
  if (r?.started_at && r?.passed_at) {
    const min = Math.round((Date.parse(r.passed_at) - Date.parse(r.started_at)) / 60000);
    if (min > 0 && min < 180) parts.push(`걸린 시간 ${min}분`);
  }
  if (r?.first_total) parts.push(r.first_correct === r.first_total ? "🎯 한 번에 다 맞힘!" : `첫 시도 ${r.first_correct}/${r.first_total} 정답`);
  const review = r?.kind === "review" || day % 6 === 0;
  return sendTo(subs || [], {
    title: review ? `🌟 ${name}가 복습 Day ${day} 통과!` : `✅ ${name}가 Day ${day} 통과!`,
    body: parts.join(" · ") || "오늘 학습을 끝냈어요 🎉",
    url: APP + "parent.html", tag: `je-pass-${day}`,
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const url = new URL(req.url);
    if (req.method === "GET") {
      if (url.searchParams.has("vapid")) return json({ publicKey: (await vapidKeys()).publicKey });
      if (url.searchParams.has("speech")) { // Azure 발음 평가용 10분짜리 토큰 (로그인한 가족만)
        const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
        const { data, error } = await db.auth.getUser(jwt);
        if (error || !data.user) return json({ error: "로그인이 필요해요" }, 401);
        const key = Deno.env.get("AZURE_SPEECH_KEY"), region = Deno.env.get("AZURE_SPEECH_REGION") || "koreacentral";
        if (!key) return json({ error: "AZURE_SPEECH_KEY 가 설정되지 않았어요" }, 501);
        if (/^https?:/i.test(key.trim())) return json({ error: "AZURE_SPEECH_KEY 에 키 대신 주소가 들어가 있어요" }, 501);
        const r = await fetch(`https://${region}.api.cognitive.microsoft.com/sts/v1.0/issueToken`, {
          method: "POST", headers: { "Ocp-Apim-Subscription-Key": key, "Content-Length": "0" },
        });
        if (!r.ok) return json({ error: `Azure 토큰 발급 실패 (${r.status})` }, 502);
        return json({ token: await r.text(), region });
      }
      return json({ ok: true });
    }
    const body = await req.json().catch(() => ({}));
    const secret = req.headers.get("x-push-secret");
    if (secret) { // 예약 실행·통과 트리거 (DB 에서 호출)
      const ok = await db.rpc("je_push_secret_ok", { p: secret });
      if (ok.error || ok.data !== true) return json({ error: "forbidden" }, 403);
      if (body.type === "remind") return json({ sent: await remind(body.slot === "night" ? "night" : "morning") });
      if (body.type === "passed") return json({ sent: await passed(body.learner_id, Number(body.day)) });
      return json({ error: "unknown type" }, 400);
    }
    if (body.type === "test") { // 앱의 "테스트 알림" 버튼 — 로그인한 본인 기기로만
      const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      const { data, error } = await db.auth.getUser(jwt);
      if (error || !data.user) return json({ error: "로그인이 필요해요" }, 401);
      const { data: subs } = await db.from("push_subscriptions").select("*").eq("user_id", data.user.id);
      const sent = await sendTo(subs || [], {
        title: "🔔 알림 테스트", body: "알림이 잘 와요! 이 기기로 지후 English 알림을 받아요.",
        url: APP + (body.role === "kid" ? "index.html" : "parent.html"), tag: "je-test",
      });
      return json({ sent, devices: (subs || []).length });
    }
    return json({ error: "bad request" }, 400);
  } catch (e) {
    console.log("push fn error", String(e));
    return json({ error: String(e) }, 500);
  }
});
