import type { Metadata, Viewport } from 'next';
import './globals.css';
import { TrackingProvider } from '@/components/providers/TrackingProvider';
import { AuthProvider } from '@/components/providers/AuthProvider';
import { ToastContainer } from '@/components/ui/ToastContainer';
import { PwaRegistrar } from '@/components/pwa/PwaRegistrar';
import { TopNav } from '@/components/layout/TopNav';
import { AiGuideAssistant } from '@/components/ai/AiGuideAssistant';
import { VoiceCallProvider } from '@/components/call/VoiceCallProvider';

export const metadata: Metadata = {
  title: 'School Bus Tracking — Hệ thống Giám sát Xe Buýt Đưa Đón Học Sinh',
  description:
    'Nền tảng web responsive (PWA) giám sát xe buýt trường học theo thời gian thực dành cho Quản trị viên, Tài xế và Phụ huynh.',
  applicationName: 'School Bus',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'School Bus',
  },
  icons: {
    icon: [
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon.svg', type: 'image/svg+xml' },
    ],
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180' }],
  },
};

export const viewport: Viewport = {
  themeColor: '#0F172A',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="vi">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600;700&display=swap"
        />
      </head>
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">
        <TrackingProvider>
          <AuthProvider>
            <VoiceCallProvider>
              <PwaRegistrar />
              <TopNav />
              <main>{children}</main>
              <AiGuideAssistant />
              <ToastContainer />
            </VoiceCallProvider>
          </AuthProvider>
        </TrackingProvider>
      </body>
    </html>
  );
}
