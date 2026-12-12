import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownToLine, ArrowUpFromLine, BadgeIndianRupee, CalendarDays, ChartNoAxesCombined, Check, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, Cloud, CreditCard, Eye, EyeOff, FileSpreadsheet, Home, Landmark, LockKeyhole, Menu, Moon, Pencil, Plus, ShieldCheck, Sun, Trash2, Users, Wallet, X } from 'lucide-react'
import { CURRENCIES, investmentOccursInMonth, moneyToCents, newBudget, occursInMonth, RECURRENCES, summarizeExpensesByCategory, summarizeMonth, summarizeYear, validateBudget, type AdHocExpense, type Budget, type CategoryTotal, type Earner, type Investment, type MonthSummary, type RecurringExpense } from '../domain/budget'
import { clearBudget, readBudget, writeBudget } from '../data/localDb'
import { downloadBackup, exportWorkbook } from '../data/export'
import { DriveAuthorizationError, DriveConflictError, readDriveBackup, requestDriveAccess, revokeDriveAccess, writeDriveBackup, type DriveBackupReference, type DriveAccess } from '../data/googleDrive'

type Page = 'overview' | 'year' | 'income' | 'recurring' | 'expenses' | 'investments'
type Kind = 'earner' | 'recurring' | 'expense' | 'investment'
type Row = Earner | RecurringExpense | AdHocExpense | Investment
const FinancialPrivacyContext = createContext(true)
const MASKED_AMOUNT = '••••••'
const uid = () => crypto.randomUUID()
const today = () => new Date().toISOString().slice(0, 10)
const dateMonth = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
const readTheme = (): 'light' | 'dark' => { try { return localStorage.getItem('home-budget-theme') === 'dark' ? 'dark' : 'light' } catch { return 'light' } }
const nav = [
  { id: 'overview', label: 'Overview', icon: Home }, { id: 'year', label: 'Yearly plan', icon: ChartNoAxesCombined },
  { id: 'income', label: 'Household income', icon: Users }, { id: 'recurring', label: 'Recurring expenses', icon: CalendarDays },
  { id: 'expenses', label: 'One-off expenses', icon: CreditCard }, { id: 'investments', label: 'Investments', icon: Landmark },
] as const

