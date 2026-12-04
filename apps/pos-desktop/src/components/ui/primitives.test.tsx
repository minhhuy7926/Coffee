import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Alert, Badge, Button, Dialog, Input } from './index';

describe('BrewPOS UI Primitives', () => {
  it('Button prevents clicks when disabled or loading and exposes aria-busy', () => {
    const onClick = vi.fn();
    render(
      <div>
        <Button variant="primary" disabled onClick={onClick}>
          Disabled
        </Button>
        <Button variant="primary" loading loadingText="Đang lưu…" onClick={onClick}>
          Lưu
        </Button>
      </div>,
    );

    const disabledBtn = screen.getByRole('button', { name: 'Disabled' });
    const loadingBtn = screen.getByRole('button', { name: 'Đang lưu…' });

    expect(disabledBtn).toBeDisabled();
    expect(loadingBtn).toBeDisabled();
    expect(loadingBtn).toHaveAttribute('aria-busy', 'true');

    fireEvent.click(disabledBtn);
    fireEvent.click(loadingBtn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('Input links label/error via ARIA and guards Vietnamese IME composition Enter', () => {
    const onEnterSafe = vi.fn();
    render(
      <Input
        label="Tìm kiếm món"
        placeholder="Nhập tên món…"
        error="Từ khóa không hợp lệ"
        onEnterSafe={onEnterSafe}
      />,
    );

    const input = screen.getByLabelText('Tìm kiếm món');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('Từ khóa không hợp lệ');

    // During IME composition, Enter must NOT fire onEnterSafe
    fireEvent.compositionStart(input);
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    expect(onEnterSafe).not.toHaveBeenCalled();

    // After composition ends, Enter fires onEnterSafe
    fireEvent.compositionEnd(input);
    fireEvent.change(input, { target: { value: 'Cà phê sữa' } });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 });
    expect(onEnterSafe).toHaveBeenCalledWith('Cà phê sữa');
  });

  it('Dialog traps/moves focus, closes on Escape when dismissible, and restores focus', () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <Button onClick={() => setOpen(true)}>Mở hộp thoại</Button>
          <Dialog
            open={open}
            onClose={() => setOpen(false)}
            title="Hộp thoại thử nghiệm"
            description="Mô tả hộp thoại"
            primaryAction={{ label: 'Xác nhận', onClick: () => setOpen(false) }}
          >
            <p>Nội dung mẫu</p>
          </Dialog>
        </div>
      );
    }

    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Mở hộp thoại' });
    trigger.focus();
    fireEvent.click(trigger);

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Đóng hộp thoại' })).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('Dialog blocks Escape and close button when busy=true', () => {
    const onClose = vi.fn();
    render(
      <Dialog
        open
        busy
        onClose={onClose}
        title="Đang xử lý"
        primaryAction={{ label: 'Đang lưu…', loading: true, onClick: vi.fn() }}
      >
        <p>Đang lưu dữ liệu</p>
      </Dialog>,
    );

    const closeBtn = screen.getByRole('button', { name: 'Đóng hộp thoại' });
    expect(closeBtn).toBeDisabled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('Badge and Alert always render visible text alongside non-color cues', () => {
    render(
      <div>
        <Badge variant="success">Đã xác nhận</Badge>
        <Alert variant="error" title="Lỗi kết nối" message="Vui lòng thử lại." />
      </div>,
    );

    expect(screen.getByText('Đã xác nhận')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Lỗi kết nối');
    expect(screen.getByRole('alert')).toHaveTextContent('Vui lòng thử lại.');
  });
});
