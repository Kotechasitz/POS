import { describe, it, expect } from 'vitest'
import {
  buildReceiptHtml,
  toReceiptData,
  SAMPLE_RECEIPT_DATA,
  type ReceiptData
} from './receiptHtml'
import type { ReceiptSettings } from './receipt'
import type { SaleRecord } from './sale'

const SETTINGS: ReceiptSettings = {
  shopName: 'Happy Paws',
  address: '1 Main Road\nBangkok 10110',
  phone: '021234567',
  taxId: '0105555555555',
  footer: 'ขอบคุณที่อุดหนุน',
  paperWidthMm: 80,
  printerName: null,
  logoFilename: null
}

const DATA: ReceiptData = {
  billNumber: 12,
  createdAt: new Date(2026, 11, 6, 14, 5).toISOString(),
  lines: [
    { name: 'อาหารแมว', quantity: 2, unitPriceCents: 2000, lineTotalCents: 4000, discountCents: 0 },
    { name: 'ทรายแมว', quantity: 1, unitPriceCents: 3000, lineTotalCents: 3000, discountCents: 0 }
  ],
  subtotalCents: 7000,
  discountCents: 600,
  memberDiscountCents: 400,
  totalCents: 6000,
  paymentMethod: 'CASH',
  cashReceivedCents: 10000,
  memberName: 'สมใจ',
  status: 'COMPLETED',
  copy: false
}

function textOf(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
}

function receiptText(
  settings: Partial<ReceiptSettings> = {},
  data: Partial<ReceiptData> = {},
  logo: string | null = null
): string {
  return textOf(buildReceiptHtml({ ...SETTINGS, ...settings }, { ...DATA, ...data }, logo))
}

