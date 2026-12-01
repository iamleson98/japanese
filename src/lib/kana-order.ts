/**
 * Teaching order for kana: basic hiragana → voiced / small-ya hiragana → katakana.
 * Shared by the flashcards API and Smart Study so a beginner never meets katakana
 * before the 46 basic hiragana.
 */
type KanaLike = { type: string; row: string; order: number };

export function kanaGroup(k: KanaLike): 0 | 1 | 2 {
  if (k.type !== "hiragana") return 2;
  return ["dakuten", "handakuten", "yoon"].includes(k.row) ? 1 : 0;
}

export function sortKanaForTeaching<T extends KanaLike>(rows: T[]): T[] {
  return [...rows].sort((a, b) => kanaGroup(a) - kanaGroup(b) || a.order - b.order);
}
