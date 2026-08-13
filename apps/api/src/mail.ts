import { createTransport, type Transporter } from 'nodemailer'
import type { Config } from './config.js'

export type Mail = {
  to: string
  subject: string
  text: string
}

/**
 * Verstuurt e-mail als er een SMTP-server is ingesteld, en zegt eerlijk nee
 * als die er niet is. De aanroeper geeft in dat geval de link terug aan de
 * beheerder om zelf door te sturen; zonder SMTP werkt Kluis gewoon, alleen
 * omslachtiger. Een uitnodiging die stilletjes nergens aankomt is erger.
 */
export interface Mailer {
  readonly enabled: boolean
  send(mail: Mail): Promise<boolean>
}

export function createMailer(config: Config): Mailer {
  if (!config.SMTP_URL) {
    return {
      enabled: false,
      async send() {
        return false
      },
    }
  }

  let transport: Transporter | undefined
  return {
    enabled: true,
    async send(mail) {
      transport ??= createTransport(config.SMTP_URL)
      await transport.sendMail({ from: config.MAIL_FROM, ...mail })
      return true
    },
  }
}
