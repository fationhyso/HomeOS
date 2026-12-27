import { startServer } from './server.ts'
import { hostName } from './system.ts'

const { server } = startServer({ dataDir: process.env.DATA_DIR ?? '/data', webDir: process.env.WEB_DIR ?? '/app/web', port: Number(process.env.PORT ?? 80), linkPort: Number(process.env.LINK_PORT ?? 8181), name: await hostName() })
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => { server.close(); server.closeAllConnections(); setTimeout(() => process.exit(0), 300) })
