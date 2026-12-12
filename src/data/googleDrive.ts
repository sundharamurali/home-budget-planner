import { validateBudget, type Budget } from '../domain/budget'

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file'
const DRIVE_API = 'https://www.googleapis.com/drive/v3'
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3'
const BACKUP_FOLDER_NAME = 'Home Budget'
const BACKUP_FILE_NAME = 'Home Budget Backup.json'

type GoogleCodeResponse = { code?: string; error?: string }
type GoogleIdentity = {
  accounts: {
    oauth2: {
      initCodeClient: (options: {
        client_id: string
        scope: string
        ux_mode: 'popup'
        select_account: boolean
        callback: (response: GoogleCodeResponse) => void
        error_callback: (error: { type?: string }) => void
      }) => { requestCode: () => void }
      revoke: (token: string, callback: () => void) => void
    }
  }
}

declare global {
  interface Window { google?: GoogleIdentity }
}

export type DriveAccess = { accessToken: string; expiresAt: number }
export type DriveBackupReference = { folderId: string; fileId: string; version: string }
export type DriveBackup = { budget: Budget; reference: DriveBackupReference; modifiedTime?: string }

export class DriveAuthorizationError extends Error {}
export class DriveConflictError extends Error {}

let identityScriptPromise: Promise<void> | null = null

function loadGoogleIdentity(): Promise<void> {
  if (window.google?.accounts.oauth2) return Promise.resolve()
  if (!identityScriptPromise) {
    identityScriptPromise = new Promise<void>((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>('script[data-google-identity]')
      const script = existing ?? document.createElement('script')
      script.src = 'https://accounts.google.com/gsi/client'
      script.async = true
      script.defer = true
      script.dataset.googleIdentity = 'true'
      script.onload = () => resolve()
      script.onerror = () => reject(new Error('Could not load Google authorization. Check your connection and try again.'))
      if (!existing) document.head.appendChild(script)
    }).catch(error => {
      identityScriptPromise = null
      throw error
    })
  }
  return identityScriptPromise!
}

async function exchangeAuthorizationCode(code: string, clientId: string): Promise<DriveAccess> {
  const response = await fetch('/api/google/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XmlHttpRequest' },
    body: JSON.stringify({ code, clientId }),
    cache: 'no-store',
  })
  if (!response.ok) throw new Error(response.status === 503 ? 'Google Drive is not configured on the deployment yet.' : 'Google authorization failed. Please reconnect and try again.')
  const result = await response.json() as { accessToken?: string; expiresIn?: number }
  if (!result.accessToken || !result.expiresIn) throw new Error('Google did not provide a usable Drive access token.')
  return { accessToken: result.accessToken, expiresAt: Date.now() + result.expiresIn * 1000 }
}

export async function requestDriveAccess(): Promise<DriveAccess> {
  const clientId = (import.meta as ImportMeta & { env: Record<string, string | undefined> }).env.VITE_GOOGLE_CLIENT_ID?.trim()
  if (!clientId || clientId.startsWith('replace-with-')) throw new Error('Add your Google OAuth client ID to the local environment first.')
  await loadGoogleIdentity()
  return new Promise((resolve, reject) => {
    const client = window.google!.accounts.oauth2.initCodeClient({
      client_id: clientId,
      scope: DRIVE_SCOPE,
      ux_mode: 'popup',
      select_account: true,
      callback: response => {
        if (!response.code) {
          reject(new Error(response.error ? 'Google authorization was not completed.' : 'Google did not return an authorization code.'))
          return
        }
        exchangeAuthorizationCode(response.code, clientId).then(resolve, reject)
      },
      error_callback: error => reject(new Error(error.type === 'popup_closed' ? 'Google authorization was cancelled.' : 'Could not open Google authorization. Please try again.')),
    })
    client.requestCode()
  })
}

export function revokeDriveAccess(accessToken: string): void {
  const revoke = window.google?.accounts.oauth2.revoke
  if (revoke) revoke(accessToken, () => undefined)
}

type DriveFile = { id: string; name: string; mimeType: string; version?: string; modifiedTime?: string }

async function driveRequest<T>(accessToken: string, url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${accessToken}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers },
    cache: 'no-store',
  })
  if (response.status === 401) throw new DriveAuthorizationError('Google Drive access expired. Reconnect to continue syncing.')
  if (response.status === 403) throw new Error('Google Drive denied access. Confirm the Drive API and drive.file permission are enabled.')
  if (response.status === 404) throw new DriveConflictError('The Drive backup was removed or changed elsewhere. Sync again to choose a copy.')
  if (!response.ok) throw new Error(`Google Drive request failed (${response.status}). Please try again.`)
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

