import type { NextFunction, Request, Response } from 'express'
import { ZodError } from 'zod'
import { HttpError } from '../lib/errors.js'

const FIELDS: Record<string, string> = {
  name: 'name', email: 'email address', password: 'password', newPassword: 'new password', currentPassword: 'current password',
  salary: 'salary', role: 'job', joined: 'joining date', lastDay: 'last day', schedules: 'shift', shift: 'shift', weeklyOff: 'weekly day off',
  reason: 'reason', restaurant: 'business name', logo: 'logo', theme: 'colours', brand: 'main colour', accent: 'accent colour',
  morning: 'morning colour', evening: 'evening colour', graceMinutes: 'grace minutes', lateFixedAmount: 'late amount', lateCount: 'late count',
  port: 'port', host: 'address', id: 'machine user ID', employeeId: 'employee', start: 'start time', end: 'end time',
}

/** One short, plain sentence for the first problem in a request. Our own messages are kept as they are. */
function plainIssue(issue: ZodError['issues'][number]): string {
  const generic = /^(Invalid|Too small|Too big)/.test(issue.message)
  if (!generic) return issue.message
  const key = [...issue.path].reverse().find((p) => typeof p === 'string' && FIELDS[p])
  const field = key ? FIELDS[key as string] : 'details'
  if (issue.code === 'too_small') return `The ${field} is too short or empty. Please fill it in.`
  if (issue.code === 'too_big') return `The ${field} is too long. Please shorten it.`
  return `Please check the ${field} and try again.`
}

export function notFoundHandler(_req: Request, res: Response) {
  res.status(404).json({ error: 'Not found.' })
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) return void res.status(err.status).json({ error: err.message, code: err.code })
  if (err instanceof ZodError) {
    return void res.status(400).json({ error: plainIssue(err.issues[0]), code: 'INVALID' })
  }
  if (typeof err === 'object' && err && 'type' in err && (err as { type: string }).type === 'entity.parse.failed')
    return void res.status(400).json({ error: 'The request body is not valid JSON.' })
  if (typeof err === 'object' && err && 'type' in err && (err as { type: string }).type === 'entity.too.large')
    return void res.status(413).json({ error: 'The request is too large.' })
  if (typeof err === 'object' && err && (err as { code?: string }).code === '23505')
    return void res.status(409).json({ error: 'That already exists.' })
  console.error(err)
  res.status(500).json({ error: 'Something went wrong on the server.' })
}
