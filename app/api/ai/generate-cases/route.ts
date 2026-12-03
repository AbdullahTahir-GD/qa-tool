// ─────────────────────────────────────────────────────
// AI TEST CASE GENERATION (Google Gemini, free tier)
// Takes pasted document text and returns one-line test case titles.
// The Gemini key stays on the server (GEMINI_API_KEY); only signed-in
// Testra users can call this route.
// ─────────────────────────────────────────────────────
import { createClient } from '@supabase/supabase-js'

export const maxDuration = 60

const MAX_TEXT_CHARS = 500_000 // ~125k tokens; well inside Gemini's context window
const MAX_CASES = 200
const MAX_EXISTING = 2000
const MAX_REFINE_CASES = 300
const MAX_TITLE_CHARS = 2000

// Tried in order until one answers. Flash-Lite first: fast, generous free limits,
// and plenty for one-line titles; the bigger Flash model is often "high demand".
// Override with GEMINI_MODELS="model-a,model-b" in .env.local / Vercel.
const MODELS = (process.env.GEMINI_MODELS || 'gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.8-flash')
  .split(',').map(m => m.trim()).filter(Boolean)
const RETRYABLE = [404, 429, 500, 502, 503, 504]
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions'
const API_REVISION = '2026-05-20'

type Focus = 'positive' | 'negative' | 'edge'
const FOCUS_NAME: Record<Focus, string> = { positive: 'POSITIVE', negative: 'NEGATIVE', edge: 'EDGE' }
const FOCUS_DEF: Record<Focus, string> = {
  positive: 'POSITIVE = happy path: valid input and normal use, and the feature succeeds as intended.',
  negative: 'NEGATIVE = invalid or wrong input, errors, failures, missing data or no permission, and the system must refuse it or show an error.',
  edge: 'EDGE = boundaries and limits: exact minimum/maximum values, just below/above a limit, empty or very long values, special characters, unusual timing or sequences.',
}

/** Strict instruction for the ticked Include types (Positive / Negative / Edge cases) */
function focusRules(focus: Focus[]): string[] {
  const all: Focus[] = ['positive', 'negative', 'edge']
  const defs = all.map(f => `  ${FOCUS_DEF[f]}`)
  if (focus.length === all.length) {
    return ['- Test case types (cover all three, with a good balance):', ...defs]
  }
  const allowed = focus.map(f => FOCUS_NAME[f]).join(' and ')
  const banned = all.filter(f => !focus.includes(f)).map(f => FOCUS_NAME[f]).join(' or ')
  return [
    `- Test case types: write ONLY ${allowed} test cases. Do NOT write any ${banned} test cases.`,
    '  Type definitions:',
    ...defs,
    `  Before answering, check every line against these definitions and remove any line that is ${banned}.`,
  ]
}

function json(body: unknown, status = 200) {
  return Response.json(body, { status })
}

async function getUserId(request: Request): Promise<string | null> {
  const auth = request.headers.get('authorization') || ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!token || !url || !anon) return null
  const sb = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data, error } = await sb.auth.getUser(token)
  if (error || !data?.user) return null
  return data.user.id
}

/** count = a number the tester picked, or null for "Auto" (all the good ones) */
function buildPrompt(text: string, count: number | null, focus: Focus[], existing: string[], extra: string) {
  const howMany = count !== null
    ? [
        `Read the requirements / document below and write exactly ${count} test cases.`,
        '',
        'Rules:',
        `- Write exactly ${count} test cases, unless the extra instructions from the tester ask for a different number: then follow the extra instructions.`,
      ]
    : [
        'Read the requirements / document below and write the test cases it needs.',
        '',
        'Rules:',
        '- How many: if the extra instructions or the document itself ask for a specific number of test cases (e.g. "add 7 test cases"), write exactly that number.',
        `- Otherwise write ALL the meaningful test cases the document needs for good coverage: no filler, no near-duplicates, at most ${MAX_CASES}. A short document needs few cases; a long one needs more.`,
      ]
  const lines = [
    'You are a senior QA engineer writing manual test cases.',
    ...howMany,
    '- Each test case is ONE short line (a title only): no steps, no expected results, no numbering, no bullets.',
    '- Start each line with a verb, e.g. "Verify that…", "Check…", "Ensure…".',
    '- Each line must be specific to the document and test one thing.',
    '- Do not repeat or rephrase the same check twice.',
    ...focusRules(focus),
    '- Write in the same language as the document.',
  ]
  if (existing.length > 0) {
    lines.push('- The script ALREADY contains the test cases listed under EXISTING. Do not duplicate them.')
  }
  if (extra) lines.push('', 'Extra instructions from the tester:', extra)
  if (existing.length > 0) lines.push('', 'EXISTING:', ...existing.map(t => `- ${t}`))
  lines.push('', 'DOCUMENT:', '"""', text, '"""')
  return lines.join('\n')
}