describe('buildReceiptHtml', () => {
  it('shows the shop details that were filled in, with the address line breaks kept', () => {
    const html = buildReceiptHtml(SETTINGS, DATA, null)
    const text = textOf(html)

    expect(text).toContain('Happy Paws')
    expect(html).toContain('1 Main Road<br>Bangkok 10110')
    expect(text).toContain('โทร 021234567')
    expect(text).toContain('เลขประจำตัวผู้เสียภาษี 0105555555555')
    expect(text).toContain('ใบเสร็จรับเงิน')
    expect(text).toContain('ขอบคุณที่อุดหนุน')
    expect(html).not.toContain('<img')
  })

  it('leaves out the labels of empty optional fields', () => {
    const text = receiptText({ phone: '', taxId: '', footer: '' })

    expect(text).not.toContain('โทร')
    expect(text).not.toContain('เลขประจำตัวผู้เสียภาษี')
  })

  it('shows the logo when a data URI is given', () => {
    const logo = 'data:image/png;base64,AAAA'

    expect(buildReceiptHtml(SETTINGS, DATA, logo)).toMatch(
      /<img [^>]*src="data:image\/png;base64,AAAA"/
    )
  })

  it('shows the bill number and the local date in the Buddhist era', () => {
    const text = receiptText()

    expect(text).toContain('เลขที่ #12')
    expect(text).toContain('วันที่ 06/12/2569 14:05')
  })

  it('shows each line and the totals of the bill', () => {
    const text = receiptText()

    expect(text).toContain('อาหารแมว 2 x ฿20.00 ฿40.00')
    expect(text).toContain('ทรายแมว 1 x ฿30.00 ฿30.00')
    expect(text).toContain('รวม ฿70.00')
    expect(text).toContain('ส่วนลดท้ายบิล -฿6.00')
    expect(text).toContain('ส่วนลดสมาชิก -฿4.00')
    expect(text).toContain('ยอดสุทธิ ฿60.00')
    expect(text).toContain('ชำระโดย เงินสด')
  })

  it('shows a discounted line at its full price with a discount row under it, and none under other lines', () => {
    const html = buildReceiptHtml(
      SETTINGS,
      {
        ...DATA,
        lines: [
          {
            name: 'ของเล่นแมว',
            quantity: 1,
            unitPriceCents: 10000,
            lineTotalCents: 10000,
            discountCents: 5000
          },
          ...DATA.lines
        ]
      },
      null
    )
    const items = textOf(
      html.slice(html.indexOf('<div class="items">'), html.indexOf('<div class="totals">'))
    )
    const totals = textOf(html.slice(html.indexOf('<div class="totals">')))

    expect(items).toContain(
      'ของเล่นแมว 1 x ฿100.00 ฿100.00 ส่วนลด -฿50.00 อาหารแมว 2 x ฿20.00 ฿40.00 ทรายแมว'
    )
    expect(items.match(/ส่วนลด/g)).toHaveLength(1)
    // The same bill also has a bill discount; it is told apart from the line's row in the totals.
    expect(totals).toContain('ส่วนลดท้ายบิล -฿6.00')
    expect(totals).not.toContain('ส่วนลด -฿50.00')
  })

  it('leaves out discount rows when there is no discount', () => {
    const text = receiptText({}, { discountCents: 0, memberDiscountCents: 0, totalCents: 7000 })

    expect(text).not.toContain('ส่วนลด')
  })

  it('shows cash received and change only for a cash sale that recorded the cash', () => {
    const cash = receiptText()
    expect(cash).toContain('รับเงิน ฿100.00')
    expect(cash).toContain('เงินทอน ฿40.00')

    const qr = receiptText({}, { paymentMethod: 'QR', cashReceivedCents: null })
    const cashWithoutAmount = receiptText({}, { cashReceivedCents: null })
    const card = receiptText({}, { paymentMethod: 'CARD', cashReceivedCents: null })
    // "รับเงิน ฿" because the title ใบเสร็จรับเงิน also contains รับเงิน.
    for (const text of [qr, cashWithoutAmount, card]) {
      expect(text).not.toContain('รับเงิน ฿')
      expect(text).not.toContain('เงินทอน')
    }
    expect(qr).toContain('ชำระโดย QR')
    expect(card).toContain('ชำระโดย บัตร')
  })

  it("shows the member's name, and nothing about members on a non-member bill", () => {
    expect(receiptText()).toContain('สมาชิก สมใจ')
    expect(
      receiptText({}, { memberName: null, memberDiscountCents: 0, totalCents: 6400 })
    ).not.toContain('สมาชิก')
  })

  it('marks a copy and a voided bill, and a normal bill with neither', () => {
    const normal = receiptText()
    expect(normal).not.toContain('สำเนา')
    expect(normal).not.toContain('ยกเลิก')

    expect(receiptText({}, { copy: true })).toContain('สำเนา')
    expect(receiptText({}, { status: 'VOID' }).match(/ยกเลิก/g)).toHaveLength(2)
  })

  it('is not a tax invoice', () => {
    const html = buildReceiptHtml(SETTINGS, DATA, null)

    expect(html).not.toContain('ใบกำกับภาษี')
    expect(html).not.toContain('VAT')
  })

  it('escapes every user-supplied text', () => {
    const html = buildReceiptHtml(
      {
        ...SETTINGS,
        shopName: `<b>&"'`,
        address: '<i>Road</i>',
        phone: '"><img src=x>',
        taxId: '<s>',
        footer: '<script>alert(1)</script>'
      },
      {
        ...DATA,
        memberName: '<u>Somchai</u>',
        lines: [
          {
            name: '<script>alert(2)</script>',
            quantity: 1,
            unitPriceCents: 100,
            lineTotalCents: 100,
            discountCents: 0
          }
        ]
      },
      null
    )

    expect(html).toContain('&lt;b&gt;&amp;&quot;&#39;')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).toContain('&lt;script&gt;alert(2)&lt;/script&gt;')
    for (const raw of ['<b>', '<i>', '<u>', '<s>', '<script', '<img src=x']) {
      expect(html).not.toContain(raw)
    }
  })

  it('sizes the page to the paper width with no page margin, in a Thai system font', () => {
    const narrow = buildReceiptHtml({ ...SETTINGS, paperWidthMm: 58 }, DATA, null)
    const wide = buildReceiptHtml(SETTINGS, DATA, null)

    expect(narrow).toContain('width: 58mm')
    expect(wide).toContain('width: 80mm')
    expect(wide).toMatch(/@page\s*\{\s*margin: 0/)
    expect(wide).toContain("font-family: 'Leelawadee UI', Tahoma, sans-serif")
    expect(wide.startsWith('<!DOCTYPE html>')).toBe(true)
  })
})

