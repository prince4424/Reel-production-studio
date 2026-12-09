import { defineConfig } from 'prisma/config';
import path from 'node:path';

const dataDir = process.env.DATA_DIR ?? path.join(import.meta.dirname, 'data');

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: `file:${path.resolve(dataDir, 'app.db')}` },
});
