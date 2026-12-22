const expoConfig = require('eslint-config-expo/flat');

module.exports = [
  ...expoConfig,
  // Edge Function entry points run on Deno (npm: imports, Deno globals); their logic lives in
  // plain modules next to them that are linted and tested.
  {
    ignores: ['dist/*', 'node_modules/*', '.expo/*', 'coverage/*', 'supabase/functions/*/index.ts'],
  },
  { rules: { '@typescript-eslint/no-explicit-any': 'error' } },
];
