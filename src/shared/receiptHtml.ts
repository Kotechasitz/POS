import { Money } from './money'
import type { PaymentMethod, SaleRecord, SaleStatus } from './sale'
import type { ReceiptSettings } from './receipt'

export interface ReceiptLine {
  name: string
  quantity: number
  unitPriceCents: number
  // Before the line's own discount; discountCents is shown under it.
  lineTotalCents: number
  discountCents: number
}

export interface ReceiptData {
  billNumber: number
  createdAt: string
  lines: ReceiptLine[]
  subtotalCents: number
  discountCents: number
  memberDiscountCents: number
  totalCents: number
  paymentMethod: PaymentMethod
  cashReceivedCents: number | null
  memberName: string | null
  status: SaleStatus
  copy: boolean
}

// The sample bill for the settings preview and the test print: long Thai names, both discounts, cash.
export const SAMPLE_RECEIPT_DATA: ReceiptData = {
  billNumber: 128,
  createdAt: '2026-12-06T07:30:00.000Z',
  lines: [
    {
      name: 'อาหารแมวชนิดเม็ด สูตรแมวโตเต็มวัย รสปลาทูน่าและแซลมอน ขนาด 1.5 กิโลกรัม',
      quantity: 2,
      unitPriceCents: 35000,
      lineTotalCents: 70000,
      discountCents: 0
    },
    {
      name: 'ทรายแมวเต้าหู้ กลิ่นชาเขียว 6 ลิตร',
      quantity: 1,
      unitPriceCents: 18900,
      lineTotalCents: 18900,
      discountCents: 0
    },
    {
      name: 'ขนมแมวเลีย รสไก่ผสมตับ (แพ็ค 4 ซอง)',
      quantity: 3,
      unitPriceCents: 4500,
      lineTotalCents: 13500,
      discountCents: 0
    }
  ],
  subtotalCents: 102400,
  discountCents: 2400,
  memberDiscountCents: 5000,
  totalCents: 95000,
  paymentMethod: 'CASH',
  cashReceivedCents: 100000,
  memberName: 'สมใจ ใจดี',
  status: 'COMPLETED',
  copy: false
}

const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  CASH: 'เงินสด',
  QR: 'QR',
  CARD: 'บัตร'
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => HTML_ESCAPES[character])
}

function escapeMultiline(text: string): string {
  return escapeHtml(text).replace(/\r?\n/g, '<br>')
}

function formatMoney(cents: number): string {
  return Money.fromCents(cents).format()
}

function formatBuddhistDate(iso: string): string {
  const date = new Date(iso)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear() + 543} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function row(label: string, value: string): string {
  return `<div class="row"><span>${label}</span><span>${value}</span></div>`
}

export function toReceiptData(sale: SaleRecord, copy: boolean): ReceiptData {
  return {
    billNumber: sale.billNumber,
    createdAt: sale.createdAt,
    lines: sale.items.map((item) => ({
      name: item.productName,
      quantity: item.quantity,
      unitPriceCents: item.priceCents,
      lineTotalCents: Money.fromCents(item.priceCents).multiply(item.quantity).cents,
      discountCents: item.discountCents
    })),
    subtotalCents: Money.fromCents(sale.totalCents)
      .add(Money.fromCents(sale.discountCents))
      .add(Money.fromCents(sale.memberDiscountCents)).cents,
    discountCents: sale.discountCents,
    memberDiscountCents: sale.memberDiscountCents,
    totalCents: sale.totalCents,
    paymentMethod: sale.paymentMethod,
    cashReceivedCents: sale.cashReceivedCents,
    memberName: sale.memberName ?? null,
    status: sale.status,
    copy
  }
}

