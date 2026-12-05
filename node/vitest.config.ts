import { defineConfig } from 'vitest/config';

// Three projects so that `test:unit` never needs Docker:
// - unit: domain, application and the repository contract suite run against the in-memory fake.
// - integration: real PostgreSQL 16 via Testcontainers (M3+).
// - e2e: real HTTP listener + real PostgreSQL (M5+).
const COVERAGE_THRESHOLD_PERCENT = 80;
const CONTAINER_TEST_TIMEOUT_MS = 120_000;

export default defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      include: ['src/domain/**/*.ts', 'src/application/**/*.ts'],
      reporter: ['text', 'text-summary'],
      thresholds: {
        lines: COVERAGE_THRESHOLD_PERCENT,
        functions: COVERAGE_THRESHOLD_PERCENT,
        branches: COVERAGE_THRESHOLD_PERCENT,
        statements: COVERAGE_THRESHOLD_PERCENT,
      },
    },
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['tests/unit/**/*.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.test.ts'],
          testTimeout: CONTAINER_TEST_TIMEOUT_MS,
          hookTimeout: CONTAINER_TEST_TIMEOUT_MS,
          fileParallelism: false,
        },
      },
      {
        extends: true,
        test: {
          name: 'e2e',
          include: ['tests/e2e/**/*.test.ts'],
          testTimeout: CONTAINER_TEST_TIMEOUT_MS,
          hookTimeout: CONTAINER_TEST_TIMEOUT_MS,
          fileParallelism: false,
        },
      },
    ],
  },
});
