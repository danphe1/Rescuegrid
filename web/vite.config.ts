import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vitest/config'

/** Writes the service worker with the exact files of this build, so the Responder app opens without a connection. */
function serviceWorker(): Plugin {
  return {
    name: 'rescue-service-worker', apply: 'build', enforce: 'post',
    generateBundle(_, bundle) {
      const files = new Set<string>(), add = (name: string) => {
        const c = bundle[name]
        if (!c || files.has('/' + name)) return
        files.add('/' + name)
        if (c.type !== 'chunk') return
        c.viteMetadata?.importedCss.forEach((f) => files.add('/' + f))
        c.viteMetadata?.importedAssets.forEach((f) => files.add('/' + f))
        c.imports.forEach(add)
        c.dynamicImports.filter((f) => !f.includes('CommandApp')).forEach(add)
      }
      Object.values(bundle).forEach((c) => { if (c.type === 'chunk' && c.isEntry) add(c.fileName) })
      const list = JSON.stringify(['/rescuer', '/rescuer.webmanifest', '/icon-192.png', ...files])
      const source = readFileSync('src/sw.js', 'utf8').replace('__FILES__', list).replace('__VERSION__', createHash('sha256').update(list + Date.now()).digest('hex').slice(0, 12))
      this.emitFile({ type: 'asset', fileName: 'rescue-sw.js', source })
      for (const f of ['privacy.html', 'style.css']) this.emitFile({ type: 'asset', fileName: f, source: readFileSync(`../site/${f}`, 'utf8').replaceAll('index.html', '/rescuer') })
    },
  }
}

export default defineConfig({
  plugins: [react(), serviceWorker()],
  build: { target: 'es2020', sourcemap: false },
  server: { host: '127.0.0.1' },
  test: { include: ['src/**/*.test.ts'] },
})
