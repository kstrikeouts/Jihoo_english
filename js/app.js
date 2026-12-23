// 지후 English — 학생 앱
// 하루 흐름: 복습 → Day N 단어 7개 반복 학습 → 테스트(4지선다 + 스펠링) 전부 맞히면 통과 → 칭찬 씬
import { CONFIG } from "./config.js";
import { DB } from "./db.js";
import * as S from "./srs.js";
import { say, sayText, stopAll, fx, ListenPlayer, loadAudioManifest, mp3Count, mp3Url, hasMp3, preloadSay, setRecording, withTimeout } from "./audio.js";
import { canRecognize, listenOnce, scoreSpeech, scoreSentence, relaxedJudge, normalize, karaokeMatch } from "./speech.js";
import { ask } from "./ui.js";
import { celebrate } from "./celebrate.js";
import { pushState, enablePush } from "./push.js";
import { azureReady, azureOff, assess, weakest, warmAzure, AZ_PASS } from "./azure.js";

const $app = document.getElementById("app");
const $tabs = document.getElementById("tabs");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const LSget = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const LSset = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

const st = {
  words: [], byId: {}, progress: {}, sessions: [], days: {}, tab: "home",
  L: null,                 // 진행 중인 학습
  player: new ListenPlayer(), audioSession: null,
  listen: { list: "today", dir: "ek", repeat: 1, rate: 1, example: false, sleepMin: 0 },
  srBroken: false, wordBox: 1,
};

// ═════════════════════════ 시작 ═════════════════════════
async function boot() {
  await DB.init();
  DB.onSync = () => { const el = document.getElementById("sync"); if (el) el.textContent = syncText(); };
  if (DB.needsLogin()) return renderLogin();
  await start();
}

// 처음 한 번: 이 기기가 누구 것인지 고르기 (테스트 기기는 기록을 지후 계정에 올리지 않음)
function pickDevice() {
  return new Promise((resolve) => {
    $tabs.classList.add("hidden");
    $app.className = "app focus";
    $app.innerHTML = `<div class="login stack device-pick">
      <div class="logo">📱</div>
      <h1>이 기기는 누구 거예요?</h1>
      <p class="muted" style="text-align:center">처음 한 번만 골라요</p>
      <button class="btn dev" data-d="jihu"><b>🦊 지후 폰</b><small>학습 기록이 지후 계정에 저장돼요</small></button>
      <button class="btn ghost dev" data-d="test"><b>🧪 부모님 (테스트)</b><small>이 폰에만 저장돼요. 지후 기록에 섞이지 않아요</small></button></div>`;
    $app.onclick = (e) => {
      const b = e.target.closest("[data-d]");
      if (!b) return;
      $app.onclick = null;
      DB.setDevice(b.dataset.d);
      resolve(b.dataset.d);
    };
  });
}
async function switchDevice() {
  const toTest = DB.device !== "test";
  const ok = await ask(toTest
    ? "이 기기를 '부모님(테스트)'로 바꿀까요? 앞으로 이 폰의 학습은 지후 기록에 저장되지 않아요."
    : "이 기기를 '지후 폰'으로 바꿀까요? 앞으로 이 폰의 학습이 지후 기록으로 저장돼요.", "바꾸기", "취소");
  if (!ok) return;
  DB.setDevice(toTest ? "test" : "jihu");
  location.reload();
}

async function start() {
  if (DB.mode === "cloud" && !DB.device) await pickDevice();
  DB.useDevice();
  try { await DB.loadLearner(); } catch (e) { return renderError(e.message); }
  warmAzure();   // 발음 평가 준비 (실패해도 기존 방식으로 동작)
  const mig = DB.localSummary();
  if (mig) {
    const what = mig.passed ? `Day ${mig.lastDay}까지 통과 기록(단어 ${mig.words}개)` : `단어 ${mig.words}개 학습 기록`;
    if (await ask(`이 폰에 저장된 ${what}이 있어요. 지후 계정으로 옮길까요?`, "옮기기", "새로 시작")) await DB.migrateLocal();
    else DB.skipMigration();
  }
  const [lists, sents] = await Promise.all([
    Promise.all(CONFIG.WORD_FILES.map((f) => fetch(f).then((r) => r.json()))),
    fetch("data/sentences.json").then((r) => r.json()).catch(() => ({ weeks: [] })),
    loadAudioManifest(),
  ]);
  st.words = lists.flatMap((l) => l.words);
  st.byId = Object.fromEntries(st.words.map((w) => [w.id, w]));
  // ✍️ 문장 Day: 문장을 '단어'와 같은 모양으로 (소리·문장 만들기·말하기 화면 재사용). st.words 에는 넣지 않음
  st.sentWeeks = (sents.weeks || []).map((wk) => wk.sentences.map((x) => {
    const o = { id: x.id, word: x.en, meaning: x.ko, example: x.en, example_ko: x.ko, emoji: x.emoji, type: "sentence", week: wk.n };
    st.byId[o.id] = o; return o;
  }));
  st.progress = await DB.loadProgress();
  st.sessions = await DB.loadSessions();
  st.days = await DB.loadDays();
  st.sched = S.buildSchedule(st.words);
  st.listen = { ...st.listen, ...(LSget(DB.k("listenOpts"), {})) };
  DB.flush();
  go("home");
}

function renderError(msg) {
  $tabs.classList.add("hidden");
  $app.innerHTML = `<div class="login"><div class="logo">😵</div><h1>앗, 문제가 생겼어요</h1>
    <p class="muted" style="text-align:center;margin:10px 0 20px">${esc(msg)}</p>
    <button class="btn" onclick="location.reload()">다시 시도</button></div>`;
}

function renderLogin() {
  $tabs.classList.add("hidden");
  $app.className = "app focus";
  $app.innerHTML = `<div class="login stack">
    <div class="logo">🦊</div>
    <h1>지후 English</h1>
    <p class="muted" style="text-align:center">처음 한 번만 부모님 계정으로 로그인해요</p>
    <input class="input" id="em" type="email" autocomplete="username" placeholder="이메일">
    <input class="input" id="pw" type="password" autocomplete="current-password" placeholder="비밀번호">
    <div class="err" id="err"></div>
    <button class="btn" id="go">로그인</button></div>`;
  document.getElementById("go").onclick = async () => {
    const err = document.getElementById("err");
    err.textContent = "";
    try {
      await DB.signIn(document.getElementById("em").value.trim(), document.getElementById("pw").value);
      $app.innerHTML = `<p class="muted" style="text-align:center;padding-top:40vh">불러오는 중…</p>`;
      await start();
    } catch (e) { err.textContent = e.message; }
  };
}

window.__switchDevice = () => { if (DB.mode === "cloud") switchDevice(); };

// ═════════════════════════ 공통 계산 ═════════════════════════
const today = () => S.todayKST();
const dayMap = () => S.studyDates(st.sessions);
const totalXP = () => st.sessions.reduce((a, s) => a + (s.xp || 0), 0);
const syncText = () => DB.mode === "local" ? "📱 체험 모드" : DB.sandbox ? "🧪 테스트 기기" : DB.pending() ? `☁️ 전송 대기 ${DB.pending()}` : "☁️ 저장됨";
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

function callName() {
  const n = DB.learner.name || "";
  const given = n.length === 3 ? n.slice(1) : n;
  const c = given.charCodeAt(given.length - 1);
  const batchim = c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 !== 0;
  return given + (batchim ? "아" : "야");
}

function saveSess(s) {
  DB.saveSession(s);
  const i = st.sessions.findIndex((x) => x.id === s.id);
  if (i >= 0) st.sessions[i] = { ...s }; else st.sessions.push({ ...s });
}
function newSession(kind) {
  return {
    id: S.uuid(), learner_id: DB.learner.id, kind, started_at: S.nowISO(), ended_at: S.nowISO(),
    new_words: 0, reviewed_words: 0, correct: 0, xp: 0, audio_seconds: 0, audio_words: 0,
  };
}
function toast(msg) {
  const t = document.createElement("div");
  t.className = "toast"; t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), 2500);
}

// ── Day 일정: 학습 5일(하루 7개) → 복습 Day 1일 반복 ──
const sched = (d) => st.sched[d - 1];
const dayWords = (d) => sched(d)?.words || [];
const lastDay = () => st.sched.length;
const dayTheme = (d) => sched(d)?.theme || "";
const isReviewDay = (d) => sched(d)?.kind === "review";
const SDAY = 200;                                   // ✍️ 문장 Day 기록은 day = 200 + 주차 (Day 번호와 겹치지 않게)
const isSentDay = (d) => d > SDAY;
const passedDays = () => Object.values(st.days).filter((r) => r.status === "passed" && !isSentDay(r.day));
const passedToday = () => Object.values(st.days).find((r) => r.status === "passed" && r.passed_at && S.kstDate(r.passed_at) === today());
function currentDay() {
  for (let d = 1; d <= lastDay(); d++) if (st.days[d]?.status !== "passed") return d;
  return null;
}
function dayRec(d) {
  return st.days[d] ? { ...st.days[d] } : {
    learner_id: DB.learner.id, day: d, kind: isSentDay(d) ? "review" : sched(d)?.kind || "learn",
    word_ids: (isSentDay(d) ? sentWords(d - SDAY) : dayWords(d)).map((w) => w.id), status: "learning",
    warmup_at: null,
    started_at: null, learned_at: null, passed_at: null, test_rounds: 0, first_correct: null, first_total: null,
    updated_at: S.nowISO(),
  };
}
function saveDay(rec) {
  rec.updated_at = S.nowISO();
  st.days[rec.day] = { ...rec };
  DB.saveDay(rec);
}
// 학습 Day 시작 전 워밍업: 전날 Day 단어 + 복습 날짜가 된 단어 (최대 14개)
function warmupWords(d) {
  const seen = new Set(dayWords(d).map((w) => w.id));
  const out = [];
  const prev = d > 1 && sched(d - 1)?.kind === "learn" && st.days[d - 1]?.status === "passed" ? d - 1 : null;
  if (prev) dayWords(prev).forEach((w) => { seen.add(w.id); out.push(w); });
  S.dueList(st.progress, CONFIG.REVIEW_CAP).forEach((p) => {
    const w = st.byId[p.word_id];
    if (w && !seen.has(w.id)) { seen.add(w.id); out.push(w); }
  });
  return { prevDay: prev, words: out.slice(0, 14) };
}
function reviewDue() {
  const cur = new Set(dayWords(currentDay() || 0).map((w) => w.id));
  return S.dueList(st.progress, CONFIG.REVIEW_CAP).filter((p) => !cur.has(p.word_id) && st.byId[p.word_id]);
}

// ═════════════════════════ 탭 ═════════════════════════
function go(tab) {
  st.tab = tab;
  if (tab !== "listen" && st.player.state === "idle") stopAll();
  document.querySelector(".party")?.remove();
  $app.className = "app";
  $tabs.classList.remove("hidden");
  $tabs.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
  ({ home: renderHome, listen: renderListen, words: renderWords, rewards: renderRewards })[tab]();
  window.scrollTo(0, 0);
}
$tabs.addEventListener("click", (e) => { const b = e.target.closest("button[data-tab]"); if (b) go(b.dataset.tab); });

function statusbar() {
  return `<div class="statusbar">
    <div class="chips"><span class="chip fire">🔥 ${S.streak(dayMap())}일</span><span class="chip star">⭐ ${totalXP()}</span></div>
    <button class="sync${DB.sandbox ? " test" : ""}" id="sync" onclick="window.__switchDevice()">${syncText()}</button></div>`;
}

// 학년별 도장판: 그 학년의 첫 Day ~ 마지막 Day (학년마다 Day 수가 다를 수 있음)
const gradeKeyOf = (d) => (sched(d)?.words[0]?.id || "g4").split("-")[0];
const gradeOf = (d) => gradeKeyOf(d).replace("g", "") + "학년";
function blockOf(d) {
  d = Math.min(Math.max(1, d), lastDay());
  const g = gradeKeyOf(d);
  let from = d, to = d;
  while (from > 1 && gradeKeyOf(from - 1) === g) from--;
  while (to < lastDay() && gradeKeyOf(to + 1) === g) to++;
  return { from, to };
}
function stampBoard(highlight, around = highlight) {
  const { from, to } = blockOf(around || currentDay() || lastDay());
  return `<div class="stamps">${Array.from({ length: to - from + 1 }, (_, i) => {
    const d = from + i, r = st.days[d];
    const rv = isReviewDay(d);
    const passed = r?.status === "passed", perfect = passed && r.first_correct === r.first_total;
    const cls = [passed ? (perfect ? "on perfect" : "on") : d === highlight ? "cur" : "", rv ? "rv" : ""].join(" ");
    const label = passed ? (rv ? "🌟" : perfect ? "💯" : "✔") : rv ? `<small>복습</small>${d}` : d;
    return `<span class="${cls}" title="Day ${d}${rv ? " 복습" : ""}">${label}</span>`;
  }).join("")}</div>`;
}

// ── 홈 ───────────────────────────────────────────
// 🔔 지후 폰: 알림 켜기 카드 (아침 7:30 · 밤 9시 독려) — 테스트 기기·체험 모드에선 안 보임
function pushCardHTML() {
  if (DB.mode !== "cloud" || DB.sandbox) return "";
  const s = pushState();
  if (s === "on" || s === "unsupported" || s === "local") return "";
  try { if (localStorage.getItem("je.push.hide") === "1" && s !== "off") return ""; } catch {}
  if (s === "need-install") return `<section class="card push-card"><b>🔔 알림을 받으려면</b>
    <p>사파리 아래쪽 <b>공유 버튼(⬆️) → 홈 화면에 추가</b>를 누르고, 홈 화면의 지후 English 로 열어 주세요.</p>
    <button class="hint-btn" id="pushHide">나중에</button></section>`;
  if (s === "denied") return `<section class="card push-card"><b>🔕 알림이 꺼져 있어요</b>
    <p>아이폰 <b>설정 → 알림 → 지후 English</b> 에서 '알림 허용'을 켜 주세요.</p>
    <button class="hint-btn" id="pushHide">닫기</button></section>`;
  return `<section class="card push-card"><b>🔔 알림 켜기</b>
    <p>아침 7:30, 밤 9시에 오늘 공부를 알려 줄게! (다 끝낸 날엔 안 울려요)</p>
    <button class="btn sky" id="pushOn">알림 켜기</button><div class="err" id="pushErr"></div></section>`;
}
function bindPushCard() {
  document.getElementById("pushHide")?.addEventListener("click", () => {
    try { localStorage.setItem("je.push.hide", "1"); } catch {}
    document.querySelector(".push-card")?.remove();
  });
  document.getElementById("pushOn")?.addEventListener("click", async (e) => {
    const b = e.currentTarget; b.disabled = true; b.textContent = "켜는 중…";
    try {
      await enablePush("kid");
      const card = document.querySelector(".push-card");
      if (card) card.innerHTML = `<b>🔔 알림이 켜졌어요!</b><p>아침 7:30, 밤 9시에 만나요 🦊</p>`;
      setTimeout(() => document.querySelector(".push-card")?.remove(), 4000);
    } catch (err) {
      document.getElementById("pushErr").textContent = err.message;
      b.disabled = false; b.textContent = "알림 켜기";
    }
  });
}

