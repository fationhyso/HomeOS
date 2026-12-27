import { useEffect, useState } from 'react'
import { keepTrying, read } from './engine'

/** What the engine can do so far. Anything it cannot do yet is not shown. */
export interface Features { apps: boolean; files: boolean; storage: boolean; usb: boolean; updates: boolean }
export function useFeatures() {
  const [features, setFeatures] = useState<Features>({ apps: false, files: false, storage: false, usb: false, updates: false })
  useEffect(() => keepTrying(async () => { const got = await read('/v1/features'); if (got) setFeatures(got) }), [])
  return features
}
