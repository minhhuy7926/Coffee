import { useState } from 'react';
import { planSampleCleanup, removeReviewedSamples, type WorkspaceRows } from '../../data/demoWorkspaceStore';
import { Button } from '../ui';

export function WorkspaceSamplesPanel({ rows, onRefresh }: { rows: WorkspaceRows; onRefresh: () => Promise<void> }) {
  const [review, setReview] = useState<WorkspaceRows | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const plan = planSampleCleanup(review ?? rows);
  if (!plan.labels.length && !message) return null;

  async function confirm() {
    if (!review || busy) return;
    setBusy(true);
    try {
      await removeReviewedSamples(review);
      setMessage('Đã dọn dữ liệu mẫu.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Chưa dọn được dữ liệu.');
    } finally {
      setReview(null);
      await onRefresh();
      setBusy(false);
    }
  }

  return <section className="dadmin-card">
    <h2>Dữ liệu mẫu</h2>
    {message && <p role="status">{message}</p>}
    {review ? <>
      <p>Những dòng sẽ xóa ({plan.labels.length})</p>
      <ul>{plan.labels.map((label) => <li key={label}>{label}</li>)}</ul>
      <div className="dadmin-inline-actions">
        <Button disabled={busy} onClick={() => setReview(null)}>Hủy</Button>
        <Button variant="destructive" disabled={busy} onClick={() => void confirm()}>Xóa các dòng trên</Button>
      </div>
    </> : plan.labels.length > 0 &&
      <Button onClick={() => { setReview(rows); setMessage(''); }}>Xem trước khi dọn</Button>}
  </section>;
}
