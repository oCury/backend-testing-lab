import { defineConfig } from 'vitest/config';

// One PostgreSQL 16 container and one build of the chosen server per run (support/global-setup.ts);
// each test file spawns its own server process against it. Files run one at a time because they share
// the database and TRUNCATE it between tests.
const CONTAINER_TIMEOUT_MS = 180_000;
const TEST_TIMEOUT_MS = 30_000;

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    globalSetup: ['support/global-setup.ts'],
    fileParallelism: false,
    testTimeout: TEST_TIMEOUT_MS,
    hookTimeout: CONTAINER_TIMEOUT_MS,
  },
});
