import type { Metadata, Viewport } from 'next';
import { Be_Vietnam_Pro, JetBrains_Mono } from 'next/font/google';
import './globals.css';
import { TrackingProvider } from '@/components/providers/TrackingProvider';
import { ToastContainer } from '@/components/ui/ToastContainer';
import { PwaRegistrar } from '@/components/pwa/PwaRegistrar';
import { TopNav } from '@/components/layout/TopNav';

const beVietnamPro = Be_Vietnam_Pro({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-be-vietnam-pro',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Sao Mai Bus — Hệ thống Giám sát Xe Buýt Đưa Đón Học Sinh',
  description:
    'Nền tảng web responsive (PWA) giám sát xe buýt trường học theo thời gian thực dành cho Quản trị viên, Tài xế và Phụ huynh.',
  applicationName: 'Sao Mai Bus',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'Sao Mai Bus',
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
    <html
      lang="vi"
      className={`${beVietnamPro.variable} ${jetbrainsMono.variable}`}
    >
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">
        <TrackingProvider>
          <PwaRegistrar />
          <TopNav />
          <main>{children}</main>
          <ToastContainer />
        </TrackingProvider>
      </body>
    </html>
  );
}
