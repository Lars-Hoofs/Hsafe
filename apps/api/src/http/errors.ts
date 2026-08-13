export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'HttpError'
  }
}

export const badRequest = (code: string, message: string) => new HttpError(400, code, message)
export const unauthorized = (message = 'Niet ingelogd') =>
  new HttpError(401, 'unauthorized', message)
export const forbidden = (message = 'Onvoldoende rechten') =>
  new HttpError(403, 'forbidden', message)
/**
 * Gebruikt zodra iets bestaat maar de gebruiker er geen enkel recht op heeft.
 * Een 403 zou bevestigen dat het object bestaat; dat is al informatie.
 */
export const notFound = (message = 'Niet gevonden') => new HttpError(404, 'not_found', message)
export const conflict = (code: string, message: string) => new HttpError(409, code, message)
export const tooManyRequests = (message = 'Te veel pogingen') =>
  new HttpError(429, 'too_many_requests', message)
