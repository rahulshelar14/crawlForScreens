import {useState} from 'react'

export default function Home(){
  const [url,setUrl] = useState('')
  const [depth,setDepth] = useState(1)
  const [busy,setBusy] = useState(false)
  const [result,setResult] = useState(null)

  async function submit(e){
    e.preventDefault()
    setBusy(true)
    setResult(null)
    try{
      const res = await fetch('/api/capture',{
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({url, maxDepth: Number(depth)})
      })
      // Safely handle non-JSON responses (for example HTML error pages)
      const contentType = res.headers.get('content-type') || ''
      if (!res.ok) {
        const text = await res.text()
        try {
          const parsed = JSON.parse(text)
          setResult(parsed)
        } catch {
          setResult({ error: `Request failed: ${res.status} ${res.statusText}`, body: text })
        }
      } else if (contentType.includes('application/json')) {
        const data = await res.json()
        setResult(data)
      } else {
        const text = await res.text()
        setResult({ error: 'Server returned non-JSON response', body: text })
      }
    }catch(err){
      setResult({error: err.message})
    }
    setBusy(false)
  }

  return (
    <div style={{padding:20,fontFamily:'Arial'}}>
      <h1>Screenshot Crawler</h1>
      <form onSubmit={submit}>
        <div>
          <label>URL: </label>
          <input value={url} onChange={e => setUrl(e.target.value)} style={{width:400}} placeholder="https://example.com" />
        </div>
        <div style={{marginTop:8}}>
          <label>Max Depth: </label>
          <input type="number" value={depth} onChange={e=>setDepth(e.target.value)} style={{width:80}} />
        </div>
        <div style={{marginTop:8}}>
          <button disabled={busy || !url} type="submit">Capture</button>
        </div>
      </form>

      {busy && <p>Working... this can take a while.</p>}

      {result && (
        <div style={{marginTop:20}}>
          <h2>Result</h2>
          <pre style={{whiteSpace:'pre-wrap'}}>{JSON.stringify(result,null,2)}</pre>
          {/* {result.images && (
            <div>
              <h3>Images</h3>
              <ul>
                {result.images.map((img,i)=>(
                  <li key={i}><a href={img} target="_blank" rel="noreferrer">{img}</a></li>
                ))}
              </ul>
            </div>
          )} */}
        </div>
      )}
    </div>
  )
}
