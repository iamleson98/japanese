import { NextResponse } from "next/server";
import { db, schema } from "@/db";
import { eq } from "drizzle-orm";
import { kanaGroup } from "@/lib/kana-order";

export const dynamic = "force-dynamic";

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Ids the learner has already started in flashcards (so quizzes test what they have met).
async function startedIds(type: string): Promise<Set<string>> {
  const rows = await db
    .select({ itemId: schema.flashcardProgress.itemId })
    .from(schema.flashcardProgress)
    .where(eq(schema.flashcardProgress.itemType, type));
  return new Set(rows.map((r) => r.itemId));
}

// Pick quiz subjects from started items once there are enough of them; otherwise from the whole pool.
function pickPool<T extends { id: string }>(items: T[], started: Set<string>, min: number): T[] {
  const mine = items.filter((i) => started.has(i.id));
  return mine.length >= min ? mine : items;
}

// First real kun'yomi of a kanji ("うつ(す)、うつ(る)" → "うつ"); null for "—", "-" or empty.
function firstKun(raw: string | null | undefined): string | null {
  const first = (raw ?? "").split(/[,、/・]/)[0].replace(/\(.*?\)/g, "").replace(/[.\-—\s]/g, "").trim();
  return first || null;
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const type = searchParams.get("type") || "vocabulary";
  const level = searchParams.get("level");
  const count = Math.min(30, Math.max(5, Number(searchParams.get("count") || 10)));

  if (type === "vocabulary") {
    let items = await db.select().from(schema.vocabulary);
    if (level && ["N5", "N4", "N3", "N2", "N1"].includes(level)) items = items.filter((v) => v.level === level);
    if (items.length < 4) return NextResponse.json({ questions: [] });
    const pool = pickPool(items, await startedIds("vocabulary"), 10);
    const chosen = shuffle(pool).slice(0, Math.min(count, pool.length));
    const questions = chosen.map((v) => {
      const distractors = shuffle(items.filter((x) => x.id !== v.id && x.meaning !== v.meaning)).slice(0, 3);
      const options = shuffle([v.meaning, ...distractors.map((d) => d.meaning)]);
      return { id: v.id, prompt: v.word, subPrompt: v.reading, questionType: "meaning", answer: v.meaning, options, speak: v.word, level: v.level, vi: v.viMeaning, word: v.word, reading: v.reading };
    });
    return NextResponse.json({ questions, type: "vocabulary" });
  }

  if (type === "kanji") {
    let items = await db.select().from(schema.kanji);
    if (level && ["N5", "N4", "N3", "N2", "N1"].includes(level)) items = items.filter((k) => k.level === level);
    if (items.length < 4) return NextResponse.json({ questions: [] });
    const pool = pickPool(items, await startedIds("kanji"), 10);
    const chosen = shuffle(pool).slice(0, Math.min(count, pool.length));
    const withKun = items.filter((x) => firstKun(x.kunyomi));
    const questions = chosen.map((k) => {
      const correctReading = firstKun(k.kunyomi);
      const askReading = Boolean(correctReading) && Math.random() < 0.5;
      if (askReading && correctReading) {
        const distractors = shuffle(withKun.filter((x) => x.id !== k.id && firstKun(x.kunyomi) !== correctReading)).slice(0, 3);
        const options = shuffle([correctReading, ...distractors.map((d) => firstKun(d.kunyomi) as string)]);
        return { id: k.id, prompt: k.character, subPrompt: "Reading (kun'yomi)?", questionType: "reading", answer: correctReading, options, speak: k.character, level: k.level };
      } else {
        const distractors = shuffle(items.filter((x) => x.id !== k.id && x.meaning !== k.meaning)).slice(0, 3);
        const options = shuffle([k.meaning, ...distractors.map((d) => d.meaning)]);
        return { id: k.id, prompt: k.character, subPrompt: "Meaning?", questionType: "meaning", answer: k.meaning, options, speak: k.character, level: k.level };
      }
    });
    return NextResponse.json({ questions, type: "kanji" });
  }

  if (type === "kana") {
    const items = await db.select().from(schema.kana);
    const base = items.filter((k) => !["yoon"].includes(k.row));
    if (base.length < 4) return NextResponse.json({ questions: [] });
    // Beginners: quiz the kana they have started; before that, basic hiragana only.
    const started = await startedIds("kana");
    const mine = base.filter((k) => started.has(k.id));
    const pool = mine.length >= 4 ? mine : base.filter((k) => kanaGroup(k) === 0);
    const chosen = shuffle(pool).slice(0, Math.min(count, pool.length));
    const questions = chosen.map((k) => {
      const distractors = shuffle(base.filter((x) => x.id !== k.id && x.romaji !== k.romaji)).slice(0, 3);
      const options = shuffle([k.romaji, ...distractors.map((d) => d.romaji)]);
      return { id: k.id, prompt: k.char, subPrompt: "Romaji?", questionType: "reading", answer: k.romaji, options, speak: k.char, level: "N5" };
    });
    return NextResponse.json({ questions, type: "kana" });
  }

  if (type === "grammar") {
    let items = await db.select().from(schema.grammar);
    if (level && ["N5", "N4", "N3", "N2", "N1"].includes(level)) items = items.filter((g) => g.level === level);
    if (items.length < 4) return NextResponse.json({ questions: [] });
    const chosen = shuffle(items).slice(0, Math.min(count, items.length));
    const questions = chosen.map((g) => {
      const distractors = shuffle(items.filter((x) => x.id !== g.id && x.meaning !== g.meaning)).slice(0, 3);
      const options = shuffle([g.meaning, ...distractors.map((d) => d.meaning)]);
      return { id: g.id, prompt: g.title, subPrompt: g.structure, questionType: "meaning", answer: g.meaning, options, speak: g.exampleJp ?? g.title, level: g.level };
    });
    return NextResponse.json({ questions, type: "grammar" });
  }

  return NextResponse.json({ questions: [] });
}
