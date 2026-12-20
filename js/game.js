// 🎮 단어 스타디움 — 배운 단어로 하는 자가 테스트 + 타워 디펜스
// [자가 테스트] 20문제 × (① 뜻 고르기 → ② 스펠링 → ③ 발음 통과) · 15개 이상 정답 → 쇼츠 10분
// [타워 디펜스] 위에서 내려오는 단어를 맞혀서 요격, 틀리거나 기지에 닿으면 HP 감소
import { say, stopAll, audioCtx } from "./audio.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const shuffle = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const shown = (w) => w.word.replace(/___/g, "…");

// ═════════════ 🔊 효과음 (모두 합성 — 파일 없음) ═════════════
const SFX = (() => {
  let noiseBuf = null;
  const ctx = () => { const c = audioCtx(); if (c.state !== "running") c.resume().catch(() => {}); return c; };
  const noise = (c) => {
    if (!noiseBuf) {
      noiseBuf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
      const d = noiseBuf.getChannelData(0); let b = 0;
      for (let i = 0; i < d.length; i++) { b = 0.97 * b + 0.03 * (Math.random() * 2 - 1); d[i] = (Math.random() * 2 - 1) * 0.5 + b * 3; }
    }
    const s = c.createBufferSource(); s.buffer = noiseBuf; return s;
  };
  const env = (c, g, t, a, peak, d) => { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); };
  const tone = (type, f0, f1, dur, vol = 0.2, delay = 0) => {
    const c = ctx(), t = c.currentTime + delay, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    env(c, g, t, 0.01, vol, dur); o.connect(g).connect(c.destination); o.start(t); o.stop(t + dur + 0.05);
  };
  const burst = (dur, vol, type, freq, q = 1, delay = 0, sweepTo = 0) => {
    const c = ctx(), t = c.currentTime + delay, s = noise(c), f = c.createBiquadFilter(), g = c.createGain();
    f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q; if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
    env(c, g, t, 0.005, vol, dur); s.connect(f).connect(g).connect(c.destination); s.start(t, Math.random()); s.stop(t + dur + 0.05);
  };
  return {
    crack() { burst(0.06, 0.9, "highpass", 2500, 0.7); tone("square", 1800, 900, 0.05, 0.12); tone("sine", 220, 90, 0.12, 0.25); },
    whoosh() { burst(0.35, 0.35, "bandpass", 400, 1.2, 0, 3000); },
    kick() { tone("sine", 160, 45, 0.18, 0.6); burst(0.05, 0.4, "lowpass", 900); },
    cheer(len = 1.8) {
      const c = ctx(), t = c.currentTime, s = noise(c), f = c.createBiquadFilter(), f2 = c.createBiquadFilter(), g = c.createGain();
      f.type = "bandpass"; f.frequency.value = 1100; f.Q.value = 0.6; f2.type = "peaking"; f2.frequency.value = 2400; f2.gain.value = 6;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.5, t + 0.25); g.gain.setValueAtTime(0.5, t + len * 0.55); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      s.connect(f).connect(f2).connect(g).connect(c.destination); s.start(t); s.stop(t + len + 0.1);
      [0.15, 0.4, 0.7].forEach((d, i) => tone("triangle", 880 + i * 220, 1320 + i * 200, 0.18, 0.05, d));   // 휘파람
    },
    whistle() {
      const c = ctx(), t = c.currentTime;
      [0, 0.32].forEach((d, i) => {
        const o = c.createOscillator(), lfo = c.createOscillator(), lg = c.createGain(), g = c.createGain();
        o.type = "sine"; o.frequency.value = 2900; lfo.frequency.value = 38; lg.gain.value = 140;
        lfo.connect(lg).connect(o.frequency); env(c, g, t + d, 0.01, 0.16, i ? 0.55 : 0.18);
        o.connect(g).connect(c.destination); o.start(t + d); lfo.start(t + d); o.stop(t + d + 0.8); lfo.stop(t + d + 0.8);
      });
    },
    horn() { tone("sawtooth", 233, 0, 0.9, 0.12); tone("sawtooth", 294, 0, 0.9, 0.1); tone("sawtooth", 349, 0, 0.9, 0.08); },
    boo() { tone("triangle", 330, 220, 0.25, 0.2); tone("triangle", 247, 165, 0.35, 0.2, 0.22); },
    save() { tone("square", 200, 120, 0.12, 0.12); burst(0.15, 0.35, "lowpass", 700); },
    flip() { burst(0.04, 0.3, "highpass", 3000); },
    pop(i = 0) { tone("sine", 600 + i * 90, 900 + i * 110, 0.09, 0.22); },
    ding(combo = 1) { const b = 660 * Math.pow(1.06, Math.min(combo, 12)); tone("triangle", b, 0, 0.12, 0.2); tone("triangle", b * 1.5, 0, 0.2, 0.15, 0.08); },
    fanfare() { [523, 659, 784, 1047].forEach((f, i) => tone("triangle", f, 0, 0.22, 0.18, i * 0.11)); tone("triangle", 1047, 0, 0.6, 0.18, 0.5); tone("triangle", 1319, 0, 0.6, 0.12, 0.5); },
  };
})();

