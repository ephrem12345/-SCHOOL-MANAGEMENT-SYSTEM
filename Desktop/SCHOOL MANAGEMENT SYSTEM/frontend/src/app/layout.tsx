import type { Metadata } from 'next';
import './globals.css';
import './ethiopic.css';
import { PortalProvider } from '@/components/PortalContext';

export const metadata: Metadata = {
  title: 'AMHSMS — School Head / Director Executive Portal',
  description:
    'Aykel Mesenado High School Management System — Executive Governance, Academic Oversight, Approvals, and Security Portal',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>
        <PortalProvider>{children}</PortalProvider>
      </body>
    </html>
  );
}
