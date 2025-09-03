// src/db.ts — Expo SQLite (async) SANS données en dur
import * as FileSystem from "expo-file-system";
import { Asset } from "expo-asset";
import * as SQLite from "expo-sqlite";

const DB_VERSION = 5; // ↑ bump à chaque nouvel asset
const META_KEY = "tg_db_version";
const DB_NAME = "tg.db";
// ✅ Bon chemin lu par expo-sqlite
const SQLITE_DIR = FileSystem.documentDirectory + "SQLite/";
const DB_PATH = SQLITE_DIR + DB_NAME;
// ⛳️ Mettre TRUE une seule fois pour forcer la copie de l'asset → documents
const FORCE_COPY_ONCE = true; // ← passe à false après le premier run

export type SearchRow = {
  key: string;
  displayName: string; // alias trouvé (ex: "Dapaong", "Agoè")
  canonicalName: string; // nom officiel (ex: "Tône 1", "Agoè-Nyivé")
  type: "region" | "commune" | "canton" | "locality";
  region: string | null;
  commune: string | null;
  canton: string | null;
};

const toAscii = (s?: string | null) =>
  (s || "").normalize("NFD").replace(/\p{Diacritic}/gu, "");

export async function openDatabase(): Promise<SQLite.SQLiteDatabase> {
  const metaPath = FileSystem.documentDirectory + META_KEY;

  // assure l’existence du dossier SQLite/
  const dirInfo = await FileSystem.getInfoAsync(SQLITE_DIR);
  if (!dirInfo.exists) {
    await FileSystem.makeDirectoryAsync(SQLITE_DIR, { intermediates: true });
  }

  // helpers debug
  const stat = async (p: string) => {
    const i = await FileSystem.getInfoAsync(p, { md5: true });
    return i.exists ? `${p} size=${i.size ?? 0} md5=${i.md5}` : `${p} (absent)`;
  };

if (FORCE_COPY_ONCE) {
  await FileSystem.deleteAsync(DB_PATH, { idempotent: true });
  await FileSystem.deleteAsync(FileSystem.documentDirectory + META_KEY, { idempotent: true });
  const asset = Asset.fromModule(require("../assets/db/tg.db"));
  await asset.downloadAsync();
  await FileSystem.copyAsync({ from: asset.localUri!, to: DB_PATH });
  await FileSystem.writeAsStringAsync(FileSystem.documentDirectory + META_KEY, String(DB_VERSION));
}

  const db = await SQLite.openDatabaseAsync(DB_NAME);
  await db.execAsync("PRAGMA foreign_keys = ON;");

  // Schéma minimal (n’altère pas ta data existante)
  await ensureSchema(db);

  // (Ré)indexe SEULEMENT si l’asset n’a pas déjà d’index
  await ensureSearchIndexes(db);

  // Log de contrôle
  const cnt = await db.getFirstAsync<{ n: number }>(
    "SELECT COUNT(*) n FROM v_chain;"
  );
  console.log("🔎 v_chain rows =", cnt?.n);

  return db;
}

