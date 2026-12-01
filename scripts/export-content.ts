/**
 * export-content.ts — READ-ONLY backup of all content tables to JSON files.
 *
 *   bun scripts/export-content.ts [outDir]     # default outDir: ./backup
 *
 * Why: some content (Vietnamese meanings, listening/reading passages, N2/N1 rows) exists
 * only in the live Neon database, not in the repo seed. Run this against Neon before any
 * migration (e.g. to Cloudflare D1) or risky script. Progress tables are NOT exported.
 * Output is git-ignored (see .gitignore).
 */
import fs from "fs";
import path from "path";
import { db, schema } from "@/db";

const out = path.resolve(process.argv[2] ?? "backup");
fs.mkdirSync(out, { recursive: true });

const tables = {
  kana: schema.kana,
  vocabulary: schema.vocabulary,
  grammar: schema.grammar,
  kanji: schema.kanji,
  counter: schema.counter,
  conjugation: schema.conjugation,
  resource: schema.resource,
  comprehension_passage: schema.comprehensionPassage,
} as const;

for (const [name, table] of Object.entries(tables)) {
  const rows = await db.select().from(table);
  fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify(rows));
  console.log(`✓ ${name}: ${rows.length} rows`);
}
console.log(`Saved to ${out}`);
process.exit(0);
