#!/usr/bin/env python3
"""단어마다 '발음 팁'(tip_say)과 '파닉스 팁'(tip_phonics)을 붙인다.

- 실제 소리는 CMU 발음사전(pip install cmudict)으로 확인한다.
  예) 'ea' 패턴이라도 breakfast 는 /EH/ → "에", eat 은 /IY/ → "이-" 로 다르게 붙임.
- 한 단어에 발음 팁 1개, 파닉스 팁 1개만. 틀린 발음 예시(❌)는 넣지 않는다.
- **굵게** 표시는 앱에서 <b> 로 바뀐다.
- tools/wordbook.py 로 단어장을 다시 만들면 이 스크립트를 한 번 더 돌린다.

사용: python3 tools/make_tips.py [--check]
"""
import json, re, sys
from pathlib import Path
import cmudict

ROOT = Path(__file__).resolve().parent.parent
FILES = [ROOT / f"data/words_g{g}.json" for g in (4, 5, 6)]
CMU = cmudict.dict()

# 예시로 쓸 쉬운 단어 (앱 단어장에 없는 기본 단어 보충용)
BASIC = """cat map hat bag dad bed red pen ten leg big pig sit fish milk dog hot box top fox bus cup sun run fun
cake name game make late lake bike kite time five nine like ride home nose rope bone hope cute tube june use
see tree feet bee green sheep eat sea tea read meat bread head rain train mail day play say way boat coat road
snow slow show cow now how down out house mouse loud book look good cook foot moon food zoo room soon boy toy
oil coin new few saw draw jaw car star park farm arm fork corn horse short sport her bird girl first turn nurse
fur ship shop she wash push chair chin lunch much rich teach this that the mother three thin bath math phone photo
duck back kick sock neck sing ring king long song queen quick quiz knee know knife write wrong city nice face race
page cage giant baby happy candy funny sky fly my cry try light night high right sight eight kitchen watch catch
bridge badge school chorus""".split()

STOP = {"a", "an", "the", "to", "of", "in", "on", "at", "for", "with", "and", "or", "my", "your", "it", "is",
        "up", "out", "off", "by", "be", "do", "go", "get", "have", "take", "make", "one", "some", "how", "what"}
VOW = set("aeiou")

def variants(word):
    return [[re.sub(r"\d", "", x) for x in v] for v in CMU.get(word.lower(), [])]

def phones(word):
    v = variants(word)
    return v[0] if v else None

def stress(word):
    p = CMU.get(word.lower())
    return [int(x[-1]) for x in p[0] if x[-1].isdigit()] if p else []

def has_seq(ph, seq):
    seq = seq.split()
    return any(ph[i:i + len(seq)] == seq for i in range(len(ph) - len(seq) + 1))

