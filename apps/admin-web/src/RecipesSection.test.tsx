import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { IngredientsPanel } from './IngredientsPanel';

const ADMIN = 'A'.repeat(43);

beforeEach(() => {
  sessionStorage.clear();
  sessionStorage.setItem('brewpos.admin.access', ADMIN);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Công thức tab inside Kho (IngredientsPanel)', () => {
  it('loads Cloud recipes, computes matched cost, creates new ingredient, and saves recipe', async () => {
    let ingredients = [
      {
        ingredient_id: 'ing-cf',
        name: 'Cà phê hạt',
        unit: 'g' as 'g' | 'ml' | 'cai',
        reorder_threshold_milli: 0,
        is_active: true,
        updated_at_epoch: 1797400000,
      },
    ];
    let recipes = [
      {
        product_id: 'prod-cf',
        variant_id: '',
        ingredient_id: 'ing-cf',
        quantity_milli: 20_000,
        updated_at_epoch: 1797400000,
      },
    ];
    let failNextSave = false;

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/inventory/stock')) {
        return new Response(
          JSON.stringify({
            low_stock_threshold_percent: 20,
            items: [
              {
                item_id: 'stk-cf',
                name: 'Cà phê hạt',
                category: 'INGREDIENTS',
                unit: 'kg',
                current_stock: 5,
                max_stock: 20,
                last_unit_cost_vnd: 250_000,
                supplier: 'Xưởng rang',
                updated_at_epoch: 1797400000,
              },
            ],
            movements: [],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/menu/catalog')) {
        return new Response(
          JSON.stringify({
            revision: 1,
            categories: [{ id: 'cat-1', name: 'Đồ uống', is_active: true, sort_order: 1 }],
            products: [
              {
                id: 'prod-cf',
                category_id: 'cat-1',
                name: 'Cà phê đen',
                base_price_vnd: 25_000,
                image_path: '',
                is_active: true,
                is_available: true,
                sort_order: 1,
              },
              {
                id: 'prod-tra',
                category_id: 'cat-1',
                name: 'Trà đào',
                base_price_vnd: 35_000,
                image_path: '',
                is_active: true,
                is_available: true,
                sort_order: 2,
              },
            ],
            variants: [],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/inventory/config')) {
        return new Response(
          JSON.stringify({
            ingredients,
            recipes,
            costing_status: 'NOT_READY',
            stock_status: 'NOT_CONFIGURED',
            message: '',
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/inventory/ingredients') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}')) as { name: string; unit: 'g' | 'ml' | 'cai' };
        const nextIng = {
          ingredient_id: 'ing-tra',
          name: body.name,
          unit: body.unit,
          reorder_threshold_milli: 0,
          is_active: true,
          updated_at_epoch: 1797400100,
        };
        ingredients = [...ingredients, nextIng];
        return new Response(JSON.stringify({ ingredient: nextIng }), { status: 201 });
      }
      if (url.endsWith('/inventory/recipes/prod-tra') && init?.method === 'PUT') {
        if (failNextSave) {
          return new Response(JSON.stringify({ error: 'DB_ERROR' }), { status: 500 });
        }
        const body = JSON.parse(String(init.body ?? '{}')) as {
          variant_id: string;
          lines: { ingredient_id: string; quantity_milli: number }[];
        };
        recipes = [
          ...recipes.filter((r) => r.product_id !== 'prod-tra'),
          ...body.lines.map((line) => ({
            product_id: 'prod-tra',
            variant_id: body.variant_id,
            ingredient_id: line.ingredient_id,
            quantity_milli: line.quantity_milli,
            updated_at_epoch: 1797400200,
          })),
        ];
        return new Response(JSON.stringify({ product_id: 'prod-tra', lines: body.lines }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<IngredientsPanel />);
    await screen.findByText('Cà phê hạt');

    fireEvent.click(screen.getByRole('button', { name: 'Công thức' }));
    expect(await screen.findByRole('heading', { name: /Công thức món/ })).toBeVisible();

    const cfRow = screen.getByRole('button', { name: /Cà phê đen/ });
    expect(cfRow).toHaveTextContent('1 nguyên liệu');
    expect(cfRow).toHaveTextContent('20% vốn');
    expect(cfRow).toHaveTextContent('Vốn ~5.000');
    expect(cfRow).toHaveTextContent('Lãi ~20.000');

    const traRow = screen.getByRole('button', { name: /Trà đào/ });
    expect(traRow).toHaveTextContent('Chưa có');
    fireEvent.click(traRow);

    await screen.findByRole('dialog', { name: 'Trà đào' });
    fireEvent.click(screen.getByRole('button', { name: 'Tạo nguyên liệu' }));
    fireEvent.change(screen.getByLabelText('Tên nguyên liệu mới'), { target: { value: 'Cốt trà' } });
    fireEvent.change(screen.getByLabelText('Đơn vị nguyên liệu mới'), { target: { value: 'ml' } });
    fireEvent.click(screen.getByRole('button', { name: 'Thêm vào danh mục' }));

    const qtyInput = await screen.findByLabelText('Định lượng 1');
    fireEvent.change(qtyInput, { target: { value: '150,5' } });

    // Error on save keeps sheet open honestly
    failNextSave = true;
    fireEvent.click(screen.getByRole('button', { name: 'Lưu công thức' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Không lưu được công thức');
    expect(screen.getByRole('dialog', { name: 'Trà đào' })).toBeVisible();

    // Retry succeeds and updates list
    failNextSave = false;
    fireEvent.click(screen.getByRole('button', { name: 'Lưu công thức' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText(/Đã lưu công thức "Trà đào"/)).toBeVisible();
    expect(screen.getByRole('button', { name: /Trà đào/ })).toHaveTextContent('1 nguyên liệu');
  });

  it('seeds starter recipes via 404 fallback on un-updated Worker and refreshes Kho', async () => {
    const stockItems: {
      item_id: string;
      name: string;
      category: 'INGREDIENTS' | 'SUPPLIES';
      unit: string;
      current_stock: number;
      max_stock: number;
      last_unit_cost_vnd: number;
      supplier: string;
      updated_at_epoch: number;
    }[] = [];
    const ingredients: {
      ingredient_id: string;
      name: string;
      unit: 'g' | 'ml' | 'cai';
      reorder_threshold_milli: number;
      is_active: boolean;
      updated_at_epoch: number;
    }[] = [];
    const recipes: {
      product_id: string;
      variant_id: string;
      ingredient_id: string;
      quantity_milli: number;
      updated_at_epoch: number;
    }[] = [];

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/inventory/stock') && (!init?.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify({ low_stock_threshold_percent: 20, items: stockItems, movements: [] }),
          { status: 200 },
        );
      }
      if (url.endsWith('/inventory/stock') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}')) as {
          name: string;
          category: 'INGREDIENTS' | 'SUPPLIES';
          unit: string;
          current_stock: number;
          max_stock: number;
          last_unit_cost_vnd: number;
        };
        const created = {
          item_id: `stk-${stockItems.length + 1}`,
          name: body.name,
          category: body.category,
          unit: body.unit,
          current_stock: body.current_stock,
          max_stock: body.max_stock,
          last_unit_cost_vnd: body.last_unit_cost_vnd,
          supplier: '',
          updated_at_epoch: 1797500000,
        };
        stockItems.push(created);
        return new Response(JSON.stringify({ item: created }), { status: 201 });
      }
      if (url.endsWith('/menu/catalog')) {
        return new Response(
          JSON.stringify({
            revision: 1,
            categories: [{ id: 'coffee', name: 'Cà phê', is_active: true, sort_order: 1 }],
            products: [
              {
                id: 'coffee_01',
                category_id: 'coffee',
                name: 'Đen đá',
                base_price_vnd: 30_000,
                image_path: '',
                is_active: true,
                is_available: true,
                sort_order: 1,
              },
            ],
            variants: [],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/inventory/config')) {
        return new Response(
          JSON.stringify({
            ingredients,
            recipes,
            costing_status: 'NOT_READY',
            stock_status: 'NOT_CONFIGURED',
            message: '',
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/inventory/seed-recipes')) {
        return new Response(JSON.stringify({ error: { code: 'NOT_FOUND' } }), { status: 404 });
      }
      if (url.endsWith('/inventory/ingredients') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}')) as { name: string; unit: 'g' | 'ml' | 'cai' };
        const created = {
          ingredient_id: `ing-${ingredients.length + 1}`,
          name: body.name,
          unit: body.unit,
          reorder_threshold_milli: 0,
          is_active: true,
          updated_at_epoch: 1797500000,
        };
        ingredients.push(created);
        return new Response(JSON.stringify({ ingredient: created }), { status: 201 });
      }
      if (url.endsWith('/inventory/recipes/coffee_01') && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body ?? '{}')) as {
          variant_id: string;
          lines: { ingredient_id: string; quantity_milli: number }[];
        };
        for (const line of body.lines) {
          recipes.push({
            product_id: 'coffee_01',
            variant_id: body.variant_id,
            ingredient_id: line.ingredient_id,
            quantity_milli: line.quantity_milli,
            updated_at_epoch: 1797500000,
          });
        }
        return new Response(JSON.stringify({ product_id: 'coffee_01', lines: body.lines }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<IngredientsPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Công thức' }));
    const seedButton = await screen.findByRole('button', { name: 'Nạp công thức mẫu' });
    fireEvent.click(seedButton);

    expect(await screen.findByText(/Đã nạp 55 nguyên liệu và 1 công thức mẫu/)).toBeVisible();
    const denDaRow = screen.getByRole('button', { name: /Đen đá/ });
    expect(denDaRow).toHaveTextContent('5 nguyên liệu');
    expect(denDaRow).toHaveTextContent('22% vốn');
    expect(denDaRow).toHaveTextContent('Vốn ~6.725');
  });
});
