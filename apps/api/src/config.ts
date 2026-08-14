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
    CLAMAV_HOST: z.string().optional(),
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
