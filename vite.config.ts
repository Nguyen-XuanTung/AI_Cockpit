import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

function resolveGitSha(): string {
  try {
    return execSync('git rev-parse --short HEAD', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return 'dev';
  }
}

const gitSha = resolveGitSha();
const builtAt = new Date().toISOString();
const buildId = `${gitSha}-${builtAt.replace(/[-:T]/g, '').slice(0, 12)}`;

const versionManifestPlugin = {
  name: 'ai-cockpit-version-manifest',
  closeBundle() {
    const outDir = resolve(__dirname, 'dist/client');
    mkdirSync(outDir, { recursive: true });
    writeFileSync(
      resolve(outDir, 'version.json'),
      `${JSON.stringify({ version: buildId, gitSha, builtAt }, null, 2)}\n`,
      'utf8',
    );
  },
};

export default defineConfig({
  plugins: [react(), tailwindcss(), versionManifestPlugin],
  define: {
    __APP_BUILD_ID__: JSON.stringify(buildId),
  },
  resolve: {
    alias: {
      '@shared': resolve(__dirname, 'src/shared'),
      '@client': resolve(__dirname, 'src/client'),
      '@adapter': resolve(__dirname, 'src/adapter'),
    },
  },
  build: {
    outDir: 'dist/client',
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom', 'react-router-dom'],
          schema: ['zod'],
        },
      },
    },
  },
  server: {
    port: 5174,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8788',
        changeOrigin: true,
      },
    },
  },
});
