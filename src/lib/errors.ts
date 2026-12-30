export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message)
  }
}
export const badRequest = (m: string) => new HttpError(400, m)
export const unauthorized = (m = 'Sign in to continue.') => new HttpError(401, m)
export const forbidden = (m = 'You do not have permission to do that.') => new HttpError(403, m)
export const notFound = (m = 'Not found.') => new HttpError(404, m)
export const conflict = (m: string) => new HttpError(409, m)
