import { defineConfig } from 'vitest/config';
import os from 'node:os';
import path from 'node:path';

export default defineConfig({
  test: {
    env: {
      DATA_DIR: path.join(os.tmpdir(), `rps-test-${process.pid}`),
      APP_SECRET: 'test-secret',
      OPENAI_API_KEY: '',
      ELEVENLABS_API_KEY: '',
    },
    testTimeout: 180_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
