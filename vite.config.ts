import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { execFileSync } from 'node:child_process';
import { version } from './package.json';

const commit = process.env.GITHUB_SHA || execFileSync('git', [
  '-c', 'safe.directory=' + process.cwd().replaceAll('\\', '/'), 'rev-parse', 'HEAD',
], { encoding: 'utf8' }).trim();
if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error('Expected a full build commit.');

export default defineConfig(({ command, isPreview }) => ({
  base: command === 'build' || isPreview ? '/apps/recipes/' : '/',
  plugins: [react(), tailwindcss(), {
    name: 'countertop-release-identity',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'release.json',
        source: JSON.stringify({ app: 'recipes', base: '/apps/recipes/', commit }) });
    },
  }],
  define: {
    'import.meta.env.VITE_APP_COMMIT': JSON.stringify(commit),
    'import.meta.env.VITE_APP_VERSION': JSON.stringify(version),
  },
  server: { proxy: process.env.COUNTERTOP_LOCAL_PSS === '1' ? { '/api/v1': { target: 'http://127.0.0.1:4317', changeOrigin: false } } : undefined, watch: { ignored: ['**/.qa/**', '**/test-results/**', '**/playwright-report/**'] } },
  test: { include: ['src/**/*.test.ts'], environment: 'node' },
}));