function renderHome() {
  const due = reviewDue().length;
  const doneRec = passedToday();
  const d = currentDay();
  const lv = S.levelOf(totalXP());
  const passed = passedDays().length;
  let main;

  const sk = doneRec ? null : sentenceMission();
  const nextSk = doneRec ? sentenceMission(true) : null;
  if (doneRec) {
    main = `<section class="card mission today-done">
      <div class="td-medal">${isSentDay(doneRec.day) ? "✍️" : "🏅"}</div>
      <p class="td-title">${isSentDay(doneRec.day) ? `오늘 문장 Day ${doneRec.day - SDAY} 통과!` : `오늘 Day ${doneRec.day} 통과!`}</p>
      <p class="muted">${nextSk ? `내일은 ✍️ 문장 Day ${nextSk} · ${esc(sentTheme(nextSk))}` : !d ? `${lastDay()}일 단어장을 모두 끝냈어요!` : isReviewDay(d)
        ? `내일은 Day ${d} · 🌟 복습 Day! ${esc(dayTheme(d))}` : `내일은 Day ${d} · ${esc(dayTheme(d))} 단어를 만나요`}</p>
      <div class="stack" style="margin-top:16px">
        <button class="btn sky" id="toListen">🎧 오늘 단어 듣기</button>
        ${due ? `<button class="btn ghost" id="revOnly">🔁 복습 ${due}개 하기</button>` : ""}
      </div></section>`;
  } else if (sk) {
    main = sentCardHTML(sk);
  } else if (!d) {
    main = `<section class="card mission today-done"><div class="td-medal">👑</div>
      <p class="td-title">4·5·6학년 단어장 완주! 🎓</p><p class="muted">${lastDay()}일 동안 ${st.words.length}개를 모두 통과했어요</p>
      ${due ? `<button class="btn" id="revOnly" style="margin-top:16px">🔁 복습 ${due}개 하기</button>` : ""}</section>`;
  } else {
    const rec = dayRec(d), ws = dayWords(d), rv = isReviewDay(d);
    const learned = rec.status !== "learning";
    const warm = warmupWords(d);
    const warmDone = !!rec.warmup_at || !warm.words.length;
    const chips = rv
      ? ws.slice(0, 6).map((w) => `<span title="${esc(w.word)}">${w.emoji}</span>`).join("") + `<span class="more">+${ws.length - 6}</span>`
      : ws.map((w) => `<span title="${esc(w.word)}">${w.emoji}</span>`).join("");
    main = `<section class="card mission ${rv ? "review-day" : ""}">
      <div class="day-head"><span class="day-badge">Day ${d}</span><span class="day-theme">${rv ? "🌟 복습 Day" : esc(dayTheme(d))}</span></div>
      ${rv ? `<p class="muted" style="margin-top:6px">${esc(dayTheme(d))} · 지난 5일 동안 배운 단어 ${ws.length}개를 다시 연습해요</p>` : ""}
      <div class="chips7">${chips}</div>
      <ul class="steps">
        ${rv || (!warm.words.length && !rec.warmup_at) ? "" : `<li class="${warmDone ? "done" : ""}"><span class="ic">☀️</span>${warm.prevDay ? `어제 배운 Day ${warm.prevDay} 복습` : "지난 단어 복습"}<span class="num">${warmDone ? "" : warm.words.length + "개"}</span></li>`}
        <li class="${learned ? "done" : ""}"><span class="ic">${rv ? "🔁" : "✨"}</span>${rv ? `단어 ${ws.length}개 반복 학습` : `오늘 단어 ${ws.length}개: 듣기 → 발음 3번 → 스펠링 2번`}<span class="num"></span></li>
        ${(() => { const ds = dailySentFor(d); return ds ? `<li class="${ds.done ? "done" : ""}"><span class="ic">✍️</span>오늘의 문장 1개<span class="num"></span></li>` : ""; })()}
        <li><span class="ic">📝</span>${rv ? "복습 테스트 모두 맞히기" : "테스트 모두 맞히기"}<span class="num">${rec.test_rounds ? `도전 ${rec.test_rounds}번` : ""}</span></li>
      </ul>
      <button class="btn" id="startL">${learned ? "테스트 도전 ▶" : rec.started_at ? "이어서 하기 ▶" : "오늘 학습 시작 ▶"}</button>
      ${learned ? `<button class="btn ghost small" id="reLearn" style="margin-top:12px">단어 한 번 더 연습하고 테스트</button>` : ""}
    </section>`;
  }

  $app.innerHTML = `${statusbar()}
    <h1>${esc(callName())}, 안녕! 👋</h1>
    <p class="muted">레벨 ${lv} · 다음 레벨까지 ⭐ ${lv * 200 - totalXP()}</p>
    ${main}
    ${pushCardHTML()}
    ${(() => { const b = blockOf(d || lastDay()); const n = passedDays().filter((r) => r.day >= b.from && r.day <= b.to).length;
      return `<h2>${gradeOf(b.from)} 도장판 <small class="muted" style="font-size:18px">${n}/${b.to - b.from + 1} · 전체 ${passed}/${lastDay()} Day</small></h2>`; })()}
    <div class="card">${stampBoard(d)}<p class="stamp-note">5일 배우고, 6일째는 🌟 복습 Day, 그다음 ✍️ 문장 Day</p>
      ${st.sentWeeks.length ? `<p class="stamp-note">✍️ 문장 Day ${sentDone()}/${st.sentWeeks.length} 완료</p>` : ""}</div>`;
  document.getElementById("startL")?.addEventListener("click", () => startToday());
  bindPushCard();
  document.getElementById("reLearn")?.addEventListener("click", () => startToday({ relearn: true }));
  document.getElementById("revOnly")?.addEventListener("click", () => startToday({ reviewOnly: true }));
  document.getElementById("toListen")?.addEventListener("click", () => { st.listen.list = "today"; go("listen"); });
}

// ═════════════════════════ ✍️ 문장 Day (일주일에 한 번) ═════════════════════════
// n번째 복습 Day를 통과하면 n주차 문장 Day가 열림. 문장 5개: 듣고 이해 → 따라 읽기 2번 → 단어 순서 맞추기 → 직접 쓰기 → 한글 보고 문장 만들기 테스트
// 밀린 문장 Day는 단어 Day와 하루씩 번갈아 진행 (Day 번호는 그대로)
const sentWords = (k) => st.sentWeeks?.[k - 1] || [];
const reviewDayList = () => st.sched.filter((x) => x.kind === "review").map((x) => x.n);
const sentReviewDay = (k) => reviewDayList()[k - 1];
function sentTheme(k) {
  const c = sched(sentReviewDay(k))?.covers || [];
  return c.length ? `Day ${c[0]}~${c[c.length - 1]} 단어로 문장 만들기` : "문장 만들기";
}
const sentDone = () => st.sentWeeks.filter((_, i) => st.days[SDAY + i + 1]?.status === "passed").length;
const sentDueList = () => st.sentWeeks.map((_, i) => i + 1)
  .filter((k) => st.days[sentReviewDay(k)]?.status === "passed" && st.days[SDAY + k]?.status !== "passed");