# ── 파닉스 패턴: (이름, 철자 정규식, 확인할 소리, 한글 안내) — 위에서부터 우선 ──
PATTERNS = [
    ("igh", r"igh", "AY", "'아이'"),
    ("tch", r"tch", "CH", "'취'"),
    ("dge", r"dge", "JH", "'쥐'"),
    ("a_e", r"a[^aeiouyrw]e$", "EY", "'에이' (끝 e는 소리 없이, a를 길게)"),
    ("i_e", r"i[^aeiouyrw]e$", "AY", "'아이' (끝 e는 소리 없이, i를 길게)"),
    ("o_e", r"o[^aeiouyrw]e$", "OW", "'오우' (끝 e는 소리 없이, o를 길게)"),
    ("u_e", r"u[^aeiouyrw]e$", "UW", "'우-' (끝 e는 조용히)"),
    ("all", r"all", "AO L", "'올'"),
    ("old", r"old", "OW L", "'오울'"),
    ("mb", r"mb$", "M", "'m' (끝 b는 조용한 글자)"),
    ("ear", r"ear", "ER", "'어r' (혀를 말아요)"),
    ("ear", r"ear", "IH R", "'이어r'"),
    ("ear", r"ear", "EH R", "'에어r'"),
    ("ee", r"ee", "IY", "'이-' 길게"),
    ("ea", r"ea(?!r)", "IY", "'이-' 길게"),
    ("ea", r"ea(?!r)", "EH", "'에' (여기선 짧게)"),
    ("ea", r"ea(?!r)", "EY", "'에이'"),
    ("ai", r"ai", "EY", "'에이'"),
    ("ay", r"ay", "EY", "'에이'"),
    ("oa", r"oa", "OW", "'오우'"),
    ("ow", r"ow", "OW", "'오우'"),
    ("ow", r"ow", "AW", "'아우'"),
    ("ou", r"ou", "AW", "'아우'"),
    ("ou", r"ou", "UW", "'우-'"),
    ("ui", r"ui", "UW", "'우-'"),
    ("ey", r"ey$", "IY", "'이'"),
    ("ie", r"ie", "EH", "'에' (여기선 짧게)"),
    ("oo", r"oo", "UW", "'우-' 길게"),
    ("oo", r"oo", "UH", "'우' 짧게"),
    ("oi", r"oi", "OY", "'오이'"),
    ("oy", r"oy", "OY", "'오이'"),
    ("ew", r"ew", "UW", "'우-'"),
    ("aw", r"aw", "AO", "'오-'"),
    ("au", r"au", "AO", "'오-'"),
    ("ar", r"ar", "AA R", "'아r' (혀를 살짝 말아요)"),
    ("or", r"or", "AO R", "'오r' (혀를 살짝 말아요)"),
    ("er", r"er", "ER", "'어r' (혀를 말아요)"),
    ("ir", r"ir", "ER", "'어r' (혀를 말아요)"),
    ("ur", r"ur", "ER", "'어r' (혀를 말아요)"),
    ("kn", r"^kn", "N", "'n' (k는 조용한 글자)"),
    ("wr", r"^wr", "R", "'r' (w는 조용한 글자)"),
    ("sh", r"sh", "SH", "'쉬'"),
    ("ch", r"ch", "CH", "'취'"),
    ("ch", r"ch", "K", "'크'"),
    ("th", r"th", "TH", "혀를 이 사이에 두고 바람 (th)"),
    ("th", r"th", "DH", "혀를 이 사이에 두고 울리는 소리 (th)"),
    ("ph", r"ph", "F", "'f' (윗니로 아랫입술)"),
    ("wh", r"^wh", "W", "'w'"),
    ("ck", r"ck", "K", "'크' 한 소리"),
    ("ng", r"ng", "NG", "코로 '응'"),
    ("qu", r"qu", "K W", "'크w' (q 다음엔 늘 u)"),
    ("c→s", r"c[eiy]", "S", "'스' (c 뒤에 e·i·y가 오면)"),
    ("g→j", r"g[eiy]", "JH", "'쥐' (g 뒤에 e·i·y가 오면)"),
    ("y", r"[^aeiou]y$", "IY", "'이' (끝의 y)"),
    ("y", r"^[^aeiou]+y$", "AY", "'아이' (짧은 단어 끝 y)"),
]
LONG_OK = {"igh", "tch", "dge", "sh", "ch", "th", "ph", "wh", "ck", "ng", "qu", "kn", "wr", "mb"}
SHORT = {"a": ("AE", "'애'"), "e": ("EH", "'에'"), "i": ("IH", "'이' 짧게"), "o": ("AA", "'아'"), "u": ("AH", "'어'")}

def bold_pattern(word, name, rx):
    if "_" in name:                      # a_e: 모음과 끝 e 를 굵게
        m = re.search(rx, word)
        i = m.start()
        return word[:i] + "**" + word[i] + "**" + word[i + 1:-1] + "**e**"
    m = re.search(rx, word)
    i, j = m.start(), m.end()
    if name in ("c→s", "g→j"): j = i + 1
    if name == "y": i = j - 1
    return word[:i] + "**" + word[i:j] + "**" + word[j:]

def matches(word, name, rx, snd):
    """철자 패턴이 있고, 그 글자 위치 근처에서 실제로 그 소리가 나는지 (발음 변형 중 하나라도)"""
    m = re.search(rx, word)
    if not m: return False
    seq = snd.split()
    for ph in variants(word):
        exp = m.start() / max(1, len(word)) * len(ph)
        tol = 1.5 if len(word) <= 7 else 2.2
        for i in range(len(ph) - len(seq) + 1):
            if ph[i:i + len(seq)] == seq and abs(i - exp) <= tol: return True
    return False

def primary(w):
    """단어의 대표 파닉스 패턴 (3음절 이상은 자음 규칙만)"""
    long_word = len(stress(w)) >= 3
    for name, rx, snd, ko in PATTERNS:
        if long_word and name not in LONG_OK: continue
        if matches(w, name, rx, snd): return (name, rx, snd, ko)
    return None

def key_word(entry):
    """숙어면 가장 중요한 단어 하나"""
    ws = [w for w in re.findall(r"[a-z']+", entry.lower()) if "'" not in w]
    content = [w for w in ws if w not in STOP and phones(w)]
    if content: return max(content, key=len)
    ws = [w for w in ws if phones(w)]
    return max(ws, key=len) if ws else None

