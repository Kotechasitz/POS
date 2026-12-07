// A non-negative amount with at most 2 decimals, e.g. "12", "12.5", "12.50", ".5".
export const TWO_DECIMAL_AMOUNT_PATTERN = /^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/

export class Money {
  private constructor(private readonly _cents: number) {}

  static fromCents(cents: number): Money {
    if (!Number.isInteger(cents)) {
      throw new Error(`Money must be an integer number of satang, got ${cents}`)
    }
    if (cents < 0) {
      throw new Error(`Money cannot be negative, got ${cents}`)
    }
    return new Money(cents)
  }

  static fromBaht(baht: number): Money {
    return Money.fromCents(Math.round(baht * 100))
  }

  static parseBaht(input: string): Money | null {
    if (input.trim().length === 0) {
      return null
    }
    const baht = Number(input)
    if (!Number.isFinite(baht)) {
      return null
    }
    const cents = Math.round(baht * 100)
    if (cents < 0) {
      return null
    }
    return Money.fromCents(cents)
  }

  // Accepts 0 < x <= 100 with at most 2 decimals, so the percent is a whole number of
  // basis points (percentOf relies on that). Anything else is null.
  static parsePercent(input: string): number | null {
    const trimmed = input.trim()
    if (!TWO_DECIMAL_AMOUNT_PATTERN.test(trimmed)) {
      return null
    }
    const percent = Number(trimmed)
    return percent > 0 && percent <= 100 ? percent : null
  }

  get cents(): number {
    return this._cents
  }

  toBaht(): number {
    return this._cents / 100
  }

  add(other: Money): Money {
    return Money.fromCents(this._cents + other._cents)
  }

  subtract(other: Money): Money {
    return Money.fromCents(this._cents - other._cents)
  }

  multiply(quantity: number): Money {
    if (!Number.isInteger(quantity) || quantity < 0) {
      throw new Error(`Quantity must be a non-negative integer, got ${quantity}`)
    }
    return Money.fromCents(this._cents * quantity)
  }

  // N% of this amount, rounded half up to a whole satang. Integer basis-point math keeps an
  // exact half satang (e.g. 10% of ฿0.05) from being rounded down by float error.
  percentOf(percent: number): Money {
    const basisPoints = Math.round(percent * 100)
    if (
      !Number.isFinite(percent) ||
      percent < 0 ||
      percent > 100 ||
      Math.abs(percent * 100 - basisPoints) > 1e-6
    ) {
      throw new Error(`Percent must be between 0 and 100 with at most 2 decimals, got ${percent}`)
    }
    return Money.fromCents(Math.floor((this._cents * basisPoints + 5000) / 10000))
  }

  format(): string {
    return `฿${this.toBaht().toFixed(2)}`
  }

  equals(other: Money): boolean {
    return this._cents === other._cents
  }
}
