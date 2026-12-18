import type { Metadata } from 'next';
import { DM_Sans, JetBrains_Mono, Plus_Jakarta_Sans } from 'next/font/google';
import './globals.css';

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-plus-jakarta',
});

const dmSans = DM_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-dm-sans',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-jetbrains-mono',
});

export const metadata: Metadata = {
  title: 'WJF-lite — Rust + Vanilla JS Backend & MCP Control Plane',
  description:
    'One-line cPanel installer, ownership claim, scoped API keys, TOTP security, and MCP control plane built on Rust and Vanilla JS/HTML/CSS.',
  openGraph: {
    title: 'WJF-lite — Rust + Vanilla JS Backend & MCP Control Plane',
    description:
      'One-line cPanel installer, ownership claim, scoped API keys, TOTP security, and MCP control plane built on Rust and Vanilla JS/HTML/CSS.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'WJF-lite — Rust + Vanilla JS Backend & MCP Control Plane',
    description:
      'One-line cPanel installer, ownership claim, scoped API keys, TOTP security, and MCP control plane built on Rust and Vanilla JS/HTML/CSS.',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${plusJakarta.variable} ${dmSans.variable} ${jetbrainsMono.variable}`}
    >
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased" suppressHydrationWarning>
        {children}
      </body>
    </html>
  );
}
