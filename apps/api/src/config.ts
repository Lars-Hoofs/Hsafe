import { z } from 'zod'

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().default(3000),

    APP_ORIGIN: z.url(),
    FILES_ORIGIN: z.url(),

    DATABASE_URL: z.string().min(1),
    REDIS_URL: z.string().min(1),

    SESSION_SECRET: z.string().min(32),
    SIGNED_URL_SECRET: z.string().min(32),

    STORAGE_PATH: z.string().min(1),
    MAX_UPLOAD_BYTES: z.coerce
      .number()
      .int()
      .positive()
      .default(5 * 1024 ** 3),
    // Standaardquotum per gebruiker in bytes. Nul is onbeperkt, en dat is de
    // standaard: een installatie die er niets mee wil hoeft niets in te stellen.
    DEFAULT_QUOTA_BYTES: z.coerce.number().int().nonnegative().default(0),

    TRASH_RETENTION_DAYS: z.coerce.number().int().positive().default(30),
    // Nul betekent bewaren: een audit log die vanzelf verdwijnt is precies wat
    // je niet wilt als je achteraf moet uitzoeken wat er is gebeurd.
    AUDIT_RETENTION_DAYS: z.coerce.number().int().nonnegative().default(0),
    VERSION_RETENTION_COUNT: z.coerce.number().int().positive().default(10),
    VERSION_RETENTION_DAYS: z.coerce.number().int().positive().default(90),

    SMTP_URL: z.string().optional(),
    MAIL_FROM: z.string().default('kluis@localhost'),

    REQUIRE_TOTP: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    /**
     * Verzoeken per minuut per ip. De standaard is ruim voor een mens en krap
     * voor een script. Achter een gedeeld uitgaand adres (kantoor, vpn) telt
     * iedereen samen, en dan kan hij omhoog.
     */
    RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(10).default(300),

    /**
     * Inlogpogingen per vijf minuten per ip.
     *
     * Dit is een grof net, geen slot: de echte bescherming tegen raden is de
     * vergrendeling per account, en die staat hier los van en blijft altijd
     * aan. Deze grens bestaat om een script af te remmen, en zit een kantoor
     * waar iedereen achter hetzelfde uitgaande adres zit in de weg. Vandaar
     * dat hij omhoog kan zonder dat er een slot opengaat.
     */
    LOGIN_ATTEMPTS_PER_5MIN: z.coerce.number().int().min(3).default(10),

    CLAMAV_HOST: z.string().optional(),

    // --- Bewerken in de browser via OnlyOffice (optioneel) ---
    ONLYOFFICE_URL: z.url().optional(),
    ONLYOFFICE_JWT_SECRET: z.string().optional(),

    // --- Inloggen via een identity provider (optioneel) ---
    OIDC_ISSUER: z.url().optional(),
    OIDC_CLIENT_ID: z.string().optional(),
    OIDC_CLIENT_SECRET: z.string().optional(),
    OIDC_BUTTON_LABEL: z.string().default('Inloggen met SSO'),
    // Standaard uit: zonder dit blijft een uitnodiging de enige manier om
    // binnen te komen, ook als iedereen bij de provider een account heeft.
    OIDC_ALLOW_SIGNUP: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
  })
  .refine((c) => !c.OIDC_ISSUER || (c.OIDC_CLIENT_ID && c.OIDC_CLIENT_SECRET), {
    message: 'Bij OIDC_ISSUER horen ook OIDC_CLIENT_ID en OIDC_CLIENT_SECRET',
    path: ['OIDC_CLIENT_ID'],
  })
  .refine((c) => new URL(c.APP_ORIGIN).origin !== new URL(c.FILES_ORIGIN).origin, {
    message:
      'APP_ORIGIN en FILES_ORIGIN moeten verschillende origins zijn. Bestandsinhoud vanaf de app-origin serveren maakt elke upload een potentiele stored-XSS.',
    path: ['FILES_ORIGIN'],
  })

export type Config = z.infer<typeof schema>

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // Docker Compose geeft niet-ingevulde variabelen door als lege string; die
  // moeten als "niet gezet" gelden zodat de defaults hierboven gelden.
  const present = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ''))
  const result = schema.safeParse(present)
  if (!result.success) {
    const lines = result.error.issues.map(
      (i) => `  ${i.path.join('.') || '(config)'}: ${i.message}`,
    )
    throw new Error(`Ongeldige configuratie:\n${lines.join('\n')}`)
  }
  return result.data
}