describe('toReceiptData', () => {
  const sale: SaleRecord = {
    id: 'sale-1',
    billNumber: 7,
    totalCents: 1662,
    status: 'VOID',
    paymentMethod: 'CASH',
    discountCents: 250,
    memberId: 'member-1',
    memberDiscountCents: 88,
    cashReceivedCents: 2000,
    createdAt: '2026-12-06T07:00:00.000Z',
    items: [
      {
        id: 'item-1',
        saleId: 'sale-1',
        productId: 'p1',
        productName: 'Water',
        priceCents: 1000,
        quantity: 2,
        discountCents: 0,
        totalCents: 2000
      }
    ],
    memberName: 'Somchai',
    memberPhone: '0812345678'
  }

  it("takes every figure from the sale and keeps the member's phone off the receipt", () => {
    expect(toReceiptData(sale, true)).toEqual({
      billNumber: 7,
      createdAt: '2026-12-06T07:00:00.000Z',
      lines: [
        { name: 'Water', quantity: 2, unitPriceCents: 1000, lineTotalCents: 2000, discountCents: 0 }
      ],
      subtotalCents: 2000,
      discountCents: 250,
      memberDiscountCents: 88,
      totalCents: 1662,
      paymentMethod: 'CASH',
      cashReceivedCents: 2000,
      memberName: 'Somchai',
      status: 'VOID',
      copy: true
    })
    expect(buildReceiptHtml(SETTINGS, toReceiptData(sale, false), null)).not.toContain('0812345678')
  })

  it('shows a discounted line before its discount, keeping the subtotal after line discounts', () => {
    const discounted: SaleRecord = {
      ...sale,
      totalCents: 5000,
      discountCents: 0,
      memberId: null,
      memberDiscountCents: 0,
      items: [
        {
          ...sale.items[0],
          productName: 'Toy',
          priceCents: 10000,
          quantity: 1,
          discountCents: 5000,
          totalCents: 5000
        }
      ]
    }

    const data = toReceiptData(discounted, false)

    expect(data.lines).toEqual([
      {
        name: 'Toy',
        quantity: 1,
        unitPriceCents: 10000,
        lineTotalCents: 10000,
        discountCents: 5000
      }
    ])
    expect(data.subtotalCents).toBe(5000)
  })

  it('has no member name for a sale without a member', () => {
    const withoutMember = { ...sale, memberId: null, memberName: undefined, memberPhone: undefined }

    expect(toReceiptData(withoutMember, false).memberName).toBeNull()
  })
})

describe('SAMPLE_RECEIPT_DATA', () => {
  it('is a consistent cash bill with long Thai names, a discount and a member discount', () => {
    const sample = SAMPLE_RECEIPT_DATA
    const lineSum = sample.lines.reduce((sum, line) => sum + line.lineTotalCents, 0)

    expect(sample.lines.length).toBeGreaterThan(1)
    sample.lines.forEach((line) =>
      expect(line.lineTotalCents).toBe(line.unitPriceCents * line.quantity)
    )
    expect(lineSum).toBe(sample.subtotalCents)
    expect(sample.subtotalCents - sample.discountCents - sample.memberDiscountCents).toBe(
      sample.totalCents
    )
    expect(sample.discountCents).toBeGreaterThan(0)
    expect(sample.memberDiscountCents).toBeGreaterThan(0)
    expect(sample.paymentMethod).toBe('CASH')
    expect(sample.cashReceivedCents).toBeGreaterThan(sample.totalCents)
    expect(sample.lines.some((line) => /[฀-๿]/.test(line.name) && line.name.length > 40)).toBe(true)
    expect(sample).toMatchObject({ status: 'COMPLETED', copy: false })
  })
})
