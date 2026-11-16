// 🔔 푸시 알림 켜기/끄기 (아이폰: 홈 화면에 추가한 앱에서만 가능, iOS 16.4+)
// 서버: Supabase Edge Function 'push' + supabase/push.sql
import { CONFIG } from "./config.js";
import { DB } from "./db.js";

const FN = () => `${CONFIG.SUPABASE_URL}/functions/v1/push`;
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
export const standalone = () => window.navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
const ON = "je.push.on";
const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} };

const b64u = (buf) => {
  const a = new Uint8Array(buf); let s = "";
  for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const unb64u = (s) => {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
};

// 'local' 체험 모드 | 'unsupported' 이 브라우저 불가 | 'need-install' 홈 화면 추가 필요
// 'denied' 거부됨 | 'on' 켜짐 | 'off' 꺼짐
export function pushState() {
  if (DB.mode !== "cloud") return "local";
  if (!("serviceWorker" in navigator)) return "unsupported";
  if (isIOS && !standalone()) return "need-install";
  if (!("PushManager" in window) || !("Notification" in window)) return isIOS ? "need-install" : "unsupported";
  if (Notification.permission === "denied") return "denied";
  if (Notification.permission === "granted" && lsGet(ON) === "1") return "on";
  return "off";
}

export async function enablePush(role) {
  const perm = await Notification.requestPermission();
  if (perm !== "granted") {
    throw new Error(perm === "denied"
      ? "알림이 꺼져 있어요. 아이폰 설정 → 알림 → 지후 English 에서 '알림 허용'을 켜 주세요."
      : "알림 허용을 눌러 주세요.");
  }
  const reg = await navigator.serviceWorker.ready;
  let publicKey;
  try {
    const r = await fetch(`${FN()}?vapid=1`);
    if (!r.ok) throw new Error();
    ({ publicKey } = await r.json());
  } catch { throw new Error("알림 서버가 아직 준비되지 않았어요 (Supabase 에 push 기능 배포 필요)"); }
  let sub = await reg.pushManager.getSubscription();
  if (sub && sub.options?.applicationServerKey && b64u(sub.options.applicationServerKey) !== publicKey) { await sub.unsubscribe(); sub = null; }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64u(publicKey) });
  const j = sub.toJSON();
  const { error } = await DB.client.from("push_subscriptions").upsert({
    endpoint: j.endpoint, user_id: DB.user.id, learner_id: DB.learner.id, role,
    p256dh: j.keys.p256dh, auth: j.keys.auth, ua: navigator.userAgent.slice(0, 200), updated_at: new Date().toISOString(),
  }, { onConflict: "endpoint" });
  if (error) {
    throw new Error(/relation|schema cache|does not exist/i.test(error.message)
      ? "알림 기능이 아직 설정되지 않았어요 (Supabase 에서 push.sql 실행 필요)" : error.message);
  }
  lsSet(ON, "1"); lsSet("je.push.role", role);
}

export async function disablePush() {
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      await DB.client.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
      await sub.unsubscribe();
    }
  } finally { lsSet(ON, null); }
}

export async function testPush(role) {
  const { data } = await DB.client.auth.getSession();
  const r = await fetch(FN(), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token || ""}` },
    body: JSON.stringify({ type: "test", role }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "테스트 알림을 보내지 못했어요");
  return j;
}
