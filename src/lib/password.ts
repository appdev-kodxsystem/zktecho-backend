import bcrypt from 'bcryptjs'
import { z } from 'zod'
import { config } from '../config.js'

export const hashPassword = (password: string) => bcrypt.hash(password, config.bcryptCost)
export const checkPassword = (password: string, hash: string) => bcrypt.compare(password, hash)

/** Compared against when the email is unknown, so a wrong email takes as long as a wrong password. */
export const dummyHash = bcrypt.hashSync('not-a-real-password', config.bcryptCost)

export const passwordRule = z
  .string()
  .min(8, 'Use at least 8 characters.')
  .max(128, 'Use at most 128 characters.')
  .refine((p) => /[A-Za-z]/.test(p) && /\d/.test(p), 'Use letters and at least one number.')

export const emailRule = z.string().trim().toLowerCase().max(254).pipe(z.email('Enter a valid email address.'))
