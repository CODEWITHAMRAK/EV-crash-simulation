import { defineConfig, loadEnv } from 'vite'
import { handleMimoChat, handleMimoStatus } from './server/mimoProxy.js'

function createMimoPlugin(env) {
  const mountMiddleware = server => {
    server.middlewares.use('/api/mimo/status', (req, res, next) => {
      if (req.method !== 'GET') return next()
      return handleMimoStatus(req, res, env)
    })

    server.middlewares.use('/api/mimo/chat', (req, res, next) => {
      if (req.method !== 'POST') return next()
      return handleMimoChat(req, res, env)
    })
  }

  return {
    name: 'mimo-api-proxy',
    configureServer: mountMiddleware,
    configurePreviewServer: mountMiddleware,
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    plugins: [createMimoPlugin(env)],
    server: {
      proxy: {
        '/api-mimo': {
          target: 'https://api.xiaomimimo.com',
          changeOrigin: true,
          rewrite: path => path.replace(/^\/api-mimo/, ''),
        },
      },
    },
  }
})
