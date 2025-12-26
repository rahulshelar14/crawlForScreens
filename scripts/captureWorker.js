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

async function captureSegments(page, imagesDir, baseName, counterObj, maxSegments = 25){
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

    // generate a globally unique sequential filename for this run
    const seq = String(counterObj.count++).padStart(6,'0')
    const fileName = `${baseName}-part-${String(index).padStart(3,'0')}-${seq}.png`
    const filePath = path.join(imagesDir, fileName)

    await page.screenshot({ path: filePath, clip: { x: 0, y, width: vw, height: clipHeight } })
    images.push(filePath)

    // Capture tooltips/popovers that appear on hover or focus for elements
    // inside the current viewport. We detect common tooltip triggers like
    // `title`, `data-tooltip`, `aria-describedby`, and Bootstrap tooltip
    // attributes. For each target we move the mouse to its center, wait a
    // short time for the tooltip to appear, then capture an additional
    // screenshot. Cap the number of tooltip captures per segment.
    try{
      const tooltipTargets = await page.evaluate(() => {
        const sel = '[title], [data-tooltip], [aria-describedby], [data-bs-toggle="tooltip"], [data-toggle="tooltip"]'
        const els = Array.from(document.querySelectorAll(sel))
        const vw = window.innerWidth
        const vh = window.innerHeight
        const items = []
        for(const el of els){
          const rect = el.getBoundingClientRect()
          if(rect.width === 0 && rect.height === 0) continue
          if(rect.bottom < 0 || rect.top > vh) continue
          if(rect.right < 0 || rect.left > vw) continue
          // center point in page coordinates
          items.push({ x: Math.round(rect.left + rect.width/2 + window.scrollX), y: Math.round(rect.top + rect.height/2 + window.scrollY) })
        }
        return items
      })

      const MAX_TOOLTIP_CAP = 10
      for(let ti = 0; ti < Math.min(tooltipTargets.length, MAX_TOOLTIP_CAP); ti++){
        const t = tooltipTargets[ti]
        try{
          await page.mouse.move(t.x, t.y)
          // some tooltips require focus
          await page.mouse.down(); await page.mouse.up();
          await page.waitForTimeout(350)
          const tipSeq = String(counterObj.count++).padStart(6,'0')
          const tipFile = path.join(imagesDir, `${baseName}-part-${String(index).padStart(3,'0')}-tooltip-${String(ti).padStart(2,'0')}-${tipSeq}.png`)
          await page.screenshot({ path: tipFile, clip: { x: 0, y, width: vw, height: clipHeight } })
          images.push(tipFile)
        }catch(e){ /* ignore individual tooltip capture errors */ }
      }
      // move mouse away after captures
      await page.mouse.move(0,0)
      await page.waitForTimeout(100)
    }catch(e){
      // don't fail the whole capture if tooltip logic errors
      console.error('tooltip capture error', e)
    }

    // Detect and capture modal/popover/dropdown triggered content
    try{
      let popupTriggers = []
      try{
        popupTriggers = await page.evaluate(() => {
          const sel = '[data-toggle="modal"],[data-bs-toggle="modal"],[data-toggle="popover"],[data-bs-toggle="popover"],[data-toggle="dropdown"],[data-bs-toggle="dropdown"],[aria-haspopup]'
          const els = Array.from(document.querySelectorAll(sel))
          const vw = window.innerWidth
          const vh = window.innerHeight
          const items = []
          for(const el of els){
            const rect = el.getBoundingClientRect()
            if(rect.width === 0 && rect.height === 0) continue
            if(rect.bottom < 0 || rect.top > vh) continue
            if(rect.right < 0 || rect.left > vw) continue
            items.push({ x: Math.round(rect.left + rect.width/2 + window.scrollX), y: Math.round(rect.top + rect.height/2 + window.scrollY) })
          }
          return items
        })
      }catch(ev){
        // If context was destroyed due to navigation, skip popup detection for this segment
        console.error('popup evaluate skipped due to evaluate error', ev && ev.message ? ev.message : ev)
        popupTriggers = []
      }

      const MAX_POPUP_CAP = 8
      for(let pi = 0; pi < Math.min(popupTriggers.length, MAX_POPUP_CAP); pi++){
        const pt = popupTriggers[pi]
        try{
          // click the trigger but detect if click causes navigation
          await page.mouse.move(pt.x, pt.y)
          // start a short navigation watcher
          const navPromise = page.waitForNavigation({ timeout: 800 }).catch(() => null)
          await page.mouse.down(); await page.mouse.up();
          const navRes = await navPromise
          if(navRes){
            // navigation occurred (link/redirect) — skip popup capture
            await page.waitForTimeout(300)
            continue
          }

          // wait briefly for popup/modal to appear (selector wait instead of blind sleep)
          const popupSelector = '.modal.show, [role="dialog"].show, .popover.show, .dropdown-menu.show, .modal, [role="dialog"], .popover, .dropdown-menu'
          const popupHandle = await page.waitForSelector(popupSelector, { timeout: 800 }).catch(() => null)
          if(popupHandle){
            try{
              const popSeq = String(counterObj.count++).padStart(6,'0')
              const popFile = path.join(imagesDir, `${baseName}-part-${String(index).padStart(3,'0')}-popup-${String(pi).padStart(2,'0')}-${popSeq}.png`)
              await page.screenshot({ path: popFile, clip: { x: 0, y, width: vw, height: clipHeight } })
              images.push(popFile)
            }catch(e){ console.error('popup screenshot error', e) }

            // attempt to close the popup: click common close buttons, otherwise press Escape
            try{
              const closeBtn = await page.$('.modal .btn-close, .modal .close, [data-dismiss="modal"], [data-bs-dismiss="modal"], .popover .close')
              if(closeBtn) await closeBtn.click()
              else await page.keyboard.press('Escape')
            }catch(e){ /* ignore close errors */ }
            await page.waitForTimeout(300)
          }
        }catch(e){
          // ignore per-popup errors but log ExecutionContext errors
          console.error('per-popup error', e && e.message ? e.message : e)
        }
      }
      // ensure mouse moved away
      await page.mouse.move(0,0)
      await page.waitForTimeout(100)
    }catch(e){
      console.error('popup capture error', e)
    }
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
  // All screenshots for the run go into a single folder
  const imagesDir = path.join(runDir, 'images')
  ensureDir(imagesDir)

  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox','--disable-setuid-sandbox'] })
  const page = await browser.newPage()
  await page.setViewport({ width: 1280, height: 800 })

  const visited = new Set()
  const imagesSaved = []
  const counterObj = { count: 1 }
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
    try{
      const imgs = await captureSegments(page, imagesDir, `${dirName}-screenshot`, counterObj, maxSegmentsPerPage)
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
