// Topping portions ×1..×5 in "Tùy chỉnh món" (Claude, 16/12/2026).
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { ProductCustomizeDialog } from './ProductCustomizeDialog';
import type { MenuItem } from '../../data/menu/types';

function menuItem(id: string, name: string, categoryId: string, priceVnd: number): MenuItem {
  return {
    id, name, categoryId, categoryName: categoryId, priceVnd, currency: 'VND', rawImagePath: '', imageSrc: '',
    imageWidth: 1, imageHeight: 1, imageSource: 'test', aiGenerated: false,
  } as MenuItem;
}

describe('ProductCustomizeDialog topping portions', () => {
  it('adds a topping ×2 and charges price × 2', () => {
    const onConfirm = vi.fn();
    render(
      <ProductCustomizeDialog
        open
        item={menuItem('milk_tea_01', 'Trà sữa', 'milk_tea', 30000)}
        availableToppings={[menuItem('tp_01', 'Trân châu', 'topping', 7000)]}
        onClose={vi.fn()}
        onConfirm={onConfirm}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Trân châu/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Thêm 1 phần Trân châu' }));
    const group = screen.getByRole('group', { name: 'Số phần Trân châu' });
    expect(within(group).getByText('×2')).toBeInTheDocument();
    const add = screen.getByRole('button', { name: /Thêm vào đơn/ });
    expect(add).toHaveTextContent(/44\.000/);
    fireEvent.click(add);
    const result = onConfirm.mock.calls[0][0];
    const topping = result.modifiers.find((m: { name: string }) => m.name === 'Trân châu');
    expect(topping.quantity).toBe(2);
    expect(topping.priceVnd).toBe(7000);
  });

  it('removes the topping when going below ×1 and allows more than ×5 portions', () => {
    render(
      <ProductCustomizeDialog
        open
        item={menuItem('milk_tea_01', 'Trà sữa', 'milk_tea', 30000)}
        availableToppings={[menuItem('tp_01', 'Trân châu', 'topping', 7000)]}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Trân châu/ }));
    const plus = screen.getByRole('button', { name: 'Thêm 1 phần Trân châu' });
    for (let i = 0; i < 6; i += 1) fireEvent.click(plus);
    expect(screen.getByText('×7')).toBeInTheDocument();
    expect(plus).not.toBeDisabled();
    const minus = screen.getByRole('button', { name: 'Bớt 1 phần Trân châu' });
    for (let i = 0; i < 7; i += 1) fireEvent.click(minus);
    expect(screen.queryByRole('group', { name: 'Số phần Trân châu' })).not.toBeInTheDocument();
  });
});
