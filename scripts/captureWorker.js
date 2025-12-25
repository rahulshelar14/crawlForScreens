#!/usr/bin/env node
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const puppeteer = require('puppeteer')

function ensureDir(dir){
  if(!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
}

function sanitizeUrlToFolder(url){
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
  const viewport = page.viewport() || {width: 1280, height: 800}
  const vw = viewport.width || 1280
  const vh = viewport.height || 800

  const totalHeight = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, document.body.scrollHeight))
  const naturalSegments = Math.max(1, Math.ceil(totalHeight / vh))
  const segments = Math.min(naturalSegments, maxSegments)
  const segmentHeight = Math.ceil(totalHeight / segments)

  const images = []
  for(let index = 0; index < segments; index++){
    const y = index * segmentHeight
    const clipHeight = Math.min(segmentHeight, totalHeight - y)
    await page.evaluate((scrollY) => window.scrollTo(0, scrollY), y)
    await page.waitForTimeout(400)

    const fileName = `${baseName}-part-${String(index).padStart(3,'0')}.png`
    const filePath = path.join(saveDir, fileName)

    await page.screenshot({ path: filePath, clip: { x: 0, y, width: vw, height: clipHeight } })
    images.push(filePath)
  }
  return images
}

async function extractVisibleLinks(page){
  return await page.evaluate(() => {
    const links = []
    const els = Array.from(document.querySelectorAll('a[href]'))
    const viewportHeight = window.innerHeight
    const viewportWidth = window.innerWidth
    for(const el of els){
      const rect = el.getBoundingClientRect()
      if(rect.width === 0 && rect.height === 0) continue
      if(rect.bottom < 0 || rect.top > viewportHeight) continue
      if(rect.right < 0 || rect.left > viewportWidth) continue
      let href = el.getAttribute('href')
      if(!href) continue
      if(href.startsWith('javascript:')) continue
      links.push(href)
    }
    return Array.from(new Set(links))
  })
}

async function runJob(jobFile){
  const job = JSON.parse(fs.readFileSync(jobFile, 'utf8'))
  const { url, maxDepth = 1, runDir, maxPages = 30, maxSegmentsPerPage = 25 } = job

  ensureDir(runDir)

  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox','--disable-setuid-sandbox'] })
  const page = await browser.newPage()
  await page.setViewport({ width: 1280, height: 800 })

  const visited = new Set()
  const imagesSaved = []
  const queue = []
  queue.push({ url, depth: 0 })
  const urlObj = new URL(url)
  const rootOrigin = urlObj.origin
  let pagesProcessed = 0

  while(queue.length){
    if(pagesProcessed >= maxPages) break
    const { url: curUrl, depth } = queue.shift()
    pagesProcessed++
    if(visited.has(curUrl)) continue
    if(depth > maxDepth) continue
    visited.add(curUrl)

    try{
      await page.goto(curUrl, { waitUntil: 'domcontentloaded', timeout: 30000 })
    }catch(e){
      console.error('goto failed', curUrl, e && e.message ? e.message : e)
      continue
    }

    const dirName = sanitizeUrlToFolder(curUrl)
    const saveDir = path.join(runDir, dirName)
    ensureDir(saveDir)

    try{
      const imgs = await captureSegments(page, saveDir, 'screenshot', maxSegmentsPerPage)
      for(const p of imgs) imagesSaved.push(p)
    }catch(e){
      console.error('capture failed', curUrl, e && e.message ? e.message : e)
    }

    let links = []
    try{ links = await extractVisibleLinks(page) }catch(e){ console.error('link extract failed', e) }
    for(const href of links){
      const abs = (()=>{ try{ return new URL(href, curUrl).href }catch(e){return null} })()
      if(!abs) continue
      try{
        const u = new URL(abs)
        if(u.origin !== rootOrigin) continue
        if(!visited.has(abs)) queue.push({ url: abs, depth: depth+1 })
      }catch(e){ }
    }
  }

  await browser.close()

  const result = { ok: true, images: imagesSaved, runDir }
  fs.writeFileSync(path.join(runDir, 'result.json'), JSON.stringify(result, null, 2), 'utf8')
  console.log('JOB_DONE')
}

async function main(){
  const jobFile = process.argv[2]
  if(!jobFile){ console.error('Missing jobFile arg'); process.exit(2) }
  try{
    await runJob(jobFile)
    process.exit(0)
  }catch(err){
    console.error('Worker error', err && err.stack ? err.stack : err)
    try{ fs.writeFileSync(path.join(path.dirname(jobFile),'result.json'), JSON.stringify({ error: String(err) }), 'utf8') }catch(e){}
    process.exit(1)
  }
}

main()
