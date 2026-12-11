export const FORMAT_VERSION = 1 as const

export type Recurrence = 'monthly' | 'quarterly' | 'half-yearly' | 'annually' | 'custom'
export type Earner = { id: string; name: string; monthlyCents: number; source: string }
export type RecurringExpense = {
  id: string; name: string; amountCents: number; category: string; recurrence: Recurrence
  intervalMonths: number; startDate: string; endDate?: string
}
export type AdHocExpense = { id: string; name: string; amountCents: number; category: string; date: string }
export type Investment = {
  id: string; name: string; amountCents: number; date: string; category?: string; notes?: string
  recurrence?: Recurrence; intervalMonths?: number; endDate?: string
}
export type Budget = {
  formatVersion: typeof FORMAT_VERSION; name: string; currency: string; createdAt: string; updatedAt: string
  earners: Earner[]; recurringExpenses: RecurringExpense[]; adHocExpenses: AdHocExpense[]; investments: Investment[]
}
export type MonthSummary = { income: number; recurring: number; adHoc: number; investments: number; regular: number; outflows: number; balance: number }
export type CategoryTotal = { category: string; amountCents: number }

export const CURRENCIES = ['USD', 'EUR', 'GBP', 'INR', 'CAD', 'AUD', 'JPY', 'SGD', 'NZD', 'CHF']
export const RECURRENCES: { value: Recurrence; label: string; months: number }[] = [
  { value: 'monthly', label: 'Monthly', months: 1 }, { value: 'quarterly', label: 'Quarterly', months: 3 },
  { value: 'half-yearly', label: 'Half-yearly', months: 6 }, { value: 'annually', label: 'Annually', months: 12 }, { value: 'custom', label: 'Custom interval', months: 1 },
]

export const moneyToCents = (input: string | number): number => {
  const value = typeof input === 'number' ? input : Number(input)
  if (!Number.isFinite(value) || value < 0) throw new Error('Enter an amount of zero or more.')
  return Math.round((value + Number.EPSILON) * 100)
}

export const newBudget = (name = 'Our household', currency = 'USD'): Budget => ({
  formatVersion: FORMAT_VERSION, name, currency, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  earners: [], recurringExpenses: [], adHocExpenses: [], investments: [],
})

