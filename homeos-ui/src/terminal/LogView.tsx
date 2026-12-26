import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { t } from '../i18n'
import { plainLog } from './text'

/** Shows the latest lines and keeps to the end, unless the person has scrolled up to read. */
export function LogView({ load, onDownload }: { load: () => Promise<unknown>; onDownload: (text: string) => Promise<void> | void }) {
  const [text, setText] = useState<string>(), [failed, setFailed] = useState(false), [problem, setProblem] = useState('')
  const box = useRef<HTMLPreElement>(null), follow = useRef(true)
  useEffect(() => {
    let on = true, timer: ReturnType<typeof setTimeout>
    const run = async () => {
      try { const got = await load(); if (on) { setText(plainLog(typeof got === 'string' ? got : '')); setFailed(false) } } catch { if (on) setFailed(true) }
      if (on) timer = setTimeout(run, 5000)
    }
    void run()
    return () => { on = false; clearTimeout(timer) }
  }, [])
  useLayoutEffect(() => { if (follow.current && box.current) box.current.scrollTop = box.current.scrollHeight }, [text])
  async function download() {
    setProblem('')
    try { await onDownload(text ?? '') } catch (e) { setProblem((e as Error).message) }
  }
  return <div className="screen">
    <pre ref={box} className="screen-box log" role="log" aria-live="off" aria-label={t('Logs')} tabIndex={0} onScroll={(e) => { const el = e.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24 }}>{text ?? (failed ? '' : 'Loading…')}{text === '' && 'Nothing has been logged yet.'}</pre>
    <div className="screen-foot">{failed || problem ? <span role="alert" className="error">{problem || 'The logs cannot be read right now. HomeOS keeps trying.'}</span> : <small>New lines appear every few seconds.</small>}
      <button className="value" disabled={text === undefined} onClick={() => void download()}>{t('Download')}</button></div>
  </div>
}
