import nodemailer, { type Transporter } from 'nodemailer'
import { config } from '../config.js'

/** Mails sent while no SMTP server is set (development and tests). Never filled in production. */
export const outbox: { to: string; subject: string; text: string }[] = []

let transport: Transporter | null = null

export async function sendMail(to: string, subject: string, text: string) {
  if (!config.smtp) {
    if (config.isProduction) console.warn(`Email is not set up (SMTP_HOST), so "${subject}" to ${to} was not sent.`)
    else {
      outbox.push({ to, subject, text })
      console.log(`\n[mail to ${to}] ${subject}\n${text}\n`)
    }
    return
  }
  transport ??= nodemailer.createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.port === 465,
    auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
  })
  await transport.sendMail({ from: config.mailFrom, to, subject, text })
}
