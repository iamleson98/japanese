/**
 * apply-content-fixes.ts — apply the verified content corrections from the
 * beginner-readiness audit to whatever database DATABASE_URL points at.
 *
 *   bun scripts/apply-content-fixes.ts            # dry run: only prints what would change
 *   bun scripts/apply-content-fixes.ts --apply    # write the changes
 *   bun scripts/apply-content-fixes.ts --apply --remove-fake   # also delete invented words
 *
 * Safe to run twice (idempotent). Never touches progress tables.
 * Only ADDS missing data (Vietnamese for rows that have none, missing katakana) or
 * fixes a value when it still equals the known-wrong text. --remove-fake is opt-in and
 * skips any word that already has flashcard progress.
 */
import fs from "fs";
import path from "path";
import { and, eq, isNull, or, sql } from "drizzle-orm";
import { v4 as uuid } from "uuid";
import { db, schema } from "@/db";

const APPLY = process.argv.includes("--apply");
const REMOVE_FAKE = process.argv.includes("--remove-fake");
const dir = path.join(process.cwd(), "scripts", "content", "fixes");
const readJson = <T>(f: string): T | null => {
  const p = path.join(dir, f);
  return fs.existsSync(p) ? (JSON.parse(fs.readFileSync(p, "utf8")) as T) : null;
};

let changes = 0;
const log = (msg: string) => console.log((APPLY ? "  ✓ " : "  · ") + msg);

async function main() {
  console.log(APPLY ? "Applying content fixes…" : "DRY RUN (add --apply to write)…");

  // ---- 1. Corrections ----
  const fx = readJson<any>("vocab-corrections.json")!;
  for (const r of fx.reading) {
    const where = and(eq(schema.vocabulary.word, r.word), eq(schema.vocabulary.reading, r.from));
    const rows = await db.select({ id: schema.vocabulary.id }).from(schema.vocabulary).where(where);
    if (!rows.length) continue;
    log(`reading ${r.word}: ${r.from} → ${r.to}`);
    changes += rows.length;
    if (APPLY) await db.update(schema.vocabulary).set({ reading: r.to }).where(where);
  }
  for (const r of fx.romaji) {
    const where = and(eq(schema.vocabulary.word, r.word), eq(schema.vocabulary.reading, r.reading), eq(schema.vocabulary.romaji, r.from));
    const rows = await db.select({ id: schema.vocabulary.id }).from(schema.vocabulary).where(where);
    if (!rows.length) continue;
    log(`romaji ${r.word}: ${r.from} → ${r.to} (${rows.length} row${rows.length > 1 ? "s" : ""})`);
    changes += rows.length;
    if (APPLY) await db.update(schema.vocabulary).set({ romaji: r.to }).where(where);
  }
  for (const r of fx.viMeaning) {
    const where = and(eq(schema.vocabulary.word, r.word), eq(schema.vocabulary.reading, r.reading), eq(schema.vocabulary.viMeaning, r.from));
    const rows = await db.select({ id: schema.vocabulary.id }).from(schema.vocabulary).where(where);
    if (!rows.length) continue;
    log(`vi ${r.word}: ${r.from} → ${r.to}`);
    changes += rows.length;
    if (APPLY) await db.update(schema.vocabulary).set({ viMeaning: r.to }).where(where);
  }
  for (const r of fx.grammarText) {
    const rows = await db.select().from(schema.grammar).where(eq(schema.grammar.title, r.title));
    for (const g of rows) {
      const cur = (g as any)[r.field] as string | null;
      if (!cur || !cur.includes(r.from)) continue;
      log(`grammar "${r.title}" ${r.field}: fix "${r.from}"`);
      changes++;
      if (APPLY) await db.update(schema.grammar).set({ [r.field]: cur.replace(r.from, r.to) } as any).where(eq(schema.grammar.id, g.id));
    }
  }

  // ---- 2. Vietnamese meanings (only for rows that have none) ----
  const viFile = readJson<{ word: string; reading: string; level?: string; viMeaning: string }[]>("n5-vi.json");
  if (viFile) {
    let n = 0;
    for (const e of viFile) {
      const where = and(
        eq(schema.vocabulary.word, e.word),
        eq(schema.vocabulary.reading, e.reading),
        eq(schema.vocabulary.level, e.level ?? "N5"),
        or(isNull(schema.vocabulary.viMeaning), eq(schema.vocabulary.viMeaning, "")),
      );
      if (APPLY) {
        const res = await db.update(schema.vocabulary).set({ viMeaning: e.viMeaning }).where(where).returning({ id: schema.vocabulary.id });
        n += res.length;
      } else {
        const res = await db.select({ id: schema.vocabulary.id }).from(schema.vocabulary).where(where);
        n += res.length;
      }
    }
    log(`Vietnamese meanings filled for ${n} vocabulary rows (of ${viFile.length} in n5-vi.json)`);
    changes += n;
  }
  const hvFile = readJson<{ character: string; hanViet: string; viMeaning: string }[]>("n5-hanviet.json");
  if (hvFile) {
    let n = 0;
    for (const e of hvFile) {
      const where = and(eq(schema.kanji.character, e.character), or(isNull(schema.kanji.hanViet), eq(schema.kanji.hanViet, "")));
      if (APPLY) {
        const res = await db.update(schema.kanji).set({ hanViet: e.hanViet, viMeaning: e.viMeaning }).where(where).returning({ id: schema.kanji.id });
        n += res.length;
      } else {
        n += (await db.select({ id: schema.kanji.id }).from(schema.kanji).where(where)).length;
      }
    }
    log(`Hán-Việt filled for ${n} kanji (of ${hvFile.length})`);
    changes += n;
  }

  // ---- 3. Missing katakana (voiced + small-ya/yu/yo), derived from the hiragana rows ----
  const kanaRows = await db.select().from(schema.kana);
  const have = new Set(kanaRows.map((k) => k.char));
  const toKata = (s: string) => s.replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
  const missing = kanaRows
    .filter((k) => k.type === "hiragana" && ["dakuten", "handakuten", "yoon"].includes(k.row))
    .filter((k) => !have.has(toKata(k.char)));
  if (missing.length) {
    log(`add ${missing.length} katakana (ガ…, ジャ… etc.)`);
    changes += missing.length;
    if (APPLY) {
      await db.insert(schema.kana).values(
        missing.map((k) => ({ id: uuid(), char: toKata(k.char), romaji: k.romaji, type: "katakana", row: k.row, order: k.order, pair: k.char, audio: null })),
      );
    }
  }

  // ---- 4. Invented words (opt-in delete) ----
  for (const f of fx.fakeWords) {
    const rows = await db.select().from(schema.vocabulary).where(eq(schema.vocabulary.word, f.word));
    for (const v of rows) {
      const used = await db.select({ id: schema.flashcardProgress.id }).from(schema.flashcardProgress).where(and(eq(schema.flashcardProgress.itemType, "vocabulary"), eq(schema.flashcardProgress.itemId, v.id)));
      const tag = `${f.word} (${f.reason})${used.length ? " — has flashcard progress, SKIPPED" : ""}`;
      if (!REMOVE_FAKE) { console.log(`  ! found invented word: ${tag} — rerun with --remove-fake to delete`); continue; }
      if (used.length) { console.log(`  ! ${tag}`); continue; }
      log(`delete ${tag}`);
      changes++;
      if (APPLY) await db.delete(schema.vocabulary).where(eq(schema.vocabulary.id, v.id));
    }
  }

  console.log(`\n${APPLY ? "Changed" : "Would change"} ${changes} item(s).`);
  void sql;
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