function money(cents: number, currency: string, masked = false) {
  try {
    const formatter = new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 2 })
    if (masked) {
      let amountAdded = false
      return formatter.formatToParts(0).map(part => {
        if (part.type === 'integer') {
          if (amountAdded) return ''
          amountAdded = true
          return MASKED_AMOUNT
        }
        if (part.type === 'group' || part.type === 'decimal' || part.type === 'fraction') return ''
        return part.value
      }).join('')
    }
    return formatter.format(cents / 100)
  }
  catch { return masked ? `${currency} ${MASKED_AMOUNT}` : `${currency} ${(cents / 100).toFixed(2)}` }
}
function monthName(ym: string, options: Intl.DateTimeFormatOptions = { month: 'long', year: 'numeric' }) { return new Date(`${ym}-02T12:00:00`).toLocaleDateString(undefined, options) }
function displayDate(value: string) { const date = new Date(`${value}T12:00:00`); return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) }

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(readTheme)
  const [budget, setBudget] = useState<Budget | null>(null)
  const [screen, setScreen] = useState<'loading' | 'welcome' | 'app' | 'setup'>('loading')
  const [savedAt, setSavedAt] = useState<string | null>(null)
  const [saveStatus, setSaveStatus] = useState<'loading' | 'saving' | 'saved' | 'error'>('loading')
  const [saveError, setSaveError] = useState('')
  const [page, setPage] = useState<Page>('overview')
  const [selectedMonth, setSelectedMonth] = useState(dateMonth())
  const [yearlyDetailMonth, setYearlyDetailMonth] = useState<number | null>(null)
  const [modal, setModal] = useState<{ kind: Kind; item?: Row } | null>(null)
  const [importError, setImportError] = useState('')
  const [mobileNav, setMobileNav] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [financialsHidden, setFinancialsHidden] = useState(true)
  const [driveAccess, setDriveAccess] = useState<DriveAccess | null>(null)
  const [driveStatus, setDriveStatus] = useState('Google Drive backup is optional and off.')
  const [driveBusy, setDriveBusy] = useState(false)
  const importRef = useRef<HTMLInputElement>(null)
  const helpTriggerRef = useRef<HTMLButtonElement>(null)
  const driveBaselineRef = useRef<DriveBackupReference | null>(null)
  const lastDriveFingerprintRef = useRef('')
  const driveConflictRef = useRef(false)
  const driveSyncLockRef = useRef(false)
  const [setupName, setSetupName] = useState('Our household')
  const [setupCurrency, setSetupCurrency] = useState('USD')

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try { localStorage.setItem('home-budget-theme', theme) } catch { /* Theme remains available for this session. */ }
  }, [theme])
  const toggleTheme = () => setTheme(current => current === 'light' ? 'dark' : 'light')

  useEffect(() => { readBudget().then(b => { setBudget(b); setSavedAt(b?.updatedAt ?? null); setScreen(b ? 'welcome' : 'setup'); setSaveStatus(b ? 'saved' : 'loading') }).catch(e => { setSaveError(e instanceof Error ? e.message : 'Storage is unavailable.'); setSaveStatus('error'); setScreen('setup') }) }, [])
  useEffect(() => {
    if (screen !== 'app' || !budget) return
    setSaveStatus('saving')
    const timer = window.setTimeout(() => writeBudget(budget).then(() => { setSaveStatus('saved'); setSavedAt(new Date().toISOString()); setSaveError('') }).catch(e => { setSaveStatus('error'); setSaveError(e instanceof Error ? e.message : 'Unable to save locally.') }), 350)
    return () => window.clearTimeout(timer)
  }, [budget, screen])
  useEffect(() => {
    if (page === 'year' && yearlyDetailMonth !== null) document.getElementById('year-month-breakout')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [page, yearlyDetailMonth])
  useEffect(() => {
    if (screen !== 'app' || !budget || !driveAccess || driveBusy || driveConflictRef.current) return
    const fingerprint = JSON.stringify(budget)
    if (fingerprint === lastDriveFingerprintRef.current) return
    const timer = window.setTimeout(() => {
      if (driveSyncLockRef.current) return
      driveSyncLockRef.current = true
      setDriveBusy(true)
      setDriveStatus('Syncing changes to Google Drive…')
      writeDriveBackup(driveAccess.accessToken, budget, driveBaselineRef.current).then(reference => {
        driveBaselineRef.current = reference
        lastDriveFingerprintRef.current = fingerprint
        setDriveStatus('Google Drive backup is up to date.')
      }).catch(error => {
        lastDriveFingerprintRef.current = fingerprint
        if (error instanceof DriveAuthorizationError) setDriveAccess(null)
        if (error instanceof DriveConflictError) driveConflictRef.current = true
        setDriveStatus(error instanceof Error ? error.message : 'Google Drive sync failed. Your local budget is unchanged.')
      }).finally(() => { driveSyncLockRef.current = false; setDriveBusy(false) })
    }, 1500)
    return () => window.clearTimeout(timer)
  }, [budget, screen, driveAccess, driveBusy])

  const patchBudget = (patch: Partial<Budget>) => setBudget(b => b ? { ...b, ...patch, updatedAt: new Date().toISOString() } : b)
  const openApp = (b: Budget) => { setBudget(b); setScreen('app'); setPage('overview') }
  const createBudget = () => openApp(newBudget(setupName.trim() || 'Our household', setupCurrency))
  const finishDriveRestore = (cloudBudget: Budget) => {
    setBudget(cloudBudget); setSavedAt(cloudBudget.updatedAt); setScreen('app'); setPage('overview')
    lastDriveFingerprintRef.current = JSON.stringify(cloudBudget)
    driveConflictRef.current = false
    setDriveStatus('Restored from Google Drive. This device is now up to date.')
  }
  const syncWithDrive = async (accessToken: string, localBudget: Budget | null) => {
    const cloudBackup = await readDriveBackup(accessToken)
    const localFingerprint = localBudget ? JSON.stringify(localBudget) : ''
    if (!cloudBackup) {
      driveBaselineRef.current = null
      driveConflictRef.current = false
      if (!localBudget) {
        setDriveStatus('No Google Drive backup found. Create a budget first, then sync it here.')
        return
      }
      driveBaselineRef.current = await writeDriveBackup(accessToken, localBudget, null)
      lastDriveFingerprintRef.current = localFingerprint
      setDriveStatus('Backed up to Google Drive.')
      return
    }

    driveBaselineRef.current = cloudBackup.reference
    const cloudFingerprint = JSON.stringify(cloudBackup.budget)
    if (!localBudget) {
      if (window.confirm(`Restore “${cloudBackup.budget.name}” from Google Drive to this device?`)) finishDriveRestore(cloudBackup.budget)
      else { driveConflictRef.current = true; setDriveStatus('A Drive backup is available. Sync when you are ready to compare copies.') }
      return
    }
    if (localFingerprint === cloudFingerprint) {
      lastDriveFingerprintRef.current = localFingerprint
      driveConflictRef.current = false
      setDriveStatus('Google Drive backup is up to date.')
      return
    }

    const localTime = Date.parse(localBudget.updatedAt) || 0
    const cloudTime = Date.parse(cloudBackup.budget.updatedAt) || Date.parse(cloudBackup.modifiedTime ?? '') || 0
    if (cloudTime > localTime) {
      if (window.confirm(`The Google Drive copy of “${cloudBackup.budget.name}” is newer. Restore it to this device? Choose Cancel to keep this device and replace the Drive backup.`)) {
        finishDriveRestore(cloudBackup.budget)
      } else {
        driveBaselineRef.current = await writeDriveBackup(accessToken, localBudget, cloudBackup.reference)
        lastDriveFingerprintRef.current = localFingerprint
        driveConflictRef.current = false
        setDriveStatus('Backed up the current device copy to Google Drive.')
      }
      return
    }

    if (cloudTime < localTime) {
      if (window.confirm(`This device has a newer copy of “${localBudget.name}”. Replace the Google Drive backup with this copy? Choose Cancel to restore the Drive version.`)) {
        driveBaselineRef.current = await writeDriveBackup(accessToken, localBudget, cloudBackup.reference)
        lastDriveFingerprintRef.current = localFingerprint
        driveConflictRef.current = false
        setDriveStatus('Backed up the current device copy to Google Drive.')
      } else finishDriveRestore(cloudBackup.budget)
      return
    }

    if (window.confirm('The copies in this browser and Google Drive differ. Choose OK to restore Drive, or Cancel to keep this device copy and replace the Drive backup.')) {
      finishDriveRestore(cloudBackup.budget)
    } else {
      driveBaselineRef.current = await writeDriveBackup(accessToken, localBudget, cloudBackup.reference)
      lastDriveFingerprintRef.current = localFingerprint
      driveConflictRef.current = false
      setDriveStatus('Backed up the current device copy to Google Drive.')
    }
  }
  const handleDriveSync = async () => {
    if (driveBusy) return
    setDriveBusy(true)
    setDriveStatus(driveAccess ? 'Checking Google Drive backup…' : 'Connecting to Google Drive…')
    try {
      const access = driveAccess && driveAccess.expiresAt > Date.now() + 30_000 ? driveAccess : await requestDriveAccess()
      setDriveAccess(access)
      await syncWithDrive(access.accessToken, budget)
    } catch (error) {
      if (error instanceof DriveAuthorizationError) setDriveAccess(null)
      if (error instanceof DriveConflictError) driveConflictRef.current = true
      setDriveStatus(error instanceof Error ? error.message : 'Google Drive sync failed. Your local budget is unchanged.')
    } finally { setDriveBusy(false) }
  }
  const disconnectDrive = () => {
    if (driveAccess) revokeDriveAccess(driveAccess.accessToken)
    setDriveAccess(null); driveBaselineRef.current = null; lastDriveFingerprintRef.current = ''; driveConflictRef.current = false
    setDriveStatus('Disconnected. The backup remains in Google Drive.')
  }
  const importFile = async (file?: File) => {
    if (!file) return
    try {
      const parsed = validateBudget(JSON.parse(await file.text()))
      if (budget && screen === 'app') {
        if (!window.confirm(`Replace “${budget.name}” on this device with “${parsed.name}”? This replaces the current local budget.`)) return
        await clearBudget()
      } else if (screen === 'welcome' && !window.confirm(`Restore “${parsed.name}” from this backup? This replaces the locally saved budget on this device.`)) return
      openApp(parsed); setImportError('')
    } catch (e) { setImportError(e instanceof Error ? e.message : 'Could not read this backup.') }
    finally { if (importRef.current) importRef.current.value = '' }
  }
  const deleteRow = (kind: Kind, row: Row) => {
    if (!budget || !window.confirm(`Remove “${row.name}” from this budget?`)) return
    const key = kind === 'earner' ? 'earners' : kind === 'recurring' ? 'recurringExpenses' : kind === 'expense' ? 'adHocExpenses' : 'investments'
    patchBudget({ [key]: budget[key].filter((x: { id: string }) => x.id !== row.id) } as Partial<Budget>)
  }

  if (screen === 'loading') return <div className="loading-screen"><div className="brand-mark"><Wallet size={21} /></div><span>Opening your budget…</span></div>
  if (screen === 'welcome' && budget) return <div className="welcome-screen"><ThemeToggle theme={theme} onToggle={toggleTheme} className="welcome-theme" /><div className="welcome-card"><div className="brand-mark"><Wallet size={23} /></div><span className="eyebrow">YOUR PRIVATE HOME BUDGET</span><h1>Welcome back.</h1><p className="welcome-copy">A budget for <strong>{budget.name}</strong> is saved on this device.</p><div className="saved-note"><Check size={16} /> Last saved {savedAt ? new Date(savedAt).toLocaleString() : 'on this device'}</div><button className="button primary full" onClick={() => openApp(budget)}>Resume this budget <ChevronRight size={17} /></button><div className="welcome-actions"><button className="button secondary" onClick={() => importRef.current?.click()}><ArrowUpFromLine size={16} /> Import backup</button><button className="button text-button" onClick={() => { if (window.confirm('Create a new budget? This replaces the saved budget on this device. Download a backup first if you may need the current one.')) { setSetupName('Our household'); setScreen('setup') } }}>Start a new budget</button></div>{importError && <p className="error-text">{importError}</p>}<DriveBackupPanel status={driveStatus} busy={driveBusy} connected={Boolean(driveAccess)} onSync={handleDriveSync} onDisconnect={disconnectDrive} /><PrivacyNote /></div><input ref={importRef} className="hidden" type="file" accept="application/json,.json" onChange={e => importFile(e.target.files?.[0])} /></div>
  if (screen === 'setup') return <div className="welcome-screen"><ThemeToggle theme={theme} onToggle={toggleTheme} className="welcome-theme" /><div className="welcome-card setup-card"><div className="brand-mark"><Wallet size={23} /></div><span className="eyebrow">A CLEARER VIEW OF HOME</span><h1>Make room for what matters.</h1><p className="welcome-copy">A private place to plan your household money. Your budget stays in this browser.</p><label className="field-label">Budget name<input value={setupName} onChange={e => setSetupName(e.target.value)} placeholder="Our household" /></label><label className="field-label">Currency<select value={setupCurrency} onChange={e => setSetupCurrency(e.target.value)}>{CURRENCIES.map(c => <option key={c} value={c}>{c} — {new Intl.DisplayNames(undefined, { type: 'currency' }).of(c)}</option>)}</select></label><button className="button primary full setup-create" onClick={createBudget}>Create my budget <ChevronRight size={17} /></button><button className="text-button setup-import" onClick={() => importRef.current?.click()}><ArrowUpFromLine size={15} /> Restore a budget from backup</button><DriveBackupPanel status={driveStatus} busy={driveBusy} connected={Boolean(driveAccess)} onSync={handleDriveSync} onDisconnect={disconnectDrive} />{importError && <p className="error-text">{importError}</p>}{saveError && <p className="error-text">{saveError}</p>}<PrivacyNote /><input ref={importRef} className="hidden" type="file" accept="application/json,.json" onChange={e => importFile(e.target.files?.[0])} /></div></div>

  if (!budget) return null
  const [year, month] = selectedMonth.split('-').map(Number)
  const summary = summarizeMonth(budget, year, month - 1)
  const categoryTotals = summarizeExpensesByCategory(budget, year, month - 1)
  const yearSummary = summarizeYear(budget, year)
  const pageTitle = nav.find(n => n.id === page)?.label ?? 'Overview'
  const onMonthChange = (offset: number) => { const d = new Date(year, month - 1 + offset, 1); setSelectedMonth(dateMonth(d)) }
  const selectYearMonth = (monthIndex: number) => { setSelectedMonth(`${year}-${String(monthIndex + 1).padStart(2, '0')}`); setYearlyDetailMonth(monthIndex) }
  const changePage = (p: Page) => { setPage(p); setMobileNav(false) }
  const openAdd = (kind: Kind) => setModal({ kind })
  const addButtonText = page === 'income' ? 'Add earner' : page === 'recurring' ? 'Add recurring expense' : page === 'expenses' ? 'Add expense' : page === 'investments' ? 'Add investment' : 'Add item'
  const addKind: Kind = page === 'income' ? 'earner' : page === 'recurring' ? 'recurring' : page === 'expenses' ? 'expense' : 'investment'
  const listPage = page === 'income' || page === 'recurring' || page === 'expenses' || page === 'investments'

  return <FinancialPrivacyContext.Provider value={financialsHidden}><div className="app-shell">
    <aside className={`sidebar ${mobileNav ? 'sidebar-open' : ''}`}><div className="sidebar-brand"><div className="brand-mark"><Wallet size={20} /></div><div><strong>Home Budget</strong><span>Plan today. Feel prepared.</span></div><button className="icon-button mobile-close" onClick={() => setMobileNav(false)} aria-label="Close menu"><X size={18} /></button></div><div className="household-chip"><div className="household-avatar">{budget.name.slice(0, 1).toUpperCase()}</div><div className="truncate"><strong>{budget.name}</strong><span>{budget.currency} budget</span></div><ChevronDown size={15} /></div><div className="nav-caption">YOUR BUDGET</div><nav>{nav.map(item => { const Icon = item.icon; return <button key={item.id} className={`nav-item ${page === item.id ? 'active' : ''}`} onClick={() => changePage(item.id)}><Icon size={18} strokeWidth={1.8} /><span>{item.label}</span>{page === item.id && <span className="active-dot" />}</button> })}</nav><div className="sidebar-bottom"><div className="privacy-card"><LockKeyhole size={17} /><div><strong>Private by default</strong><span>Saved here; Drive backup is optional.</span></div></div><div className="sidebar-links"><button onClick={() => downloadBackup(budget)}><ArrowDownToLine size={16} /> Download backup</button><button onClick={() => importRef.current?.click()}><ArrowUpFromLine size={16} /> Import backup</button></div><DriveBackupPanel status={driveStatus} busy={driveBusy} connected={Boolean(driveAccess)} onSync={handleDriveSync} onDisconnect={disconnectDrive} compact /><div className="storage-status"><span className={`status-dot ${saveStatus}`} />{saveStatus === 'saving' ? 'Saving changes…' : saveStatus === 'saved' ? 'Saved locally' : saveStatus === 'error' ? 'Unable to save' : 'Connecting…'}{saveStatus === 'error' && <span className="status-detail">{saveError}</span>}</div></div></aside>
    {mobileNav && <button className="scrim" onClick={() => setMobileNav(false)} aria-label="Close menu" />}
    <main className="main-area"><header className="topbar"><button className="icon-button mobile-menu" onClick={() => setMobileNav(true)} aria-label="Open menu"><Menu size={20} /></button><div className="breadcrumbs"><span>My budget</span><span className="crumb-slash">/</span><strong>{pageTitle}</strong></div><div className="top-actions"><div className="save-label"><span className={`status-dot ${saveStatus}`} />{saveStatus === 'saved' ? 'Saved locally' : saveStatus === 'saving' ? 'Saving…' : saveStatus === 'error' ? 'Save issue' : 'Loading'}</div><button className="icon-button privacy-toggle" onClick={() => setFinancialsHidden(hidden => !hidden)} aria-label={financialsHidden ? 'Show financial amounts' : 'Hide financial amounts'} title={financialsHidden ? 'Show financial amounts' : 'Hide financial amounts'} aria-pressed={!financialsHidden}>{financialsHidden ? <Eye size={18} /> : <EyeOff size={18} />}</button><button className="button secondary export-top" onClick={() => exportWorkbook(budget, year)}><FileSpreadsheet size={16} /> Export Excel</button><ThemeToggle theme={theme} onToggle={toggleTheme} /><button ref={helpTriggerRef} className="icon-button help-button" onClick={() => setHelpOpen(true)} aria-label="Open app guide" title="Help and app guide"><CircleHelp size={18} /></button></div></header>
      <div className="page-content"><div className="page-heading"><div><span className="eyebrow">{page === 'overview' ? 'YOUR HOUSEHOLD AT A GLANCE' : page === 'year' ? 'PLAN AHEAD WITH CONFIDENCE' : 'MANAGE YOUR BUDGET'}</span><h1>{page === 'overview' ? 'Good money habits start here.' : pageTitle}</h1><p>{page === 'overview' ? 'A thoughtful look at your household finances.' : page === 'year' ? `Your household plan for ${year}.` : page === 'income' ? 'The people and income supporting your household.' : page === 'recurring' ? 'Keep predictable bills in view, month after month.' : page === 'expenses' ? 'Track the little and unexpected things, too.' : 'Money set aside for future you.'}</p></div><div className="heading-actions"><button className="button secondary backup-button" onClick={() => downloadBackup(budget)}><ArrowDownToLine size={16} /> Backup</button>{listPage && <button className="button primary" onClick={() => openAdd(addKind)}><Plus size={17} />{addButtonText}</button>}</div></div>
        {page !== 'year' && <div className="period-bar"><div className="period-control"><button className="icon-button" onClick={() => onMonthChange(-1)} aria-label="Previous month"><ChevronLeft size={18} /></button><strong>{monthName(selectedMonth)}</strong><button className="icon-button" onClick={() => onMonthChange(1)} aria-label="Next month"><ChevronRight size={18} /></button><button className="today-button" onClick={() => setSelectedMonth(dateMonth())}>Today</button></div><div className="period-note"><span className="status-dot saved" /> Planning view · {budget.currency}</div></div>}
        {page === 'overview' && <><section className="summary-grid"><SummaryCard label="Household income" amount={summary.income} currency={budget.currency} icon={<Users size={18} />} tone="green" detail={`${budget.earners.length} ${budget.earners.length === 1 ? 'income source' : 'income sources'}`} /><SummaryCard label="Regular spending" amount={summary.regular} currency={budget.currency} icon={<CreditCard size={18} />} tone="amber" detail="Recurring + one-off expenses" /><SummaryCard label="Investments" amount={summary.investments} currency={budget.currency} icon={<Landmark size={18} />} tone="blue" detail="Contributions this month" /><SummaryCard label="Remaining balance" amount={summary.balance} currency={budget.currency} icon={<Wallet size={18} />} tone="purple" detail="Income after all outflows" /></section><section className="overview-grid"><div className="panel cashflow-panel"><div className="panel-heading"><div><h2>Monthly cash flow</h2><p>Income, spending and investments</p></div><span className="panel-period">{monthName(selectedMonth, { month: 'short' })}</span></div><div className="flow-total"><span>Income</span><strong>{money(summary.income, budget.currency, financialsHidden)}</strong></div><div className="bar-track"><div className="bar-income" style={{ width: financialsHidden ? '0%' : summary.income ? '100%' : '0%' }} /></div><div className="flow-row"><span><i className="legend-dot amber-dot" />Regular spending</span><strong>{money(summary.regular, budget.currency, financialsHidden)}</strong></div><div className="bar-track small"><div className="bar-spending" style={{ width: financialsHidden ? '0%' : `${summary.income ? Math.min(100, summary.regular / summary.income * 100) : summary.regular ? 100 : 0}%` }} /></div><div className="flow-row"><span><i className="legend-dot blue-dot" />Investments</span><strong>{money(summary.investments, budget.currency, financialsHidden)}</strong></div><div className="bar-track small"><div className="bar-investments" style={{ width: financialsHidden ? '0%' : `${summary.income ? Math.min(100, summary.investments / summary.income * 100) : summary.investments ? 100 : 0}%` }} /></div><div className="cashflow-footer"><div><span>Total outflows</span><strong>{money(summary.outflows, budget.currency, financialsHidden)}</strong></div><div><span>Left to plan</span><strong className={!financialsHidden && summary.balance < 0 ? 'negative' : ''}>{money(summary.balance, budget.currency, financialsHidden)}</strong></div></div></div><div className="panel breakdown-panel"><div className="panel-heading"><div><h2>At a glance</h2><p>A little more detail for this month</p></div><span className="muted-icon"><BadgeIndianRupee size={19} /></span></div><Breakdown label="Recurring expenses" amount={summary.recurring} currency={budget.currency} /><Breakdown label="One-off expenses" amount={summary.adHoc} currency={budget.currency} /><Breakdown label="Investment contributions" amount={summary.investments} currency={budget.currency} /><div className="breakdown-total"><span>Outflows in all</span><strong>{money(summary.outflows, budget.currency, financialsHidden)}</strong></div></div></section><MonthlySpendingPanel summaries={yearSummary} year={year} currency={budget.currency} /><CategorySpendPanel totals={categoryTotals} currency={budget.currency} /><section className="panel year-preview"><div className="panel-heading"><div><h2>{year} overview</h2><p>12-month view of your household plan</p></div><button className="link-button" onClick={() => setPage('year')}>See yearly plan <ChevronRight size={16} /></button></div><div className="year-preview-grid"><div><span>Annual income</span><strong>{money(yearSummary.reduce((n, x) => n + x.income, 0), budget.currency, financialsHidden)}</strong></div><div><span>Regular spending</span><strong>{money(yearSummary.reduce((n, x) => n + x.regular, 0), budget.currency, financialsHidden)}</strong></div><div><span>Invested</span><strong>{money(yearSummary.reduce((n, x) => n + x.investments, 0), budget.currency, financialsHidden)}</strong></div><div><span>Annual balance</span><strong>{money(yearSummary.reduce((n, x) => n + x.balance, 0), budget.currency, financialsHidden)}</strong></div></div></section></>}
        {page === 'year' && <section className="panel yearly-panel"><div className="panel-heading"><div><h2>Yearly breakdown</h2><p>Income, regular spending, investments and balance by month</p></div><div className="year-stepper"><button className="icon-button" onClick={() => setSelectedMonth(`${year - 1}-${String(month).padStart(2, '0')}`)} aria-label="Previous year"><ChevronLeft size={17} /></button><strong>{year}</strong><button className="icon-button" onClick={() => setSelectedMonth(`${year + 1}-${String(month).padStart(2, '0')}`)} aria-label="Next year"><ChevronRight size={17} /></button></div></div><div className="table-scroll"><table className="budget-table yearly-table"><thead><tr><th>Month</th><th>Income</th><th>Recurring</th><th>One-off</th><th>Regular total</th><th>Investments</th><th>Remaining</th></tr></thead><tbody>{yearSummary.map((s, i) => <tr key={i}><td><button className={yearlyDetailMonth === i ? "month-drilldown selected" : "month-drilldown"} aria-expanded={yearlyDetailMonth === i} aria-controls="year-month-breakout" aria-label={"Show " + new Date(year, i, 1).toLocaleString(undefined, { month: "long" }) + " spending breakdown"} onClick={() => selectYearMonth(i)}>{new Date(year, i, 1).toLocaleString(undefined, { month: "long" })}</button></td><td>{money(s.income, budget.currency, financialsHidden)}</td><td>{money(s.recurring, budget.currency, financialsHidden)}</td><td>{money(s.adHoc, budget.currency, financialsHidden)}</td><td>{money(s.regular, budget.currency, financialsHidden)}</td><td className="investment-text">{money(s.investments, budget.currency, financialsHidden)}</td><td className={financialsHidden ? 'balance-cell' : s.balance < 0 ? 'negative' : 'balance-cell'}>{money(s.balance, budget.currency, financialsHidden)}</td></tr>)}</tbody><tfoot><tr><td>Year total</td>{['income', 'recurring', 'adHoc', 'regular', 'investments', 'balance'].map(k => <td key={k}>{money(yearSummary.reduce((n, s) => n + s[k as keyof typeof s], 0), budget.currency, financialsHidden)}</td>)}</tr></tfoot></table></div></section>}
        {page === 'year' && yearlyDetailMonth !== null && <YearMonthBreakout budget={budget} year={year} month={yearlyDetailMonth} onClose={() => setYearlyDetailMonth(null)} />}
        {listPage && <ListView page={page} budget={budget} month={selectedMonth} onEdit={(kind, item) => setModal({ kind, item })} onDelete={deleteRow} onAdd={() => openAdd(addKind)} />}
        <footer className="page-footer"><ShieldCheck size={15} /><span>Your budget is stored locally. Connect Google Drive for an optional backup. Browser data can be cleared or lost with your device.</span><button onClick={() => downloadBackup(budget)}>Download a backup</button></footer>
      </div>
    </main>
    {modal && <ItemModal kind={modal.kind} item={modal.item} budget={budget} onClose={() => setModal(null)} onSave={item => { const key = modal.kind === 'earner' ? 'earners' : modal.kind === 'recurring' ? 'recurringExpenses' : modal.kind === 'expense' ? 'adHocExpenses' : 'investments'; const arr = budget[key] as Row[]; const next = modal.item ? arr.map(x => x.id === item.id ? item : x) : [...arr, item]; patchBudget({ [key]: next } as Partial<Budget>); setModal(null) }} />}
    {helpOpen && <HelpDialog onClose={() => { setHelpOpen(false); helpTriggerRef.current?.focus() }} />}
    <input ref={importRef} className="hidden" type="file" accept="application/json,.json" onChange={e => importFile(e.target.files?.[0])} />
  </div></FinancialPrivacyContext.Provider>
}

