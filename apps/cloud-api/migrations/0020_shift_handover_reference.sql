ALTER TABLE shift_summaries ADD COLUMN reference_shift_id TEXT;
CREATE INDEX idx_shift_handover_reference ON shift_summaries(device_id, reference_shift_id);
