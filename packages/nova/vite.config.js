import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const SKIN_ID = process.env.VITE_SKIN_ID || 'Nova-skin';
const APP_VERSION = process.env.VITE_APP_VERSION || '0.1';
// The gateway the dev server proxies to: the Decent app on this machine by
// default, or e.g. NOVA_GATEWAY=http://192.168.1.50:8080 for a tablet's.
const DEV_GATEWAY = process.env.NOVA_GATEWAY || 'http://localhost:8080';

/**
 * Emits the Decent skin manifest into the build output. The Decent app reads
 * manifest.json from the package root — it is not a PWA manifest, so it is
 * generated rather than linked from index.html.
 */
function skinManifest() {
  let outDir = 'dist';
  return {
    name: 'nova-skin-manifest',
    configResolved(cfg) { outDir = cfg.build.outDir; },
    closeBundle() {
      const manifest = {
        id: SKIN_ID,
        name: 'Nova',
        description: 'Skin for Decent.app',
        version: APP_VERSION,
        author: 'Nils',
        repository: process.env.VITE_REPOSITORY || '',
      };
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    },
  };
}

/**
 * Dev server only: route the skin's API calls through this server.
 *
 * Decaid (0.9.5+) refuses browser requests from any origin it doesn't serve
 * itself — the dev server on :5173 got 403 on every call, so the skin booted
 * with no recipes. Its remedy: a dev server proxies the API and drops the
 * Origin header. So the page points core at its OWN origin (core reads
 * ?gateway=, see core/config.js — added here before any module runs, unless
 * one was given), and server.proxy below forwards /api and /ws to the gateway
 * without the Origin header. The built skin is untouched: Decaid serves it
 * itself, same origin.
 */
function devGatewayProxy() {
  return {
    name: 'nova-dev-gateway',
    apply: 'serve',
    transformIndexHtml() {
      return [{
        tag: 'script',
        injectTo: 'head-prepend',
        children: "(function(){var p=new URLSearchParams(location.search);if(p.has('gateway'))return;p.set('gateway',location.origin);history.replaceState(null,'',location.pathname+'?'+p+location.hash);})();",
      }];
    },
  };
}
const stripOrigin = (proxy) => {
  proxy.on('proxyReq', (req) => req.removeHeader('origin'));
  proxy.on('proxyReqWs', (req) => req.removeHeader('origin'));
};

export default defineConfig({
  // Relative asset paths: the Decent app may serve the skin from a sub-path.
  base: './',
  // viteSingleFile inlines the JS + CSS straight into index.html, so the build
  // is ONE self-contained file (plus manifest.json). The Decent app's built-in
  // web server serves the skin folder, and shipping separate hashed assets/*.js
  // proved fragile there — a stale/partial install left index.html pointing at
  // a chunk the server never served, white-screening the tablet with a module
  // "loading failed". A single file has no cross-file hash to mismatch and no
  // extra request to 404, matching how the vanilla NSX skin stays self-contained.
  plugins: [vue(), viteSingleFile(), skinManifest(), devGatewayProxy()],
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
  },
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
    __SKIN_ID__: JSON.stringify(SKIN_ID),
  },
  server: {
    port: 5173,
    // See devGatewayProxy above: the gateway only answers without an Origin.
    proxy: {
      '/api': { target: DEV_GATEWAY, changeOrigin: true, configure: stripOrigin },
      '/ws': { target: DEV_GATEWAY, changeOrigin: true, ws: true, configure: stripOrigin },
    },
  },
});
