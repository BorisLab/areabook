// build-db-flex.mjs
// Usage: node build-db-flex.mjs --in ./tg.json --out ./tg.db
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

const args = Object.fromEntries(process.argv.slice(2).map(a=>{
  const [k,...r]=a.split('='); return [k.replace(/^--/,''), r.join('=')||true];
}));
const INPUT = args.in || './tg_hierarchy_strict.json';
const OUTPUT = args.out || './assets/db/tg.db';

if (!fs.existsSync(INPUT)) { console.error('❌ JSON introuvable:', INPUT); process.exit(1); }
const raw = JSON.parse(fs.readFileSync(INPUT,'utf8'));

// --- helpers ---
const slug = s => String(s||'').toLowerCase()
  .normalize('NFD').replace(/\p{Diacritic}/gu,'')
  .replace(/[^a-z0-9]+/g,'-').replace(/-+/g,'-').replace(/(^-|-$)/g,'');
const ascii = s => String(s||'').normalize('NFD').replace(/\p{Diacritic}/gu,'');

// --- getters tolérants ---
const get = (o, keys, def=undefined) => {
  for (const k of keys) if (o && o[k] != null) return o[k];
  return def;
};

// Aliases possibles
const KEYS = {
  regions: ['regions','Régions','Region','Regions'],
  regionName: ['name','nom','libelle','libellé'],
  communes: ['communes','Communes'],
  communeName: ['name','nom','libelle','libellé'],
  chefLieu: ['chefLieuCanton','chefLieu','chef_lieu','chef_lieu_canton'],
  cantons: ['cantons','Cantons'],
  cantonName: ['name','nom','libelle','libellé'],
  cantonIsChef: ['isChefLieu','chefLieu','chef_lieu','chef'],
  localities: ['localities','localites','Localités','Localites','quartiers','villages','Quartiers','Villages'],
};

const regions = get(raw, KEYS.regions, []);
if (!Array.isArray(regions)) { console.error('❌ Le champ "regions" n’est pas une liste.'); process.exit(1); }

