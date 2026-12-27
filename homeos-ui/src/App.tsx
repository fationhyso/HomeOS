import { useEffect, useState } from 'react'
import { accessToken } from './api/client'
import { api, keepTrying, onSignedOut } from './api/engine'
import { showDevice, useShownDevice } from './api/device'
import { Home } from './home/Home'
import { Launch, launching } from './home/Launch'
import { Backdrop } from './home/wallpaper'
import { SetUp, SignIn } from './SignIn'
import { Toast } from './ui/toast'

export function App() {
  const [signedIn, setSignedIn] = useState(() => Boolean(accessToken())), [fresh, setFresh] = useState(false), [target] = useState(launching), device = useShownDevice()
  useEffect(() => {
    onSignedOut(() => { showDevice(); setSignedIn(false) })
    if (!accessToken()) return keepTrying(async () => { setFresh((await api.get('/v1/users/status'))?.data?.initialized === false) })
  }, [])
  const enter = () => { setFresh(false); setSignedIn(true) }
  if (target) return <><Backdrop /><Launch {...target} /></>
  return <><Backdrop />{signedIn ? <Home key={device.id} /> : fresh ? <SetUp onDone={enter} /> : <SignIn onDone={enter} />}<Toast /></>
}
