// ─────────────────────────────────────────────────────────────
// 지후 English 설정 파일 — 여기 두 줄만 채우면 Supabase 와 연결됩니다.
// Supabase 대시보드 > Project Settings > API Keys 에서 복사
// 비워 두면 "체험 모드"(이 폰에만 저장)로 동작합니다.
// ─────────────────────────────────────────────────────────────
export const CONFIG = {
  SUPABASE_URL: "https://bjgliqyppicrtuojgbrg.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_iLxUhhjNzHZHvUtrb1vs3g_nteN8DR-",  // Publishable 키 (공개돼도 되는 키. 데이터는 RLS 로 보호)

  LEARNER_NAME: "정지후",
  DEFAULT_GRADE: 4,
  DAILY_NEW: 7,           // 하루 단어 수 (단어장이 Day 별 7개로 나뉘어 있음)
  REVIEW_CAP: 20,         // 하루 최대 복습 카드 수
  // 🎬 보상 쇼츠: 이 채널들의 '쇼츠'만 나옴 (채널 ID, UC로 시작)
  SHORTS_CHANNELS: [
    { name: "MLB", id: "UCoLrcjPV5PbUrUyXq5mjc_A" },
  ],
  SHORTS_MIN: 15,          // 하루 쇼츠 시간(분)
  SHORTS_GAME_SCORE: 1000, // 게임으로 열려면 20분 완주 + 이 점수 이상
  WORD_FILES: ["data/words_g4.json", "data/words_g5.json", "data/words_g6.json"], // 4학년 Day 1~36 → 5학년 37~72 → 6학년 73~108
};
