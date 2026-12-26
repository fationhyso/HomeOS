import type { ReactNode } from 'react'

function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/).map((part, i) => {
    if (part.startsWith('**') && part.length > 4) return <strong key={i}>{part.slice(2, -2)}</strong>
    if (part.startsWith('`') && part.length > 2) return <code key={i}>{part.slice(1, -1)}</code>
    const link = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/i.exec(part)
    return link ? <a key={i} href={link[2]} target="_blank" rel="noreferrer">{link[1]}</a> : part
  })
}

/** Simple formatting for text written by strangers. Anything it does not know stays plain text. */
export function Rich({ text }: { text: string }) {
  const blocks: ReactNode[] = []
  let lines: string[] = [], items: string[] = []
  const flush = () => {
    if (lines.length) blocks.push(<p key={blocks.length}>{lines.flatMap((l, i) => (i ? [<br key={`b${i}`} />, ...inline(l)] : inline(l)))}</p>)
    if (items.length) blocks.push(<ul key={blocks.length}>{items.map((l, i) => <li key={i}>{inline(l)}</li>)}</ul>)
    lines = []; items = []
  }
  for (const line of text.split(/\r?\n/)) {
    const title = /^#{1,6}\s+(.*)/.exec(line), item = /^\s*[-*]\s+(.*)/.exec(line)
    if (title) { flush(); blocks.push(<h4 key={blocks.length}>{inline(title[1]!)}</h4>) }
    else if (item) { if (lines.length) flush(); items.push(item[1]!) }
    else if (!line.trim()) flush()
    else { if (items.length) flush(); lines.push(line) }
  }
  flush()
  return <div className="rich">{blocks}</div>
}
