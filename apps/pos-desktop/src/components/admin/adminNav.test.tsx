// Guards the owner-facing admin menu (Claude, 16/12/2026). "Quản lý bàn" was removed on purpose by the owner.
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DesktopAdminShell } from './DesktopAdminShell';

describe('Desktop admin menu', () => {
  it('lists both loyalty screens', () => {
    render(
      <DesktopAdminShell
        session={{ session_token: 'demo-token', staff_id: 'admin123', display_name: 'Quản trị viên', role: 'ADMIN' }}
        demoSection="dashboard"
        onSwitchToPos={() => {}}
        onManageStaff={() => {}}
        onOpenBackup={() => {}}
        onLogout={() => {}}
      />,
    );
    for (const label of ['Tích điểm', 'Khách tích điểm']) {
      expect(screen.getAllByRole('button', { name: new RegExp(`^${label}$`) }).length).toBeGreaterThan(0);
    }
  });
});