function buildRefinePrompt(current: string[], instruction: string, doc: string) {
  const lines = [
    'You are a senior QA engineer editing a list of manual test cases.',
    'Apply the TESTER COMMAND to the CURRENT TEST CASES and return the complete updated list.',
    '',
    'Rules:',
    '- Follow the command exactly: it may ask to reword, shorten, remove, merge, split, reorder or add test cases.',
    '- Test cases the command does not affect must be returned unchanged, in their original order.',
    '- Each test case is ONE short line (a title only): no steps, no expected results, no numbering, no bullets.',
    '- Keep the same language as the current test cases unless the command says otherwise.',
    `- Return at most ${MAX_REFINE_CASES} test cases.`,
    '',
    'TESTER COMMAND:',
    instruction,
    '',
    'CURRENT TEST CASES:',
    ...current.map(t => `- ${t}`),
  ]
  if (doc) lines.push('', 'DOCUMENT (for context only):', '"""', doc, '"""')
  return lines.join('\n')
}

// Pull the model's text out of an Interactions API response (tolerant of shape differences)
function extractText(data: any): string {
  if (!data || typeof data !== 'object') return ''
  if (typeof data.output_text === 'string') return data.output_text
  const parts: string[] = []
  if (Array.isArray(data.steps)) {
    for (const step of data.steps) {
      if (step?.type && step.type !== 'model_output') continue
      const content = Array.isArray(step?.content) ? step.content : []
      for (const c of content) if (typeof c?.text === 'string' && (!c.type || c.type === 'text')) parts.push(c.text)
    }
  }
  if (parts.length === 0 && Array.isArray(data.outputs)) {
    for (const o of data.outputs) if (typeof o?.text === 'string') parts.push(o.text)
  }
  if (parts.length === 0 && Array.isArray(data.candidates)) {
    for (const p of data.candidates[0]?.content?.parts ?? []) if (typeof p?.text === 'string') parts.push(p.text)
  }
  return parts.join('')
}

function parseCases(raw: string): string[] {
  const tryParse = (s: string): string[] | null => {
    try {
      const v = JSON.parse(s)
      const arr = Array.isArray(v) ? v : Array.isArray(v?.cases) ? v.cases : null
      return arr ? arr.filter((x: unknown) => typeof x === 'string') : null
    } catch { return null }
  }
  let cases = tryParse(raw.trim())
  if (!cases) {
    // Strip ```json fences or surrounding prose
    const obj = raw.match(/\{[\s\S]*\}/)
    const arr = raw.match(/\[[\s\S]*\]/)
    cases = (obj && tryParse(obj[0])) || (arr && tryParse(arr[0])) || null
  }
  if (!cases) {
    // Last resort: treat each non-empty line as a case
    cases = raw.split('\n')
  }
  const seen = new Set<string>()
  const out: string[] = []
  for (const c of cases) {
    const t = c
      .replace(/^\s*(?:[-*•]|\d+[.)]|TC[-_ ]?\d+[:.)-]?)\s*/i, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_TITLE_CHARS)
    if (!t || t === '{' || t === '}' || t === '[' || t === ']') continue
    const key = t.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(t)
  }
  return out
}

type GeminiResult = { ok: true; text: string; status: string } | { ok: false; httpStatus: number; message: string }

async function callGemini(model: string, prompt: string, apiKey: string): Promise<GeminiResult> {
  const res = await fetch(GEMINI_URL, {
    method: 'POST',
    headers: {
      'x-goog-api-key': apiKey,
      'Content-Type': 'application/json',
      'Api-Revision': API_REVISION,
    },
    body: JSON.stringify({
      model,
      input: prompt,
      generation_config: { max_output_tokens: 32768 },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: { cases: { type: 'array', items: { type: 'string' } } },
          required: ['cases'],
        },
      },
    }),
  })
  const bodyText = await res.text()
  let data: any = null
  try { data = JSON.parse(bodyText) } catch {}
  if (!res.ok) {
    const message = data?.error?.message || bodyText.slice(0, 300) || res.statusText
    return { ok: false, httpStatus: res.status, message }
  }
  return { ok: true, text: extractText(data), status: String(data?.status ?? '') }
}

