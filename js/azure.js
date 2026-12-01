// 🎯 Azure 발음 평가 (소리 단위 채점)
// - 토큰: Supabase Edge Function 'push' 의 ?speech=1 (Azure 키는 서버에만 보관)
// - SDK: 필요할 때만 불러옴 (약 550KB, 한 번 받으면 폰에 저장됨)
// - 실패하면 호출한 쪽이 기존 아이폰 받아쓰기 방식으로 돌아감
import { CONFIG } from "./config.js";
import { DB } from "./db.js";

const SDK_URL = "https://cdn.jsdelivr.net/npm/microsoft-cognitiveservices-speech-sdk@1.52.0/distrib/browser/microsoft.cognitiveservices.speech.sdk.bundle-min.js";
export const AZ_PASS = 60;          // 통과 기준: 발음 종합 점수 (0~100). 아이 목소리를 고려해 너그럽게 시작
let sdkP = null, tok = null, offUntil = 0;

export const azureReady = () => DB.mode === "cloud" && !DB.sandbox && !!DB.user && Date.now() > offUntil && navigator.onLine;
export const azureOff = (ms = 10 * 60e3) => { offUntil = Date.now() + ms; };

function loadSdk() {
  if (window.SpeechSDK) return Promise.resolve(window.SpeechSDK);
  if (!sdkP) {
    sdkP = new Promise((ok, no) => {
      const s = document.createElement("script");
      s.src = SDK_URL; s.async = true;
      s.onload = () => (window.SpeechSDK ? ok(window.SpeechSDK) : no(new Error("sdk")));
      s.onerror = () => no(new Error("sdk"));
      document.head.appendChild(s);
    }).catch((e) => { sdkP = null; throw e; });
  }
  return sdkP;
}

