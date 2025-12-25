# Next.js Screenshot Crawler

This project provides a simple Next.js app with an API that accepts a URL and captures screenshots of the page by scrolling in viewport-sized segments. It also finds on-screen links (same-origin) and captures them up to a specified depth. Screenshots are saved to `public/images`.

Quick start

1. Install dependencies:

```powershell
cd d:/React/html/crawler
npm install
```

2. Run the dev server:

Run 2 servers (testPost) & nextserver

```
node scripts/testPost.js
```

```powershell
npm run dev
```

3. Open the UI at `http://localhost:3000` and submit a URL, or call the API:

POST /api/capture

JSON body:
{
"url": "https://example.com",
"maxDepth": 1
}

Images will be saved to `public/images/<timestamp>/`.

Notes

- The API uses Puppeteer which downloads Chromium during `npm install`.
- By default the crawler only follows same-origin links to avoid crossing domains.
- Adjust `maxDepth` to control recursion.