// 📣 아나운서 외침 (기기 영어 음성, 신나게)
function shout(text) {
  try {
    if (!window.speechSynthesis) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "ko-KR"; u.rate = 1.1; u.pitch = 1.3; u.volume = 1;
    const v = speechSynthesis.getVoices().find((x) => /ko[-_]KR/i.test(x.lang));
    if (v) u.voice = v;
    speechSynthesis.speak(u);
  } catch {}
}
const pickOne = (a) => a[Math.floor(Math.random() * a.length)];

// ═════════════ 화면 효과 ═════════════
function confetti(host, n = 26) {
  const box = document.createElement("div"); box.className = "g-confetti";
  const items = ["⭐", "🎉", "✨", "⚾", "⚽", "🏆", "🎊"];
  box.innerHTML = Array.from({ length: n }, () => {
    const x = Math.random() * 100, d = 0.6 + Math.random() * 0.9, r = Math.random() * 720 - 360, s = 18 + Math.random() * 18;
    return `<i style="left:${x}%;--d:${d}s;--r:${r}deg;font-size:${s}px">${items[Math.floor(Math.random() * items.length)]}</i>`;
  }).join("");
  host.appendChild(box); setTimeout(() => box.remove(), 1800);
}
function bigText(host, text, cls = "") {
  const el = document.createElement("div"); el.className = `g-big ${cls}`; el.textContent = text;
  host.appendChild(el); setTimeout(() => el.remove(), 1300);
}
function floatScore(host, text) {
  const el = document.createElement("div"); el.className = "g-plus"; el.textContent = text;
  host.appendChild(el); setTimeout(() => el.remove(), 900);
}

// ═════════════ 공통 ═════════════
function drawWords(pool, n, filter = () => true) {
  const list = pool.filter(filter);
  const weight = (w) => 1 + (w._wrong || 0) * 2 + ((w._box ?? 1) <= 2 ? 2 : 0);
  const out = [];
  while (out.length < n && list.length) {
    const bag = list.map((w) => ({ w, k: Math.random() ** (1 / weight(w)) })).sort((a, b) => b.k - a.k);
    for (const { w } of bag) { if (out.length >= n) break; if (!out.some((x) => x.word === w.word) || list.length < n) out.push(w); }
    if (list.length >= n) break;
  }
  return shuffle(out).slice(0, n);
}
function choicesFor(w, pool, allWords, n, key) {
  const src = pool.length >= n + 3 ? pool : allWords;
  const seen = new Set([w[key]]);
  const out = [];
  for (const x of shuffle(src)) { if (out.length >= n) break; if (!seen.has(x[key])) { seen.add(x[key]); out.push(x); } }
  return shuffle([w, ...out]);
}
function hudHTML(right = "") {
  return `<div class="g-hud"><button class="g-x" id="gExit" aria-label="나가기">✕</button>
    <div class="g-score"><b id="gScore">0</b><small id="gUnit">점</small></div><div class="g-combo" id="gCombo"></div>
    <div class="g-time">${right}</div></div>`;
}