export function buildReceiptHtml(
  settings: ReceiptSettings,
  data: ReceiptData,
  logoDataUri: string | null
): string {
  const voidBanner = data.status === 'VOID' ? '<div class="void">ยกเลิก</div>' : ''
  const header = [
    data.copy ? '<div class="copy">สำเนา</div>' : '',
    voidBanner,
    logoDataUri ? `<img class="logo" src="${escapeHtml(logoDataUri)}" alt="">` : '',
    `<div class="shop">${escapeHtml(settings.shopName)}</div>`,
    `<div class="center">${escapeMultiline(settings.address)}</div>`,
    settings.phone ? `<div class="center">โทร ${escapeHtml(settings.phone)}</div>` : '',
    settings.taxId
      ? `<div class="center">เลขประจำตัวผู้เสียภาษี ${escapeHtml(settings.taxId)}</div>`
      : '',
    '<div class="title">ใบเสร็จรับเงิน</div>',
    `<div>เลขที่ #${data.billNumber}</div>`,
    `<div>วันที่ ${formatBuddhistDate(data.createdAt)}</div>`,
    data.memberName ? `<div>สมาชิก ${escapeHtml(data.memberName)}</div>` : ''
  ]
  const lines = data.lines.map(
    (line) =>
      `<div class="line"><div class="name">${escapeHtml(line.name)}</div>${row(
        `${line.quantity} x ${formatMoney(line.unitPriceCents)}`,
        formatMoney(line.lineTotalCents)
      )}${line.discountCents > 0 ? row('ส่วนลด', `-${formatMoney(line.discountCents)}`) : ''}</div>`
  )
  const cashReceivedCents = data.paymentMethod === 'CASH' ? data.cashReceivedCents : null
  const totals = [
    row('รวม', formatMoney(data.subtotalCents)),
    data.discountCents > 0 ? row('ส่วนลดท้ายบิล', `-${formatMoney(data.discountCents)}`) : '',
    data.memberDiscountCents > 0
      ? row('ส่วนลดสมาชิก', `-${formatMoney(data.memberDiscountCents)}`)
      : '',
    `<div class="total">${row('ยอดสุทธิ', formatMoney(data.totalCents))}</div>`,
    row('ชำระโดย', PAYMENT_LABELS[data.paymentMethod]),
    cashReceivedCents !== null
      ? row('รับเงิน', formatMoney(cashReceivedCents)) +
        row(
          'เงินทอน',
          Money.fromCents(cashReceivedCents).subtract(Money.fromCents(data.totalCents)).format()
        )
      : ''
  ]
  const footer = settings.footer
    ? `<div class="center footer">${escapeMultiline(settings.footer)}</div>`
    : ''

  return `<!DOCTYPE html>
<html lang="th">
<head>
<meta charset="utf-8">
<style>
@page { margin: 0; }
html, body { margin: 0; padding: 0; }
body {
  width: ${settings.paperWidthMm}mm;
  box-sizing: border-box;
  padding: 2mm;
  font-family: 'Leelawadee UI', Tahoma, sans-serif;
  font-size: 12px;
  font-weight: normal;
  line-height: 1.4;
  color: #000;
  overflow-wrap: anywhere;
}
.center, .shop, .title, .copy { text-align: center; }
.shop { font-size: 15px; }
.title { margin-top: 2mm; font-size: 14px; }
.copy { font-size: 14px; }
.void { margin: 1mm 0; border: 2px solid #000; text-align: center; font-size: 20px; font-weight: bold; }
.logo { display: block; margin: 0 auto 1mm; max-width: 100%; max-height: 25mm; }
.items, .totals { margin-top: 2mm; padding-top: 1mm; border-top: 1px dashed #000; }
.row { display: flex; justify-content: space-between; gap: 2mm; }
.total { font-size: 14px; }
.footer { margin-top: 2mm; }
</style>
</head>
<body>
${header.join('\n')}
<div class="items">
${lines.join('\n')}
</div>
<div class="totals">
${totals.join('\n')}
</div>
${footer}
${voidBanner}
</body>
</html>
`
}
