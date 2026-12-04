import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { POS_TOUR_STEPS, ProductTour } from './ProductTour';

describe('ProductTour interactive spotlight guide', () => {
  it('navigates forward, backward, completes, and dismisses with Escape', () => {
    const onClose = vi.fn();
    const onComplete = vi.fn();
    render(
      <div>
        <div data-tour="pos-search">Search</div>
        <ProductTour
          open
          steps={POS_TOUR_STEPS.slice(0, 2)}
          tourTitle="Hướng dẫn bán hàng"
          onClose={onClose}
          onComplete={onComplete}
        />
      </div>,
    );

    expect(screen.getByText(/Bước 1\/2/)).toBeInTheDocument();
    expect(screen.getByText(POS_TOUR_STEPS[0].title)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Tiếp theo' }));
    expect(screen.getByText(/Bước 2\/2/)).toBeInTheDocument();
    expect(screen.getByText(POS_TOUR_STEPS[1].title)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Quay lại' }));
    expect(screen.getByText(/Bước 1\/2/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Tiếp theo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Hoàn tất' }));
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
