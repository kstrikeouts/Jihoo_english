// ⚾⚽ 단어 스타디움 — 배운 단어로 하는 20분 게임 복습
// - 실제로 플레이한 시간(가만히 둔 시간 제외)이 20분이 되면 "오늘 연속 기록 지킴"
// - Day 진도는 넘어가지 않음 (앱에서 처리)
// - 경기 4종을 돌아가며: 홈런 더비(듣기) → 페널티킥(뜻) → 선수 카드 짝맞추기 → 스펠링 패스
import { say, stopAll, audioCtx } from "./audio.js";

export const GOAL_SEC = 20 * 60;
const IDLE_SEC = 30;            // 30초 넘게 아무것도 안 누르면 시간이 멈춤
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
    u.lang = "en-US"; u.rate = 1.08; u.pitch = 1.35; u.volume = 1;
    const v = speechSynthesis.getVoices().find((x) => /en[-_]US/i.test(x.lang) && /Aaron|Fred|Daniel|Alex|Guy|Male/i.test(x.name))
      || speechSynthesis.getVoices().find((x) => /en[-_]US/i.test(x.lang));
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

// ═════════════ 게임 본체 ═════════════
export function startGame({ root, pool, allWords, saved = {}, onAnswer, onProgress, onDone, onExit }) {
  let active = saved.active || 0, done = !!saved.done, best = saved.best || 0;
  let score = 0, combo = 0, maxCombo = 0, answered = 0, correct = 0, alive = true, lastTouch = Date.now();
  let gameIdx = 0;

  // 많이 틀린 단어·아직 약한 단어가 더 자주
  const weightOf = (w) => 1 + (w._wrong || 0) * 2 + ((w._box ?? 1) <= 2 ? 2 : 0);
  const draw = (n, filter = () => true) => {
    const list = pool.filter(filter), out = [];
    const bag = list.map((w) => ({ w, k: Math.random() ** (1 / weightOf(w)) })).sort((a, b) => b.k - a.k);
    for (const { w } of bag) { if (out.length >= n) break; if (!out.some((x) => x.word === w.word)) out.push(w); }
    return out;
  };
  const distract = (w, n, key = "word") => {
    const src = pool.length >= n + 2 ? pool : allWords;
    return shuffle(src.filter((x) => x[key] !== w[key] && x.id !== w.id)).slice(0, n);
  };

  root.innerHTML = `<div class="g-wrap">
    <div class="g-hud">
      <button class="g-x" id="gExit" aria-label="나가기">✕</button>
      <div class="g-score"><b id="gScore">0</b><small>점</small></div>
      <div class="g-combo" id="gCombo"></div>
      <div class="g-time"><div class="g-bar"><i id="gBar"></i></div><small id="gTime"></small></div>
    </div>
    <div class="g-crowd" aria-hidden="true">${["🙌", "🧢", "📣", "👏", "🎺", "🙌", "📣", "👏", "🧢", "🎉", "🙌", "👏"].map((e, i) => `<span style="--i:${i}">${e}</span>`).join("")}</div>
    <div class="g-stage" id="gStage"></div>
  </div>`;
  const stage = root.querySelector("#gStage"), wrap = root.querySelector(".g-wrap");
  const $ = (id) => root.querySelector("#" + id);

  const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  const hud = () => {
    $("gScore").textContent = score;
    const pct = Math.min(100, (active / GOAL_SEC) * 100);
    $("gBar").style.width = pct + "%";
    $("gBar").classList.toggle("full", done);
    $("gTime").textContent = done ? "🏅 오늘 기록 지킴!" : `${fmt(active)} / 20:00`;
    $("gCombo").innerHTML = combo >= 2 ? `<span class="pulse">🔥 ${combo} 콤보</span>` : "";
  };
  hud();

  // 플레이 시간: 1초마다, 최근 30초 안에 눌렀고 화면이 보일 때만 증가
  const touch = () => { lastTouch = Date.now(); };
  root.addEventListener("pointerdown", touch, true);
  const timer = setInterval(() => {
    if (!alive || document.hidden || Date.now() - lastTouch > IDLE_SEC * 1000) return;
    active++;
    if (active % 5 === 0) onProgress?.(active);
    if (!done && active >= GOAL_SEC) { done = true; onProgress?.(active); onDone?.(); celebrateDone(); }
    hud();
  }, 1000);

  const exit = () => {
    if (!alive) return;
    alive = false; clearInterval(timer); stopAll();
    best = Math.max(best, score);
    onProgress?.(active);
    onExit?.({ score, best, maxCombo, answered, correct, active, done });
  };
  $("gExit").onclick = exit;

  const result = (w, mode, ok, host) => {
    answered++; if (ok) correct++;
    onAnswer?.(w, mode, ok);
    if (ok) {
      combo++; maxCombo = Math.max(maxCombo, combo);
      const pts = 10 * (1 + Math.floor(combo / 3));
      score += pts; SFX.ding(combo); floatScore(host, `+${pts}`);
      if (combo > 0 && combo % 5 === 0) { bigText(wrap, `${combo} COMBO! 🔥`, "combo"); SFX.cheer(1.2); setTimeout(() => shout(pickOne(["On fire!", "Unstoppable!", "Amazing!"])), 900); }
    } else { combo = 0; }
    hud();
  };

  function celebrateDone() {
    SFX.fanfare(); setTimeout(() => SFX.cheer(2.4), 400); confetti(wrap, 40); setTimeout(() => shout("Champion! Great job, Jihu!"), 700);
    const el = document.createElement("div"); el.className = "g-trophy";
    el.innerHTML = `<div class="tro">🏆</div><b>20분 완주!</b><p>오늘 연속 기록을 지켰어요 🔥<br>Day 진도는 내일 이어서 해요</p>
      <div class="row"><button class="btn" id="gKeep">계속 하기 ⚾</button><button class="btn ghost" id="gHome">홈으로</button></div>`;
    wrap.appendChild(el);
    el.querySelector("#gKeep").onclick = () => el.remove();
    el.querySelector("#gHome").onclick = () => { el.remove(); exit(); };
  }

  // 경기 소개 배너
  const GAMES = [
    { key: "homerun", icon: "⚾", name: "홈런 더비", tip: "소리를 듣고 맞는 단어를 쳐요!", run: homeRun },
    { key: "penalty", icon: "⚽", name: "페널티킥", tip: "단어 뜻이 있는 골대 구석으로 슛!", run: penalty },
    { key: "cards", icon: "🃏", name: "선수 카드 짝맞추기", tip: "영어 카드와 뜻 카드를 짝지어요", run: cards },
    { key: "spell", icon: "🥅", name: "스펠링 패스", tip: "알파벳 공을 순서대로 패스해서 골!", run: spellPass },
  ];
  async function intro(g, n) {
    SFX.whistle();
    stage.innerHTML = `<div class="g-intro"><div class="g-intro-ic">${g.icon}</div>
      <small>${n}경기</small><h2>${g.name}</h2><p>${g.tip}</p></div>`;
    await wait(1700);
  }

  (async function loop() {
    let n = 1;
    while (alive) {
      const g = GAMES[gameIdx % GAMES.length]; gameIdx++;
      await intro(g, n++);
      if (!alive) break;
      try { await g.run(); } catch (e) { console.warn("game", e); }
      if (!alive) break;
      SFX.cheer(1.4);
      stage.innerHTML = `<div class="g-intro"><div class="g-intro-ic">🏁</div><h2>경기 끝!</h2><p>현재 ${score}점 · 최고 콤보 ${maxCombo}</p></div>`;
      await wait(1500);
    }
  })();

  // ── ⚾ 홈런 더비: 소리 듣고 단어 고르기 (6구) ──
  async function homeRun() {
    const qs = draw(6);
    for (let i = 0; i < qs.length && alive; i++) {
      const w = qs[i];
      const opts = shuffle([w, ...distract(w, 2)]);
      stage.innerHTML = `<div class="hr">
        <div class="hr-sky"><div class="hr-board">⚾ ${i + 1} / ${qs.length}</div></div>
        <div class="hr-field">
          <div class="hr-mound">🧢</div>
          <div class="hr-ball" id="ball">⚾</div>
          <div class="hr-plate"></div>
          <div class="hr-bat" id="bat"></div>
        </div>
        <button class="hr-replay" id="rep">🔊 다시 듣기</button>
        <div class="hr-opts">${opts.map((o, k) => `<button class="hr-opt" data-k="${k}">${esc(shown(o))}</button>`).join("")}</div>
      </div>`;
      const ball = $("ball"), bat = $("bat");
      $("rep").onclick = () => say(w, "w").catch(() => {});
      await wait(350); if (!alive) return;
      ball.classList.add("pitch"); SFX.whoosh();
      say(w, "w").catch(() => {});
      const pick = await new Promise((res) => stage.querySelectorAll(".hr-opt").forEach((b) => (b.onclick = () => res(+b.dataset.k))));
      if (!alive) return;
      stage.querySelectorAll(".hr-opt").forEach((b) => (b.disabled = true));
      const ok = opts[pick].id === w.id;
      const btn = stage.querySelector(`[data-k="${pick}"]`);
      btn.classList.add(ok ? "good" : "bad");
      if (!ok) stage.querySelector(`[data-k="${opts.findIndex((o) => o.id === w.id)}"]`).classList.add("good");
      bat.classList.add("swing");
      if (ok) {
        SFX.crack(); ball.classList.remove("pitch"); ball.classList.add("homer");
        setTimeout(() => SFX.cheer(1.6), 120);
        bigText(stage, "HOME RUN!", "hr"); confetti(stage, 18);
        setTimeout(() => shout(pickOne(["Home run!", "It's outta here!", "What a hit!", "Going, going, gone!"])), 500);
      } else {
        SFX.boo(); ball.classList.add("miss"); bigText(stage, "STRIKE!", "strike"); setTimeout(() => shout("Strike!"), 300);
      }
      result(w, "listen_pick", ok, stage);
      await wait(ok ? 1500 : 1900);
    }
  }

  // ── ⚽ 페널티킥: 영어 보고 뜻이 적힌 구석으로 (6킥, 10초 제한) ──
  async function penalty() {
    const qs = draw(6);
    const spots = ["tl", "tr", "bl", "br"];
    for (let i = 0; i < qs.length && alive; i++) {
      const w = qs[i];
      const opts = shuffle([w, ...distract(w, 3, "meaning")]);
      stage.innerHTML = `<div class="pk">
        <div class="pk-word"><small>⚽ ${i + 1} / ${qs.length}</small><b>${esc(shown(w))}</b></div>
        <div class="pk-goal">
          <div class="pk-net"></div>
          ${opts.map((o, k) => `<button class="pk-spot ${spots[k]}" data-k="${k}">${esc(o.meaning)}</button>`).join("")}
          <div class="pk-keeper" id="keeper">🧤</div>
        </div>
        <div class="pk-timer"><i id="pkT"></i></div>
        <div class="pk-ball" id="pball">⚽</div>
      </div>`;
      const ballEl = $("pball"), keeper = $("keeper"), bar = $("pkT");
      requestAnimationFrame(() => { bar.style.transition = "width 10s linear"; bar.style.width = "0%"; });
      const pick = await new Promise((res) => {
        const to = setTimeout(() => res(-1), 10000);
        stage.querySelectorAll(".pk-spot").forEach((b) => (b.onclick = () => { clearTimeout(to); res(+b.dataset.k); }));
      });
      if (!alive) return;
      stage.querySelectorAll(".pk-spot").forEach((b) => (b.disabled = true));
      bar.style.transition = "none";
      const right = opts.findIndex((o) => o.id === w.id);
      const ok = pick === right;
      const shot = pick < 0 ? right : pick;
      SFX.kick();
      ballEl.className = `pk-ball shot-${spots[shot]}`;
      // 골키퍼: 맞히면 반대쪽으로, 틀리면 그 구석을 막음
      const opp = { tl: "br", tr: "bl", bl: "tr", br: "tl" };
      keeper.className = `pk-keeper dive-${ok ? opp[spots[shot]] : spots[shot]}`;
      await wait(420);
      if (ok) { SFX.horn(); SFX.cheer(1.8); bigText(stage, "GOOOAL! ⚽", "goal"); confetti(stage, 22); stage.querySelector(".pk-net").classList.add("shake"); setTimeout(() => shout(pickOne(["Goooal!", "What a shot!", "Top corner!", "Goal!"])), 350); }
      else { SFX.save(); setTimeout(() => SFX.boo(), 150); bigText(stage, pick < 0 ? "시간 초과!" : "선방!", "strike"); setTimeout(() => shout("Saved!"), 300); }
      stage.querySelector(`[data-k="${right}"]`).classList.add("good");
      if (!ok && pick >= 0) stage.querySelector(`[data-k="${pick}"]`).classList.add("bad");
      result(w, "meaning_pick", ok, stage);
      await wait(ok ? 1500 : 2000);
    }
  }

  // ── 🃏 선수 카드 짝맞추기: 6쌍 ──
  async function cards() {
    const ws = draw(6, (w) => w.meaning.length <= 12);
    if (ws.length < 3) return;
    const deck = shuffle(ws.flatMap((w, i) => [{ i, w, face: shown(w), en: true }, { i, w, face: w.meaning, en: false }]));
    stage.innerHTML = `<div class="cd"><p class="cd-tip">영어 카드 ⚾ + 뜻 카드 ⚽ 짝을 찾아요</p>
      <div class="cd-grid">${deck.map((c, k) => `<button class="cd-card" data-k="${k}">
        <span class="cd-back ${c.en ? "bb" : "sc"}">${c.en ? "⚾" : "⚽"}</span>
        <span class="cd-front ${c.en ? "en" : "ko"}">${esc(c.face)}</span></button>`).join("")}</div></div>`;
    const els = [...stage.querySelectorAll(".cd-card")];
    // 처음 1.2초 살짝 보여 주기
    els.forEach((e) => e.classList.add("open")); SFX.flip(); await wait(1300); els.forEach((e) => e.classList.remove("open")); SFX.flip();
    let matched = 0, first = null, lock = false;
    const missed = new Set();
    await new Promise((resolve) => {
      els.forEach((el, k) => (el.onclick = async () => {
        if (!alive) return resolve();
        if (lock || el.classList.contains("open") || el.classList.contains("done")) return;
        el.classList.add("open"); SFX.flip();
        const c = deck[k];
        if (c.en) say(c.w, "w").catch(() => {});
        if (first === null) { first = k; return; }
        const a = deck[first], fa = els[first]; first = null;
        if (a.i === c.i && a.en !== c.en) {
          fa.classList.add("done"); el.classList.add("done"); matched++;
          result(c.w, "meaning_pick", !missed.has(c.i), stage);
          if (matched === ws.length) { await wait(400); SFX.cheer(1.6); bigText(stage, "PERFECT MATCH!", "goal"); confetti(stage, 24); shout("Perfect match!"); await wait(1400); resolve(); }
        } else {
          lock = true; missed.add(a.i); missed.add(c.i); combo = 0; hud();
          fa.classList.add("no"); el.classList.add("no"); SFX.boo();
          await wait(800); fa.classList.remove("open", "no"); el.classList.remove("open", "no"); lock = false;
        }
      }));
    });
  }

  // ── 🥅 스펠링 패스: 알파벳 공을 순서대로 (4문제) ──
  async function spellPass() {
    const qs = draw(4, (w) => /^[A-Za-z]+$/.test(w.word) && w.word.length >= 3 && w.word.length <= 9);
    for (let i = 0; i < qs.length && alive; i++) {
      const w = qs[i], target = w.word.toLowerCase();
      const abc = "abcdefghijklmnopqrstuvwxyz".split("").filter((c) => !target.includes(c));
      const letters = shuffle([...target, abc[Math.floor(Math.random() * abc.length)]]);
      stage.innerHTML = `<div class="sp">
        <div class="sp-q"><small>🥅 ${i + 1} / ${qs.length}</small><span class="sp-emo">${w.emoji}</span><b>${esc(w.meaning)}</b>
          <button class="sp-rep" id="srep">🔊</button></div>
        <div class="sp-slots">${[...target].map((_, k) => `<span class="sp-slot" data-s="${k}"></span>`).join("")}<span class="sp-goal">🥅</span></div>
        <div class="sp-balls">${letters.map((l, k) => `<button class="sp-ball" data-k="${k}" style="--d:${k * 0.05}s">${l}</button>`).join("")}</div>
      </div>`;
      $("srep").onclick = () => say(w, "w").catch(() => {});
      let pos = 0, mistakes = 0;
      await new Promise((resolve) => {
        stage.querySelectorAll(".sp-ball").forEach((b) => (b.onclick = async () => {
          if (!alive) return resolve();
          if (b.disabled) return;
          if (b.textContent === target[pos]) {
            b.disabled = true; b.classList.add("used");
            const slot = stage.querySelector(`[data-s="${pos}"]`); slot.textContent = target[pos]; slot.classList.add("fill");
            SFX.pop(pos); pos++;
            if (pos === target.length) {
              SFX.kick(); stage.querySelector(".sp-goal").classList.add("score");
              await wait(250); SFX.horn(); SFX.cheer(1.5); bigText(stage, "GOAL! ⚽", "goal"); confetti(stage, 16);
              say(w, "w").catch(() => {});
              result(w, "spell", mistakes === 0, stage);
              await wait(1500); resolve();
            }
          } else {
            mistakes++; combo = 0; hud(); SFX.save(); b.classList.remove("nope"); void b.offsetWidth; b.classList.add("nope");
          }
        }));
      });
    }
  }

  return { exit };
}
