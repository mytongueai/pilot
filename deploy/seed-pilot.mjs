// One-time, repeat-safe data step for the Pilot founder page.
// Usage: node deploy/seed-pilot.mjs <path-to-workspace.sqlite>
//   - confirmed profile product becomes "Pilot" (the page moves to /p/pilot)
//   - founder name is set to "Eric Chong" when it is empty
//   - bio links that pointed at /p/eric-chong point at /p/pilot
//   - the five channel links exist with their labels and channels
// Existing link rows, labels and click history are never overwritten or removed.
import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";

const PRODUCT = "Pilot";
const FOUNDER = "Eric Chong";
const OLD_DESTINATION = "/p/eric-chong";
const DESTINATION = "/p/pilot";
const CHANNEL_LINKS = [
  ["facebook-vibe-coding", "Vibe Coding is Life FB group", "facebook"],
  ["reddit", "Reddit build receipt post", "reddit"],
  ["luma", "Luma past-event devs", "community"],
  ["discord", "Buildathon and dev Discords", "discord"],
  ["hackernews", "Hacker News", "hackernews"],
];

const dbPath = process.argv[2];
if (!dbPath || !existsSync(dbPath)) {
  console.log(`seed-pilot: no database at ${dbPath ?? "(no path given)"}, nothing to do`);
  process.exit(0);
}

const db = new DatabaseSync(dbPath);
db.exec("PRAGMA busy_timeout = 3000");
const hasTable = (name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
const done = [];

db.exec("BEGIN IMMEDIATE");
try {
  if (hasTable("profiles")) {
    const row = db.prepare("SELECT data FROM profiles WHERE id = 1").get();
    if (row) {
      const profile = JSON.parse(row.data);
      if (profile.product !== PRODUCT) {
        profile.product = PRODUCT;
        db.prepare("UPDATE profiles SET data = ? WHERE id = 1").run(JSON.stringify(profile));
        done.push("profile product set to Pilot");
      }
    }
  }
  if (hasTable("settings")) {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'prefs'").get();
    const prefs = row ? JSON.parse(row.value) : {};
    if (!prefs.founderName) {
      prefs.founderName = FOUNDER;
      db.prepare("INSERT INTO settings (key, value) VALUES ('prefs', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(prefs));
      done.push("founder name set to Eric Chong");
    }
  }
  if (hasTable("links")) {
    const moved = db.prepare("UPDATE links SET destination = ? WHERE destination_type = 'bio' AND destination = ?").run(DESTINATION, OLD_DESTINATION);
    if (Number(moved.changes)) done.push(`${moved.changes} link destinations moved to ${DESTINATION}`);
    const insert = db.prepare("INSERT OR IGNORE INTO links (code, destination, destination_type, label, channel, created_at) VALUES (?, ?, 'bio', ?, ?, ?)");
    for (const [code, label, channel] of CHANNEL_LINKS) {
      const added = insert.run(code, DESTINATION, label, channel, new Date().toISOString());
      if (Number(added.changes)) done.push(`link ${code} added`);
    }
  }
  db.exec("COMMIT");
} catch (error) {
  db.exec("ROLLBACK");
  throw error;
} finally {
  db.close();
}
console.log(`seed-pilot: ${done.length ? done.join("; ") : "already up to date"}`);
