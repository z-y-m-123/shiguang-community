import { createServer } from 'vite'
import './index.js'

const web = await createServer()
await web.listen()
web.printUrls()
