import type { ReactNode } from 'react';
import './pos.css';
import './posOrderCoffee.css';

export interface POSLayoutProps {
  readonly header: ReactNode;
  readonly sidebar: ReactNode;
  readonly catalog: ReactNode;
  readonly orderPanel: ReactNode;
}

export function POSLayout({ header, sidebar, catalog, orderPanel }: POSLayoutProps) {
  return (
    <div className="pos-shell">
      {header}
      <main className="pos-workspace">
        {sidebar}
        {catalog}
        {orderPanel}
      </main>
    </div>
  );
}
