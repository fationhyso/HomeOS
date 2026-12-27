import { useEffect, useRef, useState } from 'react'
import type { Terminal } from '@xterm/xterm'
import { saysGoodbye } from './text'

type State = 'opening' | 'open' | 'ended' | 'lost'

/** One live shell. `address` is asked for once the size is known: CasaOS fixes an app's terminal at the size it opens with. */
export function Screen({ address, resizes, onAgain }: { address: (cols: number, rows: number) => string; resizes: boolean; onAgain: () => void }) {
  const box = useRef<HTMLDivElement>(null), [state, setState] = useState<State>('opening')

  useEffect(() => {
    let gone = false, tidy = () => {}
    void (async () => {
      const [{ Terminal: Xterm }, { FitAddon }] = await Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit'), import('@xterm/xterm/css/xterm.css'), document.fonts.ready])
      if (gone) return
      const term: Terminal = new Xterm({ fontSize: 13, fontFamily: 'ui-monospace, Menlo, Consolas, monospace', cursorBlink: !matchMedia('(prefers-reduced-motion: reduce)').matches, scrollback: 5000, theme: { background: '#101016', foreground: '#f2f2f5' } })
      const fit = new FitAddon()
      term.loadAddon(fit); term.open(box.current!); fit.fit()
      term.attachCustomKeyEventHandler((e) => {
        if (e.key !== 'Escape' || !e.shiftKey) return true
        if (e.type === 'keydown') box.current?.closest('[role=dialog]')?.querySelector<HTMLElement>('header button')?.focus()
        return false
      })
      const socket = new WebSocket(address(term.cols, term.rows)), decoder = new TextDecoder()
      socket.binaryType = 'arraybuffer'
      let end = '', quiet: ReturnType<typeof setTimeout> | undefined
      const send = (data: string) => { if (socket.readyState === WebSocket.OPEN) socket.send(data) }
      socket.onopen = () => { setState('open'); if (box.current?.offsetParent) term.focus() }
      socket.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
        term.write(typeof data === 'string' ? data : new Uint8Array(data))
        end = (end + (typeof data === 'string' ? data : decoder.decode(data, { stream: true }))).slice(-200)
        setState('open'); clearTimeout(quiet)
        if (saysGoodbye(end)) quiet = setTimeout(() => setState('ended'), 700)
      }
      socket.onclose = ({ code }) => { clearTimeout(quiet); if (!gone) setState((s) => (s === 'ended' || code === 1000 ? 'ended' : 'lost')) }
      term.onData(send)
      term.onResize(({ cols, rows }) => { if (resizes) send(JSON.stringify({ type: 'resize', cols, rows })) })
      const watch = new ResizeObserver(() => { if (resizes && box.current?.offsetWidth) fit.fit() })
      watch.observe(box.current!)
      tidy = () => { watch.disconnect(); clearTimeout(quiet); socket.close(); term.dispose() }
    })().catch(() => { if (!gone) setState('lost') })
    return () => { gone = true; tidy() }
  }, []) // a new shell is a new Screen

  const over = state === 'ended' || state === 'lost'
  // Keys belong to the shell, so Escape must not reach the window.
  return <div className="screen" onKeyDown={(e) => e.stopPropagation()}>
    <div ref={box} className="screen-box" />
    <div className="screen-foot">
      {over ? <span role="status">{state === 'ended' ? 'This session has ended.' : 'The connection was lost.'}</span> : <small className="keys-only">Shift + Esc leaves the terminal.</small>}
      {/* Always here: some shells end without a word. */}
      <button className={over ? 'pill' : 'value'} onClick={onAgain}>Start again</button>
    </div>
  </div>
}