def phonics_candidates(entry, pool):
    """파닉스 팁 후보들 [(패턴키, 팁)] — 대표 패턴이 먼저. 같은 Day 안에서 겹치지 않게 고르는 데 씀"""
    w = key_word(entry)
    if not w: return []
    out, seen = [], set()
    long_word = len(stress(w)) >= 3
    for pat in PATTERNS:
        name, rx, snd, ko = pat
        if long_word and name not in LONG_OK: continue
        if (name, snd) in seen or not matches(w, name, rx, snd): continue
        seen.add((name, snd))
        ex = [x for x in pool if x != w and w not in x and x not in w and (primary(x) or (None,))[0:3] == (name, rx, snd)]
        ex = sorted(ex, key=lambda x: (len(x) > 6, pool.index(x)))[:2]
        label = name.replace("c→s", "c").replace("g→j", "g")
        tip = f"**{label}** → {ko} · {bold_pattern(w, name, rx)}"
        if ex: tip += " · " + ", ".join(bold_pattern(x, name, rx) for x in ex)
        out.append((f"{name}/{snd}", tip))
    # 짧은 모음 (한 음절, 모음 하나 — 끝 e 는 빼고 셈)
    ph = phones(w)
    base = w[:-1] if w.endswith("e") and len(w) > 3 else w
    vs = [c for c in base if c in VOW]
    if ph and len(stress(w)) == 1 and len(vs) == 1:
        v = vs[0]; snd, ko = SHORT[v]
        if snd in ph:
            ex = [x for x in pool if x != w and len(stress(x)) == 1 and [c for c in x if c in VOW] == [v] and not primary(x) and snd in (phones(x) or [])][:2]
            tip = f"**짧은 {v}** → {ko} · {bold_pattern(w, v, v)}"
            if ex: tip += " · " + ", ".join(bold_pattern(x, v, v) for x in ex)
            out.append((f"short-{v}", tip))
    return out

def phonics_tip(entry, pool):
    c = phonics_candidates(entry, pool)
    return c[0][1] if c else None

CLUSTERS = ["str", "spr", "spl", "scr", "squ", "thr", "br", "bl", "cl", "cr", "dr", "fl", "fr", "gl", "gr", "pl", "pr",
            "sc", "sk", "sl", "sm", "sn", "sp", "st", "sw", "tr", "tw"]
FINAL = {  # 끝소리 (한 음절 단어)
    "T": ("t", "받침처럼 짧게 멈춰요"), "K": ("k", "받침처럼 짧게 멈춰요"), "P": ("p", "입술을 닫고 짧게 멈춰요"),
    "D": ("d", "살짝 닿기만 하고 짧게 끝내요"), "G": ("g", "살짝 닿기만 하고 짧게 끝내요"), "B": ("b", "입술만 살짝 닫고 끝내요"),
    "SH": ("sh", "입술을 내밀고 바람만 '쉬-'"), "CH": ("ch", "입술을 내밀고 짧게 끝내요"), "NG": ("ng", "코로 '응'만 내고 끝내요"),
    "L": ("l", "혀끝을 윗니 뒤에 붙인 채 끝내요"), "M": ("m", "입술을 닫고 '음'으로 끝내요"), "N": ("n", "혀끝을 윗니 뒤에 대고 '은'으로 끝내요"), "S": ("s", "바람만 '스-' 내고 끝내요"), "Z": ("z", "벌처럼 '즈-' 울리며 끝내요"),
}
FINAL_LETTERS = {"T": ["te", "tt", "t"], "K": ["ke", "ck", "k", "que"], "P": ["pe", "pp", "p"], "D": ["de", "d"], "G": ["g"],
                 "B": ["be", "b"], "SH": ["sh"], "CH": ["tch", "ch"], "NG": ["ng"], "L": ["le", "ll", "l"], "M": ["me", "mb", "m"], "N": ["ne", "nn", "n"], "S": ["se", "ss", "s", "ce"], "Z": ["ze", "se", "s"]}