// ═════════════ 📝 자가 테스트 ═════════════
export const TEST_N = 20, TEST_PASS = 15;
export function startSelfTest({ root, pool, allWords, pronounce, onAnswer, onFinish, onExit }) {
  let alive = true, idx = 0, right = 0;
  const words = drawWords(pool, TEST_N, (w) => w.word.replace(/[^A-Za-z]/g, "").length <= 14);
  root.innerHTML = `<div class="g-wrap t-wrap">${hudHTML(`<div class="t-dots" id="tDots">${words.map(() => "<i></i>").join("")}</div>`)}
    <div class="g-stage" id="gStage"></div></div>`;
  const stage = root.querySelector("#gStage"), wrap = root.querySelector(".g-wrap"), $ = (id) => root.querySelector("#" + id);
  $("gUnit").textContent = `/ ${TEST_N}`;
  const exit = () => { if (!alive) return; alive = false; stopAll(); onExit?.({ idx, right }); };
  $("gExit").onclick = exit;
  const dots = () => { $("gScore").textContent = right; };

  (async () => {
    SFX.whistle();
    stage.innerHTML = `<div class="g-intro"><div class="g-intro-ic">📝</div><h2>자가 테스트</h2>
      <p>${TEST_N}문제 중 <b>${TEST_PASS}개 이상</b> 맞히면<br>🎬 야구 쇼츠 10분!</p>
      <p class="t-rule">① 뜻 고르기 → ② 스펠링 → ③ 발음<br>①②를 한 번에 맞히면 정답 ⭕</p></div>`;
    await wait(2600);
    for (idx = 0; idx < words.length && alive; idx++) {
      const w = words[idx];
      const ok1 = await stepMeaning(w);
      if (!alive) return;
      const ok2 = await stepSpell(w);
      if (!alive) return;
      await stepSpeak(w);
      if (!alive) return;
      const ok = ok1 && ok2;
      if (ok) right++;
      onAnswer?.(w, "selftest", ok);
      const dot = root.querySelectorAll("#tDots i")[idx]; dot.className = ok ? "o" : "x";
      dots();
      if (ok) { SFX.ding(right); bigText(stage, "정답 ⭕", "goal"); } else { SFX.boo(); bigText(stage, "아쉬워요 ❌", "strike"); }
      await wait(1100);
    }
    if (!alive) return;
    const pass = right >= TEST_PASS;
    onFinish?.({ right, total: words.length, pass });
    if (pass) { SFX.fanfare(); setTimeout(() => SFX.cheer(2.4), 400); confetti(wrap, 40); shout("통과! 지후 최고!"); }
    else { SFX.whistle(); shout("잘했어요! 다시 도전!"); }
    stage.innerHTML = `<div class="g-intro t-end"><div class="g-intro-ic">${pass ? "🏆" : "💪"}</div>
      <h2>${right} / ${words.length}개 정답</h2>
      <p>${pass ? "통과! 🎬 야구 쇼츠 10분이 열렸어요!" : `${TEST_PASS}개 이상이면 쇼츠가 열려요. 다시 도전!`}</p>
      <div class="row"><button class="btn" id="tAgain">${pass ? "한 번 더" : "다시 도전 💪"}</button><button class="btn ghost" id="tHome">홈으로</button></div></div>`;
    $("tAgain").onclick = () => { alive = false; startSelfTest({ root, pool, allWords, pronounce, onAnswer, onFinish, onExit }); };
    $("tHome").onclick = exit;
  })();

  // ① 영어 → 뜻 4지선다
  function stepMeaning(w) {
    const opts = choicesFor(w, pool, allWords, 3, "meaning");
    stage.innerHTML = `<div class="t-step"><p class="t-tag">${idx + 1}번 · ① 뜻 고르기</p>
      <div class="t-word">${esc(shown(w))}</div><button class="t-snd" id="tSnd">🔊</button>
      <div class="t-opts">${opts.map((o, k) => `<button class="t-opt" data-k="${k}"><span>${k + 1}</span>${esc(o.meaning)}</button>`).join("")}</div></div>`;
    $("tSnd").onclick = () => say(w, "w").catch(() => {});
    say(w, "w").catch(() => {});
    return new Promise((res) => stage.querySelectorAll(".t-opt").forEach((b) => (b.onclick = async () => {
      stage.querySelectorAll(".t-opt").forEach((x) => (x.disabled = true));
      const ok = opts[+b.dataset.k].id === w.id;
      b.classList.add(ok ? "good" : "bad");
      stage.querySelector(`[data-k="${opts.findIndex((o) => o.id === w.id)}"]`).classList.add("good");
      ok ? SFX.ding(2) : SFX.boo();
      await wait(ok ? 700 : 1500); res(ok);
    })));
  }

  // ② 뜻 보고 알파벳 골라 스펠링 (틀릴 때마다 다음 글자 힌트)
  function stepSpell(w) {
    const full = w.word;
    const letters = [...full].map((c, i) => ({ c, i })).filter((x) => /[A-Za-z]/.test(x.c));
    const target = letters.map((x) => x.c.toLowerCase());
    const abc = "abcdefghijklmnopqrstuvwxyz".split("").filter((c) => !target.includes(c));
    const extra = shuffle(abc).slice(0, target.length > 8 ? 2 : 3);
    const balls = shuffle([...target, ...extra]);
    stage.innerHTML = `<div class="t-step"><p class="t-tag">${idx + 1}번 · ② 스펠링</p>
      <div class="t-mean"><span>${w.emoji || ""}</span>${esc(w.meaning)}</div>
      <div class="t-slots">${[...full].map((c, i) => /[A-Za-z]/.test(c) ? `<span class="t-slot" data-i="${i}"></span>` : c === " " ? `<span class="t-gap"></span>` : `<span class="t-fix">${esc(c)}</span>`).join("")}</div>
      <p class="t-help" id="tHelp">알파벳을 순서대로 눌러요</p>
      <div class="t-keys">${balls.map((l, k) => `<button class="t-key" data-k="${k}">${l}</button>`).join("")}</div></div>`;
    let pos = 0, miss = 0;
    const help = $("tHelp");
    const fill = (hint) => {
      const slot = stage.querySelector(`[data-i="${letters[pos].i}"]`);
      slot.textContent = letters[pos].c; slot.classList.add(hint ? "hint" : "fill");
      const key = [...stage.querySelectorAll(".t-key:not(.used)")].find((k) => k.textContent === target[pos]);
      key?.classList.add("used"); if (key) key.disabled = true;
      pos++;
    };
    return new Promise((res) => stage.querySelectorAll(".t-key").forEach((b) => (b.onclick = async () => {
      if (b.disabled || pos >= target.length) return;
      if (b.textContent === target[pos]) { SFX.pop(pos); fill(false); }
      else {
        miss++; SFX.save(); b.classList.remove("nope"); void b.offsetWidth; b.classList.add("nope");
        fill(true); help.textContent = `💡 힌트! "${letters[pos - 1].c}" (틀린 횟수 ${miss})`;
      }
      if (pos >= target.length) {
        stage.querySelectorAll(".t-key").forEach((x) => (x.disabled = true));
        say(w, "w").catch(() => {});
        help.textContent = miss ? `완성! (힌트 ${miss}개)` : "완벽해요! 힌트 없이 성공 ✨";
        if (!miss) SFX.ding(3);
        await wait(1200); res(miss === 0);
      }
    })));
  }

  // ③ 발음: 통과할 때까지 (앱의 채점 사용)
  async function stepSpeak(w) {
    stage.innerHTML = `<div class="t-step"><p class="t-tag">${idx + 1}번 · ③ 발음</p><div id="tSpeak"></div></div>`;
    await pronounce($("tSpeak"), w, () => alive);
  }
  return { exit };
}