// 오늘(또는 다음) 할 문장 Day 주차. ignoreToday: 오늘 통과한 것까지 반영해 '내일' 미리 보기
function sentenceMission(ignoreToday = false) {
  const due = sentDueList();
  if (!due.length) return null;
  const k = due[0];
  if (st.days[SDAY + k]?.started_at) return k;                    // 하던 문장 Day는 이어서
  const d = currentDay();
  if (!d) return k;
  const cur = st.days[d];
  if (cur?.started_at && cur.status !== "passed") return null;      // 하던 단어 Day 먼저 끝내기
  const last = Object.values(st.days).filter((r) => r.status === "passed" && r.passed_at)
    .sort((a, b) => (a.passed_at < b.passed_at ? 1 : -1))[0];
  if (last && isSentDay(last.day)) return null;                     // 어제 문장 Day 했으면 오늘은 단어 Day
  return k;
}
function sentCardHTML(k) {
  const ss = sentWords(k), rec = dayRec(SDAY + k);
  const learned = rec.status !== "learning";
  const backlog = sentDueList().length;
  return `<section class="card mission sent-day">
    <div class="day-head"><span class="day-badge">✍️ 문장 Day ${k}</span><span class="day-theme">${esc(sentTheme(k))}</span></div>
    <p class="muted" style="margin-top:6px">배운 단어로 만든 문장 ${ss.length}개를 외우고 발음해요 · 약 25분</p>
    <div class="chips7">${ss.map((x) => `<span>${x.emoji}</span>`).join("")}</div>
    <ul class="steps">
      <li class="${learned ? "done" : ""}"><span class="ic">✨</span>듣기 → 따라 읽기 3번 → 순서 맞추기 → 직접 쓰기<span class="num"></span></li>
      <li><span class="ic">📝</span>테스트: 한글 보고 문장 만들기 + 문장 말하기<span class="num">${rec.test_rounds ? `도전 ${rec.test_rounds}번` : ""}</span></li>
    </ul>
    ${backlog > 1 ? `<p class="muted" style="font-size:15px;margin:6px 0 0">지난 문장 Day ${backlog}개 — 단어 Day와 하루씩 번갈아 해요</p>` : ""}
    <button class="btn" id="startL">${learned ? "테스트 도전 ▶" : rec.started_at ? "이어서 하기 ▶" : "문장 학습 시작 ▶"}</button>
    ${learned ? `<button class="btn ghost small" id="reLearn" style="margin-top:12px">문장 한 번 더 연습하고 테스트</button>` : ""}
  </section>`;
}
function startSentenceDay(k, opts = {}) {
  const d = SDAY + k, ss = sentWords(k);
  const rec = dayRec(d);
  if (!rec.started_at) { rec.started_at = S.nowISO(); saveDay(rec); }
  const phases = [];
  if (rec.status === "learning" || opts.relearn) phases.push(() => sentPractice(k));
  phases.push(() => sentTest(k));
  st.L = { session: newSession("lesson"), phases, p: -1, steps: [], i: 0, label: "", combo: 0, sentK: k };
  saveSess(st.L.session);
  $tabs.classList.add("hidden");
  $app.className = "app focus";
  ss.forEach(preloadSay);
  nextPhase();
}
function sentPractice(k) {
  const ss = sentWords(k), steps = [];
  steps.push({ type: "phase", emoji: "👂", title: "1단계 · 듣고 이해하기", sub: `${sentTheme(k)} — 문장을 듣고 뜻을 알아봐요` });
  ss.forEach((x) => steps.push({ type: "sintro", id: x.id }));
  [1, 2, 3].forEach((r) => {
    steps.push({ type: "phase", emoji: "🎤", title: `2단계 · 따라 읽기 ${r}/3`, sub: r === 3 ? "마지막 라운드! 먼저 듣지 말고 혼자 읽어 봐요" : "문장을 소리 내어 정확하게 읽으면 다음으로!" });
    S.shuffle(ss).forEach((x) => steps.push({ type: "echo", id: x.id, round: r, kind: "x" }));
  });
  steps.push({ type: "phase", emoji: "🧩", title: "3단계 · 단어 순서 맞추기", sub: "섞인 단어를 순서대로 눌러 문장을 만들어요" });
  S.shuffle(ss).forEach((x) => steps.push({ type: "practice", id: x.id, mode: "order", sent: true }));
  steps.push({ type: "phase", emoji: "✍️", title: "4단계 · 직접 써 보기", sub: "한글 뜻을 보고 영어 문장을 직접 써요" });
  S.shuffle(ss).forEach((x) => steps.push({ type: "stype", id: x.id }));
  runSteps("문장 학습", steps, () => {
    const rec = dayRec(SDAY + k);
    if (rec.status === "learning") { rec.status = "testing"; rec.learned_at = S.nowISO(); saveDay(rec); }
    nextPhase();
  });
}
// 1단계: 문장 + 뜻, 그 주에 배운 단어는 색으로 표시. 한 번은 들어야 다음
function sentHL(x) {
  const week = sched(sentReviewDay(x.week))?.words || [];
  const phrases = week.map((w) => S.spoken(w).toLowerCase()).filter((p) => p.length > 1).sort((a, b) => b.length - a.length);
  const toks = x.example.split(/\s+/);
  const bare = toks.map((t) => t.toLowerCase().replace(/[^a-z']/g, ""));
  const mark = new Array(toks.length).fill(false);
  for (const p of phrases) {
    const pw = p.split(/\s+/);
    for (let i = 0; i + pw.length <= bare.length; i++) {
      if (pw.every((q, j) => bare[i + j] === q || (j === pw.length - 1 && (bare[i + j] === q + "s" || bare[i + j] === q + "es")))) for (let j = 0; j < pw.length; j++) mark[i + j] = true;
    }
  }
  return toks.map((t, i) => (mark[i] ? `<b class="hl">${esc(t)}</b>` : esc(t))).join(" ");
}
function stepSentIntro(step, x) {
  const L = st.L;
  const intros = L.steps.filter((s) => s.type === "sintro");
  const n = intros.indexOf(step) + 1;
  let heard = false;
  lessonFrame(`<p class="phase">${step.daily ? "✍️ 오늘의 문장 · 듣고 이해하기" : `1단계 · 듣고 이해하기 ${n}/${intros.length}`}</p>
    <div class="card wordcard sent-card">
      <div class="emoji">${x.emoji}</div>
      <div class="sent-en">${sentHL(x)}</div>
      <div class="sent-ko">${esc(x.example_ko)}</div>
      ${sndBtns("x", "문장 듣기")}
      <p class="muted" style="font-size:15px;margin:8px 0 0"><b class="hl">색칠된 단어</b>는 이번 주에 배운 단어예요</p>
    </div>
    <p class="muted" style="text-align:center;margin:12px 0 0;font-size:17px">듣고 소리 내어 두세 번 읽어 봐요!</p>
    <button class="btn" id="go" style="margin-top:12px">문장을 들어 봐요</button>`);
  const go = document.getElementById("go");
  const ready = () => { heard = true; go.disabled = false; go.classList.add("ready"); go.textContent = "다음 ▶"; };
  go.disabled = true;
  L.sayT = setTimeout(() => say(x, "x").then(() => { if (st.L?.steps[st.L.i] === step) ready(); }), 500);
  document.querySelectorAll("[data-snd]").forEach((b) => (b.onclick = () =>
    say(x, "x", b.dataset.slow ? SLOW : 1).then(() => { if (st.L?.steps[st.L.i] === step) ready(); })));
  go.onclick = () => { if (!heard) return; stopAll(); nextStep(); };
}
// 4단계: 한글만 보고 영어 문장 직접 쓰기 (대소문자·문장부호는 안 봐요). 틀린 단어는 빨강, 💡 힌트는 다음 단어 하나
const sentNorm = (t) => t.toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter(Boolean);
function stepSentType(step, x) {
  const L = st.L;
  const all = L.steps.filter((s) => s.type === "stype");
  const n = all.indexOf(step) + 1;
  const ans = sentNorm(x.example);
  const shownWords = x.example.split(/\s+/);
  let hints = 0, tries = 0, done = false;
  lessonFrame(`<p class="phase">${step.daily ? "✍️ 오늘의 문장 · 직접 써 보기" : `4단계 · 직접 써 보기 ${n}/${all.length}`}</p>
    <p class="prompt">영어 문장으로 써 보세요</p>
    <div class="card wordcard" style="padding:16px"><div class="emoji" style="font-size:52px">${x.emoji}</div>
      <div class="meaning" style="font-size:24px">${esc(x.example_ko)}</div>
      <div class="muted" style="font-size:16px;margin-top:6px">단어 ${ans.length}개</div></div>
    <textarea id="tIn" class="type-in" rows="2" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="여기에 영어로 써요"></textarea>
    <div class="type-check" id="tChk"></div>
    <div class="row" style="display:flex;gap:10px;margin-top:10px">
      <button class="btn ghost" id="tHint" style="flex:1">💡 힌트</button>
      <button class="btn" id="tOk" style="flex:2">확인</button></div>
    <div class="spell-tools" style="margin-top:8px"><button class="hint-btn" id="tSnd">🔊 들어 보기 (힌트)</button></div>`);
  const inp = document.getElementById("tIn"), chk = document.getElementById("tChk");
  setTimeout(() => inp.focus(), 300);
  const firstWrong = (got) => { for (let i = 0; i < ans.length; i++) if (got[i] !== ans[i]) return i; return got.length > ans.length ? ans.length : -1; };
  const check = () => {
    if (done) return;
    const got = sentNorm(inp.value);
    if (!got.length) return;
    tries++;
    const fw = firstWrong(got);
    chk.innerHTML = got.map((g, i) => `<span class="${g === ans[i] ? "ok" : "no"}">${esc(g)}</span>`).join(" ")
      + (got.length < ans.length ? ` <span class="miss">${"＿ ".repeat(ans.length - got.length)}</span>` : "");
    if (fw === -1) {
      done = true;
      const clean = !hints && tries === 1;
      record(x, { mode: "spell", phase: "practice", correct: clean, hint: !!hints, transcript: inp.value.trim() });
      if (clean) { L.session.correct++; L.session.xp += 3; } else L.session.xp += 1;
      saveSess(L.session);
      fx("ok");
      chk.insertAdjacentHTML("beforeend", `<div class="type-ok">${clean ? pick(PRAISE) : "완성! 👍"}</div>`);
      document.getElementById("tOk").disabled = true;
      say(x, "x").catch(() => {});
      L.auto = setTimeout(() => { stopAll(); nextStep(); }, 2200);
    } else {
      fx("no");
      chk.insertAdjacentHTML("beforeend", `<div class="type-no">빨간 단어를 고쳐 봐요${got.length < ans.length ? " · 아직 단어가 모자라요" : ""}</div>`);
    }
  };
  document.getElementById("tOk").onclick = check;
  inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); check(); } });
  document.getElementById("tHint").onclick = () => {
    if (done) return;
    hints++;
    const got = sentNorm(inp.value), fw = firstWrong(got);
    const upto = fw === -1 ? ans.length : Math.min(ans.length, fw + 1);
    inp.value = shownWords.slice(0, upto).join(" ") + (upto < ans.length ? " " : "");
    inp.focus();
    chk.innerHTML = `<div class="type-no">💡 "${esc(shownWords[upto - 1])}" 까지 채웠어요</div>`;
    if (upto === ans.length) check();
  };
  document.getElementById("tSnd").onclick = () => { hints++; say(x, "x").catch(() => {}); };
}
// 테스트: 한글만 보고 문장 만들기 (소리 없음), 틀린 문장은 다시 도전
function sentTest(k) {
  const ss = sentWords(k);
  const talk = canRecognize || azureReady();
  const order = S.shuffle(ss).map((x) => ({ type: "test", id: x.id, mode: "order", sent: true }));
  const speak = talk ? S.shuffle(ss).map((x) => ({ type: "test", id: x.id, mode: "chunk_speak", sent: true })) : [];
  st.L.test = { day: SDAY + k, results: [], total: order.length + speak.length };
  const steps = [{ type: "stestintro", k, n: ss.length, talk }, ...order];
  if (speak.length) steps.push({ type: "phase", emoji: "🎤", title: "2부 · 문장 말하기", sub: "문장을 정확하게 읽으면 통과! 먼저 들어 봐도 돼요" }, ...speak);
  runSteps(`문장 Day ${k} 테스트`, steps, () => sentTestEnd(k));
}
function stepSentTestIntro(step) {
  const rec = dayRec(SDAY + step.k);
  lessonFrame(`<div class="celebrate"><div class="big">📝</div><h1>문장 Day ${step.k} 테스트</h1>
    <p class="muted" style="margin:6px 0 18px">모두 맞히면 통과!</p>
    <div class="card test-rules"><div><b>1부</b> 한글 보고 문장 만들기 ${step.n}문제 (소리 없음)</div>
      ${step.talk ? `<div><b>2부</b> 문장 말하기 ${step.n}문제</div>` : ""}
      <div class="muted">틀린 문장은 다시 도전할 수 있어요</div></div>
    ${rec.test_rounds ? `<p class="muted" style="margin:12px 0 0">지난번에 ${rec.test_rounds}번 도전했어요. 이번엔 할 수 있어!</p>` : ""}
    <button class="btn" id="go" style="margin-top:22px">테스트 시작!</button></div>`);
  document.getElementById("go").onclick = nextStep;
}
function sentTestEnd(k) {
  const L = st.L, T = L.test, d = SDAY + k;
  const rec = dayRec(d);
  const correct = T.results.filter((r) => r.ok).length;
  const wrong = T.results.filter((r) => !r.ok).map((r) => r.q);
  rec.test_rounds = (rec.test_rounds || 0) + 1;
  if (rec.first_total == null) { rec.first_total = T.results.length; rec.first_correct = correct; }
  if (rec.status === "learning") { rec.status = "testing"; rec.learned_at = rec.learned_at || S.nowISO(); }
  if (wrong.length) {
    saveDay(rec);
    lessonFrame(`<div class="celebrate"><div class="big">💪</div><h1>${correct}개 맞았어요!</h1>
      <p class="muted" style="margin:6px 0 16px">틀린 <b style="color:var(--primary-d)">${wrong.length}문장</b>만 다시 맞히면 통과예요</p>
      <div class="wlist" style="text-align:left">${[...new Set(wrong.map((q) => q.id))].map((id) => { const x = st.byId[id];
        return `<button class="wrow" data-id="${id}"><span class="em">${x.emoji}</span><span><div class="w" style="font-size:18px">${esc(x.example)}</div><div class="m">${esc(x.example_ko)}</div></span><span class="bx" style="background:var(--sky)">🔊</span></button>`; }).join("")}</div>
      <button class="btn" id="again" style="margin-top:18px">다시 도전!</button></div>`);
    document.querySelectorAll(".wrow").forEach((b) => (b.onclick = () => say(st.byId[b.dataset.id], "x")));
    document.getElementById("again").onclick = () => { T.results = []; runSteps(`문장 Day ${k} 재도전`, S.shuffle(wrong).map((q) => ({ ...q, retryRound: true })), () => sentTestEnd(k)); };
    return;
  }
  rec.status = "passed"; rec.passed_at = S.nowISO();
  saveDay(rec);
  const perfect = rec.first_correct === rec.first_total;
  L.session.reviewed_words += sentWords(k).length;          // 연속 기록에 포함
  L.session.xp += 80 + (perfect ? 30 : 0); L.session.ended_at = S.nowISO(); saveSess(L.session);
  DB.flush();
  fx("win");
  lessonFrame(`<div class="celebrate"><div class="big">✍️🏆</div><h1>문장 Day ${k} 통과!</h1>
    <p class="muted" style="margin:6px 0 14px">${perfect ? "한 번에 다 맞혔어요! 💯" : `${rec.test_rounds}번 만에 통과! 끝까지 해냈어요 👏`}</p>
    <div class="wlist" style="text-align:left">${sentWords(k).map((x) => `<button class="wrow" data-id="${x.id}"><span class="em">${x.emoji}</span><span><div class="w" style="font-size:18px">${esc(x.example)}</div><div class="m">${esc(x.example_ko)}</div></span><span class="bx" style="background:var(--sky)">🔊</span></button>`).join("")}</div>
    <p class="muted" style="font-size:16px;margin:10px 0 16px">문장을 눌러 한 번 더 들어 봐요 · ⭐ +${80 + (perfect ? 30 : 0)}</p>
    <button class="btn" id="home">홈으로</button></div>`);
  document.querySelectorAll(".wrow").forEach((b) => (b.onclick = () => say(st.byId[b.dataset.id], "x")));
  document.getElementById("home").onclick = () => endLesson();
}

// ── ✍️ 오늘의 문장: 단어 Day(학습·복습)마다 문장 1개 (이미 배운 단어 주차의 문장, 덜 연습한 것부터) ──
const dsKey = () => DB.k("dailySent");
function dailySentFor(d) {
  const st0 = LSget(dsKey(), { byDay: {}, cnt: {}, done: {} });
  if (st0.byDay[d]) return { id: st0.byDay[d], done: !!st0.done[d] };
  const weeks = st.sentWeeks.map((_, i) => i + 1).filter((k) => st.days[sentReviewDay(k)]?.status === "passed");
  if (!weeks.length) return null;
  const cand = weeks.slice(-3).flatMap((k) => sentWords(k));
  const min = Math.min(...cand.map((x) => st0.cnt[x.id] || 0));
  const low = cand.filter((x) => (st0.cnt[x.id] || 0) === min);
  const pickd = low[Math.floor(Math.random() * low.length)];
  st0.byDay[d] = pickd.id; LSset(dsKey(), st0);
  return { id: pickd.id, done: false };
}
function dailySentPhase(d, ds) {
  const steps = [{ type: "phase", emoji: "✍️", title: "오늘의 문장", sub: "배운 단어로 만든 문장 하나! 듣고, 2번 읽고, 직접 써 봐요" },
    { type: "sintro", id: ds.id, daily: true },
    { type: "echo", id: ds.id, round: 1, kind: "x", daily: true }, { type: "echo", id: ds.id, round: 2, kind: "x", daily: true },
    { type: "stype", id: ds.id, daily: true }];
  runSteps("오늘의 문장", steps, () => {
    const s0 = LSget(dsKey(), { byDay: {}, cnt: {}, done: {} });
    if (!s0.done[d]) { s0.done[d] = true; s0.cnt[ds.id] = (s0.cnt[ds.id] || 0) + 1; LSset(dsKey(), s0); }
    nextPhase();
  });
}

