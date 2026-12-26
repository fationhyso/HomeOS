import { useEffect, useState } from 'react'
import { read } from '../api/engine'
import { Icon } from '../ui/Icon'

interface Entry { name: string; path: string; is_dir: boolean }

/** Walks the server's folders. Files and devices can be picked too, since an app may need just one. */
export function FolderPicker({ start, root, onPick, onCancel }: { start: string; root: string; onPick: (path: string) => void; onCancel: () => void }) {
  const [path, setPath] = useState(start.startsWith('/') ? start : root), [entries, setEntries] = useState<Entry[]>(), [error, setError] = useState('')
  useEffect(() => {
    let on = true
    setEntries(undefined); setError('')
    read(`/v1/folder?path=${encodeURIComponent(path)}`).then((d) => { if (on) setEntries([...(d?.content ?? [])].sort((a: Entry, b: Entry) => Number(b.is_dir) - Number(a.is_dir) || a.name.localeCompare(b.name))) })
      .catch(() => { if (!on) return; if (path !== root) setPath(root); else setError('This folder cannot be read.') })
    return () => { on = false }
  }, [path, root])
  const up = path.replace(/\/[^/]+\/?$/, '') || '/'
  return (
    <div className="inline picker">
      <div className="picker-head"><button type="button" className="round" aria-label="Up one folder" disabled={path === '/'} onClick={() => setPath(up)}><Icon name="back" /></button><span>{path}</span></div>
      <div className="picker-list">{entries?.map((e) => <button type="button" key={e.path} className={e.is_dir ? '' : 'quiet-file'} onClick={() => (e.is_dir ? setPath(e.path) : onPick(e.path))}>{e.name}</button>)}
        {!entries && !error && <p className="quiet small">Loading…</p>}{entries?.length === 0 && <p className="quiet small">Nothing in here.</p>}{error && <p className="error">{error}</p>}</div>
      <div className="actions"><button type="button" className="pill quiet-pill" onClick={onCancel}>Cancel</button><button type="button" className="pill" onClick={() => onPick(path)}>Use this folder</button></div>
    </div>
  )
}
