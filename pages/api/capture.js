import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { spawn } from 'child_process'

// Prevent the Next dev process from exiting on unhandled errors originating
// from Puppeteer or other async operations. Log them instead so the API
// can return a JSON error response. This is a defensive safety net for
// development only.
if (typeof process !== 'undefined' && process && !process.__screenshot_error_handlers_installed) {
  process.__screenshot_error_handlers_installed = true
  process.on('uncaughtException', (err) => {
    console.error('uncaughtException (safely caught):', err && err.stack ? err.stack : err)
  })
  process.on('unhandledRejection', (reason) => {
    console.error('unhandledRejection (safely caught):', reason)
  })
}

// Helper to ensure directory exists
function ensureDir(dir){
  if(!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
}

function sanitizeUrlToFolder(url){
  // Create a short, filesystem-safe folder name using hostname + hash.
  // This avoids extremely long folder names and removes invalid characters on Windows.
  try{
    const u = new URL(url)
    const host = u.hostname.replace(/[^a-zA-Z0-9.-]/g, '') || 'host'
    const hash = crypto.createHash('sha256').update(url).digest('hex').slice(0,12)
    return `${host}-${hash}`
  }catch(e){
    const hash = crypto.createHash('sha256').update(url).digest('hex').slice(0,12)
    return `url-${hash}`
  }
}

async function captureSegments(page, saveDir, baseName, maxSegments = 25){
  // Ensure viewport
  const viewport = page.viewport() || {width: 1280, height: 800}
  const vw = viewport.width || 1280
  const vh = viewport.height || 800

  const totalHeight = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, document.body.scrollHeight))

  // Determine number of segments and cap it to avoid creating huge numbers of images
  const naturalSegments = Math.max(1, Math.ceil(totalHeight / vh))
  const segments = Math.min(naturalSegments, maxSegments)
  const segmentHeight = Math.ceil(totalHeight / segments)

  const images = []
  for(let index = 0; index < segments; index++){
    const y = index * segmentHeight
    const clipHeight = Math.min(segmentHeight, totalHeight - y)
    await page.evaluate((scrollY) => window.scrollTo(0, scrollY), y)
    await page.waitForTimeout(400) // allow rendering

    const fileName = `${baseName}-part-${String(index).padStart(3,'0')}.png`
    const filePath = path.join(saveDir, fileName)

    await page.screenshot({ path: filePath, clip: { x: 0, y, width: vw, height: clipHeight } })
    images.push(filePath)
  }
  return images
}

async function extractVisibleLinks(page){
  // Return hrefs of anchors that are visible in the viewport
  return await page.evaluate(() => {
    const links = []
    const els = Array.from(document.querySelectorAll('a[href]'))
    const viewportHeight = window.innerHeight
    const viewportWidth = window.innerWidth
    for(const el of els){
      const rect = el.getBoundingClientRect()
      if(rect.width === 0 && rect.height === 0) continue
      // simple visibility check: intersects viewport
      if(rect.bottom < 0 || rect.top > viewportHeight) continue
      if(rect.right < 0 || rect.left > viewportWidth) continue
      let href = el.getAttribute('href')
      if(!href) continue
      // ignore javascript: links
      if(href.startsWith('javascript:')) continue
      links.push(href)
    }
    // deduplicate
    return Array.from(new Set(links))
  })
}

export default async function handler(req, res){
  // Ensure all errors are returned as JSON and browser is closed on errors
  if(req.method !== 'POST') return res.status(405).json({error:'POST only'})
  const { url, maxDepth = 1 } = req.body
  if(!url) return res.status(400).json({error:'url required'})

  // Save screenshots outside Next's project tree to avoid the dev server
  // attempting to process large/binary files which can cause memory issues.
  const rootDir = path.join(process.cwd(), 'screenshots')
  ensureDir(rootDir)
  const runDir = path.join(rootDir, String(Date.now()))
  ensureDir(runDir)

  // Instead of executing Puppeteer inside the Next.js process (which can
  // lead to memory/gzip issues in dev), spawn a separate Node worker that
  // performs the capture. The worker will write a result.json into runDir.
  const job = { url, maxDepth, runDir, maxPages: 30, maxSegmentsPerPage: 25 }
  const jobFile = path.join(runDir, 'job.json')
  fs.writeFileSync(jobFile, JSON.stringify(job, null, 2), 'utf8')

  const worker = spawn(process.execPath, [path.join(process.cwd(), 'scripts', 'captureWorker.js'), jobFile], { cwd: process.cwd(), stdio: ['ignore','pipe','pipe'] })

  let stdout = ''
  let stderr = ''
  worker.stdout.on('data', d => { stdout += d.toString() })
  worker.stderr.on('data', d => { stderr += d.toString(); console.error('[worker stderr]', d.toString()) })

  const code = await new Promise(resolve => worker.on('close', resolve))

  // Read result file written by worker
  const resultFile = path.join(runDir, 'result.json')
  if(fs.existsSync(resultFile)){
    try{
      const data = JSON.parse(fs.readFileSync(resultFile,'utf8'))
      return res.status(code === 0 ? 200 : 500).json(data)
    }catch(e){
      console.error('Failed to parse worker result', e)
      return res.status(500).json({ error: 'Worker finished but result could not be parsed', stderr, stdout })
    }
  }

  // Worker did not produce a result file — return captured logs
  return res.status(500).json({ error: 'Worker failed', code, stdout, stderr })

}