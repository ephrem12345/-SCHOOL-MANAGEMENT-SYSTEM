'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { usePortal } from '@/components/PortalContext';
import { getPortalHomePath } from '@/lib/navigation';

export default function RootPage() {
  const router = useRouter();
  const { user, permissions, loading } = usePortal();

  useEffect(() => {
    if (!loading) {
      if (!user) {
        router.replace('/login');
      } else {
        router.replace(getPortalHomePath(permissions, user.roleCode));
      }
    }
  }, [loading, user, permissions, router]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#f4f6fc]">
      <div className="h-9 w-9 rounded-xl bg-indigo-600 animate-pulse" />
    </div>
  );
}