// ═════════════════════════ 학습 엔진 ═════════════════════════
// 철자 문제로 낼 수 있는지: 알파벳·띄어쓰기만, 글자 10개 이하
const letterCount = (w) => w.word.replace(/[ ']/g, "").length;
const spellable = (w) => /^[A-Za-z' ]+$/.test(w.word) && letterCount(w) <= 14;

function reviewMode(p, w) {
  const opts = p.box <= 2 ? ["listen_pick", "meaning_pick"]
    : p.box <= 4 ? (spellable(w) ? ["spell", "meaning_pick"] : ["meaning_pick", "speak"])
    : ["speak", spellable(w) ? "spell" : "meaning_pick"];
  return pick(opts);
}

function startToday(opts = {}) {
  if (!opts.reviewOnly && !passedToday()) { const k = sentenceMission(); if (k) return startSentenceDay(k, opts); }
  const phases = [];
  const d = currentDay();
  if (opts.reviewOnly || !d || passedToday()) {
    const due = reviewDue();
    if (due.length) phases.push(() => reviewPhase(due));
  } else {
    const rec = dayRec(d);
    if (!rec.started_at) { rec.started_at = S.nowISO(); saveDay(rec); }
    const learning = rec.status === "learning" || opts.relearn;
    if (isReviewDay(d)) {
      if (learning) phases.push(() => reviewDayPractice(d));
    } else {
      const warm = warmupWords(d);
      if (!rec.warmup_at && warm.words.length && rec.status === "learning") phases.push(() => warmupPhase(d, warm));
      if (learning) phases.push(() => learnPhase(d, !!opts.relearn));
    }
    const ds = dailySentFor(d);
    if (ds && !ds.done) phases.push(() => dailySentPhase(d, ds));
    phases.push(() => testPhase(d));
  }
  if (!phases.length) return renderHome();
  st.L = { session: newSession(opts.reviewOnly ? "review" : "lesson"), phases, p: -1, steps: [], i: 0, label: "", combo: 0 };
  saveSess(st.L.session);
  $tabs.classList.add("hidden");
  $app.className = "app focus";
  nextPhase();
}

function nextPhase() {
  const L = st.L;
  L.p++;
  if (L.p >= L.phases.length) return finishReviewOnly();
  L.phases[L.p]();
}
function runSteps(label, steps, onDone) {
  Object.assign(st.L, { label, steps, i: 0, onDone });
  renderStep();
}
function nextStep() {
  stopSpeaking(true);
  document.querySelector(".feedback")?.remove();
  clearTimeout(st.L?.auto); clearTimeout(st.L?.sayT);
  const L = st.L;
  L.i++;
  if (L.i >= L.steps.length) return (L.onDone || nextPhase)();
  renderStep();
}
function renderStep() {
  const step = st.L.steps[st.L.i];
  const w = st.byId[step.id];
  ({ phase: stepPhase, intro: stepIntro, echo: stepEcho, practice: stepQuiz, test: stepQuiz, review: stepQuiz, quiz: stepQuiz,
     testintro: stepTestIntro, sintro: stepSentIntro, stype: stepSentType, stestintro: stepSentTestIntro })[step.type](step, w);
}

function lessonFrame(inner) {
  const L = st.L;
  const pct = Math.round((L.i / Math.max(1, L.steps.length)) * 100);
  $app.innerHTML = `<div class="lesson-top"><button class="x-btn" id="quit" aria-label="그만하기">✕</button>
    <div class="bar"><i style="width:${pct}%"></i></div><span class="phase-chip">${esc(L.label)}</span></div>
    <div id="stage">${inner}</div>`;
  document.getElementById("quit").onclick = async () => {
    if (await ask("그만할까요? 지금까지 한 것은 저장돼요.", "그만하기", "계속하기")) endLesson();
  };
}

function stepPhase(step) {
  lessonFrame(`<div class="celebrate"><div class="big">${step.emoji}</div><h1>${esc(step.title)}</h1>
    <p class="muted" style="margin:6px 0 28px">${esc(step.sub)}</p><button class="btn" id="go">시작!</button></div>`);
  document.getElementById("go").onclick = nextStep;
}

// 재생 버튼: 🔊 보통 속도 + 🐢 천천히 (kind: w=단어, x=예문)
const SLOW = 0.7;
function sndBtns(kind, label) {
  return `<div class="snd"><button class="sbtn" data-snd="${kind}">🔊 ${label}</button>
    <button class="sbtn slow" data-snd="${kind}" data-slow="1">🐢 천천히</button></div>`;
}
function bindSnd(w) {
  document.querySelectorAll("[data-snd]").forEach((b) => (b.onclick = () => say(w, b.dataset.snd, b.dataset.slow ? SLOW : 1)));
}

// ── 1. 복습 ──
function reviewPhase(due) {
  const steps = [{ type: "phase", emoji: "🔁", title: "복습 시간", sub: `전에 배운 단어 ${due.length}개를 다시 만나요` }];
  S.shuffle(due).forEach((p) => { const w = st.byId[p.word_id]; steps.push({ type: "review", id: w.id, mode: reviewMode(p, w) }); });
  runSteps("복습", steps, nextPhase);
}

// ── 1-1. 워밍업: 어제 배운 단어 간단 복습 (단어당 1문제, 틀리면 끝에 한 번 더) ──
function warmupPhase(d, warm) {
  const steps = [{ type: "phase", emoji: "☀️", title: warm.prevDay ? `어제 배운 Day ${warm.prevDay} 복습` : "지난 단어 복습",
    sub: `${warm.words.length}개만 빠르게 확인하고 오늘 단어로 넘어가요` }];
  S.shuffle(warm.words).forEach((w, i) => steps.push({ type: "review", id: w.id, mode: i % 2 ? "listen_pick" : "meaning_pick" }));
  runSteps("어제 복습", steps, () => {
    const rec = dayRec(d); rec.warmup_at = S.nowISO(); saveDay(rec);
    nextPhase();
  });
}

// ── 복습 Day: 지난 5일 단어 전체 반복 학습 (틀리면 맞힐 때까지) ──
function reviewDayPractice(d) {
  const ws = dayWords(d);
  const steps = [{ type: "phase", emoji: "🌟", title: `Day ${d} · 복습 Day`, sub: `${dayTheme(d)} — 단어 ${ws.length}개를 다시 연습해요. 틀린 단어는 맞힐 때까지 다시 나와요` }];
  S.shuffle(ws).forEach((w, i) => steps.push({ type: "practice", id: w.id,
    mode: i % 3 === 2 && spellable(w) ? "spell" : i % 2 ? "listen_pick" : "meaning_pick" }));
  runSteps("복습 Day 반복 학습", steps, () => {
    const rec = dayRec(d);
    if (rec.status === "learning") { rec.status = "testing"; rec.learned_at = S.nowISO(); saveDay(rec); }
    nextPhase();
  });
}

// ── 2. 오늘 단어 반복 학습 ──
function learnPhase(d, relearn) {
  const ws = dayWords(d);
  const steps = [];
  // ① 듣고 외우기
  steps.push({ type: "phase", emoji: "👂", title: `1단계 · 듣고 외우기`, sub: `Day ${d} ${dayTheme(d)} — 단어와 문장을 듣고 외워요` });
  ws.forEach((w) => steps.push({ type: "intro", id: w.id }));
  // ② 발음하기: 3라운드 × 7단어 (단어 → 문장 → 단어·문장 랜덤), 정확해야 통과
  const ROUND = [["w", "단어를 말해요"], ["x", "문장을 말해요"], [null, "단어나 문장이 무작위로 나와요"]];
  ROUND.forEach(([kind, sub], r) => {
    steps.push({ type: "phase", emoji: "🎤", title: `2단계 · 발음하기 ${r + 1}/3`, sub: `${sub}. 정확하게 발음하면 다음으로!` });
    S.shuffle(ws).forEach((w) => steps.push({ type: "echo", id: w.id, round: r + 1, kind: kind || (Math.random() < 0.5 ? "w" : "x") }));
  });
  // ③ 스펠링 2회: 1회차(힌트 가능) → 2회차(힌트 없음, 가짜 알파벳). 틀리면 맞힐 때까지 다시
  [1, 2].forEach((r) => {
    steps.push({ type: "phase", emoji: "🔤", title: `3단계 · 스펠링 ${r}/2`, sub: r === 1 ? "알파벳을 하나씩 눌러 단어를 완성해요" : "이번엔 힌트 없이! 가짜 알파벳도 섞여 있어요" });
    S.shuffle(ws).forEach((w) => steps.push({ type: "practice", id: w.id, mode: spellable(w) ? "spell" : "meaning_pick", round: r, hard: r === 2 }));
  });
  runSteps("오늘 단어 학습", steps, () => {
    const rec = dayRec(d);
    if (rec.status === "learning") { rec.status = "testing"; rec.learned_at = S.nowISO(); saveDay(rec); }
    nextPhase();
  });
}

// ═════════════ 지금 상태 표시: 🔊 듣는 중 / 🎤 말하는 중 ═════════════
const pill = (() => {
  const el = document.createElement("div");
  el.id = "modePill"; el.className = "mode-pill"; el.setAttribute("role", "status"); el.setAttribute("aria-live", "polite");
  el.innerHTML = `<span class="mp-ico"></span><span class="mp-txt"></span><span class="mp-bars"><i></i><i></i><i></i><i></i><i></i></span>`;
  document.body.appendChild(el);
  return el;
})();
let modeNow = null;
function setMode(mode, text) {
  modeNow = mode;
  document.body.classList.toggle("is-listening", mode === "listen");
  document.body.classList.toggle("is-speaking", mode === "speak");
  pill.className = "mode-pill" + (mode ? " show " + mode : "");
  if (mode) {
    pill.querySelector(".mp-ico").textContent = mode === "listen" ? "🔊" : "🎤";
    pill.querySelector(".mp-txt").textContent = text || (mode === "listen" ? "듣는 중… 잘 들어 봐요" : "지금 말해요!");
  }
  if (mode !== "speak") setLevel(0);
}
function setLevel(v) { pill.style.setProperty("--lvl", Math.max(0, Math.min(1, v)).toFixed(2)); }
// 소리 재생 시작·끝 → 듣는 중 표시, 재생 중인 버튼과 글자 강조
addEventListener("je-play", (e) => {
  const { on, kind } = e.detail;
  document.querySelectorAll(".sbtn.playing, .speaker.playing").forEach((b) => b.classList.remove("playing"));
  document.querySelectorAll(".reading").forEach((x) => x.classList.remove("reading"));
  if (on) {
    if (modeNow === "speak") return;
    setMode("listen", kind === "x" || kind === "xs" ? "문장 듣는 중… 잘 들어 봐요" : "단어 듣는 중… 잘 들어 봐요");
    const k = (kind || "").charAt(0);
    document.querySelectorAll(`[data-snd="${k}"]`).forEach((b) => b.classList.add("playing"));
    document.querySelectorAll("#spk, #spkSlow").forEach((b) => b.classList.add("playing"));
    const tgt = k === "x" ? document.querySelector(".wordcard .ex, .wordcard .pattern") : document.querySelector(".wordcard .word");
    tgt?.classList.add("reading");
  } else if (modeNow === "listen") setMode(null);
});

// 말하기 1번: 받아쓰기(+그래프용 마이크) — 어떤 경우에도 멈추지 않게 시간 제한·정리
async function captureSpeech({ timeoutMs, onInterim, onLive, azureRef }) {
  const ctrl = {};
  st.speakCtrl = ctrl;
  st.speakAt = Date.now(); st.heardAny = false; st.stopping = false;
  stopAll(); clearTimeout(st.L?.sayT);
  setRecording(true);
  setMode("speak", "말하는 중… 지금 말해요!");
  // (억양 그래프는 없앰 — 마이크를 받아쓰기만 쓰므로 더 안정적)
  let watchdog;
  try {
    const interim = (t) => { if (t && t.trim()) st.heardAny = true; onInterim?.(t); };
    if (azureRef) return { az: await assess({ reference: azureRef, timeoutMs, onInterim: interim, ctrl }) };
    const listen = () => listenOnce({ timeoutMs, onInterim: interim, ctrl });
    const guard = new Promise((_, no) => { watchdog = setTimeout(() => no(new Error("watchdog")), timeoutMs + 3000); });
    const alts = await Promise.race([listen(), guard]);
    return { alts, live: null };
  } finally {
    clearTimeout(watchdog);
    try { ctrl.stop?.(); } catch {}
    st.speakCtrl = null; st.stopping = false;
    setRecording(false);
    setMode(null);
    // 결과가 나온 직후 1.2초는 마이크 버튼을 쉬게 함 (연타로 바로 다시 녹음되는 것 방지)
    st.micLockUntil = Date.now() + 1200;
    const m = document.getElementById("mic");
    if (m) { m.classList.add("cool"); setTimeout(() => m.classList.remove("cool"), 1200); }
  }
}
const micLocked = () => Date.now() < (st.micLockUntil || 0);

// 🎯 말하기 1회 채점: Azure 발음 평가(소리 단위) → 안 되면 아이폰 받아쓰기(relaxedJudge)로 자동 대체
// 결과: { pass, score(0~3), transcript, wrong[], missing[], az?, tip? }
async function judgeSpeech({ target, keys = [], timeoutMs, onInterim }) {
  if (azureReady()) {
    try {
      const { az } = await captureSpeech({ timeoutMs, onInterim, azureRef: target });
      return azJudge(target, keys, az);
    } catch (e) {
      if (/no-speech|not-allowed/.test(e.message)) throw e;    // 말을 안 했거나 마이크 거부: 그대로 안내
      azureOff();                                              // Azure 문제: 10분간 기존 방식 사용
      if (!e.early) throw new Error("retry");                  // 이미 말했는데 채점 실패 → 다시 눌러 달라고 안내
    }
  }
  const { alts } = await captureSpeech({ timeoutMs, onInterim });
  return relaxedJudge(target, alts, keys);
}
function azJudge(target, keys, az) {
  const w = weakest(az);
  const short = target.split(/\s+/).filter(Boolean).length <= 2;
  const keyMiss = keys.filter((k) => normalize(k).split(" ").some((x) =>
    az.words.some((y) => normalize(y.word) === x && y.error === "Omission")));
  const pass = az.pron >= AZ_PASS && az.comp >= (short ? 50 : 70) && !keyMiss.length;
  const score = az.pron >= 85 ? 3 : az.pron >= AZ_PASS ? 2 : az.pron >= 35 ? 1 : 0;
  return { pass, score, transcript: az.transcript, wrong: w.weak, missing: [...new Set([...w.missing, ...keyMiss])], az, tip: w.tip };
}
// 🌟 90점 이상: Excellent!!! 효과 (95점 이상은 PERFECT!)
function cheerIfGreat(r) {
  const pron = r?.az?.pron;
  if (!r?.pass || pron == null || pron < 90) return false;
  fx("excellent");
  const big = pron >= 95 ? "PERFECT!" : "Excellent!!!";
  document.querySelector(".excel")?.remove();
  const el = document.createElement("div");
  el.className = "excel";
  el.innerHTML = `<div class="excel-word">${big}</div><div class="excel-score">발음 ${pron}점 🌟</div>`
    + Array.from({ length: 14 }, (_, i) => `<i style="--a:${i * (360 / 14)}deg;--d:${70 + (i % 3) * 30}px">${["⭐", "✨", "🌟"][i % 3]}</i>`).join("");
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1700);
  if (st.L?.session) { st.L.session.xp += 2; }   // 보너스 XP
  return true;
}

// 채점 결과 문구
function judgeMsg(r, okTail = "정확해요! 👍") {
  if (r.az) {
    const head = `발음 ${r.az.pron}점`;
    if (r.pass) return `${head} — ${okTail}`;
    const bad = r.missing.length ? `빠진 말: "${r.missing.slice(0, 3).join(", ")}"` : r.tip || (r.wrong.length ? `"${r.wrong.slice(0, 3).join(", ")}" 부분을 또렷하게!` : "조금 더 또박또박!");
    return `${head} (통과 ${AZ_PASS}점) · ${bad}`;
  }
  if (r.pass) return `"${r.transcript}" — ${okTail}`;
  const bad = r.missing?.length ? r.missing : (r.wrong || []).slice(0, 3);
  return r.transcript ? `"${r.transcript}" 라고 들렸어요. ${bad.length ? `"${bad.join(", ")}" 부분을 또렷하게!` : "빠진 말 없이 다시!"}` : "잘 안 들렸어요. 조금 더 크게!";
}
const judgeTranscript = (r) => (r.az ? `${r.transcript} [발음 ${r.az.pron}]` : r.transcript);
function karaFinal(r) {
  if (!r.az) return karaUpdate(r.transcript, true);
  const el = document.getElementById("kara"); if (!el) return;
  const words = r.az.words.filter((w) => w.error !== "Insertion");
  const spans = [...el.querySelectorAll(".kw")];
  spans.forEach((s, i) => {
    const key = normalize(s.textContent);
    const w = words.length === spans.length ? words[i] : words.find((x) => normalize(x.word) === key);
    const good = w && w.error !== "Omission" && w.acc >= AZ_PASS;
    s.classList.remove("sung");
    s.classList.toggle("good", !!good);
    s.classList.toggle("miss", !good);
  });
}
// 말하는 중에 마이크 버튼을 다시 누르면 '다 말했어요'
// 단, 너무 빨리 누르면(시작 1.5초 안, 또는 아직 아무 말도 안 들렸을 때 3초 안) 무시하고 끝까지 말하도록 안내
function stopSpeaking(force) {
  const c = st.speakCtrl;
  if (!c || st.stopping) return;
  const t = Date.now() - (st.speakAt || 0);
  if (!force && (t < 1500 || (!st.heardAny && t < 3000))) {
    setMode("speak", "끝까지 말한 다음 눌러요 🙂");
    clearTimeout(st.modeT);
    st.modeT = setTimeout(() => { if (st.speakCtrl === c && !st.stopping) setMode("speak", "말하는 중… 지금 말해요!"); }, 1400);
    return;
  }
  st.stopping = true;
  setMode("speak", "⏳ 확인 중… 잠깐만요");
  const m = document.getElementById("mic");
  if (m) { m.classList.add("cool"); if (m.textContent.includes("다 말했어요")) m.textContent = "⏳ 확인 중…"; }
  try { c.stop?.(); } catch {}
}

// ═════════════ 따라 말하기: 정확도 판정 + 억양·강세 그래프 ═════════════
const selfMode = () => !canRecognize && !azureReady(); // 받아쓰기 기능 자체가 없는 브라우저만 스스로 체크 (아이폰 사파리는 항상 판정)
const MIC_HELP = "받아쓰기가 꺼져 있어요. 아이폰 설정 → 일반 → 키보드 → '받아쓰기 활성화'를 켜고, 마이크 허용을 눌러 주세요. 그다음 🎤를 다시 눌러요";
const isMicOff = (e) => /not-allowed|service-not-allowed|unsupported/.test(e?.message || "");

// ── 노래방 자막: 말하는 동안 들린 단어부터 색이 차오름 ──
function karaHTML(text, key = "") {
  const k = normalize(key).split(" ").filter(Boolean);
  return `<span class="kara" id="kara" data-text="${esc(text)}">${text.split(/\s+/).filter(Boolean)
    .map((t) => `<span class="kw${k.includes(normalize(t)) ? " key" : ""}">${esc(t)}</span>`).join(" ")}</span>`;
}
function karaUpdate(heard, final = false) {
  const el = document.getElementById("kara"); if (!el) return;
  const { hit, reached } = karaokeMatch(el.dataset.text, heard || "");
  el.querySelectorAll(".kw").forEach((s, i) => {
    s.classList.toggle("sung", !final && i < reached);
    s.classList.toggle("good", final && hit[i]);
    s.classList.toggle("miss", final && !hit[i]);
  });
}
function karaReset() {
  document.querySelectorAll("#kara .kw").forEach((s) => s.classList.remove("sung", "good", "miss"));
  document.getElementById("kara")?.classList.add("listening");
}

function speakPanelHTML() {
  return `<div class="speak-panel">
      <div class="sp-task" id="spTask"></div>
      <div class="heard" id="heard"></div>
    </div>`;
}

// 한 번 말하기를 판정: 정확하면 true. 그래프는 말하는 동안 실시간으로 그려짐
function makeSpeaker(w) {
  const sp = { w, kind: "w", fails: 0 };
  sp.setKind = (kind) => { sp.kind = kind; };
  sp.attempt = async () => {
    const heard = document.getElementById("heard"), mic = document.getElementById("mic");
    if (selfMode()) { heard.textContent = "잘했어요! 👏"; fx("ok"); return true; }
    if (sp.busy) { stopSpeaking(); return null; }   // 말하는 중에 다시 누르면 '다 말했어요'
    if (micLocked()) return null;                    // 결과 직후 연타 무시
    sp.busy = true;
    const target = sp.kind === "w" ? S.spoken(w) : w.example;
    const label = mic.textContent;
    mic.classList.add("on"); mic.textContent = "■ 다 말했어요";
    heard.textContent = "듣고 있어요… 말해 보세요!";
    document.querySelector(".wordcard")?.classList.add("speaking");
    karaReset();
    let r;
    try {
      r = await judgeSpeech({
        target, keys: sp.kind === "w" ? [] : sentenceParts(w).keys,
        timeoutMs: sp.kind === "w" ? 6000 : 9000,
        onInterim: (t) => karaUpdate(t),
      });
    } catch (e) {
      document.getElementById("kara")?.classList.remove("listening"); karaUpdate("");
      if (isMicOff(e)) heard.textContent = MIC_HELP;
      else if (e.message === "retry") heard.textContent = "채점이 잠깐 안 됐어요. 🎤를 눌러 한 번만 더 말해 줘요!";
      else heard.textContent = "잘 안 들렸어요. 🎤 버튼을 누르고 다시 말해 볼까요?";
      return false;
    } finally {
      sp.busy = false;
      const m = document.getElementById("mic");
      if (m) { m.classList.remove("on"); m.textContent = label; }
      document.querySelector(".wordcard")?.classList.remove("speaking");
    }
    document.getElementById("kara")?.classList.remove("listening");
    const ok = r.pass;
    karaFinal(r);
    record(w, { mode: sp.kind === "w" ? "speak" : "chunk_speak", phase: "practice", correct: ok, score: r.score, transcript: judgeTranscript(r) });
    heard.textContent = judgeMsg(r);
    if (ok) { if (!cheerIfGreat(r)) fx("ok"); sp.fails = 0; } else sp.fails++;
    return ok;
  };
  return sp;
}

// ── 1단계 카드: 듣고 외우기 (단어는 자동 재생, 문장은 한 번 이상 들어야 다음) ──
// 🔤 파닉스 팁 + 💡 발음 팁 (data 의 tip_phonics / tip_say, tools/make_tips.py 로 생성)
const tipMd = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
function tipsHTML(w) {
  if (!w.tip_phonics && !w.tip_say) return "";
  return `<div class="tips">
    ${w.tip_phonics ? `<div class="tip"><span class="tip-k">🔤 파닉스</span><span class="tip-v">${tipMd(w.tip_phonics)}</span></div>` : ""}
    ${w.tip_say ? `<div class="tip"><span class="tip-k">💡 발음</span><span class="tip-v">${tipMd(w.tip_say)}</span></div>` : ""}
  </div>`;
}

function stepIntro(step, w) {
  if (!st.progress[w.id]) {
    const p = S.newProgress(DB.learner.id, w.id);
    st.progress[w.id] = p; DB.saveProgress(p);
    st.L.session.new_words++; st.L.session.xp += 5; saveSess(st.L.session);
  }
  const L = st.L;
  preloadSay(w); const nx = st.byId[L.steps[L.i + 1]?.id]; if (nx) preloadSay(nx); // 소리 미리 준비
  L.heard = L.heard || {};
  const heard = (L.heard[w.id] = L.heard[w.id] || { w: false, x: false });
  const en = S.spoken(w);
  const intros = L.steps.filter((s) => s.type === "intro");
  const n = intros.indexOf(step) + 1;
  const prevIsIntro = L.steps[L.i - 1]?.type === "intro";
  lessonFrame(`<div class="intro-head"><p class="phase">듣고 외우기 ${n}/${intros.length}${w.type === "idiom" ? " · 숙어" : ""}</p>
      ${prevIsIntro ? `<button class="prev-btn" id="prev">◀ 이전 단어</button>` : ""}</div>
    <div class="card wordcard">
      <div class="emoji">${w.emoji}</div>
      <div class="word ${en.length > 10 ? "long" : ""}">${esc(en)}</div>
      <div class="meaning">${esc(w.meaning)}</div>
      ${sndBtns("w", "단어 듣기")}
      ${tipsHTML(w)}
      <div class="ex"><div class="ex-label">예문</div><div class="en">${esc(w.example)}</div><div class="ko">${esc(w.example_ko)}</div>
        ${sndBtns("x", "문장 듣기")}</div>
    </div>
    <div class="tasks"><span class="task" id="tW">🔊 단어 듣기</span><span class="task" id="tX">🔊 문장 듣기</span></div>
    <p class="muted" style="text-align:center;margin:10px 0 0;font-size:17px">잘 듣고 소리 내어 외워 봐요. 다음 단계에서 직접 발음해요!</p>
    <button class="btn" id="go" style="margin-top:12px">다음 ▶</button>`);
  const refresh = () => {
    document.getElementById("tW").className = "task " + (heard.w ? "ok" : "now");
    document.getElementById("tX").className = "task " + (heard.x ? "ok" : heard.w ? "now" : "");
    const ok = heard.w && heard.x, go = document.getElementById("go");
    go.disabled = !ok; go.classList.toggle("ready", ok);
    go.textContent = ok ? "다음 ▶" : !heard.w ? "단어를 들어 봐요" : "문장도 들어 봐요";
  };
  const mark = (k) => { heard[k] = true; refresh(); };
  L.sayT = setTimeout(() => say(w, "w").then(() => { if (st.L?.steps[st.L.i] === step) mark("w"); }), 500);
  document.querySelectorAll("[data-snd]").forEach((b) => (b.onclick = () => {
    const k = b.dataset.snd;
    say(w, k, b.dataset.slow ? SLOW : 1).then(() => { if (st.L?.steps[st.L.i] === step) mark(k); });
  }));
  refresh();
  document.getElementById("prev")?.addEventListener("click", () => { stopAll(); clearTimeout(L.sayT); L.i--; renderStep(); });
  document.getElementById("go").onclick = () => { if (!(heard.w && heard.x)) return; stopAll(); nextStep(); };
}

// 인식이 계속 안 될 때 막히지 않도록 (5번 실패 후)
// 5번 실패: 이 단어는 이번 라운드 맨 뒤로 보내 다시 도전 (그냥 통과시키지 않음).
// 다시 왔을 때도 5번 안 되면 넘어가되, 틀린 기록으로 남아 복습에 더 자주 나옴
function requeue(step) {
  const L = st.L;
  let last = L.i;
  for (let k = L.i + 1; k < L.steps.length; k++) {
    const s2 = L.steps[k];
    if (s2.type === "echo" && s2.round === step.round) last = k;
    else if (s2.type === "phase") break;
  }
  L.steps.splice(last + 1, 0, { ...step, retry: true });
  stopAll(); nextStep();
}
function showSkip(fn) {
  const box = document.getElementById("skipBox");
  if (!box || box.childElementCount) return;
  box.innerHTML = `<p class="muted" style="margin:0 0 6px;font-size:16px">5번 도전했으니 넘어가도 돼요 👍</p><button class="btn ghost" id="skipSay">다음으로 ▶</button>`;
  document.getElementById("skipSay").onclick = () => { box.innerHTML = ""; fn(); };
}

// ── 2단계 발음하기: 단어당 3번 (1라운드 단어 · 2라운드 문장 · 3라운드 랜덤), 정확해야 다음 ──
function stepEcho(step, w) {
  const L = st.L;
  preloadSay(w);
  const echoes = L.steps.filter((s) => s.type === "echo" && s.round === step.round);
  const n = echoes.indexOf(step) + 1;
  const isW = step.kind === "w";
  const shown = isW ? S.spoken(w) : w.example;
  const sentW = w.type === "sentence";
  lessonFrame(`<p class="phase">${step.daily ? `✍️ 오늘의 문장 · 따라 읽기 ${step.round}/2` : sentW ? `2단계 · 따라 읽기 ${step.round}/3` : `발음하기 ${step.round || 1}/3 라운드`}${step.daily ? "" : ` · ${n}/${echoes.length}`}</p>
    <p class="prompt">${isW ? "이 단어를 말해 보세요" : "이 문장을 말해 보세요"}</p>
    <div class="card wordcard" style="padding:18px">
      <div class="emoji" style="font-size:60px">${w.emoji}</div>
      ${isW ? `<div class="word ${shown.length > 10 ? "long" : ""}">${karaHTML(shown)}</div><div class="meaning">${esc(w.meaning)}</div>`
            : `<div class="pattern">${karaHTML(shown, sentW ? "" : S.spoken(w))}</div><div class="muted" style="font-size:18px">${esc(w.example_ko)}</div>`}
      ${sndBtns(step.kind, isW ? "단어 듣기" : "문장 듣기")}
    </div>
    ${speakPanelHTML()}
    <button class="btn sky" id="mic" style="margin-top:8px">${selfMode() ? "🗣️ 말했어요" : "🎤 말하기"}</button>
    <div id="skipBox" style="text-align:center;margin-top:10px"></div>`);
  bindSnd(w);
  const sp = makeSpeaker(w);
  sp.setKind(step.kind);
  document.getElementById("spTask").innerHTML = `🎯 ${isW ? "단어를" : "문장을"} 정확하게 말하면 다음으로!`;
  const pass = () => {
    document.getElementById("mic").disabled = true;
    L.session.xp += 2; saveSess(L.session);
    L.auto = setTimeout(() => { stopAll(); nextStep(); }, 1300);
  };
  document.getElementById("mic").onclick = async () => {
    const r = await sp.attempt();
    if (r === null) return;            // '다 말했어요'로 멈춘 경우 — 판정은 진행 중인 쪽에서
    if (r) pass();
    else if (sp.fails >= 5) showSkip(() => { stopAll(); nextStep(); });   // 5번 넘게 말했으면 넘어갈 수 있음 (틀린 기록으로 남음)
  };
}

// ── 3. 테스트 ──
function testPhase(d) {
  const ws = dayWords(d);
  let cw = ws, sw = ws;
  if (isReviewDay(d)) {
    // 복습 Day 테스트: 4지선다 10 + 스펠링 10 — 자주 틀린 단어부터
    const weak = (w) => { const p = st.progress[w.id]; return (p ? p.wrong_count * 2 - p.correct_count * 0.2 : 0) + Math.random(); };
    const ranked = [...ws].sort((a, b) => weak(b) - weak(a));
    cw = ranked.slice(0, 10);
    sw = ranked.filter((w) => spellable(w) && !cw.includes(w)).slice(0, 10);
  }
  const choice = S.shuffle(cw).map((w, i) => ({ type: "test", id: w.id, mode: i % 2 ? "listen_pick" : "meaning_pick", part: 1 }));
  const spell = S.shuffle(sw).map((w) => ({ type: "test", id: w.id, mode: spellable(w) ? "spell" : "listen_pick", part: 2 }));
  // 3부: 문장 만들기 — 예문 단어 카드를 순서대로 골라 문장 완성 (학습 Day 7문장, 복습 Day 6문장)
  const order = S.shuffle(isReviewDay(d) ? S.shuffle(ws).slice(0, 6) : ws)
    .filter((w) => orderTokens(w).length >= 3).map((w) => ({ type: "test", id: w.id, mode: "order", part: 3 }));
  // 4부: 문장 말하기 (마이크·받아쓰기가 될 때만) — 학습 Day 3문장, 복습 Day 5문장
  const talk = (canRecognize || azureReady())
    ? S.shuffle(ws).slice(0, isReviewDay(d) ? 5 : 3).map((w) => ({ type: "test", id: w.id, mode: "chunk_speak", part: 4 })) : [];
  st.L.test = { day: d, results: [], total: choice.length + spell.length + order.length + talk.length };
  const steps = [{ type: "testintro", day: d, n1: choice.length, n2: spell.length, n3: order.length, n4: talk.length }, ...choice,
    { type: "phase", emoji: "🔤", title: "2부 · 스펠링", sub: "알파벳을 하나씩 눌러 단어를 완성해요" }, ...spell];
  if (order.length) steps.push({ type: "phase", emoji: "🧩", title: "3부 · 문장 만들기", sub: "섞여 있는 단어를 순서대로 눌러 문장을 완성해요" }, ...order);
  if (talk.length) steps.push({ type: "phase", emoji: "🎤", title: "4부 · 문장 말하기", sub: "문장을 정확하게 읽으면 통과! 먼저 들어 봐도 돼요" }, ...talk);
  runSteps(`Day ${d} 테스트`, steps, () => testRoundEnd(d));
}

function stepTestIntro(step) {
  const rec = dayRec(step.day);
  const rv = isReviewDay(step.day);
  lessonFrame(`<div class="celebrate"><div class="big">${rv ? "🌟" : "📝"}</div><h1>Day ${step.day} ${rv ? "복습 " : ""}테스트</h1>
    <p class="muted" style="margin:6px 0 18px">${rv ? `모두 맞히면 ${esc(dayTheme(step.day))} 통과!` : "모두 맞히면 오늘 단어 통과!"}</p>
    <div class="card test-rules">
      <div><b>1부</b> 4지선다 ${step.n1}문제</div>
      <div><b>2부</b> 스펠링 ${step.n2}문제</div>
      ${step.n3 ? `<div><b>3부</b> 문장 만들기 ${step.n3}문제</div>` : ""}
      ${step.n4 ? `<div><b>4부</b> 문장 말하기 ${step.n4}문제</div>` : ""}
      <div class="muted">힌트는 없어요. 틀린 문제는 다시 도전할 수 있어요</div>
    </div>
    ${rec.test_rounds ? `<p class="muted" style="margin:12px 0 0">지난번에 ${rec.test_rounds}번 도전했어요. 이번엔 할 수 있어!</p>` : ""}
    <button class="btn" id="go" style="margin-top:22px">테스트 시작!</button></div>`);
  document.getElementById("go").onclick = nextStep;
}

function testRoundEnd(d) {
  const L = st.L, T = L.test;
  const rec = dayRec(d);
  const correct = T.results.filter((r) => r.ok).length;
  const wrong = T.results.filter((r) => !r.ok).map((r) => r.q);
  rec.test_rounds = (rec.test_rounds || 0) + 1;
  if (rec.first_total == null) { rec.first_total = T.results.length; rec.first_correct = correct; }
  if (rec.status === "learning") { rec.status = "testing"; rec.learned_at = rec.learned_at || S.nowISO(); }

  if (!wrong.length) {
    const perfect = rec.first_correct === rec.first_total;
    rec.status = "passed"; rec.passed_at = S.nowISO();
    saveDay(rec);
    const bonus = (isReviewDay(d) ? 100 : 50) + (perfect ? 30 : 0);
    L.session.xp += bonus; L.session.ended_at = S.nowISO(); saveSess(L.session);
    DB.flush();
    return celebrate({
      name: callName(), day: d, theme: dayTheme(d), perfect, rounds: rec.test_rounds, review: isReviewDay(d),
      firstCorrect: rec.first_correct, total: rec.first_total, xp: bonus, wordCount: dayWords(d).length,
      words: isReviewDay(d) ? S.shuffle(dayWords(d)).slice(0, 7) : dayWords(d), stamps: stampBoard(null, d), say: sayText, fx,
      onHome: () => endLesson(), onListen: () => { endLesson(false); st.listen.list = "today"; go("listen"); },
    });
  }
  saveDay(rec);
  const ws = [...new Set(wrong.map((q) => q.id))].map((id) => st.byId[id]);
  lessonFrame(`<div class="celebrate"><div class="big">💪</div>
    <h1>${correct}개 맞았어요!</h1>
    <p class="muted" style="margin:6px 0 16px">틀린 <b style="color:var(--primary-d)">${wrong.length}문제</b>만 다시 맞히면 통과예요</p>
    <div class="wlist" style="text-align:left">${ws.map((w) => `<button class="wrow" data-id="${w.id}"><span class="em">${w.emoji}</span>
      <span><div class="w">${esc(S.spoken(w))}</div><div class="m">${esc(w.meaning)}</div></span><span class="bx" style="background:var(--sky)">🔊</span></button>`).join("")}</div>
    <p class="muted" style="font-size:17px;margin:10px 0 18px">단어를 눌러 한 번 더 들어 보세요</p>
    <button class="btn" id="again">다시 도전!</button></div>`);
  document.querySelectorAll(".wrow").forEach((b) => (b.onclick = () => say(st.byId[b.dataset.id], "ek")));
  document.getElementById("again").onclick = () => {
    T.results = [];
    runSteps(`Day ${d} 재도전`, S.shuffle(wrong).map((q) => ({ ...q, retryRound: true })), () => testRoundEnd(d));
  };
}

// ═════════════════════════ 문제 화면 ═════════════════════════
function distractors(w, n = 3) {
  const others = st.words.filter((x) => x.id !== w.id);
  const sameDay = S.shuffle(others.filter((x) => x.day === w.day)).slice(0, 2);
  const out = [];
  for (const x of [...sameDay, ...S.shuffle(others.filter((x) => x.type === w.type)), ...S.shuffle(others)]) {
    if (out.length >= n) break;
    if ([w, ...out].some((y) => y.emoji === x.emoji || y.meaning === x.meaning || S.spoken(y) === S.spoken(x))) continue;
    out.push(x);
  }
  return out;
}

function phaseLabel(step) {
  if (step.sent) return step.type === "test" ? `문장 테스트 · ${step.mode === "chunk_speak" ? "2부 문장 말하기" : "1부 한글 보고 만들기"}${step.retryRound ? " · 재도전" : ""}` : `3단계 · 단어 순서 맞추기${step.again ? " · 다시 도전" : ""}`;
  if (step.type === "test") return `${{ 1: "1부 · 4지선다", 2: "2부 · 스펠링", 3: "3부 · 문장 만들기", 4: "4부 · 문장 말하기" }[step.part]}${step.retryRound ? " · 재도전" : ""}`;
  if (step.type === "review" || step.type === "quiz") return `복습${step.retry ? " · 다시 도전" : ""}`;
  if (step.round) return `스펠링 ${step.round}/2${step.mode !== "spell" ? " · 뜻 보고 고르기" : ""}${step.again ? " · 다시 도전" : ""}`;
  return `연습${step.again ? " · 한 번 더" : ""}`;
}

function stepQuiz(step, w) {
  if (step.mode === "spell") return quizSpell(step, w);
  if (step.mode === "speak") return quizSpeak(step, w);
  if (step.mode === "chunk_speak") return quizSentence(step, w);
  if (step.mode === "order") return quizOrder(step, w);
  const isTest = step.type === "test";
  const opts = S.shuffle([w, ...distractors(w)]);
  const listen = step.mode === "listen_pick";
  const head = listen
    ? `<p class="prompt">잘 듣고 알맞은 뜻을 골라요</p>
       <div style="text-align:center;margin-bottom:18px"><button class="speaker big" id="spk">🔊</button>
         <div><button class="sbtn slow" id="spkSlow" style="margin-top:12px">🐢 천천히 듣기</button></div></div>`
    : `<p class="prompt">영어로 뭐라고 할까요?</p>
       <div class="card wordcard" style="padding:18px;margin-bottom:18px"><div class="emoji" style="font-size:64px">${w.emoji}</div>
       <div class="meaning">${esc(w.meaning)}</div></div>`;
  const optHtml = opts.map((o) => listen
    ? `<button class="opt" data-id="${o.id}"><span class="em">${o.emoji}</span>${esc(o.meaning)}</button>`
    : `<button class="opt en" data-id="${o.id}">${esc(S.spoken(o))}</button>`).join("");
  lessonFrame(`<p class="phase">${phaseLabel(step)}</p>${head}
    <div class="options ${!listen && opts.some((o) => S.spoken(o).length > 11) ? "one-col" : ""}">${optHtml}</div>
    ${isTest ? "" : `<div style="text-align:center;margin-top:18px"><button class="hint-btn" id="hint">💡 힌트</button></div>`}`);

  let hint = false, answered = false;
  if (listen) {
    st.L.sayT = setTimeout(() => say(w, "w"), 500);
    document.getElementById("spk").onclick = () => say(w, "w");
    document.getElementById("spkSlow").onclick = () => say(w, "w", SLOW);
  }
  document.getElementById("hint")?.addEventListener("click", (e) => {
    hint = true; e.currentTarget.remove();
    S.shuffle([...document.querySelectorAll(".opt")].filter((b) => b.dataset.id !== w.id)).slice(0, 2).forEach((b) => b.classList.add("gone"));
  });
  document.querySelectorAll(".opt").forEach((b) => (b.onclick = () => {
    if (answered) return; answered = true;
    const ok = b.dataset.id === w.id;
    b.classList.add(ok ? "right" : "wrong");
    if (!ok) document.querySelector(`.opt[data-id="${w.id}"]`)?.classList.add("right");
    answer(step, w, ok, hint);
  }));
}

const DECOY = "abcdefghiklmnoprstuwy";
function quizSpell(step, w) {
  const isTest = step.type === "test" || step.hard;          // 2회차 스펠링도 시험처럼 (힌트 없음·가짜 알파벳)
  const letters = w.word.split("");                       // 띄어쓰기·아포스트로피 포함
  const pos = letters.map((ch, i) => (ch === " " || ch === "'" ? -1 : i)).filter((i) => i >= 0); // 글자 칸 위치
  const need = pos.map((i) => letters[i]);
  const decoys = isTest && need.length >= 3
    ? Array.from({ length: 2 }, () => DECOY[Math.floor(Math.random() * DECOY.length)]) : [];
  const tiles = S.shuffle([...need, ...decoys].map((ch) => ({ ch })));
  const slots = Array(need.length).fill(null);              // {tile, fixed}
  let hint = false, answered = false;
  const small = need.length > 10 ? "sm xs" : need.length > 7 ? "sm" : "";
  lessonFrame(`<p class="phase">${phaseLabel(step)}</p><p class="prompt">알파벳을 순서대로 눌러요</p>
    <div class="card wordcard" style="padding:16px"><div class="emoji" style="font-size:56px">${w.emoji}</div>
      <div class="meaning">${esc(w.meaning)}</div>
      ${sndBtns("w", "듣기")}</div>
    <div class="slots ${small}" id="slots"></div><div class="tiles ${small}" id="tiles"></div>
    <div class="spell-tools">
      <button class="hint-btn" id="undo">⌫ 지우기</button>
      ${isTest ? "" : `<button class="hint-btn" id="hint">💡 한 글자 보기</button>`}
    </div>`);
  st.L.sayT = setTimeout(() => say(w, "w"), 500);
  bindSnd(w);
  const $s = document.getElementById("slots"), $t = document.getElementById("tiles");
  const draw = () => {
    let k = 0;
    $s.innerHTML = letters.map((ch) => {
      if (ch === " ") return `<span class="slot-gap"></span>`;
      if (ch === "'") return `<span class="slot-ap">'</span>`;
      const i = k++, s = slots[i];
      return `<button class="slot ${s?.fixed ? "fixed" : ""} ${!s && slots.findIndex((x) => !x) === i ? "next" : ""}" data-i="${i}">${s ? tiles[s.tile].ch : ""}</button>`;
    }).join("");
    const used = new Set(slots.filter(Boolean).map((s) => s.tile));
    $t.innerHTML = tiles.map((t, i) => `<button class="tile ${used.has(i) ? "used" : ""}" data-t="${i}">${t.ch}</button>`).join("");
  };
  const check = () => {
    if (slots.some((s) => !s) || answered) return;
    answered = true;
    const ok = slots.map((s) => tiles[s.tile].ch).join("") === need.join("");
    document.querySelectorAll(".slot").forEach((el) => el.classList.add(ok ? "good" : "bad"));
    setTimeout(() => answer(step, w, ok, hint), ok ? 250 : 450);
  };
  $t.onclick = (e) => {
    const b = e.target.closest(".tile"); if (!b || answered || b.classList.contains("used")) return;
    const i = slots.findIndex((s) => !s); if (i < 0) return;
    slots[i] = { tile: +b.dataset.t }; draw(); check();
  };
  $s.onclick = (e) => {
    const b = e.target.closest(".slot"); if (!b || answered) return;
    const i = +b.dataset.i; if (slots[i] && !slots[i].fixed) { slots[i] = null; draw(); }
  };
  document.getElementById("undo").onclick = () => {
    if (answered) return;
    for (let i = slots.length - 1; i >= 0; i--) if (slots[i] && !slots[i].fixed) { slots[i] = null; break; }
    draw();
  };
  document.getElementById("hint")?.addEventListener("click", () => {
    if (answered) return;
    hint = true;
    const i = slots.findIndex((s, k) => !s || tiles[s.tile].ch !== need[k]);
    if (i < 0) return;
    if (slots[i]) slots[i] = null;
    const used = new Set(slots.filter(Boolean).map((s) => s.tile));
    let t = tiles.findIndex((x, k) => x.ch === need[i] && !used.has(k));
    if (t < 0) {
      const k = slots.findIndex((s, j) => s && !s.fixed && j !== i && tiles[s.tile].ch === need[i]);
      t = slots[k].tile; slots[k] = null;
    }
    slots[i] = { tile: t, fixed: true }; draw(); check();
  });
  draw();
}

// ── 문장 만들기: 예문을 단어 카드로 쪼개 섞고, 순서대로 눌러 완성 ──
function orderTokens(w) {
  const { target } = sentenceParts(w);
  const end = (target.match(/[.?!]+$/) || [""])[0];
  return { tokens: target.slice(0, target.length - end.length).split(/\s+/).filter(Boolean), end, target, get length() { return this.tokens.length; } };
}
function quizOrder(step, w) {
  const { tokens, end } = orderTokens(w);
  let pool = tokens.map((t, i) => ({ t, i }));
  for (let k = 0; k < 6 && pool.every((p, j) => p.i === j); k++) pool = S.shuffle(pool); // 원래 순서 그대로 나오지 않게
  if (pool.every((p, j) => p.i === j)) pool.push(pool.shift());
  const picked = [];
  let answered = false;
  const isTest = step.type === "test";
  lessonFrame(`<p class="phase">${phaseLabel(step)}</p><p class="prompt">단어를 순서대로 눌러 문장을 만들어요</p>
    <div class="card wordcard" style="padding:16px"><div class="emoji" style="font-size:52px">${w.emoji}</div>
      <div class="meaning" style="font-size:22px">${esc(w.example_ko)}</div>
      ${isTest ? "" : sndBtns("x", "문장 듣기")}</div>
    <div class="order-line" id="line"></div>
    <div class="order-pool" id="pool"></div>
    <div class="spell-tools"><button class="hint-btn" id="undo">⌫ 하나 지우기</button></div>`);
  if (!isTest) bindSnd(w);
  const $l = document.getElementById("line"), $p = document.getElementById("pool");
  const draw = () => {
    $l.innerHTML = picked.length
      ? picked.map((k, n) => `<button class="otok on" data-n="${n}">${esc(pool[k].t)}</button>`).join("") + (picked.length === pool.length ? `<span class="oend">${esc(end)}</span>` : "")
      : `<span class="ohint">여기에 문장이 만들어져요</span>`;
    $p.innerHTML = pool.map((p, k) => `<button class="otok ${picked.includes(k) ? "used" : ""}" data-k="${k}">${esc(p.t)}</button>`).join("");
  };
  const check = () => {
    if (picked.length < pool.length || answered) return;
    answered = true;
    const made = picked.map((k) => pool[k].t).join(" ");
    const ok = made.toLowerCase() === tokens.join(" ").toLowerCase(); // 같은 단어가 두 번 나와도 글자 순서로 판정
    $l.classList.add(ok ? "good" : "bad");
    setTimeout(() => answer(step, w, ok, false, { quiet: true, transcript: made + end }), ok ? 300 : 500);
    if (ok) setTimeout(() => say(w, "x"), 350);
  };
  $p.onclick = (e) => {
    const b = e.target.closest(".otok"); if (!b || answered || b.classList.contains("used")) return;
    picked.push(+b.dataset.k); draw(); check();
  };
  $l.onclick = (e) => {
    const b = e.target.closest(".otok"); if (!b || answered) return;
    picked.splice(+b.dataset.n, 1); draw();
  };
  document.getElementById("undo").onclick = () => { if (!answered) { picked.pop(); draw(); } };
  draw();
}

// ── 3부 문장 말하기 테스트: 단어가 들어간 문장을 읽고, 음성이 일치해야 통과 ──
function sentenceParts(w) {
  if (w.type === "sentence") return { target: w.example, keys: [] };
  const sents = (w.example.match(/[^.?!]+[.?!]/g) || [w.example]).map((x) => x.trim());
  const ex = normalize(w.example).split(" ");
  const key = normalize(S.spoken(w)).split(" ")
    // 예문 속 실제 형태로 맞춤 (leg → legs, hurt → hurts)
    .map((k) => ex.find((e) => e === k) || ex.find((e) => e.startsWith(k) && e.length - k.length <= 2)).filter(Boolean).join(" ");
  const keys = key ? [key] : [];
  const has = (x) => keys.every((k) => k.split(" ").every((t) => normalize(x).split(" ").includes(t)));
  return { target: sents.find(has) || sents[0], keys };
}
function quizSentence(step, w) {
  const { target, keys } = sentenceParts(w);
  const key = w.type === "sentence" ? "" : S.spoken(w);
  const i = target.toLowerCase().indexOf(key.toLowerCase());
  const shown = i >= 0
    ? esc(target.slice(0, i)) + `<b>${esc(target.slice(i, i + key.length))}</b>` + esc(target.slice(i + key.length))
    : esc(target);
  lessonFrame(`<p class="phase">${phaseLabel(step)}</p><p class="prompt">문장을 소리 내어 읽어요</p>
    <div class="card wordcard" style="padding:18px"><div class="emoji" style="font-size:56px">${w.emoji}</div>
      <div class="pattern">${karaHTML(target, key)}</div><div class="muted" style="font-size:18px">${esc(w.example_ko)}</div>
      ${sndBtns("x", "문장 듣기")}</div>
    <button class="mic" id="mic">🎤</button><div class="stars" id="stars"></div>
    <div class="heard" id="heard">🎤 버튼을 누르고 또박또박 읽어요</div><div id="more" style="margin-top:12px"></div>`);
  bindSnd(w);
  let tries = 0, answered = false;
  const more = document.getElementById("more");
  // 5번 말해도 안 되면 넘어갈 수 있음 — 테스트 통과를 막지 않고 '도움 받음'으로 기록
  const giveUp = () => {
    if (more.childElementCount) return;
    more.innerHTML = `<p class="muted" style="margin:0 0 6px;font-size:16px;text-align:center">5번 도전했으니 넘어가도 돼요 👍</p><button class="btn ghost" id="later">다음으로 ▶</button>`;
    document.getElementById("later").onclick = () => {
      if (answered) return; answered = true;
      answer(step, w, true, true, { quiet: true });
    };
  };
  let busy = false;
  document.getElementById("mic").onclick = async () => {
    if (answered) return;
    if (busy) { stopSpeaking(); return; }   // 말하는 중에 다시 누르면 '다 말했어요'
    if (micLocked()) return;
    busy = true;
    const mic = document.getElementById("mic"), stars = document.getElementById("stars"), heard = document.getElementById("heard");
    mic.classList.add("on"); heard.textContent = "듣고 있어요… 읽어 보세요! 다 읽으면 🎤를 한 번 더 눌러요";
    document.querySelector(".wordcard")?.classList.add("speaking");
    karaReset();
    try {
      const r = await judgeSpeech({ target, keys, timeoutMs: 9000, onInterim: (t) => karaUpdate(t) });
      document.getElementById("kara")?.classList.remove("listening");
      karaFinal(r);
      tries++;
      stars.textContent = "⭐".repeat(r.score) + "☆".repeat(3 - r.score);
      heard.textContent = judgeMsg(r, "정확해요!");
      if (r.pass) {
        cheerIfGreat(r);
        answered = true;
        answer(step, w, true, false, { score: r.score, transcript: judgeTranscript(r), quiet: true });
      } else if (tries >= 5) giveUp();
    } catch (e) {
      if (isMicOff(e)) heard.textContent = MIC_HELP;
      else if (e.message === "retry") heard.textContent = "채점이 잠깐 안 됐어요. 🎤를 눌러 한 번만 더 읽어 줘요!";
      else {
        heard.textContent = "잘 안 들렸어요. 버튼을 누르고 다시 읽어 보세요";
        tries++; if (tries >= 5) giveUp();
      }
    } finally {
      busy = false;
      document.getElementById("mic")?.classList.remove("on");
      document.querySelector(".wordcard")?.classList.remove("speaking");
      document.getElementById("kara")?.classList.remove("listening");
    }
  };
}

// 복습: 뜻 보고 영어로 말하기 (인식 안 되면 플래시카드 자가 체크)
function quizSpeak(step, w) {
  const en = S.spoken(w);
  const selfCheck = !canRecognize;
  lessonFrame(`<p class="phase">복습 · 말하기</p><p class="prompt">영어로 말해 보세요</p>
    <div class="card wordcard" style="padding:18px"><div class="emoji" style="font-size:64px">${w.emoji}</div>
      <div class="meaning">${esc(w.meaning)}</div><div class="word hidden" id="ans">${esc(en)}</div></div>
    ${selfCheck
      ? `<p class="muted" style="text-align:center;margin:18px 0">소리 내어 말해 본 다음 정답을 확인해요</p>
         <div id="sc"><button class="btn sky" id="reveal">정답 보기</button></div>`
      : `<button class="mic" id="mic">🎤</button><div class="stars" id="stars"></div><div class="heard" id="heard">버튼을 누르고 말해요</div>
         <button class="btn ghost small" id="giveup" style="margin-top:14px">모르겠어요</button>`}`);
  if (selfCheck) {
    document.getElementById("reveal").onclick = () => {
      document.getElementById("ans").classList.remove("hidden");
      say(w, "w");
      document.getElementById("sc").innerHTML = `<div class="stack">
        <button class="btn mint" data-r="correct">맞게 말했어요 😀</button>
        <div class="row"><button class="btn ghost small" data-r="hint">헷갈렸어요 🤔</button>
        <button class="btn ghost small" data-r="wrong">몰랐어요 😅</button></div></div>`;
      document.querySelectorAll("[data-r]").forEach((b) => (b.onclick = () => {
        const r = b.dataset.r;
        answer(step, w, r !== "wrong", r === "hint", { quiet: true });
      }));
    };
    return;
  }
  let tries = 0, answered = false;
  document.getElementById("giveup").onclick = () => {
    if (answered) return; answered = true;
    document.getElementById("ans").classList.remove("hidden");
    answer(step, w, false, false);
  };
  let busy = false;
  document.getElementById("mic").onclick = async () => {
    if (answered) return;
    if (busy) { stopSpeaking(); return; }
    if (micLocked()) return;
    busy = true;
    const mic = document.getElementById("mic"), stars = document.getElementById("stars"), heard = document.getElementById("heard");
    mic.classList.add("on"); heard.textContent = "듣고 있어요…";
    try {
      const r = await judgeSpeech({ target: en, timeoutMs: 6000 });
      tries++;
      stars.textContent = "⭐".repeat(r.score) + "☆".repeat(3 - r.score);
      heard.textContent = r.az ? `발음 ${r.az.pron}점` : `"${r.transcript}" 라고 들렸어요`;
      cheerIfGreat(r);
      if (r.pass || tries >= 2) {   // 정확할 때만 정답. 두 번 틀리면 정답을 보여 주고 '틀림'으로 기록
        answered = true;
        document.getElementById("ans").classList.remove("hidden");
        answer(step, w, r.pass, false, { score: r.score, transcript: judgeTranscript(r) });
      } else heard.textContent += " · 한 번 더!";
    } catch (e) {
      heard.textContent = isMicOff(e) ? MIC_HELP : "잘 안 들렸어요. 다시 눌러 주세요";
    } finally { busy = false; document.getElementById("mic")?.classList.remove("on"); }
  };
}

// ═════════════════════════ 채점 · 기록 ═════════════════════════
function record(w, { mode, phase, correct, hint = false, score = null, transcript = null, review = false }) {
  const L = st.L;
  const p = st.progress[w.id];
  const before = p?.box ?? null;
  let after = before;
  if (p && review) {
    const np = S.applyResult(p, correct ? (hint ? "hint" : "correct") : "wrong");
    st.progress[w.id] = np; DB.saveProgress(np); after = np.box;
  } else if (p && mode !== "speak") {
    const np = { ...p, correct_count: p.correct_count + (correct ? 1 : 0), wrong_count: p.wrong_count + (correct ? 0 : 1), last_reviewed_at: S.nowISO() };
    st.progress[w.id] = np; DB.saveProgress(np);
  }
  DB.logAnswer({
    client_id: S.uuid(), session_id: L.session.id, learner_id: DB.learner.id, word_id: w.id, mode, phase,
    is_correct: !!correct, hint_used: !!hint, speak_score: score, transcript,
    box_before: before, box_after: after, answered_at: S.nowISO(),
  });
  L.session.ended_at = S.nowISO();
  saveSess(L.session);
  return { before, after };
}

const PRAISE = ["잘했어요! 🎉", "정답! 👍", "멋져요! ✨", "최고예요! 🌟", "완벽해요! 💯", "천재인데? 🧠", "바로 그거야! 🙌"];
const COMBO = { 3: "3연속 정답! 🔥", 5: "5연속! 멈출 수 없어! 🚀", 7: "7연속! 영어 천재 등장! 👑", 10: "10연속!! 대단해! 🏆" };

function answer(step, w, ok, hint, extra = {}) {
  const L = st.L;
  const phase = step.type === "test" ? "test" : (step.type === "review" || step.type === "quiz") ? "review" : "practice";
  const isReview = step.type === "review" && !step.retry;
  const { before, after } = record(w, { mode: step.mode, phase, correct: ok, hint, review: isReview, ...extra });
  if (isReview) L.session.reviewed_words++;
  if (ok) { L.session.correct++; L.session.xp += step.type === "test" ? 5 : hint ? 1 : 2; }
  saveSess(L.session);
  L.combo = ok && !hint ? (L.combo || 0) + 1 : 0;

  let note = "";
  if (step.type === "test") {
    L.test.results.push({ q: step, ok });
  } else if (step.type === "practice" && (!ok || hint)) {
    // 반복 학습: 틀리거나 힌트를 쓴 단어는 조금 뒤에 다시 나옴 (맞힐 때까지)
    const at = Math.min(L.steps.length, L.i + 4);
    L.steps.splice(at, 0, { ...step, again: true });
    note = ok ? "조금 뒤에 힌트 없이 한 번 더!" : "괜찮아요! 조금 뒤에 다시 나와요";
  } else if (!ok && step.type === "review" && !step.retry) {
    L.steps.push({ type: "quiz", id: w.id, mode: step.mode === "speak" ? "meaning_pick" : step.mode, retry: true });
  }
  ok ? fx("ok") : fx("no");

  let boxMsg = "";
  if (isReview && after !== before) boxMsg = after === S.GRAD_BOX ? " · 졸업! 🎓" : after > before ? ` · 상자 ${after}로 ⬆️` : ` · 상자 ${after}로`;
  const combo = ok && COMBO[L.combo] ? `<div class="combo">${COMBO[L.combo]}</div>` : "";
  const fb = document.createElement("div");
  fb.className = `feedback ${ok ? "ok" : "no"}`;
  fb.innerHTML = `<div class="inner">${combo}<div class="msg">${ok ? (hint ? "힌트로 맞혔어요! 💡" : pick(PRAISE)) : "아쉬워요! 정답은 이거예요"}${boxMsg}</div>
    <div class="ans">${step.mode === "order" || step.mode === "chunk_speak"
      ? `<span class="en">${esc(sentenceParts(w).target)}</span><br><span style="font-size:17px">${esc(w.example_ko)}</span>`
      : `<span class="en">${esc(S.spoken(w))}</span> ${w.emoji} ${esc(w.meaning)}`}</div>
    ${note ? `<div class="muted" style="margin:-6px 0 12px;font-size:18px">${note}</div>` : ""}
    <button class="btn ${ok ? "mint" : ""}" id="cont">계속</button></div>`;
  document.body.appendChild(fb);
  if (!extra.quiet) L.sayT = setTimeout(() => say(w, "w"), 250);
  fb.querySelector("#cont").onclick = () => { stopAll(); nextStep(); };
  // 테스트에서 맞히면 자동으로 다음 문제 (리듬감)
  if (step.type === "test" && ok) L.auto = setTimeout(() => { if (document.body.contains(fb)) { stopAll(); nextStep(); } }, 1400);
}

function finishReviewOnly() {
  const s = st.L.session;
  lessonFrame(`<div class="celebrate"><div class="big">🏆</div><h1>복습 끝!</h1>
    <p class="muted">${esc(callName())}, 정말 잘했어요</p>
    <div class="stat3"><div class="card"><b>${s.reviewed_words}</b><span>복습</span></div>
    <div class="card"><b>${s.correct}</b><span>정답</span></div>
    <div class="card"><b>+${s.xp}</b><span>⭐ 점수</span></div></div>
    <button class="btn" id="home">홈으로</button></div>`);
  fx("win");
  document.getElementById("home").onclick = () => endLesson();
}

function endLesson(navigate = true) {
  stopSpeaking(true); setMode(null);
  stopAll();
  document.querySelector(".feedback")?.remove();
  document.querySelector(".party")?.remove();
  if (st.L) { clearTimeout(st.L.auto); clearTimeout(st.L.sayT); st.L.session.ended_at = S.nowISO(); saveSess(st.L.session); }
  st.L = null;
  DB.flush();
  if (navigate) go("home");
}

// ═════════════════════════ 🎧 듣기 ═════════════════════════
function playlists() {
  const all = Object.values(st.progress);
  const w = (ps) => ps.map((p) => st.byId[p.word_id]).filter(Boolean);
  const weekAgo = S.todayKST(-6);
  const done0 = passedToday(), done = done0 && !isSentDay(done0.day) ? done0 : null, cur = currentDay();
  const todayDay = done ? done.day : cur;
  const todayWords = todayDay ? dayWords(todayDay).filter((x) => done || st.progress[x.id]) : [];
  const nextDay = done ? cur : cur && cur + 1 <= lastDay() ? cur + 1 : null;
  return [
    { key: "today", em: "✨", t: todayDay ? `오늘 단어 (Day ${todayDay})` : "오늘 단어", words: todayWords },
    { key: "due", em: "🔁", t: "오늘 복습할 단어", words: w(S.dueList(st.progress, 999)) },
    { key: "week", em: "📅", t: "이번 주 배운 단어", words: w(all.filter((p) => S.kstDate(p.first_learned_at) >= weekAgo)) },
    { key: "weak", em: "💪", t: "자주 틀린 단어", words: w(all.filter((p) => p.wrong_count > 0)
        .sort((a, b) => b.wrong_count / (b.correct_count + b.wrong_count) - a.wrong_count / (a.correct_count + a.wrong_count)).slice(0, 30)) },
    { key: "all", em: "📚", t: "배운 단어 전체", words: w(all), shuffle: true },
    { key: "preview", em: "👀", t: nextDay ? `다음 단어 미리 듣기 (Day ${nextDay})` : "다음 단어 미리 듣기", words: nextDay ? dayWords(nextDay) : [] },
  ];
}

function seg(name, options, cur) {
  return `<div class="seg" data-seg="${name}">${options.map(([v, label]) =>
    `<button data-v="${v}" class="${String(v) === String(cur) ? "on" : ""}">${label}</button>`).join("")}</div>`;
}

function renderListen() {
  const P = st.player, o = st.listen;
  const lists = playlists();
  const sel = lists.find((l) => l.key === o.list) || lists[0];
  const active = P.state !== "idle";
  const cur = P.current;
  const pos = active ? `${P.wordsHeard + 1}번째 단어 · ${Math.floor(P.seconds / 60)}분 들음` : "";
  const mp3 = mp3Count() > 0;

  $app.innerHTML = `${statusbar()}<h1>🎧 듣기 반복</h1>
    <p class="muted" style="margin-bottom:12px">버스·지하철에서 이어폰으로 들어요</p>
    <section class="card now">
      ${cur ? `<div class="emoji">${cur.emoji}</div><div class="word">${esc(S.spoken(cur))}</div><div class="meaning">${esc(cur.meaning)}</div>`
            : `<div class="emoji">🎧</div><div class="muted">아래에서 목록을 고르고 재생해요</div>`}
      <div class="pos">${P.state === "waiting-screen" ? "화면을 켜면 이어서 들려요" : pos}</div>
      <div class="controls">
        <button class="c" id="prev" ${active ? "" : "disabled"}>⏮</button>
        <button class="c play" id="pp">${P.state === "playing" ? "⏸" : "▶"}</button>
        <button class="c" id="nextw" ${active ? "" : "disabled"}>⏭</button>
        ${active ? `<button class="c" id="stop">⏹</button>` : ""}
      </div>
    </section>
    <p class="note ${mp3 ? "blue" : ""}" style="margin-top:12px">${mp3
      ? "🔒 화면을 꺼도 계속 들려요. 잠금화면에서 ⏯ ⏭ 버튼으로 조작할 수 있어요."
      : "⚠️ 음성 파일이 아직 없어서 기기 음성으로 읽어요. 이때는 화면을 켜 두어야 해요."}</p>
    <h2>무엇을 들을까요?</h2>
    <div class="playlist">${lists.map((l) => `<button class="pl ${l.key === sel.key ? "on" : ""}" data-pl="${l.key}" ${l.words.length ? "" : "disabled"}>
      <span class="em">${l.em}</span><span class="t">${l.t}</span><span class="n">${l.words.length}개</span></button>`).join("")}</div>
    <h2>듣는 방법</h2>
    <div class="stack">
      <div class="field"><label>순서</label>${seg("dir", [["ek", "영어 → 뜻"], ["ke", "뜻 → 떠올리기 → 영어"]], o.dir)}</div>
      <div class="field"><label>한 단어 반복</label>${seg("repeat", [[1, "1번"], [2, "2번"], [3, "3번"]], o.repeat)}</div>
      <div class="field"><label>속도</label>${seg("rate", [[0.8, "천천히"], [1, "보통"]], o.rate)}</div>
      <div class="field"><label>예문도 듣기</label>${seg("example", [[false, "단어만"], [true, "예문 포함"]], o.example)}</div>
      <div class="field"><label>자동 끄기</label>${seg("sleepMin", [[0, "없음"], [10, "10분"], [20, "20분"], [30, "30분"]], o.sleepMin)}</div>
      ${mp3 ? `<button class="btn ghost small" id="dl">📥 지하철용 미리 저장 (오프라인)</button>` : ""}
    </div>`;

  document.querySelectorAll("[data-pl]").forEach((b) => (b.onclick = () => { o.list = b.dataset.pl; saveListenOpts(); if (P.state !== "idle") startListening(); else renderListen(); }));
  document.querySelectorAll("[data-seg]").forEach((g) => g.querySelectorAll("button").forEach((b) => (b.onclick = () => {
    const k = g.dataset.seg, v = b.dataset.v;
    o[k] = k === "dir" ? v : k === "example" ? v === "true" : Number(v);
    saveListenOpts();
    if (P.state !== "idle") startListening(); else renderListen();
  })));
  document.getElementById("pp").onclick = () => {
    if (P.state === "playing") P.pause();
    else if (P.state === "paused" || P.state === "waiting-screen") P.resume();
    else startListening();
  };
  document.getElementById("prev").onclick = () => P.skip(-1);
  document.getElementById("nextw").onclick = () => P.skip(1);
  document.getElementById("stop")?.addEventListener("click", () => P.stop());
  document.getElementById("dl")?.addEventListener("click", prefetchAudio);
}
function saveListenOpts() { LSset(DB.k("listenOpts"), st.listen); }

function startListening() {
  const P = st.player, o = st.listen;
  const sel = playlists().find((l) => l.key === o.list);
  if (!sel?.words.length) return toast("이 목록에는 아직 단어가 없어요");
  if (P.state !== "idle") P.stop();
  P.load(sel.words, { dir: o.dir, repeat: o.repeat, rate: o.rate, example: o.example, sleepMin: o.sleepMin, loop: true, shuffle: !!sel.shuffle });
  st.audioSession = newSession("audio");
  saveSess(st.audioSession);
  P.onChange = () => { if (st.tab === "listen" && !st.L) renderListen(); };
  P.onProgress = () => {
    const s = st.audioSession; if (!s) return;
    s.audio_seconds = Math.round(P.seconds); s.audio_words = P.wordsHeard; s.ended_at = S.nowISO();
    saveSess(s);
    if (P.state === "idle") {
      if (P.stopReason === "sleep") toast("자동 끄기 시간이 되어 멈췄어요 😴");
      st.audioSession = null;
    }
  };
  P.start();
}

async function prefetchAudio() {
  const urls = new Set();
  for (const l of playlists()) {
    if (!["today", "due", "week", "preview"].includes(l.key)) continue;
    for (const w of l.words) for (const v of ["w", "x", "ek", "ke", "ex"]) urls.add(mp3Url(w.id, v));
    for (const v of ["ws", "xs"]) urls.add(mp3Url(w.id, v));
  }
  const btn = document.getElementById("dl");
  let n = 0;
  for (const u of urls) {
    try { await fetch(u); } catch {}
    n++; if (btn) btn.textContent = `📥 저장 중… ${n}/${urls.size}`;
  }
  if (btn) btn.textContent = `✅ ${urls.size}개 저장 완료`;
}

// ═════════════════════════ 📚 단어장 ═════════════════════════
function renderWords() {
  const all = Object.values(st.progress);
  const counts = Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((b) => [b, all.filter((p) => p.box === b).length]));
  const list = all.filter((p) => p.box === st.wordBox)
    .sort((a, b) => (a.next_due < b.next_due ? -1 : 1)).map((p) => ({ p, w: st.byId[p.word_id] })).filter((x) => x.w);
  const remaining = st.words.filter((x) => !st.progress[x.id]).length;
  $app.innerHTML = `${statusbar()}<h1>📚 내 단어장</h1>
    <p class="muted" style="margin-bottom:14px">맞히면 다음 상자로! 상자 6을 넘으면 졸업 🎓</p>
    <div class="boxes">${[1, 2, 3, 4, 5, 6, 7].map((b) => `<button data-b="${b}" class="${b === st.wordBox ? "on" : ""}" style="border-top:5px solid var(--b${b})">
      <b>${counts[b]}</b>${b === 7 ? "졸업" : "상자" + b}</button>`).join("")}</div>
    <div class="wlist">${list.length ? list.map(({ p, w }) => `<button class="wrow" data-id="${w.id}"><span class="em">${w.emoji}</span>
      <span><div class="w">${esc(S.spoken(w))}</div><div class="m">${esc(w.meaning)}</div></span>
      <span class="bx" style="background:var(--b${p.box})">${p.box === 7 ? "🎓" : p.next_due <= today() ? "오늘" : p.next_due.slice(5).replace("-", "/")}</span></button>`).join("")
      : `<p class="muted" style="text-align:center;padding:30px 0">이 상자는 비어 있어요</p>`}</div>
    <p class="muted" style="text-align:center;margin-top:18px">아직 배우지 않은 단어 ${remaining}개</p>`;
  document.querySelectorAll("[data-b]").forEach((b) => (b.onclick = () => { st.wordBox = +b.dataset.b; renderWords(); }));
  document.querySelectorAll(".wrow").forEach((b) => (b.onclick = () => say(st.byId[b.dataset.id], "ek")));
}

// ═════════════════════════ 🏆 보상 ═════════════════════════
async function renderRewards() {
  const strk = S.streak(dayMap()), xp = totalXP();
  const grads = Object.values(st.progress).filter((p) => p.box === S.GRAD_BOX).map((p) => st.byId[p.word_id]).filter(Boolean);
  const slots = Math.max(12, Math.ceil((grads.length + 1) / 6) * 6);
  const draw = (rewards) => {
    const val = { streak: strk, graduated: grads.length, xp, days: passedDays().length };
    const unit = { streak: "일 연속", graduated: "개 졸업", xp: "점", days: " Day 통과" };
    $app.innerHTML = `${statusbar()}<h1>🏆 보상</h1>
      <section class="stat3"><div class="card"><b>🔥${strk}</b><span>연속 학습일</span></div>
        <div class="card"><b>${passedDays().length}</b><span>통과한 Day</span></div><div class="card"><b>${xp}</b><span>⭐ 점수</span></div></section>
      <h2>부모님과 약속한 보상</h2>
      <div class="stack">${rewards.length ? rewards.map((r) => {
        const v = val[r.condition_type] ?? 0, pct = Math.min(100, Math.round((v / r.target) * 100)), done = v >= r.target || r.achieved_at;
        return `<div class="card goal ${done ? "done" : ""}"><div class="top"><span>${done ? "🎁" : "🎯"} ${esc(r.title)}</span>
          <span class="muted">${Math.min(v, r.target)}/${r.target}${unit[r.condition_type]}</span></div>
          <div class="meter"><i style="width:${done ? 100 : pct}%"></i></div>${done ? `<p style="color:var(--mint-d)">달성! 부모님께 말씀드려요 🎉</p>` : ""}</div>`;
      }).join("") : `<p class="note">아직 보상이 없어요. 부모님께 목표를 정해 달라고 해요!</p>`}</div>
      <h2>졸업 스티커 🎓 ${grads.length}개</h2>
      <div class="card"><div class="sticker-wall">${Array.from({ length: slots }, (_, i) =>
        grads[i] ? `<span title="${esc(grads[i].word)}">${grads[i].emoji}</span>` : `<span class="empty">?</span>`).join("")}</div></div>
      <p style="text-align:center;margin:28px 0 8px"><a href="parent.html" class="muted" style="font-size:17px">👨‍👩‍👦 부모님 화면</a></p>`;
  };
  draw(DB.mode === "local" ? await DB.loadRewards() : LSget(DB.k("rewards"), []));
  if (DB.mode === "cloud") { const r = await DB.loadRewards(); if (st.tab === "rewards") draw(r); }
}

boot();

// ═════════════ 👆 버튼 클릭음 + 연타 방지 ═════════════
// - 모든 버튼에 작은 "똑" 소리
// - 같은 버튼을 0.7초 안에 또 누르면 무시 + 버튼이 살짝 흔들림
// - 2초 안에 3번 넘게 연타하면 🐢 "천천히~" 말풍선 (스펠링 알파벳·문장 조각처럼 빨리 눌러야 하는 버튼은 제외)
(() => {
  const FAST_OK = ".tile, .slot, .otok, #undo";   // 빨리 눌러도 되는 버튼
  let lastKey = "", lastAt = 0, mash = [], turtleAt = 0;
  // 같은 버튼 판별: id, 아니면 data-* 값과 글자 (재생 중 표시처럼 바뀌는 class 는 쓰지 않음)
  const keyOf = (b) => b.id || `${Object.entries(b.dataset).map(([k, v]) => k + "=" + v).join("&")}|${b.textContent.trim().slice(0, 20)}`;
  const turtle = () => {
    if (Date.now() - turtleAt < 8000) return;
    turtleAt = Date.now();
    fx("slow");
    document.querySelector(".turtle")?.remove();
    const t = document.createElement("div");
    t.className = "turtle";
    t.innerHTML = `<span>🐢</span><b>천천히~ 한 번만 눌러도 돼요!</b>`;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 2200);
  };
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button, .opt");
    if (!b || b.disabled) return;
    if (b.id === "mic") return;                         // 마이크는 따로 연타 방지가 있음 (녹음 중 소리 안 냄)
    const now = Date.now();
    if (b.matches(FAST_OK)) { fx("tap"); return; }
    const key = keyOf(b);
    if (key === lastKey && now - lastAt < 700) {
      e.preventDefault(); e.stopImmediatePropagation();
      b.classList.remove("wiggle"); void b.offsetWidth; b.classList.add("wiggle");
      mash = mash.filter((t) => now - t < 2000); mash.push(now);
      if (mash.length >= 2) turtle();
      return;
    }
    lastKey = key; lastAt = now;
    fx("tap");
  }, true);
  // 마이크: 결과 직후 쉬는 시간에 누르면 거북이 안내
  document.addEventListener("click", (e) => {
    const m = e.target.closest("#mic");
    if (!m || !m.classList.contains("cool")) return;
    mash = mash.filter((t) => Date.now() - t < 2000); mash.push(Date.now());
    if (mash.length >= 2) turtle();
  }, true);
})();
