import { useEffect, useState } from 'react'
import { accessToken } from './api/client'
import { api, onSignedOut } from './api/engine'
import { Home } from './home/Home'
import { Backdrop } from './home/wallpaper'
import { SignIn } from './SignIn'
import { Toast } from './ui/toast'

export function App() {
  const [signedIn, setSignedIn] = useState(() => Boolean(accessToken()))
  useEffect(() => {
    onSignedOut(() => setSignedIn(false))
    // First-time setup stays in the CasaOS interface until stage 2.
    if (!accessToken()) void api.get('/v1/users/status').then((r) => { if (r?.data?.initialized === false) location.assign('/') }).catch(() => {})
  }, [])
  return <><Backdrop />{signedIn ? <Home /> : <SignIn onDone={() => setSignedIn(true)} />}<Toast /></>
}