export async function POST(request: Request) {
  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) {
    return json({ error: 'AI is not set up yet: GEMINI_API_KEY is missing on the server.' }, 503)
  }

  const userId = await getUserId(request)
  if (!userId) return json({ error: 'Please sign in again.' }, 401)

  let body: any
  try { body = await request.json() } catch { return json({ error: 'Invalid request.' }, 400) }

  const text = typeof body?.text === 'string' ? body.text.trim() : ''
  if (text.length > MAX_TEXT_CHARS) {
    return json({ error: `The text is too long (${text.length.toLocaleString()} characters). Paste at most ${MAX_TEXT_CHARS.toLocaleString()} characters, e.g. one section at a time.` }, 400)
  }

  let prompt: string
  let count: number
  if (body?.mode === 'refine') {
    // ── Change existing suggestions according to the tester's command ──
    const current: string[] = (Array.isArray(body?.cases) ? body.cases : [])
      .filter((t: unknown): t is string => typeof t === 'string' && t.trim() !== '')
      .slice(0, MAX_REFINE_CASES)
      .map((t: string) => t.trim().slice(0, MAX_TITLE_CHARS))
    const instruction = typeof body?.instruction === 'string' ? body.instruction.trim() : ''
    if (current.length === 0) return json({ error: 'Tick at least one suggested test case to change.' }, 400)
    if (!instruction) return json({ error: 'Type what you want to change first.' }, 400)
    prompt = buildRefinePrompt(current, instruction, text)
    count = MAX_REFINE_CASES
  } else {
    if (!text) return json({ error: 'Type or paste the document / requirement text first.' }, 400)
    // A number 1–50 = exactly that many; anything else (empty / "auto") = all the good ones
    const picked = Math.round(Number(body?.count))
    const exact = Number.isFinite(picked) && picked >= 1 ? Math.min(MAX_CASES, picked) : null
    count = MAX_CASES // only a safety cap: extra instructions may ask for a different number than the box
    const focusIn: unknown[] = Array.isArray(body?.focus) ? body.focus : []
    let focus = focusIn.filter((f): f is Focus => f === 'positive' || f === 'negative' || f === 'edge')
    if (focus.length === 0) focus = ['positive', 'negative', 'edge']
    const existing: string[] = (Array.isArray(body?.existing) ? body.existing : [])
      .filter((t: unknown): t is string => typeof t === 'string' && t.trim() !== '')
      .slice(0, MAX_EXISTING)
      .map((t: string) => t.trim().slice(0, MAX_TITLE_CHARS))
    const extra = typeof body?.extra === 'string' ? body.extra.trim() : ''
    prompt = buildPrompt(text, exact, focus, existing, extra)
  }

  // Try each model in turn; move on when one is busy, missing or out of free quota
  let result: GeminiResult = { ok: false, httpStatus: 503, message: 'No model configured' }
  let allQuota = true
  let networkFailed = false
  for (const model of MODELS) {
    try {
      result = await callGemini(model, prompt, apiKey)
    } catch (err) {
      console.error(`[ai/generate-cases] ${model} network error:`, err)
      networkFailed = true
      allQuota = false
      continue
    }
    if (result.ok) break
    console.error(`[ai/generate-cases] ${model} error ${result.httpStatus}: ${result.message}`)
    if (result.httpStatus !== 429) allQuota = false
    if (!RETRYABLE.includes(result.httpStatus)) break
  }

  if (!result.ok) {
    if (networkFailed && MODELS.length > 0 && result.message === 'No model configured') {
      return json({ error: 'Could not reach the AI service. Check your internet connection and try again.' }, 502)
    }
    if (result.httpStatus === 429 && allQuota) {
      return json({ error: 'The free AI limit has been reached for now. Wait a minute and try again (the daily limit resets at midnight Pacific time).' }, 429)
    }
    if (result.httpStatus === 400 || result.httpStatus === 401 || result.httpStatus === 403) {
      return json({ error: `The AI service rejected the request: ${result.message}` }, 502)
    }
    return json({ error: 'The AI service is busy right now. Please try again in a moment.' }, 502)
  }

  const cases = parseCases(result.text).slice(0, count)
  if (cases.length === 0) {
    return json({ error: 'The AI did not return any test cases. Try again, or paste clearer requirement text.' }, 502)
  }
  return json({ cases, truncated: result.status === 'incomplete' })
}
