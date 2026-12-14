import express from 'express'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { createApp } from './app.js'
import { createDatabase } from './db.js'

const path = process.env.DB_PATH ?? 'data/shiguang.sqlite'
if (process.env.NODE_ENV === 'production' && !process.env.SESSION_SECRET)
  throw new Error('SESSION_SECRET must be configured for production')
mkdirSync(dirname(path), { recursive: true })
const db = createDatabase(path)
const app = createApp(db)
app.use(express.static('dist'))
const port = Number(process.env.PORT ?? 8790)
app.listen(port, '127.0.0.1', () => console.log(`Shiguang API listening on http://127.0.0.1:${port}`))