// --- open db ---
if (fs.existsSync(OUTPUT)) fs.unlinkSync(OUTPUT);
const db = new Database(OUTPUT);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE regions (id TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE communes (id TEXT PRIMARY KEY, name TEXT NOT NULL, region_id TEXT NOT NULL REFERENCES regions(id), chef_lieu_canton_id TEXT NULL);
CREATE TABLE cantons (id TEXT PRIMARY KEY, name TEXT NOT NULL, commune_id TEXT NOT NULL REFERENCES communes(id), region_id TEXT NOT NULL REFERENCES regions(id), is_chef_lieu INTEGER NOT NULL DEFAULT 0);
CREATE TABLE localities (id TEXT PRIMARY KEY, name TEXT NOT NULL, canton_id TEXT NOT NULL REFERENCES cantons(id), commune_id TEXT NOT NULL REFERENCES communes(id), region_id TEXT NOT NULL REFERENCES regions(id));
CREATE VIEW v_chain AS
  SELECT l.id AS key, l.name, 'locality' AS type, r.name AS region, c.name AS commune, ca.name AS canton, ca.is_chef_lieu
  FROM localities l JOIN cantons ca ON ca.id=l.canton_id JOIN communes c ON c.id=l.commune_id JOIN regions r ON r.id=l.region_id
  UNION ALL
  SELECT ca.id, ca.name, 'canton', r.name, c.name, ca.name, ca.is_chef_lieu
  FROM cantons ca JOIN communes c ON c.id=ca.commune_id JOIN regions r ON r.id=ca.region_id
  UNION ALL
  SELECT c.id, c.name, 'commune', r.name, c.name, NULL, 0 FROM communes c JOIN regions r ON r.id=c.region_id
  UNION ALL
  SELECT r.id, r.name, 'region', r.name, NULL, NULL, 0 FROM regions r;
CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(key,name,type,region,commune,canton, tokenize='unicode61 remove_diacritics 2');
CREATE TABLE search_plain (key TEXT PRIMARY KEY, name TEXT, name_ascii TEXT, type TEXT, region TEXT, region_ascii TEXT, commune TEXT, commune_ascii TEXT, canton TEXT, canton_ascii TEXT);
CREATE INDEX idx_plain_name ON search_plain(name_ascii);
`);

const insRegion   = db.prepare(`INSERT OR IGNORE INTO regions(id,name) VALUES(?,?)`);
const insCommune  = db.prepare(`INSERT OR IGNORE INTO communes(id,name,region_id,chef_lieu_canton_id) VALUES(?,?,?,NULL)`);
const updCommuneChef = db.prepare(`UPDATE communes SET chef_lieu_canton_id=? WHERE id=?`);
const insCanton   = db.prepare(`INSERT OR IGNORE INTO cantons(id,name,commune_id,region_id,is_chef_lieu) VALUES(?,?,?,?,?)`);
const insLocality = db.prepare(`INSERT OR IGNORE INTO localities(id,name,canton_id,commune_id,region_id) VALUES(?,?,?,?,?)`);
const insFTS      = db.prepare(`INSERT INTO search_fts(key,name,type,region,commune,canton) VALUES(?,?,?,?,?,?)`);
const insPlain    = db.prepare(`INSERT OR REPLACE INTO search_plain(key,name,name_ascii,type,region,region_ascii,commune,commune_ascii,canton,canton_ascii) VALUES(?,?,?,?,?,?,?,?,?,?)`);

const putSearch = (k,n,t,r='',c='',ca='') => {
  try { insFTS.run(k,n,t,r,c,ca); } catch {}
  insPlain.run(k,n,ascii(n),t,r,ascii(r),c,ascii(c),ca,ascii(ca));
};

// --- build ---
let cRegion=0,cCommune=0,cCanton=0,cLocal=0;

db.transaction(()=>{
  for (const r of regions) {
    const rName = get(r, KEYS.regionName, '').toString().trim();
    if (!rName) continue;
    const rId = slug(rName);
    insRegion.run(rId, rName);
    cRegion++;

    const communes = get(r, KEYS.communes, []);
    for (const c of (Array.isArray(communes)?communes:[])) {
      const cName = get(c, KEYS.communeName, '').toString().trim();
      if (!cName) continue;
      const cId = slug(`${rName}-${cName}`);
      insCommune.run(cId, cName, rId);
      cCommune++;

      const chef = get(c, KEYS.chefLieu, null)?.toString() || null;

      const cantons = get(c, KEYS.cantons, []);
      for (const ca of (Array.isArray(cantons)?cantons:[])) {
        const caName = get(ca, KEYS.cantonName, '').toString().trim();
        if (!caName) continue;
        const caId = slug(`${cName}-${caName}`);
        const isChef = get(ca, KEYS.cantonIsChef, false) ? 1 :
                       (chef && caName.toLowerCase() === chef.toLowerCase()) ? 1 : 0;
        insCanton.run(caId, caName, cId, rId, isChef);
        if (isChef) updCommuneChef.run(caId, cId);
        cCanton++;

        const locs = get(ca, KEYS.localities, []);
        // tolère tableau d'objets {name:"..."} ou tableau de strings
        for (const loc of (Array.isArray(locs)?locs:[])) {
          const lName = (typeof loc === 'string' ? loc : get(loc, ['name','nom','libelle','libellé'], '')).toString().trim();
          if (!lName) continue;
          const lId = slug(`${caName}-${lName}`);
          insLocality.run(lId, lName, caId, cId, rId);
          cLocal++;
          putSearch(lId, lName, 'locality', rName, cName, caName);
        }
        putSearch(caId, caName, 'canton', rName, cName, caName);
      }
      putSearch(cId, cName, 'commune', rName, cName, '');
    }
    putSearch(rId, rName, 'region', rName, '', '');
  }
})();

const counts = {
  regions : db.prepare(`SELECT COUNT(*) n FROM regions`).get().n,
  communes: db.prepare(`SELECT COUNT(*) n FROM communes`).get().n,
  cantons : db.prepare(`SELECT COUNT(*) n FROM cantons`).get().n,
  localities: db.prepare(`SELECT COUNT(*) n FROM localities`).get().n,
};
console.log('✅ Build terminé:', path.resolve(OUTPUT));
console.table({inserted_regions:cRegion, inserted_communes:cCommune, inserted_cantons:cCanton, inserted_localities:cLocal});
console.table(counts);
db.close();
