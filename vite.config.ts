import { defineConfig, type Connect, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'node:fs'
import path from 'node:path'
import { visualizer } from 'rollup-plugin-visualizer'
import packageJson from './package.json'

// Vite answers a folder URL such as /overview/ with the app's own index.html. The live server
// (Apache) serves the folder's index.html instead, so do the same in dev and preview. That way
// links to standalone pages in public/ (e.g. the /overview/ article) work locally too.
function publicFolderIndex(): Plugin {
  const handler = (root: string): Connect.NextHandleFunction => (req, res, next) => {
    const url = (req.url ?? '').split('?')[0]
    if (url === '/' || url.includes('..')) return next()
    const folder = url.endsWith('/') ? url : `${url}/`
    if (!fs.existsSync(path.join(root, decodeURIComponent(folder), 'index.html'))) return next()
    if (!url.endsWith('/')) {
      // Like Apache: /overview → /overview/, so the page's relative image paths resolve.
      res.statusCode = 301
      res.setHeader('Location', folder)
      return res.end()
    }
    req.url = `${folder}index.html`
    next()
  }
  return {
    name: 'public-folder-index',
    configureServer(server) {
      server.middlewares.use(handler(server.config.publicDir))
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler(path.resolve(server.config.root, server.config.build.outDir)))
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  server: {
    // Honor the PORT env var when provided (e.g. by preview tooling); otherwise use Vite's default
    ...(process.env.PORT ? { port: Number(process.env.PORT), strictPort: true } : {}),
  },
  plugins: [
    react(),
    publicFolderIndex(),
    // Bundle analyzer - only in analyze mode
    ...(process.env.ANALYZE ? [visualizer({
      filename: 'dist/stats.html',
      open: true,
      gzipSize: true,
      brotliSize: true,
    })] : [])
  ],
  define: {
    __BUILD_DATE__: JSON.stringify(new Date().toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    })),
    __VERSION__: JSON.stringify(packageJson.version)
  },
  build: {
    // Optimize chunks
    rollupOptions: {
      output: {
        manualChunks: {
          // Separate vendor libraries
          'react-vendor': ['react', 'react-dom'],
          'leaflet-vendor': ['leaflet', 'react-leaflet'],
          'globe-vendor': ['react-globe.gl', 'three', 'globe.gl'],
          'icons-vendor': ['lucide-react'],
          'utils-vendor': ['html2canvas']
        }
      }
    },
    // Increase chunk size warning limit since we're optimizing
    chunkSizeWarningLimit: 1000,
    // Enable source maps for better debugging
    sourcemap: false, // Disable in production for smaller builds
  },
  // Optimize dependencies
  optimizeDeps: {
    include: [
      'react',
      'react-dom',
      'lucide-react'
    ],
    exclude: []
  }
})
