// ─────────────────────────────────────────────────────
// SHARED ROW CLIPBOARD
// Keeps test cases copied in one script available in every other script,
// across folders, plans and projects, after a refresh, and in other tabs.
// Stored in localStorage; falls back to memory if the copy is too big to store.
// Entries are tagged with the user who copied them, so a different account
// signing in on the same browser never sees them.
// ─────────────────────────────────────────────────────
import { getSessionUser, type TestCaseDetail } from './db'

export type RowClipItem = { type: 'case' | 'heading'; number: string; title: string; detail?: TestCaseDetail }

type Entry = { userId: string | null; items: RowClipItem[]; copiedAt: number }

const KEY = 'testra_row_clipboard'

// In-memory copy, used only when localStorage could not hold the entry (quota / blocked)
let _memoryOnly: Entry | null = null
// Bumped on every write/clear so a slow write can't resurrect a clipboard that was cleared after it started
let _seq = 0

function _parse(raw: string | null): Entry | null {
  if (!raw) return null
  try {
    const e = JSON.parse(raw)
    if (!e || !Array.isArray(e.items)) return null
    return { userId: e.userId ?? null, items: e.items, copiedAt: e.copiedAt ?? 0 }
  } catch { return null }
}

async function _itemsForCurrentUser(entry: Entry | null): Promise<RowClipItem[]> {
  if (!entry || entry.items.length === 0) return []
  const user = await getSessionUser()
  if (entry.userId && user && entry.userId !== user.id) return []
  return entry.items
}

/** Save copied rows so any script can paste them */
export async function writeSharedClipboard(items: RowClipItem[]): Promise<void> {
  const seq = ++_seq
  const user = await getSessionUser()
  if (seq !== _seq) return // cleared or overwritten while we were waiting
  const entry: Entry = { userId: user?.id ?? null, items, copiedAt: Date.now() }
  try {
    localStorage.setItem(KEY, JSON.stringify(entry))
    _memoryOnly = null
  } catch {
    // Too large for localStorage — keep it for this tab only, and drop any older stored copy
    _memoryOnly = entry
    try { localStorage.removeItem(KEY) } catch {}
  }
}

/** Forget the copied rows (called after a paste, matching the existing one-paste behaviour) */
export function clearSharedClipboard(): void {
  _seq++
  _memoryOnly = null
  try { localStorage.removeItem(KEY) } catch {}
}

/** Read the copied rows for the signed-in user ([] if none) */
export async function readSharedClipboard(): Promise<RowClipItem[]> {
  if (_memoryOnly) return _itemsForCurrentUser(_memoryOnly)
  let raw: string | null = null
  try { raw = localStorage.getItem(KEY) } catch {}
  return _itemsForCurrentUser(_parse(raw))
}

/** Get notified when another tab copies or pastes. Returns an unsubscribe function. */
export function subscribeSharedClipboard(onChange: (items: RowClipItem[]) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const handler = (e: StorageEvent) => {
    if (e.key !== KEY && e.key !== null) return // e.key === null means storage was cleared
    _memoryOnly = null
    _itemsForCurrentUser(_parse(e.newValue)).then(onChange)
  }
  window.addEventListener('storage', handler)
  return () => window.removeEventListener('storage', handler)
}
