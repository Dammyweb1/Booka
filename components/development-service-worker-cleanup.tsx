'use client'

import { useEffect } from 'react'

const CLEANUP_RELOAD_KEY = 'booka:development-service-worker-cleaned'

export function DevelopmentServiceWorkerCleanup() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return

    void navigator.serviceWorker.getRegistrations().then(async (registrations) => {
      await Promise.all(registrations.map((registration) => registration.unregister()))

      if (!sessionStorage.getItem(CLEANUP_RELOAD_KEY)) {
        sessionStorage.setItem(CLEANUP_RELOAD_KEY, '1')
        window.location.reload()
      }
    })
  }, [])

  return null
}
