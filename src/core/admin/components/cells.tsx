import { formatBoolean, formatDay, formatDecimal, formatEuros } from '@/core/admin/format'

/** List cells in French formats; set as `admin.components.Cell` on a field. */
interface CellProps {
  cellData?: unknown
}

/** A date field holding a calendar day (`admin.date.pickerAppearance: 'dayOnly'`). */
export function DayCell({ cellData }: CellProps) {
  return <span>{formatDay(cellData)}</span>
}

/** A checkbox field: Oui / Non. */
export function BooleanCell({ cellData }: CellProps) {
  return <span>{formatBoolean(cellData)}</span>
}

/** A number field with a decimal comma. */
export function DecimalCell({ cellData }: CellProps) {
  return <span>{formatDecimal(cellData)}</span>
}

/** A number field holding cents: « 1 250,00 € ». */
export function EurosCell({ cellData }: CellProps) {
  return <span>{formatEuros(cellData)}</span>
}