function PrivacyNote() { return <div className="privacy-note"><LockKeyhole size={16} /><span><strong>Private by default.</strong> Your budget is saved in this browser. If you connect Google Drive, a copy is saved in your Drive; the app does not store your budget on its server. <a href="/privacy.html">Read the privacy policy</a>.</span></div> }
function ThemeToggle({ theme, onToggle, className = '' }: { theme: 'light' | 'dark'; onToggle: () => void; className?: string }) { const label = theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'; return <button className={`icon-button theme-toggle ${className}`} onClick={onToggle} aria-label={label} title={label}>{theme === 'light' ? <Moon size={17} /> : <Sun size={17} />}</button> }
function DriveBackupPanel({ status, busy, connected, onSync, onDisconnect, compact = false }: { status: string; busy: boolean; connected: boolean; onSync: () => void; onDisconnect: () => void; compact?: boolean }) {
  return <section className={`drive-backup-panel ${compact ? 'compact' : ''}`} aria-label="Google Drive backup">
    <div className="drive-backup-heading"><Cloud size={16} /><strong>Google Drive</strong><span>{connected ? 'Connected this session' : 'Optional backup'}</span></div>
    <p aria-live="polite">{status}</p>
    <div className="drive-backup-actions"><button className="drive-sync-button" onClick={onSync} disabled={busy}>{busy ? 'Syncing…' : connected ? 'Sync now' : 'Connect & sync'}</button>{connected && <button className="drive-disconnect-button" onClick={onDisconnect} disabled={busy}>Disconnect</button>}</div>
  </section>
}
function HelpDialog({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return <div className="modal-backdrop help-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <section className="modal-card help-card" role="dialog" aria-modal="true" aria-labelledby="help-title">
      <div className="modal-heading"><div><span className="eyebrow">HOME BUDGET GUIDE</span><h2 id="help-title">Get to know your budget</h2></div><button autoFocus className="icon-button" onClick={onClose} aria-label="Close help guide"><X size={19} /></button></div>
      <div className="help-scroll">
        <p className="help-intro">Plan household income, spending, and investments month by month. Your budget is saved in this browser, so there’s no account to create.</p>
        <div className="help-sections">
          <section className="help-section"><span className="help-number">01</span><div><h3>Start with your household income</h3><p>Open <strong>Household income</strong> and add each regular income source with its monthly amount. The overview uses these entries to calculate your available balance.</p></div></section>
          <section className="help-section"><span className="help-number">02</span><div><h3>Add regular bills and everyday expenses</h3><p>Use <strong>Recurring expenses</strong> for bills that repeat, choosing how often they occur and their start date. Use <strong>One-off expenses</strong> for individual purchases. Categories you’ve used before appear as suggestions; choose one or type a new category.</p></div></section>
          <section className="help-section"><span className="help-number">03</span><div><h3>Plan investments</h3><p>Add a one-time contribution or set an investment to recur, such as a monthly SIP or insurance contribution. Recurring contributions are included in the months they’re scheduled.</p></div></section>
          <section className="help-section"><span className="help-number">04</span><div><h3>Review your overview</h3><p>Use the month controls to move between months. The overview shows income, regular spending, investments, and remaining balance, plus monthly spending trends, highest and lowest spend months, and category totals.</p></div></section>
          <section className="help-section"><span className="help-number">05</span><div><h3>Explore the yearly plan</h3><p>Open <strong>Yearly plan</strong> to compare monthly totals. Select a month name to see that month’s income, expenses, investments, and category breakdown.</p></div></section>
          <section className="help-section"><span className="help-number">06</span><div><h3>Keep a backup</h3><p>Use <strong>Backup</strong> or <strong>Download backup</strong> to save a restorable copy. Connect Google Drive for an optional backup in your account. <strong>Export Excel</strong> creates a spreadsheet for the selected year. Use <strong>Import backup</strong> to restore a JSON backup.</p></div></section>
        </div>
        <div className="help-privacy"><LockKeyhole size={17} /><p><strong>Your budget stays local unless you connect Drive.</strong> If enabled, a backup is uploaded to your Google Drive. The app does not store the budget on its server. Browser data can still be cleared or lost with the device.</p></div>
      </div>
      <div className="help-footer"><span>Tip: use the sun/moon button to switch between light and dark mode.</span><button className="button primary" onClick={onClose}>Got it</button></div>
    </section>
  </div>
}
function SummaryCard({ label, amount, currency, icon, tone, detail }: { label: string; amount: number; currency: string; icon: React.ReactNode; tone: string; detail: string }) {
  const masked = useContext(FinancialPrivacyContext)
  return <div className="summary-card"><div className="summary-top"><span>{label}</span><span className={`summary-icon ${tone}`}>{icon}</span></div><strong className={!masked && amount < 0 ? 'negative' : ''}>{money(amount, currency, masked)}</strong><small>{detail}</small></div>
}
function Breakdown({ label, amount, currency }: { label: string; amount: number; currency: string }) {
  const masked = useContext(FinancialPrivacyContext)
  return <div className="breakdown-row"><span>{label}</span><strong>{money(amount, currency, masked)}</strong></div>
}

function CategorySpendPanel({ totals, currency }: { totals: CategoryTotal[]; currency: string }) {
  const masked = useContext(FinancialPrivacyContext)
  const total = totals.reduce((sum, item) => sum + item.amountCents, 0)
  return <section className="panel category-spend-panel"><div className="panel-heading"><div><h2>Spending by category</h2><p>Regular expenses for the selected month</p></div><strong className="category-grand-total">{money(total, currency, masked)}</strong></div>{totals.length ? <div className="category-spend-list">{totals.map(item => <div className="category-spend-row" key={item.category}><div className="category-spend-label"><strong>{item.category}</strong><span>{money(item.amountCents, currency, masked)}<small>{masked ? '' : total ? ` · ${Math.round(item.amountCents / total * 100)}%` : ''}</small></span></div><div className="category-bar"><span style={{ width: masked ? '0%' : `${total ? item.amountCents / total * 100 : 0}%` }} /></div></div>)}</div> : <p className="category-empty">Add a recurring or one-off expense to see category totals here.</p>}</section>
}

function MonthlySpendingPanel({ summaries, year, currency }: { summaries: MonthSummary[]; year: number; currency: string }) {
  const masked = useContext(FinancialPrivacyContext)
  const width = 760, height = 245, left = 60, right = 16, top = 14, bottom = 38
  const plotWidth = width - left - right, plotHeight = height - top - bottom
  const maxSpend = Math.max(1, ...summaries.map(item => item.regular))
  const points = summaries.map((summary, index) => ({
    x: left + (summaries.length < 2 ? plotWidth / 2 : index * plotWidth / (summaries.length - 1)),
    y: top + plotHeight * (1 - summary.regular / maxSpend),
    summary,
    index,
  }))
  const line = points.map(point => `${point.x},${point.y}`).join(' ')
  const highest = summaries.reduce((best, item, index) => item.regular > summaries[best].regular ? index : best, 0)
  const lowest = summaries.reduce((best, item, index) => item.regular < summaries[best].regular ? index : best, 0)
  const monthLabel = (index: number) => new Date(year, index, 1).toLocaleDateString(undefined, { month: 'short' })
  const compactMoney = (cents: number) => {
    try { return new Intl.NumberFormat(undefined, { style: 'currency', currency, notation: 'compact', maximumFractionDigits: 1 }).format(cents / 100) }
    catch { return `${currency} ${(cents / 100).toLocaleString()}` }
  }
  return <section className="panel monthly-spending-panel"><div className="panel-heading"><div><h2>Monthly spending trend</h2><p>Recurring and one-off expenses in {year}</p></div>{!masked && <span className="chart-legend"><i /> Spending</span>}</div>
    {masked ? <div className="financials-hidden-note" role="status"><EyeOff size={16} /> Spending details are hidden</div> : <svg className="spend-chart-svg" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Monthly household spending during ${year}`}>
      {[0, 1, 2, 3, 4].map(tick => { const value = maxSpend * (1 - tick / 4), y = top + plotHeight * tick / 4; return <g key={tick}><line className="chart-grid" x1={left} y1={y} x2={width - right} y2={y} /><text className="chart-axis-label" x={left - 9} y={y + 3} textAnchor="end">{compactMoney(value)}</text></g> })}
      <polyline className="spend-line" points={line} />
      {points.map(point => <g key={point.index}><circle className="spend-point" cx={point.x} cy={point.y} r="4"><title>{monthLabel(point.index)}: {money(point.summary.regular, currency)} spent; {money(point.summary.balance, currency)} remaining</title></circle><text className="chart-month-label" x={point.x} y={height - 9} textAnchor="middle">{monthLabel(point.index)}</text></g>)}
    </svg>}
    {!masked && <div className="spending-extremes"><SpendingExtreme label="Most spent" month={monthLabel(highest)} spent={summaries[highest].regular} balance={summaries[highest].balance} currency={currency} tone="high" /><SpendingExtreme label="Least spent" month={monthLabel(lowest)} spent={summaries[lowest].regular} balance={summaries[lowest].balance} currency={currency} tone="low" /></div>}
  </section>
}

function SpendingExtreme({ label, month, spent, balance, currency, tone }: { label: string; month: string; spent: number; balance: number; currency: string; tone: string }) {
  return <div className={`spending-extreme ${tone}`}><span className="extreme-caption">{label}</span><strong className="extreme-month">{month}</strong><div className="extreme-metrics"><div><span>Spent</span><strong>{money(spent, currency)}</strong></div><div><span>Balance</span><strong className={balance < 0 ? 'negative' : ''}>{money(balance, currency)}</strong></div></div></div>
}

function YearMonthBreakout({ budget, year, month, onClose }: { budget: Budget; year: number; month: number; onClose: () => void }) {
  const masked = useContext(FinancialPrivacyContext)
  const ym = `${year}-${String(month + 1).padStart(2, '0')}`
  const summary = summarizeMonth(budget, year, month)
  const categories = summarizeExpensesByCategory(budget, year, month)
  const expenses = [
    ...budget.recurringExpenses.filter(item => occursInMonth(item, year, month)).map(item => ({ id: item.id, name: item.name, category: item.category, type: 'Recurring' as const, amountCents: item.amountCents })),
    ...budget.adHocExpenses.filter(item => item.date.slice(0, 7) === ym).map(item => ({ id: item.id, name: item.name, category: item.category, type: 'One-off' as const, amountCents: item.amountCents })),
  ]
  const investments = budget.investments.filter(item => investmentOccursInMonth(item, year, month))
  return <section className="panel month-breakout-panel" id="year-month-breakout"><div className="panel-heading"><div><span className="eyebrow">MONTH DETAIL</span><h2>{monthName(ym)} spending breakout</h2><p>Regular expenses and investments shown separately</p></div><button className="button secondary close-breakout" onClick={onClose}><X size={14} /> Close</button></div>
    <div className="month-breakout-metrics"><BreakoutMetric label="Regular expenses" amount={summary.regular} currency={budget.currency} /><BreakoutMetric label="Investments" amount={summary.investments} currency={budget.currency} /><BreakoutMetric label="Total outflows" amount={summary.outflows} currency={budget.currency} /><BreakoutMetric label="Remaining balance" amount={summary.balance} currency={budget.currency} /></div>
    <div className="month-breakout-categories"><h3>Expenses by category</h3>{categories.length ? <div className="breakout-category-list">{categories.map(item => <div className="breakout-category" key={item.category}><span>{item.category}</span><strong>{money(item.amountCents, budget.currency, masked)}</strong></div>)}</div> : <p>No regular expenses recorded for this month.</p>}</div>
    <div className="month-breakout-lists"><BreakoutList title="Expenses" rows={expenses} currency={budget.currency} empty="No recurring or one-off expenses due." /><BreakoutList title="Investments" rows={investments.map(item => ({ id: item.id, name: item.name, category: item.category || item.notes || '', type: item.recurrence ? 'Recurring' : 'One-time', amountCents: item.amountCents }))} currency={budget.currency} empty="No investment contributions due." /></div>
  </section>
}

function BreakoutMetric({ label, amount, currency }: { label: string; amount: number; currency: string }) {
  const masked = useContext(FinancialPrivacyContext)
  return <div className="breakout-metric"><span>{label}</span><strong className={!masked && label === 'Remaining balance' && amount < 0 ? 'negative' : ''}>{money(amount, currency, masked)}</strong></div>
}

function BreakoutList({ title, rows, currency, empty }: { title: string; rows: { id: string; name: string; category: string; type: string; amountCents: number }[]; currency: string; empty: string }) {
  const masked = useContext(FinancialPrivacyContext)
  return <div className="breakout-list-group"><div className="breakout-list-heading"><h3>{title}</h3><strong>{money(rows.reduce((sum, row) => sum + row.amountCents, 0), currency, masked)}</strong></div>{rows.length ? rows.map(row => <div className="breakout-entry" key={row.id}><div><strong>{row.name}</strong><span>{row.category ? `${row.type} · ${row.category}` : row.type}</span></div><strong>{money(row.amountCents, currency, masked)}</strong></div>) : <p className="breakout-empty">{empty}</p>}</div>
}

function ExpenseCategoryPicker({ categories, value, onChange }: { categories: string[]; value: string; onChange: (value: string) => void }) {
  const [custom, setCustom] = useState(() => categories.length === 0 || (Boolean(value) && !categories.includes(value)))
  return <label className="field-label">Category
    <select required={!custom} value={custom ? '__new_category__' : value} onChange={event => {
      if (event.target.value === '__new_category__') { setCustom(true); onChange('') }
      else { setCustom(false); onChange(event.target.value) }
    }}>
      <option value="" disabled>Choose a category</option>
      {categories.map(category => <option key={category} value={category}>{category}</option>)}
      <option value="__new_category__">Add a new category…</option>
    </select>
    {custom && <input autoFocus value={value} onChange={event => onChange(event.target.value)} placeholder="Enter a new category" required />}
  </label>
}

function ListView({ page, budget, month, onEdit, onDelete, onAdd }: { page: Page; budget: Budget; month: string; onEdit: (kind: Kind, row: Row) => void; onDelete: (kind: Kind, row: Row) => void; onAdd: () => void }) {
  const masked = useContext(FinancialPrivacyContext)
  const [year, m] = month.split('-').map(Number)
  const kind: Kind = page === 'income' ? 'earner' : page === 'recurring' ? 'recurring' : page === 'expenses' ? 'expense' : 'investment'
  const sourceRows: Row[] = page === 'income' ? budget.earners : page === 'recurring' ? budget.recurringExpenses : page === 'expenses' ? budget.adHocExpenses.filter(x => x.date.slice(0, 7) === month) : budget.investments.filter(x => investmentOccursInMonth(x, year, m - 1))
  const rows = useMemo(() => [...sourceRows].sort((a, b) => a.name.localeCompare(b.name)), [sourceRows])
  const emptyText = page === 'income' ? 'Add the income sources that support your household.' : page === 'recurring' ? 'Add bills and subscriptions to see when they’re due.' : page === 'expenses' ? `No one-off expenses for ${monthName(month)} yet.` : `No investment contributions due in ${monthName(month)} yet.`
  const addLabel = page === 'income' ? 'Add earner' : page === 'recurring' ? 'Add recurring expense' : page === 'expenses' ? 'Add expense' : 'Add investment'
  return <section className="panel list-panel"><div className="panel-heading"><div><h2>{page === 'income' ? 'Income sources' : page === 'recurring' ? 'Recurring expenses' : page === 'expenses' ? `Expenses · ${monthName(month)}` : `Contributions due · ${monthName(month)}`}</h2><p>{page === 'recurring' || page === 'investments' ? 'Recurring items appear in each month they fall due.' : page === 'income' ? 'Monthly income from each earner.' : 'Entries for the selected month.'}</p></div><span className="count-badge">{rows.length} {rows.length === 1 ? 'item' : 'items'}</span></div>{rows.length === 0 ? <div className="empty-state"><div className="empty-icon">{page === 'income' ? <Users size={22} /> : page === 'recurring' ? <CalendarDays size={22} /> : page === 'expenses' ? <CreditCard size={22} /> : <Landmark size={22} />}</div><h3>Nothing here just yet</h3><p>{emptyText}</p><button className="button secondary" onClick={onAdd}><Plus size={16} />{addLabel}</button></div> : <div className="table-scroll"><table className="budget-table"><thead><tr>{page === 'income' ? <><th>Name</th><th>Source</th><th>Monthly income</th><th /></> : page === 'recurring' ? <><th>Expense</th><th>Category</th><th>Frequency</th><th>Due months</th><th>Amount</th><th /></> : page === 'expenses' ? <><th>Expense</th><th>Category</th><th>Date</th><th>Amount</th><th /></> : <><th>Investment</th><th>Category / notes</th><th>Schedule</th><th>Amount</th><th /></>}</tr></thead><tbody>{rows.map(row => <tr key={row.id}>{page === 'income' && 'monthlyCents' in row ? <><td><strong>{row.name}</strong></td><td>{row.source || '—'}</td><td className="amount-cell">{money(row.monthlyCents, budget.currency, masked)}</td></> : page === 'recurring' && 'startDate' in row ? <><td><strong>{row.name}</strong></td><td>{row.category || '—'}</td><td><span className="frequency-pill">{row.recurrence === 'custom' ? `Every ${row.intervalMonths} months` : RECURRENCES.find(x => x.value === row.recurrence)?.label}</span></td><td>{displayDate(row.startDate)}{row.endDate ? ` – ${displayDate(row.endDate)}` : ''}</td><td className="amount-cell">{money(row.amountCents, budget.currency, masked)}</td></> : page === 'expenses' && 'date' in row && 'category' in row ? <><td><strong>{row.name}</strong></td><td>{row.category || '—'}</td><td>{displayDate(row.date)}</td><td className="amount-cell">{money(row.amountCents, budget.currency, masked)}</td></> : page === 'investments' && 'date' in row ? <><td><strong>{row.name}</strong></td><td>{('category' in row && row.category) || ('notes' in row && row.notes) || '—'}</td><td>{'recurrence' in row && row.recurrence ? <><span className="frequency-pill">{row.recurrence === 'custom' ? `Every ${row.intervalMonths} months` : RECURRENCES.find(x => x.value === row.recurrence)?.label}</span><div className="table-subtext">From {displayDate(row.date)}{('endDate' in row && row.endDate) ? ` · until ${displayDate(row.endDate)}` : ''}</div></> : displayDate(row.date)}</td><td className="amount-cell">{money(row.amountCents, budget.currency, masked)}</td></> : null}<td><div className="row-actions"><button className="icon-button" onClick={() => onEdit(kind, row)} aria-label={`Edit ${row.name}`}><Pencil size={15} /></button><button className="icon-button danger-action" onClick={() => onDelete(kind, row)} aria-label={`Remove ${row.name}`}><Trash2 size={15} /></button></div></td></tr>)}</tbody></table></div>}</section>
}

function ItemModal({ kind, item, budget, onClose, onSave }: { kind: Kind; item?: Row; budget: Budget; onClose: () => void; onSave: (item: Row) => void }) {
  const masked = useContext(FinancialPrivacyContext)
  const initial = useMemo(() => item as Partial<Earner & RecurringExpense & AdHocExpense & Investment> | undefined, [item])
  const [name, setName] = useState(initial?.name ?? '')
  const [amount, setAmount] = useState(initial && 'amountCents' in initial ? String((initial.amountCents ?? 0) / 100) : initial && 'monthlyCents' in initial ? String((initial.monthlyCents ?? 0) / 100) : '')
  const [category, setCategory] = useState(initial && 'category' in initial ? initial.category ?? '' : '')
  const [source, setSource] = useState(initial && 'source' in initial ? initial.source ?? '' : '')
  const [date, setDate] = useState(initial && 'date' in initial ? initial.date ?? today() : today())
  const [recurrence, setRecurrence] = useState<RecurringExpense['recurrence']>(initial && 'recurrence' in initial ? initial.recurrence! : 'monthly')
  const [interval, setInterval] = useState(initial && 'intervalMonths' in initial ? String(initial.intervalMonths) : '1')
  const [startDate, setStartDate] = useState(initial && 'startDate' in initial ? initial.startDate ?? today() : today())
  const [endDate, setEndDate] = useState(initial && 'endDate' in initial ? initial.endDate ?? '' : '')
  const [notes, setNotes] = useState(initial && 'notes' in initial ? initial.notes ?? '' : '')
  const [investmentRecurring, setInvestmentRecurring] = useState(initial && 'recurrence' in initial ? Boolean(initial.recurrence) : false)
  const [error, setError] = useState('')
  const expenseCategories = useMemo(() => [...new Set([...budget.recurringExpenses.map(expense => expense.category), ...budget.adHocExpenses.map(expense => expense.category)].map(category => category.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [budget.recurringExpenses, budget.adHocExpenses])
  const title = `${item ? 'Edit' : 'Add'} ${kind === 'earner' ? 'earner' : kind === 'recurring' ? 'recurring expense' : kind === 'expense' ? 'one-off expense' : 'investment'}`
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    try {
      if (!name.trim()) throw new Error('Add a name to continue.')
      const cents = moneyToCents(amount), id = item?.id ?? uid()
      const months = recurrence === 'custom' ? Number(interval) : RECURRENCES.find(r => r.value === recurrence)!.months
      if (kind === 'earner') onSave({ id, name: name.trim(), source: source.trim(), monthlyCents: cents })
      else if (kind === 'recurring') {
        if (!category.trim()) throw new Error('Choose or add a category.')
        if (!Number.isInteger(months) || months < 1 || months > 120) throw new Error('Choose an interval from 1 to 120 months.')
        if (!startDate || (endDate && endDate < startDate)) throw new Error('Choose valid start and end dates.')
        onSave({ id, name: name.trim(), amountCents: cents, category: category.trim(), recurrence, intervalMonths: months, startDate, ...(endDate ? { endDate } : {}) })
      } else if (kind === 'expense') {
        if (!category.trim()) throw new Error('Choose or add a category.')
        if (!date) throw new Error('Choose a date.')
        onSave({ id, name: name.trim(), amountCents: cents, category: category.trim(), date })
      } else {
        if (!date || (investmentRecurring && endDate && endDate < date)) throw new Error('Choose valid contribution dates.')
        if (investmentRecurring && (!Number.isInteger(months) || months < 1 || months > 120)) throw new Error('Choose an interval from 1 to 120 months.')
        onSave({ id, name: name.trim(), amountCents: cents, date, ...(category.trim() ? { category: category.trim() } : {}), ...(notes.trim() ? { notes: notes.trim() } : {}), ...(investmentRecurring ? { recurrence, intervalMonths: months, ...(endDate ? { endDate } : {}) } : {}) })
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Check the fields and try again.') }
  }
  return <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}><form className="modal-card" onSubmit={submit}>
    <div className="modal-heading"><div><span className="eyebrow">{item ? 'MAKE A CHANGE' : 'ADD TO YOUR BUDGET'}</span><h2>{title}</h2></div><button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={19} /></button></div>
    <label className="field-label">{kind === 'earner' ? 'Earner name' : kind === 'investment' ? 'Investment name' : 'Expense name'}<input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder={kind === 'earner' ? 'e.g. Alex' : kind === 'recurring' ? 'e.g. Rent' : kind === 'expense' ? 'e.g. Car repair' : 'e.g. Monthly SIP'} /></label>
    {kind === 'investment' && <label className="field-label">Contribution type<select value={investmentRecurring ? 'recurring' : 'once'} onChange={e => setInvestmentRecurring(e.target.value === 'recurring')}><option value="once">One-time</option><option value="recurring">Recurring contribution</option></select></label>}
    <div className="form-grid"><label className="field-label">{kind === 'earner' ? 'Monthly income' : kind === 'investment' && investmentRecurring ? 'Amount per contribution' : 'Amount'}<div className="amount-input"><span>{budget.currency}</span><input type={masked ? 'password' : 'number'} min={masked ? undefined : '0'} step={masked ? undefined : '0.01'} inputMode="decimal" required value={amount} onChange={e => setAmount(e.target.value)} placeholder="0.00" /></div></label>{kind === 'earner' ? <label className="field-label">Source / description<input value={source} onChange={e => setSource(e.target.value)} placeholder="e.g. Salary" /></label> : kind === 'recurring' || kind === 'expense' ? <ExpenseCategoryPicker categories={expenseCategories} value={category} onChange={setCategory} /> : <label className="field-label">Category <span className="optional">optional</span><input value={category} onChange={e => setCategory(e.target.value)} placeholder="e.g. SIP, Insurance" /></label>}</div>
    {kind === 'recurring' && <><label className="field-label">How often?<select value={recurrence} onChange={e => setRecurrence(e.target.value as RecurringExpense['recurrence'])}>{RECURRENCES.map(x => <option key={x.value} value={x.value}>{x.label}</option>)}</select></label>{recurrence === 'custom' && <label className="field-label">Repeat every <span className="inline-control"><input type="number" min="1" max="120" value={interval} onChange={e => setInterval(e.target.value)} /> months</span></label>}<div className="form-grid"><label className="field-label">Start date<input type="date" value={startDate} onChange={e => setStartDate(e.target.value)} /></label><label className="field-label">End date <span className="optional">optional</span><input type="date" value={endDate} onChange={e => setEndDate(e.target.value)} /></label></div></>}
    {kind === 'investment' && investmentRecurring && <><label className="field-label">How often?<select value={recurrence} onChange={e => setRecurrence(e.target.value as RecurringExpense['recurrence'])}>{RECURRENCES.map(x => <option key={x.value} value={x.value}>{x.label}</option>)}</select></label>{recurrence === 'custom' && <label className="field-label">Repeat every <span className="inline-control"><input type="number" min="1" max="120" value={interval} onChange={e => setInterval(e.target.value)} /> months</span></label>}<div className="form-grid"><label className="field-label">First contribution<input type="date" value={date} onChange={e => setDate(e.target.value)} /></label><label className="field-label">End date <span className="optional">optional</span><input type="date" value={endDate} onChange={e => setEndDate(e.target.value)} /></label></div></>}
    {(kind === 'expense' || (kind === 'investment' && !investmentRecurring)) && <label className="field-label">Date<input type="date" value={date} onChange={e => setDate(e.target.value)} /></label>}
    {kind === 'investment' && <label className="field-label">Notes <span className="optional">optional</span><textarea value={notes} onChange={e => setNotes(e.target.value)} rows={2} placeholder="A note to help you remember" /></label>}
    {error && <p className="error-text form-error">{error}</p>}<div className="modal-footer"><button type="button" className="button secondary" onClick={onClose}>Cancel</button><button type="submit" className="button primary"><Check size={16} />{item ? 'Save changes' : 'Add to budget'}</button></div>
  </form></div>
}
