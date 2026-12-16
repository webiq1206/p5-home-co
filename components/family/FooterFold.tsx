'use client';

// Keep the toggle keyboard-accessible at every width and reset on page navigation.
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

export interface FooterFoldProps {
  label: string;
  className?: string;
  /** Marks the family row for the chrome checks. */
  familyRow?: boolean;
  children: ReactNode;
}

export function FooterFold({ label, className, familyRow = false, children }: FooterFoldProps) {
  const pathname = usePathname();
  return (
    <details
      key={pathname}
      className={['fam-footer-fold', className].filter(Boolean).join(' ')}
      {...(familyRow ? { 'data-family-row': '' } : {})}
    >
      <summary className="fam-footer-label">
        {label}
      </summary>
      {children}
    </details>
  );
}
