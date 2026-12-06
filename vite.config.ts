import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Strudel's packages share CodeMirror and its own core modules through module-level state.
// Deduplicating them keeps one instance of each, so editor extensions and the scheduler agree.
const shared = [
  '@codemirror/autocomplete',
  '@codemirror/commands',
  '@codemirror/language',
  '@codemirror/state',
  '@codemirror/view',
  '@strudel/core',
  '@strudel/draw',
  '@strudel/pattern',
  '@strudel/webaudio',
  'superdough',
];

export default defineConfig({
  plugins: [react()],
  resolve: { dedupe: shared },
  define: {
    __APP_COMMIT__: JSON.stringify(process.env.GITHUB_SHA ?? 'dev'),
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 4096,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