async function getToken() {
  if (tok && tok.exp > Date.now() + 60e3) return tok;
  const { data } = await DB.client.auth.getSession();
  const r = await fetch(`${CONFIG.SUPABASE_URL}/functions/v1/push?speech=1`, {
    headers: { Authorization: `Bearer ${data.session?.access_token || ""}` },
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.token) { const e = new Error(j.error || "token"); e.setup = r.status === 501; throw e; }
  tok = { token: j.token, region: j.region, exp: Date.now() + 9 * 60e3 };   // Azure 토큰은 10분 유효
  return tok;
}

// 앱 시작 때 미리 준비 (첫 발음에서 기다리지 않도록)
export function warmAzure() {
  if (!azureReady()) return;
  loadSdk().then(getToken).catch(() => {});
}

// 말하기 1회 채점. 마이크를 열기 전에 실패하면 err.early = true (기존 방식으로 바로 대체 가능)
export async function assess({ reference, timeoutMs = 8000, onInterim, ctrl }) {
  let sdk, t;
  try { [sdk, t] = await Promise.all([loadSdk(), getToken()]); }
  catch (e) { e.early = true; throw e; }
  const cfg = sdk.SpeechConfig.fromAuthorizationToken(t.token, t.region);
  cfg.speechRecognitionLanguage = "en-US";
  cfg.setProperty(sdk.PropertyId.SpeechServiceConnection_InitialSilenceTimeoutMs, String(Math.min(timeoutMs, 8000)));
  cfg.setProperty(sdk.PropertyId.Speech_SegmentationSilenceTimeoutMs, "800");   // 말을 멈추고 0.8초면 채점
  const audio = sdk.AudioConfig.fromDefaultMicrophoneInput();
  const rec = new sdk.SpeechRecognizer(cfg, audio);
  const pa = new sdk.PronunciationAssessmentConfig(reference,
    sdk.PronunciationAssessmentGradingSystem.HundredMark, sdk.PronunciationAssessmentGranularity.Phoneme, true);
  pa.applyTo(rec);
  rec.recognizing = (_, e) => { try { onInterim?.(e.result.text); } catch {} };
  if (ctrl) ctrl.stop = () => {};   // 말을 멈추면 자동으로 끝남 (중간에 끊으면 채점이 사라지므로 기다림)
  let result;
  try {
    result = await new Promise((ok, no) => {
      const guard = setTimeout(() => no(new Error("watchdog")), timeoutMs + 6000);
      rec.recognizeOnceAsync((r) => { clearTimeout(guard); ok(r); }, (err) => { clearTimeout(guard); no(new Error(String(err))); });
    });
  } finally { try { rec.close(); } catch {} }
  if (result.reason === sdk.ResultReason.NoMatch) throw new Error("no-speech");
  if (result.reason === sdk.ResultReason.Canceled) {
    const d = sdk.CancellationDetails.fromResult(result);
    const msg = String(d.errorDetails || d.reason || "canceled");
    if (/permission|NotAllowed|microphone/i.test(msg)) throw new Error("not-allowed");
    if (/401|403|auth/i.test(msg)) tok = null;
    throw new Error("azure: " + msg);
  }
  const json = JSON.parse(result.properties.getProperty(sdk.PropertyId.SpeechServiceResponse_JsonResult) || "{}");
  const nb = json.NBest?.[0] || {};
  const P = nb.PronunciationAssessment || {};
  const words = (nb.Words || []).map((x) => ({
    word: x.Word,
    acc: x.PronunciationAssessment?.AccuracyScore ?? 0,
    error: x.PronunciationAssessment?.ErrorType || "None",
    phonemes: (x.Phonemes || []).map((p) => ({ p: p.Phoneme, acc: p.PronunciationAssessment?.AccuracyScore ?? 0 })),
  }));
  return {
    transcript: result.text || nb.Display || "",
    pron: Math.round(P.PronScore ?? 0), acc: Math.round(P.AccuracyScore ?? 0),
    flu: Math.round(P.FluencyScore ?? 0), comp: Math.round(P.CompletenessScore ?? 0), words,
  };
}

// 약한 소리 → 한글 팁
const TIPS = {
  th: "th — 혀끝을 윗니 사이에 살짝 물고 바람을 내보내요", dh: "th — 혀끝을 이 사이에 두고 '드' 소리를 울려요",
  r: "r — 혀를 입천장에 닿지 않게 뒤로 말아요", l: "l — 혀끝을 윗니 뒤에 붙여요",
  f: "f — 윗니로 아랫입술을 살짝 물고 바람을 내요", v: "v — 윗니로 아랫입술을 물고 '브' 소리를 울려요",
  z: "z — '즈'처럼 벌이 윙윙하듯 울려요", sh: "sh — 입술을 동그랗게 내밀고 '쉬'",
  ch: "ch — 입술을 내밀고 짧게 '취'", jh: "j — 입술을 내밀고 '쥐'",
  ae: "a — 입을 옆으로 크게 벌리고 '애'", er: "er — 혀를 말고 '얼'",
  ng: "ng — 코로 '응' 소리를 내며 끝내요", w: "w — 입술을 동그랗게 모았다가 '우-'",
  b: "b — 입술을 붙였다 터뜨려요", p: "p — 입술을 붙였다 바람과 함께 터뜨려요",
  s: "s — 이 사이로 바람을 '스-'", t: "t — 혀끝으로 윗니 뒤를 톡",
};
export function weakest(az) {
  const words = az.words.filter((w) => w.error !== "Insertion");
  const missing = words.filter((w) => w.error === "Omission").map((w) => w.word);
  const weak = words.filter((w) => w.error !== "Omission" && w.acc < AZ_PASS).sort((a, b) => a.acc - b.acc);
  let tip = "";
  for (const w of weak) {
    const ph = [...w.phonemes].sort((a, b) => a.acc - b.acc)[0];
    if (ph && ph.acc < 60 && TIPS[ph.p]) { tip = `"${w.word}"의 ${TIPS[ph.p]}`; break; }
  }
  return { missing, weak: weak.map((w) => w.word), tip };
}
