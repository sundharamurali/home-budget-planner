import * as XLSX from 'xlsx'
import type { Budget } from '../domain/budget'
import { summarizeYear } from '../domain/budget'

function setCurrencyFormat(sheet: XLSX.WorkSheet, columns: number[], start: number, end: number, currency: string) {
  const format = `"${currency} "#,##0.00;[Red]-"${currency} "#,##0.00`
  for (const column of columns) for (let row = start; row <= end; row++) {
    const cell = XLSX.utils.encode_cell({ r: row, c: column })
    if (sheet[cell]) sheet[cell].z = format
  }
}

export function downloadBackup(budget: Budget) {
  const blob = new Blob([JSON.stringify(budget, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = `home-budget-${new Date().toISOString().slice(0, 10)}.json`; anchor.click()
  URL.revokeObjectURL(url)
}

export function exportWorkbook(budget: Budget, year: number) {
  const workbook = XLSX.utils.book_new()
  const rows = summarizeYear(budget, year).map((s, month) => ({ Month: new Date(year, month, 1).toLocaleString(undefined, { month: 'long' }), Income: s.income / 100, 'Recurring expenses': s.recurring / 100, 'One-off expenses': s.adHoc / 100, 'Regular spending': s.regular / 100, Investments: s.investments / 100, 'Total outflows': s.outflows / 100, 'Remaining balance': s.balance / 100 }))
  const summary = XLSX.utils.json_to_sheet([{ Budget: budget.name, Currency: budget.currency, Year: year }, ...rows] as object[])
  setCurrencyFormat(summary, [4, 5, 6, 7, 8, 9, 10], 2, 13, budget.currency)
  XLSX.utils.book_append_sheet(workbook, summary, 'Summary')
  const income = XLSX.utils.json_to_sheet(budget.earners.map(x => ({ Name: x.name, 'Monthly income': x.monthlyCents / 100, Source: x.source, Currency: budget.currency })))
  setCurrencyFormat(income, [1], 1, budget.earners.length, budget.currency)
  XLSX.utils.book_append_sheet(workbook, income, 'Income')
  const recurring = XLSX.utils.json_to_sheet(budget.recurringExpenses.map(x => ({ Name: x.name, Amount: x.amountCents / 100, Currency: budget.currency, Category: x.category, Recurrence: x.recurrence, 'Interval months': x.intervalMonths, 'Start date': x.startDate, 'End date': x.endDate ?? '' })))
  setCurrencyFormat(recurring, [1], 1, budget.recurringExpenses.length, budget.currency)
  XLSX.utils.book_append_sheet(workbook, recurring, 'Recurring expenses')
  const expenses = XLSX.utils.json_to_sheet(budget.adHocExpenses.map(x => ({ Name: x.name, Amount: x.amountCents / 100, Currency: budget.currency, Category: x.category, Date: x.date })))
  setCurrencyFormat(expenses, [1], 1, budget.adHocExpenses.length, budget.currency)
  XLSX.utils.book_append_sheet(workbook, expenses, 'One-off expenses')
  const investments = XLSX.utils.json_to_sheet(budget.investments.map(x => ({ Name: x.name, Amount: x.amountCents / 100, Currency: budget.currency, Type: x.recurrence ? 'Recurring' : 'One-time', Date: x.date, Recurrence: x.recurrence ?? '', 'Interval months': x.intervalMonths ?? '', 'End date': x.endDate ?? '', Category: x.category ?? '', Notes: x.notes ?? '' })))
  setCurrencyFormat(investments, [1], 1, budget.investments.length, budget.currency)
  XLSX.utils.book_append_sheet(workbook, investments, 'Investments')
  XLSX.writeFile(workbook, `home-budget-${year}.xlsx`)
}
