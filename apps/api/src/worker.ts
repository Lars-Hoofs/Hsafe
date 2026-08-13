import { loadConfig } from './config.js'

const config = loadConfig()
console.error(`kluis worker gestart, redis ${config.REDIS_URL}`)