async function ensureSchema(db: SQLite.SQLiteDatabase) {
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS regions (id TEXT PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS communes (id TEXT PRIMARY KEY, name TEXT NOT NULL, region_id TEXT NOT NULL REFERENCES regions(id), chef_lieu_canton_id TEXT NULL);
    CREATE TABLE IF NOT EXISTS cantons (id TEXT PRIMARY KEY, name TEXT NOT NULL, commune_id TEXT NOT NULL REFERENCES communes(id), region_id TEXT NOT NULL REFERENCES regions(id), is_chef_lieu INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS localities (id TEXT PRIMARY KEY, name TEXT NOT NULL, canton_id TEXT NOT NULL REFERENCES cantons(id), commune_id TEXT NOT NULL REFERENCES communes(id), region_id TEXT NOT NULL REFERENCES regions(id));
    CREATE VIEW IF NOT EXISTS v_chain AS
      SELECT l.id AS key, l.name, 'locality' AS type, r.name AS region, c.name AS commune, ca.name AS canton, ca.is_chef_lieu AS canton_is_chef
      FROM localities l JOIN cantons ca ON ca.id=l.canton_id JOIN communes c ON c.id=l.commune_id JOIN regions r ON r.id=l.region_id
      UNION ALL
      SELECT ca.id, ca.name, 'canton', r.name, c.name, ca.name, ca.is_chef_lieu
      FROM cantons ca JOIN communes c ON c.id=ca.commune_id JOIN regions r ON r.id=ca.region_id
      UNION ALL
      SELECT c.id, c.name, 'commune', r.name, c.name, NULL, 0
      FROM communes c JOIN regions r ON r.id=c.region_id
      UNION ALL
      SELECT r.id, r.name, 'region', r.name, NULL, NULL, 0
      FROM regions r;
  `);
}

async function ensureSearchIndexes(db: SQLite.SQLiteDatabase) {
  // essaie FTS; sinon fallback plain
  await createFtsIfPossible(db);

  // table plain (sans PK pour autoriser plusieurs alias)
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS search_plain (
      key TEXT,
      name TEXT, name_ascii TEXT,
      type TEXT,
      region TEXT, region_ascii TEXT,
      commune TEXT, commune_ascii TEXT,
      canton TEXT, canton_ascii TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_plain_name ON search_plain(name_ascii);
    CREATE INDEX IF NOT EXISTS idx_plain_key  ON search_plain(key);
  `);

  const ftsRows = await db.getFirstAsync<{ n: number }>(
    "SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name='search_fts';"
  );
  const hasFts = !!ftsRows && ftsRows.n > 0;

  // si déjà indexé (asset construit avec ton script), ne rien faire
  const plainCount = await db.getFirstAsync<{ n: number }>(
    "SELECT COUNT(*) n FROM search_plain;"
  );
  const ftsCount = hasFts
    ? await db.getFirstAsync<{ n: number }>(
        "SELECT COUNT(*) n FROM search_fts;"
      )
    : { n: 0 };

  if ((plainCount?.n ?? 0) > 0 || (ftsCount?.n ?? 0) > 0) {
    console.log("ℹ️ Index de recherche déjà présent (asset).");
    return;
  }

  // sinon, (ré)indexer à partir de v_chain
  console.log("🛠️ (Ré)indexation recherche depuis v_chain…");
  const rows = await db.getAllAsync<{
    key: string;
    name: string;
    type: string;
    region: string | null;
    commune: string | null;
    canton: string | null;
  }>("SELECT key,name,type,region,commune,canton FROM v_chain;");

  if (hasFts) await db.execAsync("DELETE FROM search_fts;");
  await db.execAsync("DELETE FROM search_plain;");

  const insFTS = async (
    key: string,
    alias: string,
    type: string,
    region: string,
    commune: string,
    canton: string
  ) => {
    if (!hasFts) return;
    await db.runAsync(
      "INSERT INTO search_fts(key,name,type,region,commune,canton) VALUES(?,?,?,?,?,?)",
      [key, alias, type, region, commune, canton]
    );
  };
  const insPlain = async (
    key: string,
    alias: string,
    type: string,
    region: string,
    commune: string,
    canton: string
  ) => {
    await db.runAsync(
      `INSERT INTO search_plain
         (key,name,name_ascii,type,region,region_ascii,commune,commune_ascii,canton,canton_ascii)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [
        key,
        alias,
        toAscii(alias),
        type,
        region,
        toAscii(region),
        commune,
        toAscii(commune),
        canton,
        toAscii(canton),
      ]
    );
  };

  // alias minimaliste si on ne connaît pas les chef-lieux (on indexe : nom, nom sans accents, tirets→espaces)
  const aliasOf = (s: string) => {
    const base = s.trim();
    const out = new Set<string>([
      base,
      base.replace(/[-–—]/g, " ").replace(/\s+/g, " ").trim(),
      toAscii(base),
      toAscii(base).replace(/[-–—]/g, " ").replace(/\s+/g, " ").trim(),
    ]);
    return [...out].filter(Boolean);
  };

  for (const r of rows) {
    const reg = r.region || "";
    const com = r.commune || "";
    const can = r.canton || "";
    for (const a of aliasOf(r.name)) {
      await insFTS(r.key, a, r.type, reg, com, can);
      await insPlain(r.key, a, r.type, reg, com, can);
    }
  }
}

async function createFtsIfPossible(db: SQLite.SQLiteDatabase) {
  try {
    await db.execAsync(`
      CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
        key, name, type, region, commune, canton,
        tokenize = 'unicode61 remove_diacritics 2'
      );
    `);
  } catch {}
}

export async function hasFTS(db: SQLite.SQLiteDatabase): Promise<boolean> {
  try {
    const row = await db.getFirstAsync<{ n: number }>(
      "SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='search_fts';"
    );
    return !!row && row.n > 0;
  } catch {
    return false;
  }
}

/** Recherche : FTS (prefix AND) → fallback LIKE ASCII */
export async function runSearch(
  db: SQLite.SQLiteDatabase,
  q: string,
  limit = 50
): Promise<SearchRow[]> {
  const input = q.trim();
  if (!input) return [];

  const terms = input
    .split(/\s+/)
    .map((t) => t.replace(/["']/g, ""))
    .filter(Boolean);
  const ftsQuery = terms.map((t) => `${t}*`).join(" AND ");

  // 1) FTS (⚠️ nom de table dans MATCH)
  if (ftsQuery && (await hasFTS(db))) {
    const rows = await db.getAllAsync<SearchRow>(
      `SELECT f.key,
              f.name AS displayName,
              vc.name AS canonicalName,
              f.type, f.region, f.commune, f.canton
       FROM search_fts f
       JOIN v_chain vc ON vc.key = f.key
       WHERE search_fts MATCH ?
       LIMIT ?;`,
      [ftsQuery, String(limit)]
    );
    if (rows.length) return rows;
  }

  // 2) Fallback LIKE ASCII
  const like = `%${toAscii(input)}%`;
  return await db.getAllAsync<SearchRow>(
    `SELECT p.key,
            p.name AS displayName,
            vc.name AS canonicalName,
            p.type, p.region, p.commune, p.canton
     FROM search_plain p
     JOIN v_chain vc ON vc.key = p.key
     WHERE p.name_ascii LIKE ?
        OR p.region_ascii LIKE ?
        OR p.commune_ascii LIKE ?
        OR p.canton_ascii LIKE ?
     LIMIT ?;`,
    [like, like, like, like, String(limit)]
  );
}
