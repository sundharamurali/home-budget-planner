import { validateBudget, type Budget } from '../domain/budget'

const DB_NAME = 'home-budget-local'
const STORE = 'budgets'
const KEY = 'current'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('This browser does not support local budget storage.'))
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(new Error('Could not open local budget storage.'))
  })
}

export async function readBudget(): Promise<Budget | null> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY)
    request.onsuccess = () => { try { resolve(request.result ? validateBudget(request.result) : null) } catch (error) { reject(error) } finally { db.close() } }
    request.onerror = () => { db.close(); reject(new Error('Could not read the locally saved budget.')) }
  })
}

export async function writeBudget(budget: Budget): Promise<void> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put({ ...budget, updatedAt: new Date().toISOString() }, KEY)
    tx.oncomplete = () => { db.close(); resolve() }
    tx.onerror = () => { db.close(); reject(new Error('Could not save locally. Check available browser storage.')) }
    tx.onabort = () => { db.close(); reject(new Error('Local save was interrupted.')) }
  })
}

export async function clearBudget(): Promise<void> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).delete(KEY)
    tx.oncomplete = () => { db.close(); resolve() }
    tx.onerror = () => { db.close(); reject(new Error('Could not clear the previous local budget.')) }
  })
}
