import type { WriteOffReason } from '../../../../shared/writeOffs'

// Shared by the Write off window and the stock history.
export const WRITE_OFF_REASON_LABELS: Record<WriteOffReason, string> = {
  DAMAGED: 'Damaged',
  EXPIRED: 'Expired',
  OTHER: 'Other'
}
