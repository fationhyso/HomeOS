import { useEffect, useState } from 'react'

/** Only fetched after the person accepts. Unlike CasaOS, no device identifier is sent. */
export function News() {
  const [items, setItems] = useState<{ title: string; link: string }[]>([])
  useEffect(() => {
    const stop = new AbortController()
    fetch('https://blog-casaos.zimaspace.com/feed/tag/dashboard/', { signal: stop.signal, referrerPolicy: 'no-referrer', credentials: 'omit' })
      .then((r) => r.text())
      .then((text) => {
        const feed = new DOMParser().parseFromString(text, 'text/xml')
        setItems([...feed.querySelectorAll('item')].slice(0, 3).map((i) => ({ title: i.querySelector('title')?.textContent ?? '', link: i.querySelector('link')?.textContent ?? '' })).filter((i) => i.title && /^https?:\/\//.test(i.link)))
      }).catch(() => {})
    return () => stop.abort()
  }, [])
  return <>{items.map((i) => <a key={i.link} href={i.link} target="_blank" rel="noreferrer">{i.title}</a>)}</>
}