def say_tip(entry):
    ws = [w for w in re.findall(r"[a-z']+", entry.lower())]
    if len(ws) >= 2:                                    # 숙어·여러 단어
        for a, b in zip(ws, ws[1:]):
            pa, pb = phones(a), phones(b)
            if pa and pb and pa[-1] not in "AA AE AH AO AW AY EH ER EY IH IY OW OY UH UW".split() and pb[0] in "AA AE AH AO AW AY EH ER EY IH IY OW OY UH UW".split():
                return f"**{a} {b}** — 끊지 말고 붙여서 한 번에 이어 말해요"
        weak = [w for w in ws if w in ("to", "a", "the", "of", "for", "and", "at")]
        kw = key_word(entry)
        if weak and kw: return f"**{weak[0]}** — 약하고 짧게 · **{kw}**에 힘을 줘요"
        if kw: return f"끊지 말고 한 번에 이어서 · **{kw}**에 힘을 줘요"
        return None
    w = ws[0]
    ph = phones(w)
    if not ph: return None
    st = stress(w)
    # 1) 조용한 글자
    if w.startswith("kn") and ph[0] == "N": return "**k** — 소리 안 나는 조용한 글자예요"
    if w.startswith("wr") and ph[0] == "R": return "**w** — 소리 안 나는 조용한 글자예요"
    if w.startswith("h") and ph[0] != "HH": return "**h** — 소리 안 나는 조용한 글자예요"
    if w.endswith("mb") and ph[-1] == "M": return "끝 **b** — 소리 안 나는 조용한 글자예요"
    if re.search(r"st(en|le)$", w) and "T" not in ph[-4:]: return "**t** — 소리 안 나는 조용한 글자예요"
    if re.search(r"[ao]l[kf]", w) and "L" not in ph: return "**l** — 소리 안 나는 조용한 글자예요"
    # 2) 세 박자 이상: 강세
    beats = len(st)
    if beats >= 3 or (beats == 2 and not re.search(r"th|f|v|ph", w)):
        if 1 in st:
            pat = "".join("●" if s == 1 else "○" for s in st)
            where = ["첫", "둘째", "셋째", "넷째", "다섯째"][st.index(1)]
            return f"{pat} {beats}박자 — **{where} 박자**를 세게, 나머지는 힘 빼고 짧게"
    # 3) 한국어에 없는 소리
    if "TH" in ph or "DH" in ph:
        return "**th** — 혀끝을 윗니 사이에 살짝 물고 " + ("바람을 내보내요" if "TH" in ph else "'드' 소리를 울려요")
    if "F" in ph:
        l = "ph" if "ph" in w else "f"
        return f"**{l}** — 윗니로 아랫입술을 살짝 물고 바람을 내요"
    if "V" in ph: return "**v** — 윗니로 아랫입술을 물고 '브' 소리를 울려요"
    if ph[0] == "R": return "첫 **r** — 혀를 입천장에 닿지 않게 뒤로 말아요"
    if ph[0] == "L": return "첫 **l** — 혀끝을 윗니 뒤에 붙였다 떼요"
    # 4) 자음 붙이기
    for c in CLUSTERS:
        if w.startswith(c) and len(c) >= 2:
            return f"**{c}** — 사이에 '으'를 넣지 말고 붙여서 한 번에!"
    # 5) 끝소리 (한 음절)
    if beats == 1 and ph[-1] in FINAL:
        for l in FINAL_LETTERS[ph[-1]]:
            if w.endswith(l):
                show = l[:-1] if l.endswith("e") and len(l) > 1 and l not in ("le",) else l
                show = {"tt": "t", "pp": "p", "ss": "s", "ll": "l", "ck": "ck", "tch": "tch", "que": "que", "le": "l"}.get(show, show)
                return f"끝 **{show}** — {FINAL[ph[-1]][1]}"
    if beats == 2 and 1 in st:
        pat = "".join("●" if s == 1 else "○" for s in st)
        where = ["첫", "둘째"][st.index(1)]
        return f"{pat} 2박자 — **{where} 박자**를 세게!"
    return None

def main():
    data = [json.loads(f.read_text(encoding="utf-8")) for f in FILES]
    pool = []
    for d in data:
        for w in d["words"]:
            if re.fullmatch(r"[a-z]+", w["word"].lower()): pool.append(w["word"].lower())
    pool += [w for w in BASIC if w not in pool]
    stats = {"say": 0, "phonics": 0, "total": 0}
    for f, d in zip(FILES, data):
        used = {}                                    # Day 별로 이미 쓴 파닉스 패턴
        for w in d["words"]:
            stats["total"] += 1
            s = say_tip(w["word"])
            cands = phonics_candidates(w["word"], pool)
            day_used = used.setdefault(w["day"], set())
            pick = next((c for c in cands if c[0] not in day_used), cands[0] if cands else None)
            p = pick[1] if pick else None
            if pick: day_used.add(pick[0])
            w["tip_say"], w["tip_phonics"] = s, p
            stats["say"] += bool(s); stats["phonics"] += bool(p)
        if "--check" not in sys.argv:
            f.write_text(json.dumps(d, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(stats)

if __name__ == "__main__":
    main()
