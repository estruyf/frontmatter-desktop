// `no-undef` stays off: TypeScript already resolves every name.

import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  {
    ignores: ['dist/**', 'dist-desktop/**', 'dist-mac/**', '.astro/**', '.workspaces/**', 'test/e2e/output/**', '.wrangler/**', 'node_modules/**', 'public/**'],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  reactHooks.configs.recommended,
  {
    files: ['**/*.{ts,tsx,js,mjs}'],
    rules: {
      'no-undef': 'off',
      // Deliberate discards (`void promise`, `_` params) are a pattern here.
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    // Astro's ambient declarations: the triple-slash reference and the marker
    // interface are the shapes Astro itself generates.
    files: ['src/env.d.ts'],
    rules: {
      '@typescript-eslint/triple-slash-reference': 'off',
      '@typescript-eslint/no-empty-object-type': 'off',
    },
  },
);