// ═════════════ 🛡️ 타워 디펜스 ═════════════
export function startDefense({ root, pool, allWords, best = 0, onAnswer, onExit }) {
  let alive = true, hp = 100, score = 0, combo = 0, level = 1, killed = 0, raf = 0, last = 0, spawnT = 0;
  const enemies = [];
  let target = null, nextId = 1, paused = false;
  root.innerHTML = `<div class="g-wrap td-wrap">${hudHTML(`<div class="td-hp"><i id="tdHp"></i></div><small id="tdLv">레벨 1</small>`)}
    <div class="td-field" id="tdField"><div class="td-stars"></div></div>
    <div class="td-base" id="tdBase"><span class="td-tower">🏰</span><span class="td-cannon">⚡</span></div>
    <div class="td-opts" id="tdOpts"></div></div>`;
  const $ = (id) => root.querySelector("#" + id), field = $("tdField"), wrap = root.querySelector(".g-wrap");
  const hud = () => {
    $("gScore").textContent = score;
    $("tdHp").style.width = hp + "%"; $("tdHp").className = hp > 50 ? "" : hp > 25 ? "mid" : "low";
    $("tdLv").textContent = `레벨 ${level}`;
    $("gCombo").innerHTML = combo >= 2 ? `<span class="pulse">🔥 ${combo} 콤보</span>` : "";
  };
  hud();
  const exit = () => { if (!alive) return; alive = false; cancelAnimationFrame(raf); stopAll(); onExit?.({ score, best: Math.max(best, score), killed }); };
  $("gExit").onclick = exit;
  const onVis = () => { paused = document.hidden; last = 0; };
  document.addEventListener("visibilitychange", onVis);

  const MONSTERS = ["👾", "👻", "🛸", "🦖", "🐙", "👹", "🤖", "🐲"];
  function spawn() {
    const w = drawWords(pool, 1)[0]; if (!w) return;
    const reverse = level >= 2 && Math.random() < 0.3;   // 레벨 2부터: 뜻이 내려오면 영어 고르기
    const el = document.createElement("div");
    el.className = "td-enemy" + (reverse ? " rev" : "");
    el.innerHTML = `<span class="m">${MONSTERS[Math.floor(Math.random() * MONSTERS.length)]}</span><b>${esc(reverse ? w.meaning : shown(w))}</b>`;
    const x = 8 + Math.random() * 64;
    el.style.left = x + "%";
    field.appendChild(el);
    const speed = 5.2 + level * 0.9 + Math.random() * 1.5;   // %/초
    enemies.push({ id: nextId++, w, el, y: -8, x, speed, reverse });
  }
  function pickTarget() {
    const t = enemies.reduce((a, e) => (!a || e.y > a.y ? e : a), null);
    if (t === target) return;
    target?.el.classList.remove("lock");
    target = t;
    const box = $("tdOpts");
    if (!t) { box.innerHTML = `<p class="td-wait">적이 온다! 준비~</p>`; return; }
    t.el.classList.add("lock");
    const key = t.reverse ? "word" : "meaning";
    const opts = choicesFor(t.w, pool, allWords, 3, key);
    box.innerHTML = opts.map((o) => `<button class="td-opt ${t.reverse ? "en" : ""}" data-id="${o.id}">${esc(t.reverse ? shown(o) : o.meaning)}</button>`).join("");
    if (!t.reverse) say(t.w, "w").catch(() => {});
    box.querySelectorAll(".td-opt").forEach((b) => (b.onclick = () => fire(t, b)));
  }
  function boom(x, y, big) {
    const b = document.createElement("div"); b.className = "td-boom" + (big ? " big" : "");
    b.style.left = x + "%"; b.style.top = y + "%"; b.textContent = big ? "💥" : "✨";
    field.appendChild(b); setTimeout(() => b.remove(), 600);
  }
  function fire(t, btn) {
    if (!alive || !enemies.includes(t)) return;
    const ok = btn.dataset.id === t.w.id || (t.reverse ? false : false);
    onAnswer?.(t.w, t.reverse ? "td_word" : "td_meaning", ok);
    if (ok) {
      combo++; killed++;
      const pts = 10 * (1 + Math.floor(combo / 3)) + level * 2;
      score += pts;
      // 레이저
      const r = field.getBoundingClientRect(), er = t.el.getBoundingClientRect();
      const laser = document.createElement("div"); laser.className = "td-laser";
      const x1 = r.width / 2, y1 = r.height, x2 = er.left - r.left + er.width / 2, y2 = er.top - r.top + er.height / 2;
      const len = Math.hypot(x2 - x1, y2 - y1), ang = Math.atan2(y2 - y1, x2 - x1);
      laser.style.cssText = `left:${x1}px;top:${y1}px;width:${len}px;transform:rotate(${ang}rad)`;
      field.appendChild(laser); setTimeout(() => laser.remove(), 220);
      SFX.crack(); setTimeout(() => SFX.kick(), 80);
      boom(t.x + 8, t.y, true); floatScore(wrap, `+${pts}`);
      kill(t);
      if (combo % 5 === 0) { bigText(wrap, `${combo} 연속! 🔥`, "combo"); SFX.cheer(1.2); shout(pickOne(["불타오른다!", "아무도 못 막아요!", "대단해요!"])); }
      if (killed % 8 === 0) { level++; bigText(wrap, `레벨 ${level}!`, "goal"); SFX.horn(); shout(`레벨 ${level}!`); }
    } else {
      combo = 0; hp = Math.max(0, hp - 10);
      btn.classList.add("bad"); btn.disabled = true; SFX.boo();
      wrap.classList.remove("hit"); void wrap.offsetWidth; wrap.classList.add("hit");
      const good = $("tdOpts").querySelector(`[data-id="${t.w.id}"]`); good?.classList.add("hint");
    }
    hud(); if (hp <= 0) over();
  }
  function kill(t) {
    t.el.remove(); enemies.splice(enemies.indexOf(t), 1);
    if (target === t) target = null;
    pickTarget();
  }
  function over() {
    if (!alive) return;
    alive = false; cancelAnimationFrame(raf);
    document.removeEventListener("visibilitychange", onVis);
    const nb = score > best; best = Math.max(best, score);
    SFX.boo(); setTimeout(() => (nb ? SFX.fanfare() : SFX.whistle()), 500);
    shout(nb ? "신기록! 최고야!" : "게임 오버! 다시 도전!");
    if (nb) confetti(wrap, 30);
    const el = document.createElement("div"); el.className = "g-trophy";
    el.innerHTML = `<div class="tro">${nb ? "🏆" : "💥"}</div><b>${nb ? "신기록!" : "게임 오버"}</b>
      <p>${score}점 · 물리친 단어 ${killed}개 · 레벨 ${level}<br>최고 기록 ${best}점</p>
      <div class="row"><button class="btn" id="tdAgain">다시 하기 🛡️</button><button class="btn ghost" id="tdHome">홈으로</button></div>`;
    wrap.appendChild(el);
    el.querySelector("#tdAgain").onclick = () => startDefense({ root, pool, allWords, best, onAnswer, onExit });
    el.querySelector("#tdHome").onclick = () => onExit?.({ score, best, killed });
  }
  function tick(ts) {
    if (!alive) return;
    raf = requestAnimationFrame(tick);
    if (paused) return;
    const dt = last ? Math.min(0.1, (ts - last) / 1000) : 0; last = ts;
    spawnT -= dt;
    const maxOn = Math.min(4, 1 + Math.floor(level / 2));
    if (spawnT <= 0 && enemies.length < maxOn) { spawn(); spawnT = Math.max(1.6, 4.2 - level * 0.35); pickTarget(); }
    for (const e of [...enemies]) {
      e.y += e.speed * dt;
      e.el.style.top = e.y + "%";
      if (e.y >= 88) {   // 기지 도착
        onAnswer?.(e.w, e.reverse ? "td_word" : "td_meaning", false);
        hp = Math.max(0, hp - 20); combo = 0;
        boom(e.x + 8, 90, true); SFX.save(); SFX.boo();
        wrap.classList.remove("hit"); void wrap.offsetWidth; wrap.classList.add("hit");
        kill(e); hud();
        if (hp <= 0) return over();
      }
    }
  }
  (async () => {
    SFX.whistle();
    $("tdOpts").innerHTML = `<p class="td-wait">🛡️ 단어 몬스터가 내려와요!<br>맞는 답을 눌러 레이저로 요격!</p>`;
    shout("기지를 지켜라!");
    await wait(2200); if (!alive) return;
    raf = requestAnimationFrame(tick);
  })();
  return { exit };
}
