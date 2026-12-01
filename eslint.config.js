import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      'coverage/**',
      '**/release/**',
      'vendor/**',
      'blender/**',
      'evals/tasks/**',
    ],
  },
  ...tseslint.configs.recommended,
  {
    rules: {
      'no-console': ['error', { allow: ['error'] }],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    files: [
      'apps/cli/**',
      'scripts/**',
      'tests/**',
      'apps/*/scripts/**',
      'evals/**',
      'plataformas/**/*.mjs',
    ],
    rules: { 'no-console': 'off' },
  },
  // Security lint for code that runs with full privileges (main process, CLI, core).
  {
    files: ['apps/*/src/**/*.ts', 'packages/*/src/**/*.ts'],
    ignores: ['apps/desktop/src/renderer/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "Property[key.name='shell'][value.value=true]",
          message: 'shell: true parses arguments with a shell: pass an argument array instead.',
        },
        {
          selector:
            'ImportDeclaration[source.value=/^(node:)?child_process$/] ImportSpecifier[imported.name=/^(exec|execSync)$/]',
          message: 'exec() runs a shell string: use execFile/spawn with an argument array.',
        },
        {
          selector:
            "CallExpression[callee.object.name='ipcMain'][callee.property.name=/^(on|once|handleOnce|addListener)$/]",
          message: 'Register IPC only through handle() in main.ts (Zod schema + sender check).',
        },
        {
          selector:
            'Property[key.name=/^(nodeIntegration|webviewTag|allowRunningInsecureContent)$/][value.value=true]',
          message: 'Electron hardening: this must stay false.',
        },
        {
          selector:
            'Property[key.name=/^(contextIsolation|sandbox|webSecurity)$/][value.value=false]',
          message: 'Electron hardening: this must stay true.',
        },
      ],
    },
  },
  {
    files: ['apps/desktop/src/renderer/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
      // F6.1.3: a <div>/<span> with onClick needs a role and a key handler, or it
      // cannot be used with the keyboard (WCAG 2.1.1). Use a <button>, ui/ListRow
      // or pressable() instead. Not counted: an onClick that only stops the event
      // (a wrapper that keeps clicks on its buttons from reaching the row), and
      // role="option" (an aria-activedescendant listbox: its box has the keys).
      // Exceptions carry an eslint-disable comment with the reason and are listed
      // in test/ui/a11yStatic.test.ts (10 at most).
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "JSXOpeningElement[name.name=/^(div|span)$/]:has(> JSXAttribute[name.name='onClick']:not([value.expression.body.callee.property.name='stopPropagation']):not([value.expression.name=/^stop/])):not(:has(> JSXAttribute[name.name='role'])):not(:has(> JSXAttribute[name.name='onKeyDown']))",
          message:
            'onClick on a <div>/<span> without role and onKeyDown is mouse-only: use <button>, ui/ListRow or pressable().',
        },
        {
          selector:
            "JSXOpeningElement[name.name=/^(div|span)$/]:has(> JSXAttribute[name.name='onClick']):has(> JSXAttribute[name.name='role']):not(:has(> JSXAttribute[name.name='role'][value.value='option'])):not(:has(> JSXAttribute[name.name='onKeyDown'])):not(:has(> JSXSpreadAttribute))",
          message:
            'onClick with a role but no onKeyDown: Enter/Space do nothing. Add a key handler or use pressable().',
        },
      ],
    },
  },
);
