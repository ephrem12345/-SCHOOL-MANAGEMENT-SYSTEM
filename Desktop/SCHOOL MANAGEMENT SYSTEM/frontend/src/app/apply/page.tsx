'use client';

import React from 'react';
import { PublicLayout } from '@/components/PublicLayout';
import { PublicAdmissionsPortal } from '@/components/PublicAdmissionsPortal';

export default function PublicAdmissionsPage() {
  return (
    <PublicLayout>
      <PublicAdmissionsPortal mode="apply" />
    </PublicLayout>
  );
}
