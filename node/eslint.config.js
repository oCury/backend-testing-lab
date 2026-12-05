import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

// The dependency rule (docs/architecture.md §2) is enforced here, not only by code review:
// the domain imports nothing project-external, the application imports only the domain.
const INFRASTRUCTURE_PACKAGES = ['pg', 'pg-*', 'fastify', '@fastify/*', 'zod', 'testcontainers', '@testcontainers/*'];

export default defineConfig(
  { ignores: ['node_modules/**', 'coverage/**', 'dist/**'] },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: ['src/**/*.ts'],
    rules: { 'no-console': 'error' },
  },
  {
    files: ['src/domain/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['node:*', ...INFRASTRUCTURE_PACKAGES], message: 'The domain must not depend on runtime, HTTP or DB modules.' },
            { group: ['**/application/**', '**/infrastructure/**', '**/http/**'], message: 'Dependencies point inward only.' },
          ],
        },
      ],
    },
  },
  {
    files: ['src/application/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: INFRASTRUCTURE_PACKAGES, message: 'The application layer must not depend on HTTP or DB modules.' },
            { group: ['**/infrastructure/**', '**/http/**'], message: 'Dependencies point inward only.' },
          ],
        },
      ],
    },
  },
  {
    // The HTTP layer reaches the database only through infrastructure (createPostgresPool).
    files: ['src/http/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ group: ['pg', 'pg-*'], message: 'The HTTP layer must not use the DB driver directly.' }] },
      ],
    },
  },
  {
    files: ['eslint.config.js'],
    extends: [tseslint.configs.disableTypeChecked],
  },
);
