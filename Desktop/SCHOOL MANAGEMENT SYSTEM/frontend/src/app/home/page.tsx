'use client';

import React from 'react';
import { PublicLayout } from '@/components/PublicLayout';
import { PublicAdmissionsPortal } from '@/components/PublicAdmissionsPortal';

export default function PublicHomePage() {
  return (
    <PublicLayout>
      <PublicAdmissionsPortal mode="home" showGradesOverview />
    </PublicLayout>
  );
}
