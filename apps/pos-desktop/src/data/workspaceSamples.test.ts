import { afterEach, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { loadDemoExpenses, loadDemoInventory, loadDemoStockMovements, planSampleCleanup, removeReviewedSamples, type DemoExpenseRecord } from './demoWorkspaceStore';
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const sample: DemoExpenseRecord = {
  id: 'exp-2', date: '2026-12-01', category: 'CONSUMABLE', amountVnd: 620000,
  title: 'Ly nhựa 500ml, nắp cầu, ống hút giấy (mẫu)',
  note: 'Đồ tiêu hao trong kỳ — tính vào chi phí kỳ',
};
afterEach(() => { localStorage.clear(); vi.clearAllMocks(); });

it('starts empty and preserves existing rows including edited or similarly named samples', () => {
  expect([loadDemoInventory(), loadDemoStockMovements(), loadDemoExpenses()]).toEqual([[], [], []]);
  const edited = { ...sample, note: 'Đã kiểm chứng tại quầy' };
  const own = { ...sample, id: 'exp-user' };
  const rows = { inventory: [], movements: [], expenses: [sample, edited, own] };
  const plan = planSampleCleanup(rows);
  expect(plan.labels).toEqual(['Chi phí · ' + sample.title]);
  expect(plan.remaining.expenses).toEqual([edited, own]);
  expect(rows.expenses).toHaveLength(3);
});

it('keeps the local mirror intact when the database rejects a stale preview', async () => {
  const rows = { inventory: [], movements: [], expenses: [sample] };
  localStorage.setItem('brewpos.demo.expenses.v1', JSON.stringify(rows.expenses));
  vi.mocked(invoke).mockResolvedValue({ available: false, error: { detail: 'Hãy tải lại.' } });
  await expect(removeReviewedSamples(rows)).rejects.toThrow('Hãy tải lại.');
  expect(loadDemoExpenses()).toEqual([sample]);
  expect(invoke).toHaveBeenCalledWith('save_workspace_ops_data', expect.objectContaining({
    input: { inventory: [], movements: [], expenses: [], expected: rows },
  }));
});
