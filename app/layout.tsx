import { Analytics } from '@vercel/analytics/next'
import { DM_Sans, Fraunces } from 'next/font/google'
import type { Metadata, Viewport } from 'next'
import PWAInstallPrompt from '@/components/pwa-install-prompt'
import { DevelopmentServiceWorkerCleanup } from '@/components/development-service-worker-cleanup'
import './globals.css'

const dmSans = DM_Sans({ subsets: ['latin'], variable: '--font-dm-sans' })
const fraunces = Fraunces({ subsets: ['latin'], variable: '--font-fraunces' })

export const metadata: Metadata = {
  title: 'Booka — Booking pages and appointment management',
  description: 'Create a booking page, share it with clients, and manage appointments, services, and client details from one backoffice.',
  icons: {
    icon: [{ url: '/icon.svg', type: 'image/svg+xml' }],
    apple: [{ url: '/apple-icon.png', sizes: '180x180', type: 'image/png' }],
  },
}

export const viewport: Viewport = {
  colorScheme: 'light',
  themeColor: '#f8f5f0',
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" data-scroll-behavior="smooth">
      <body className={`${dmSans.variable} ${fraunces.variable} antialiased`}>
        {children}
        {process.env.NODE_ENV === 'development' && <DevelopmentServiceWorkerCleanup />}
        {process.env.NODE_ENV === 'production' && (
          <>
            <PWAInstallPrompt />
            <Analytics />
          </>
        )}
      </body>
    </html>
  )
}
