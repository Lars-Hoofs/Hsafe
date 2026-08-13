import { useEffect, useState } from 'react'
import { api, ApiError, type User } from './api.js'
import { Browser } from './pages/Browser.js'
import { Login } from './pages/Login.js'
import { Setup } from './pages/Setup.js'

type Stand =
  { fase: 'laden' } | { fase: 'setup' } | { fase: 'login' } | { fase: 'binnen'; user: User }

export function App() {
  const [stand, setStand] = useState<Stand>({ fase: 'laden' })

  useEffect(() => {
    void (async () => {
      try {
        const { user } = await api.get<{ user: User }>('/api/auth/me')
        setStand({ fase: 'binnen', user })
      } catch (probleem) {
        if (!(probleem instanceof ApiError) || probleem.status !== 401) return
        const { needed } = await api.get<{ needed: boolean }>('/api/setup/status')
        setStand({ fase: needed ? 'setup' : 'login' })
      }
    })()
  }, [])

  switch (stand.fase) {
    case 'laden':
      return null
    case 'setup':
      return <Setup onDone={() => setStand({ fase: 'login' })} />
    case 'login':
      return <Login onLoggedIn={(user) => setStand({ fase: 'binnen', user })} />
    case 'binnen':
      return <Browser user={stand.user} onLoggedOut={() => setStand({ fase: 'login' })} />
  }
}