export function validateBudget(value: unknown): Budget {
  if (!value || typeof value !== 'object') throw new Error('This file is not a valid budget backup.')
  const b = value as Partial<Budget>
  if (b.formatVersion !== FORMAT_VERSION) throw new Error('This backup version is not supported by this app.')
  if (typeof b.name !== 'string' || typeof b.currency !== 'string' || !CURRENCIES.includes(b.currency)) throw new Error('The budget name or currency is invalid.')
  const arrays = ['earners', 'recurringExpenses', 'adHocExpenses', 'investments'] as const
  for (const key of arrays) if (!Array.isArray(b[key])) throw new Error(`The backup is missing valid ${key}.`)
  const list = (key: typeof arrays[number]) => b[key] as unknown as Record<string, unknown>[]
  const positiveAmount = (n: unknown) => Number.isSafeInteger(n) && Number(n) >= 0
  const validDate = (d: unknown) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T12:00:00`)) && new Date(`${d}T12:00:00`).toISOString().slice(0, 10) === d
  for (const x of list('earners')) if (typeof x.id !== 'string' || typeof x.name !== 'string' || !positiveAmount(x.monthlyCents) || typeof x.source !== 'string') throw new Error('An earner in this backup has invalid details.')
  for (const x of list('recurringExpenses')) {
    const expectedMonths = RECURRENCES.find(r => r.value === x.recurrence)?.months
    if (typeof x.id !== 'string' || typeof x.name !== 'string' || !positiveAmount(x.amountCents) || typeof x.category !== 'string' || expectedMonths === undefined || !Number.isInteger(x.intervalMonths) || Number(x.intervalMonths) < 1 || Number(x.intervalMonths) > 120 || (x.recurrence !== 'custom' && x.intervalMonths !== expectedMonths) || !validDate(x.startDate) || (x.endDate != null && (!validDate(x.endDate) || String(x.endDate) < String(x.startDate)))) throw new Error('A recurring expense in this backup has invalid details.')
  }
  for (const x of list('adHocExpenses')) if (typeof x.id !== 'string' || typeof x.name !== 'string' || !positiveAmount(x.amountCents) || typeof x.category !== 'string' || !validDate(x.date)) throw new Error('A one-off expense in this backup has invalid details.')
  for (const x of list('investments')) {
    const expectedMonths = RECURRENCES.find(r => r.value === x.recurrence)?.months
    const invalidRecurrence = x.recurrence != null && (expectedMonths === undefined || !Number.isInteger(x.intervalMonths) || Number(x.intervalMonths) < 1 || Number(x.intervalMonths) > 120 || (x.recurrence !== 'custom' && x.intervalMonths !== expectedMonths) || (x.endDate != null && (!validDate(x.endDate) || !validDate(x.date) || String(x.endDate) < String(x.date))))
    if (typeof x.id !== 'string' || typeof x.name !== 'string' || !positiveAmount(x.amountCents) || !validDate(x.date) || invalidRecurrence || (x.recurrence == null && (x.intervalMonths != null || x.endDate != null)) || (x.category != null && typeof x.category !== 'string') || (x.notes != null && typeof x.notes !== 'string')) throw new Error('An investment in this backup has invalid details.')
  }
  return { ...b, formatVersion: FORMAT_VERSION, earners: list('earners') as unknown as Earner[], recurringExpenses: list('recurringExpenses') as unknown as RecurringExpense[], adHocExpenses: list('adHocExpenses') as unknown as AdHocExpense[], investments: list('investments') as unknown as Investment[] } as Budget
}

const monthIndex = (date: string) => { const [year, month] = date.slice(0, 7).split('-').map(Number); return year * 12 + month - 1 }
export function occursInMonth(expense: RecurringExpense, year: number, month: number): boolean {
  return recursInMonth(expense.startDate, expense.intervalMonths, expense.endDate, year, month)
}

function recursInMonth(startDate: string, intervalMonths: number, endDate: string | undefined, year: number, month: number): boolean {
  const target = year * 12 + month
  const start = monthIndex(startDate)
  const end = endDate ? monthIndex(endDate) : Infinity
  return target >= start && target <= end && (target - start) % intervalMonths === 0
}

export function investmentOccursInMonth(investment: Investment, year: number, month: number): boolean {
  if (!investment.recurrence) return investment.date.slice(0, 7) === `${year}-${String(month + 1).padStart(2, '0')}`
  const intervalMonths = investment.intervalMonths ?? RECURRENCES.find(r => r.value === investment.recurrence)?.months ?? 1
  return recursInMonth(investment.date, intervalMonths, investment.endDate, year, month)
}

export function summarizeMonth(budget: Budget, year: number, month: number): MonthSummary {
  const income = budget.earners.reduce((sum, x) => sum + x.monthlyCents, 0)
  const recurring = budget.recurringExpenses.reduce((sum, x) => sum + (occursInMonth(x, year, month) ? x.amountCents : 0), 0)
  const adHoc = budget.adHocExpenses.reduce((sum, x) => sum + (x.date.slice(0, 7) === `${year}-${String(month + 1).padStart(2, '0')}` ? x.amountCents : 0), 0)
  const investments = budget.investments.reduce((sum, x) => sum + (investmentOccursInMonth(x, year, month) ? x.amountCents : 0), 0)
  const regular = recurring + adHoc, outflows = regular + investments
  return { income, recurring, adHoc, investments, regular, outflows, balance: income - outflows }
}

export function summarizeYear(budget: Budget, year: number): MonthSummary[] {
  return Array.from({ length: 12 }, (_, month) => summarizeMonth(budget, year, month))
}

export function summarizeExpensesByCategory(budget: Budget, year: number, month: number): CategoryTotal[] {
  const totals = new Map<string, number>()
  const add = (category: string, cents: number) => {
    const label = category.trim() || 'Uncategorized'
    totals.set(label, (totals.get(label) ?? 0) + cents)
  }
  for (const expense of budget.recurringExpenses) if (occursInMonth(expense, year, month)) add(expense.category, expense.amountCents)
  for (const expense of budget.adHocExpenses) if (expense.date.slice(0, 7) === `${year}-${String(month + 1).padStart(2, '0')}`) add(expense.category, expense.amountCents)
  return [...totals].map(([category, amountCents]) => ({ category, amountCents })).sort((a, b) => b.amountCents - a.amountCents || a.category.localeCompare(b.category))
}