function queryFiles(accessToken: string, query: string): Promise<{ files?: DriveFile[] }> {
  const params = new URLSearchParams({ q: query, spaces: 'drive', pageSize: '100', fields: 'files(id,name,mimeType,version,modifiedTime)' })
  return driveRequest(accessToken, `${DRIVE_API}/files?${params}`)
}

function quoteDriveValue(value: string): string { return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'") }

async function findFolder(accessToken: string): Promise<DriveFile | null> {
  const name = quoteDriveValue(BACKUP_FOLDER_NAME)
  const result = await queryFiles(accessToken, `name = '${name}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`)
  return result.files?.[0] ?? null
}

async function ensureFolder(accessToken: string): Promise<string> {
  const folder = await findFolder(accessToken)
  if (folder) return folder.id
  const created = await driveRequest<DriveFile>(accessToken, `${DRIVE_API}/files?fields=id,name,mimeType`, {
    method: 'POST', body: JSON.stringify({ name: BACKUP_FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' }),
  })
  return created.id
}

async function findBackupFile(accessToken: string, folderId: string): Promise<DriveFile | null> {
  const folder = quoteDriveValue(folderId)
  const name = quoteDriveValue(BACKUP_FILE_NAME)
  const result = await queryFiles(accessToken, `'${folder}' in parents and name = '${name}' and trashed = false`)
  return result.files?.[0] ?? null
}

export async function readDriveBackup(accessToken: string): Promise<DriveBackup | null> {
  const folder = await findFolder(accessToken)
  if (!folder) return null
  const file = await findBackupFile(accessToken, folder.id)
  if (!file) return null
  const content = await fetch(`${DRIVE_API}/files/${encodeURIComponent(file.id)}?alt=media`, {
    headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store',
  })
  if (content.status === 401) throw new DriveAuthorizationError('Google Drive access expired. Reconnect to continue syncing.')
  if (!content.ok) throw new Error('Could not read the Home Budget backup from Google Drive.')
  let budget: Budget
  try { budget = validateBudget(await content.json()) }
  catch { throw new Error('The Home Budget file in Google Drive is not a valid backup. Your local budget was left unchanged.') }
  return { budget, reference: { folderId: folder.id, fileId: file.id, version: file.version ?? '' }, modifiedTime: file.modifiedTime }
}

async function uploadContent(accessToken: string, fileId: string, budget: Budget): Promise<DriveFile> {
  const params = new URLSearchParams({ uploadType: 'media', fields: 'id,name,mimeType,version,modifiedTime' })
  return driveRequest(accessToken, `${DRIVE_UPLOAD_API}/files/${encodeURIComponent(fileId)}?${params}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(budget),
  })
}

export async function writeDriveBackup(accessToken: string, budget: Budget, expected: DriveBackupReference | null): Promise<DriveBackupReference> {
  if (expected) {
    const current = await driveRequest<DriveFile>(accessToken, `${DRIVE_API}/files/${encodeURIComponent(expected.fileId)}?fields=id,name,mimeType,version,modifiedTime`)
    if (current.version !== expected.version) throw new DriveConflictError('The Drive backup changed on another device. Choose Sync now to compare the copies before replacing either one.')
    const updated = await uploadContent(accessToken, expected.fileId, budget)
    return { ...expected, version: updated.version ?? current.version ?? '' }
  }

  const folderId = await ensureFolder(accessToken)
  const existing = await findBackupFile(accessToken, folderId)
  if (existing) throw new DriveConflictError('A Drive backup appeared while syncing. Choose Sync now to compare the copies before replacing either one.')
  const metadata = await driveRequest<DriveFile>(accessToken, `${DRIVE_API}/files?fields=id,name,mimeType,version,modifiedTime`, {
    method: 'POST', body: JSON.stringify({ name: BACKUP_FILE_NAME, mimeType: 'application/json', parents: [folderId] }),
  })
  try {
    const uploaded = await uploadContent(accessToken, metadata.id, budget)
    return { folderId, fileId: metadata.id, version: uploaded.version ?? metadata.version ?? '' }
  } catch (error) {
    await driveRequest<void>(accessToken, `${DRIVE_API}/files/${encodeURIComponent(metadata.id)}`, { method: 'DELETE' }).catch(() => undefined)
    throw error
  }
}
