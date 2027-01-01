const expoConfig = require('eslint-config-expo/flat');

module.exports = [
  ...expoConfig,
  // Edge Function entry points run on Deno (npm: imports, Deno globals); their logic lives in
  // plain modules next to them that are linted and tested.
  {
    ignores: ['dist/*', 'node_modules/*', '.expo/*', 'coverage/*', 'supabase/functions/*/index.ts'],
  },
  { rules: { '@typescript-eslint/no-explicit-any': 'error' } },
  // VROAM-26: Supabase stays behind src/platform/backend.ts, so a later move to another
  // backend changes one folder (docs/AWS_MIGRATION.md).
  {
    files: ['**/*.{ts,tsx,js,jsx}'],
    ignores: ['src/platform/supabase/**', 'supabase/functions/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@supabase/*'],
              message:
                'Use the types in src/platform/backend.ts. Supabase code belongs in src/platform/supabase.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/platform/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@supabase/*', '**/platform/supabase', '**/platform/supabase/**'],
              message: 'Use src/platform/backend.ts (types) or getBackend() from src/platform.',
            },
          ],
        },
      ],
    },
  },
];
