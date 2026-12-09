import path from 'node:path';
import fs from 'node:fs';
import Database from 'better-sqlite3';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaClient } from './generated/prisma/client.js';
import { config } from './config.js';
import { log } from './lib/logger.js';

export const dbFile = path.join(config.dataDir, 'app.db');

/**
 * Applies prisma/migrations/<name>/migration.sql files in order.
 * Self-contained so the app never needs Prisma's schema-engine binary at runtime.
 */
export function migrate(file = dbFile) {
  const db = new Database(file);
  try {
    db.pragma('journal_mode = WAL');
    db.exec(`CREATE TABLE IF NOT EXISTS "_app_migrations" ("name" TEXT PRIMARY KEY, "appliedAt" TEXT NOT NULL)`);
    const applied = new Set(
      (db.prepare('SELECT name FROM _app_migrations').all() as { name: string }[]).map((r) => r.name),
    );
    const dirs = fs
      .readdirSync(config.migrationsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
    for (const name of dirs) {
      if (applied.has(name)) continue;
      const sql = fs.readFileSync(path.join(config.migrationsDir, name, 'migration.sql'), 'utf8');
      db.transaction(() => {
        db.exec(sql);
        db.prepare('INSERT INTO _app_migrations (name, appliedAt) VALUES (?, ?)').run(name, new Date().toISOString());
      })();
      log.info(`Applied migration ${name}`);
    }
  } finally {
    db.close();
  }
}

migrate();

const adapter = new PrismaBetterSqlite3({ url: `file:${dbFile}` });
export const prisma = new PrismaClient({ adapter });

export function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}
