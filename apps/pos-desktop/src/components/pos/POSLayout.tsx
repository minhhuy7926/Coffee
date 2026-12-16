import type { ReactNode } from 'react';
import './pos.css';
import './posOrderCoffee.css';

export interface POSLayoutProps {
  readonly header: ReactNode;
  readonly sidebar: ReactNode;
  readonly catalog: ReactNode;
  readonly orderPanel?: ReactNode;
  readonly showOrderRail?: boolean;
}

export function POSLayout({
  header,
  sidebar,
  catalog,
  orderPanel,
  showOrderRail = true,
}: POSLayoutProps) {
  return (
    <div className="pos-shell">
      {header}
      <main className={showOrderRail ? 'pos-workspace' : 'pos-workspace pos-workspace--no-rail'}>
        {sidebar}
        {catalog}
        {showOrderRail ? orderPanel : null}
      </main>
    </div>
  );
}
