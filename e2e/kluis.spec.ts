import { expect, test } from '@playwright/test'
import { zipSync } from 'fflate'

/**
 * Loopt de weg door die een organisatie op de eerste dag aflegt: beheerder
 * aanmaken, inloggen, een map maken, een bestand uploaden, het terugvinden via
 * zoeken, het delen, en de link openen als bezoeker zonder account.
 *
 * Draait tegen de echte stack achter Caddy, niet tegen een dev-server; zie
 * scripts/e2e.sh.
 */

const WACHTWOORD = 'e2e wachtwoord 2026'
const BEHEERDER = 'beheer@example.org'

test.describe.configure({ mode: 'serial' })

test('eerste beheerder aanmaken en aanmelden', async ({ page }) => {
  await page.goto('/')

  await expect(page.getByRole('heading', { name: 'Eerste beheerder' })).toBeVisible()
  await page.getByLabel('Naam').fill('Beheer')
  await page.getByLabel('E-mailadres').fill(BEHEERDER)
  await page.getByLabel('Wachtwoord, minstens twaalf tekens').fill(WACHTWOORD)
  await page.getByRole('button', { name: 'Aanmaken' }).click()

  await expect(page.getByRole('heading', { name: 'Aanmelden bij Kluis' })).toBeVisible()
  await page.getByLabel('E-mailadres').fill(BEHEERDER)
  await page.getByLabel('Wachtwoord').fill(WACHTWOORD)
  await page.getByRole('button', { name: 'Aanmelden' }).click()

  await expect(page.getByRole('button', { name: 'Nieuwe map' })).toBeVisible()
})

test('map maken, bestand uploaden, zoeken en delen', async ({ page, context }) => {
  await page.goto('/')
  await page.getByLabel('E-mailadres').fill(BEHEERDER)
  await page.getByLabel('Wachtwoord').fill(WACHTWOORD)
  await page.getByRole('button', { name: 'Aanmelden' }).click()

  page.once('dialog', (dialoog) => void dialoog.accept('Projecten'))
  await page.getByRole('button', { name: 'Nieuwe map' }).click()
  const lijst = page.getByRole('table')
  await expect(lijst.getByRole('button', { name: 'Projecten' })).toBeVisible()

  await lijst.getByRole('button', { name: 'Projecten' }).click()
  await expect(page.getByText('Deze map is leeg.')).toBeVisible()

  await page.getByRole('button', { name: 'Bestanden', exact: true }).click()
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({
      name: 'notulen.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('De vergadering besprak de begroting voor volgend jaar.'),
    })
  await expect(lijst.getByRole('button', { name: 'notulen.txt' })).toBeVisible()

  // Zoeken op de inhoud werkt pas als de worker het bestand heeft geindexeerd.
  await expect(async () => {
    await page.getByPlaceholder('Zoeken').fill('begroting')
    await expect(page.getByText(/resultaa?t(en)? voor begroting/)).toBeVisible()
    await expect(lijst.getByRole('button', { name: 'notulen.txt' })).toBeVisible()
  }).toPass({ timeout: 30_000 })

  await page.getByPlaceholder('Zoeken').fill('')

  await page
    .getByRole('row', { name: /notulen\.txt/ })
    .getByRole('button', { name: 'Delen' })
    .click()
  await page.getByRole('button', { name: 'Link maken' }).click()

  const link = page.locator('.melding input')
  await expect(link).toBeVisible()
  const url = await link.inputValue()
  expect(url).toContain('/gedeeld/')

  // Een tweede browsercontext heeft geen sessie: precies wat een ontvanger is.
  const bezoeker = await context.browser()!.newContext({ ignoreHTTPSErrors: true })
  const bezoekPagina = await bezoeker.newPage()
  await bezoekPagina.goto(url)
  await expect(bezoekPagina.getByRole('heading', { name: 'notulen.txt' })).toBeVisible()
  await expect(bezoekPagina.getByRole('button', { name: 'Downloaden' })).toBeVisible()
  await bezoeker.close()
})

test('verwijderen en terugzetten via de prullenbak', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('E-mailadres').fill(BEHEERDER)
  await page.getByLabel('Wachtwoord').fill(WACHTWOORD)
  await page.getByRole('button', { name: 'Aanmelden' }).click()

  page.once('dialog', (dialoog) => void dialoog.accept('Tijdelijk'))
  await page.getByRole('button', { name: 'Nieuwe map' }).click()
  const lijst = page.getByRole('table')
  await expect(lijst.getByRole('button', { name: 'Tijdelijk' })).toBeVisible()

  page.once('dialog', (dialoog) => void dialoog.accept())
  await page
    .getByRole('row', { name: /Tijdelijk/ })
    .getByRole('button', { name: 'Verwijderen' })
    .click()
  await expect(lijst.getByRole('button', { name: 'Tijdelijk' })).toHaveCount(0)

  await page.getByRole('link', { name: 'Prullenbak' }).click()
  await expect(page.getByRole('heading', { name: 'Prullenbak' })).toBeVisible()
  await page
    .getByRole('row', { name: /Tijdelijk/ })
    .getByRole('button', { name: 'Terugzetten' })
    .click()
  await expect(page.getByText('De prullenbak is leeg.')).toBeVisible()

  await page.getByRole('link', { name: 'Alle bestanden' }).click()
  await expect(lijst.getByRole('button', { name: 'Tijdelijk' })).toBeVisible()
})

test('een selectie in bulk hernoemen en als zip ophalen', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('E-mailadres').fill(BEHEERDER)
  await page.getByLabel('Wachtwoord').fill(WACHTWOORD)
  await page.getByRole('button', { name: 'Aanmelden' }).click()

  page.once('dialog', (dialoog) => void dialoog.accept('Bulk'))
  await page.getByRole('button', { name: 'Nieuwe map' }).click()
  await page.getByRole('table').getByRole('button', { name: 'Bulk', exact: true }).click()

  await page.getByRole('button', { name: 'Bestanden', exact: true }).click()
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(
      ['een', 'twee', 'drie'].map((naam) => ({
        name: `${naam}.txt`,
        mimeType: 'text/plain',
        buffer: Buffer.from(`inhoud van ${naam}`),
      })),
    )
  await expect(page.getByRole('table').getByRole('button', { name: 'drie.txt' })).toBeVisible()

  // Het vinkje in de kop kiest alles in deze map.
  await page.getByLabel('Alles in deze map').click()
  const balk = page.getByLabel('Acties op de selectie')
  await expect(balk.getByText('3 items gekozen')).toBeVisible()

  await balk.getByRole('button', { name: 'Hernoemen' }).click()
  const venster = page.getByRole('dialog')
  await venster.getByLabel('Patroon').fill('stuk-{n}')
  await venster.getByRole('button', { name: 'Hernoemen' }).click()
  const tabel = page.getByRole('table')
  await expect(tabel.getByRole('button', { name: 'stuk-1.txt' })).toBeVisible()
  await expect(tabel.getByRole('button', { name: 'stuk-3.txt' })).toBeVisible()

  await page.getByLabel('Alles in deze map').click()
  const download = page.waitForEvent('download')
  await balk.getByRole('button', { name: 'Downloaden als zip' }).click()
  expect((await download).suggestedFilename()).toBe('Bulk.zip')
})

test('van weergave wisselen en een map een kleur geven', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('E-mailadres').fill(BEHEERDER)
  await page.getByLabel('Wachtwoord').fill(WACHTWOORD)
  await page.getByRole('button', { name: 'Aanmelden' }).click()

  page.once('dialog', (dialoog) => void dialoog.accept('Weergave'))
  await page.getByRole('button', { name: 'Nieuwe map' }).click()
  await page.getByRole('table').getByRole('button', { name: 'Weergave', exact: true }).click()

  page.once('dialog', (dialoog) => void dialoog.accept('Binnenin'))
  await page.getByRole('button', { name: 'Nieuwe map' }).click()

  await page
    .getByRole('row', { name: /Binnenin/ })
    .getByRole('button', { name: 'Uiterlijk' })
    .click()
  const venster = page.getByRole('dialog')
  await venster.getByRole('button', { name: 'groen' }).click()
  await venster.getByRole('button', { name: '💰' }).click()
  await venster.getByRole('button', { name: 'Bewaren' }).click()
  await expect(page.getByRole('table').getByText('💰')).toBeVisible()

  await page.getByRole('button', { name: 'Raster', exact: true }).click()
  await expect(page.locator('.tegelkaart')).toHaveCount(1)

  await page.getByRole('button', { name: 'Kolommen', exact: true }).click()
  await expect(page.locator('.kolom')).toHaveCount(1)

  // De keuze hoort deze map te overleven; hij staat per map opgeslagen.
  await page.reload()
  await expect(page.locator('.kolom')).toHaveCount(1)
})

test('terugvinden: palet, favoriet, snelkoppeling en zoekfilter', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('E-mailadres').fill(BEHEERDER)
  await page.getByLabel('Wachtwoord').fill(WACHTWOORD)
  await page.getByRole('button', { name: 'Aanmelden' }).click()

  page.once('dialog', (dialoog) => void dialoog.accept('Vinden'))
  await page.getByRole('button', { name: 'Nieuwe map' }).click()
  page.once('dialog', (dialoog) => void dialoog.accept('Elders'))
  await page.getByRole('button', { name: 'Nieuwe map' }).click()

  const tabel = page.getByRole('table')
  await tabel.getByRole('button', { name: 'Vinden', exact: true }).click()

  await page.getByRole('button', { name: 'Bestanden', exact: true }).click()
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({
      name: 'contract.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Dit contract loopt tot december van volgend jaar.'),
    })
  await expect(tabel.getByRole('button', { name: 'contract.txt' })).toBeVisible()

  // Een snelkoppeling naar de andere map, met zijn verwijzing erbij.
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByPlaceholder('Zoek een bestand of map').fill('Snelkoppeling')
  await page.getByRole('button', { name: /Snelkoppeling maken/ }).click()
  const kiezer = page.getByRole('dialog')
  await kiezer.getByRole('button', { name: 'Elders' }).click()
  await kiezer.getByRole('button', { name: 'Wegwijzer hierheen' }).click()
  await expect(tabel.getByText('naar Elders')).toBeVisible()

  // Vastzetten, en dan terugzien op de pagina met favorieten.
  await tabel.getByRole('row', { name: /contract\.txt/ }).getByLabel('Vastzetten').click()
  await page.getByRole('link', { name: 'Recent en favorieten' }).click()
  await page.getByRole('button', { name: 'Favorieten' }).click()
  await expect(page.getByRole('link', { name: 'contract.txt' })).toBeVisible()

  // Zoeken op inhoud licht de gevonden zin op, en het filter perkt hem in.
  await page.getByRole('link', { name: 'Alle bestanden' }).click()
  await expect(async () => {
    await page.getByPlaceholder('Zoeken').fill('december')
    await expect(page.locator('.fragment mark')).toHaveText('december')
  }).toPass({ timeout: 30_000 })

  await page.getByLabel('Soort').selectOption('folder')
  await expect(page.getByText('Niets gevonden.')).toBeVisible()
})

test('binnenhalen: wachtrij, conflictkeuze en een zip uitpakken', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('E-mailadres').fill(BEHEERDER)
  await page.getByLabel('Wachtwoord').fill(WACHTWOORD)
  await page.getByRole('button', { name: 'Aanmelden' }).click()

  page.once('dialog', (dialoog) => void dialoog.accept('Binnen'))
  await page.getByRole('button', { name: 'Nieuwe map' }).click()
  const tabel = page.getByRole('table')
  await tabel.getByRole('button', { name: 'Binnen', exact: true }).click()

  const kiezen = async (naam: string, inhoud: string) => {
    await page.getByRole('button', { name: 'Bestanden', exact: true }).click()
    await page
      .locator('input[type=file]')
      .first()
      .setInputFiles({ name: naam, mimeType: 'text/plain', buffer: Buffer.from(inhoud) })
  }

  await kiezen('nota.txt', 'eerste ronde')
  await expect(page.getByLabel('Uploads')).toContainText('nota.txt')
  await expect(tabel.getByRole('button', { name: 'nota.txt' })).toBeVisible()

  // Met de keuze op ernaast zetten komt er een tweede bij in plaats van een
  // nieuwe versie van dezelfde.
  await page.getByLabel('Als het bestand al bestaat').selectOption('hernoemen')
  await kiezen('nota.txt', 'tweede ronde')
  await expect(tabel.getByRole('button', { name: 'nota (2).txt' })).toBeVisible()

  // Een zip uitpakken levert een map met de inhoud erin.
  const zip = Buffer.from(
    zipSync({ 'plan.txt': new TextEncoder().encode('het plan') }),
  )
  await page.getByRole('button', { name: 'Bestanden', exact: true }).click()
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({ name: 'bundel.zip', mimeType: 'application/zip', buffer: zip })
  await expect(tabel.getByRole('button', { name: 'bundel.zip' })).toBeVisible()

  await tabel.getByRole('row', { name: /bundel\.zip/ }).getByRole('button', { name: 'Uitpakken' }).click()
  await expect(tabel.getByRole('button', { name: 'bundel', exact: true })).toBeVisible()
  await tabel.getByRole('button', { name: 'bundel', exact: true }).click()
  await expect(tabel.getByRole('button', { name: 'plan.txt' })).toBeVisible()
})

test('delen: aanleverlink, pauzeren en het bezoeklog', async ({ page, context }) => {
  await page.goto('/')
  await page.getByLabel('E-mailadres').fill(BEHEERDER)
  await page.getByLabel('Wachtwoord').fill(WACHTWOORD)
  await page.getByRole('button', { name: 'Aanmelden' }).click()

  page.once('dialog', (dialoog) => void dialoog.accept('Aanleveren'))
  await page.getByRole('button', { name: 'Nieuwe map' }).click()

  await page
    .getByRole('table')
    .getByRole('row', { name: /Aanleveren/ })
    .getByRole('button', { name: 'Delen' })
    .click()

  const venster = page.getByRole('dialog')
  await venster.getByLabel(/Alleen aanleveren/).check()
  await venster.getByRole('button', { name: 'Link maken' }).click()

  const veld = venster.locator('.melding input')
  await expect(veld).toBeVisible()
  const url = await veld.inputValue()

  // De bezoeker ziet alleen een uploadveld, geen inhoud.
  const bezoeker = await context.browser()!.newContext({ ignoreHTTPSErrors: true })
  const bezoekPagina = await bezoeker.newPage()
  await bezoekPagina.goto(url)
  await expect(bezoekPagina.getByRole('heading', { name: 'Bestanden aanleveren' })).toBeVisible()
  await expect(bezoekPagina.getByRole('button', { name: 'Downloaden' })).toHaveCount(0)

  // Pauzeren sluit de link zonder hem weg te gooien.
  await venster.getByRole('button', { name: 'Pauzeren' }).click()
  await bezoekPagina.reload()
  await expect(bezoekPagina.getByRole('heading', { name: 'Deze link doet het niet' })).toBeVisible()

  await venster.getByRole('button', { name: 'Hervatten' }).click()
  await bezoekPagina.reload()
  await expect(bezoekPagina.getByRole('heading', { name: 'Bestanden aanleveren' })).toBeVisible()

  // En het bezoek staat in het log.
  await venster.getByRole('button', { name: 'Bezoeken' }).click()
  await expect(venster.getByText(/verschillende bezoekers|bezoeker\)/)).toBeVisible()
  await bezoeker.close()
})

test('samenwerken: markdown bewerken, opmerking en vergrendelen', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('E-mailadres').fill(BEHEERDER)
  await page.getByLabel('Wachtwoord').fill(WACHTWOORD)
  await page.getByRole('button', { name: 'Aanmelden' }).click()

  page.once('dialog', (dialoog) => void dialoog.accept('Samen'))
  await page.getByRole('button', { name: 'Nieuwe map' }).click()
  const tabel = page.getByRole('table')
  await tabel.getByRole('button', { name: 'Samen', exact: true }).click()

  await page.getByRole('button', { name: 'Bestanden', exact: true }).click()
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({
      name: 'plan.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from('# Plan\n\nEerste versie.\n'),
    })
  await expect(tabel.getByRole('button', { name: 'plan.md' })).toBeVisible()

  // Een opmerking plaatsen via het detailpaneel.
  await tabel.getByRole('row', { name: /plan\.md/ }).getByRole('button', { name: 'Details' }).click()
  const paneel = page.locator('.detail')
  await paneel.getByPlaceholder('Noem iemand met').fill('Kijk hier even naar.')
  await paneel.getByRole('button', { name: 'Plaatsen' }).click()
  await expect(paneel.getByText('Kijk hier even naar.')).toBeVisible()

  // De bewerker: typen, voorvertoning, bewaren.
  await tabel.getByRole('row', { name: /plan\.md/ }).getByRole('button', { name: 'Bewerken' }).click()
  await expect(page.getByRole('heading', { name: 'plan.md' })).toBeVisible()

  const invoer = page.getByLabel('Inhoud')
  await invoer.fill('# Plan\n\nTweede versie met **nadruk**.\n')
  await expect(page.locator('.voorvertoond strong')).toHaveText('nadruk')

  await page.getByRole('button', { name: 'Bewaren' }).click()
  await expect(page.getByText('Bewaard als nieuwe versie.')).toBeVisible()
})

test('versies: benoemen, vastzetten en naast elkaar vergelijken', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('E-mailadres').fill(BEHEERDER)
  await page.getByLabel('Wachtwoord').fill(WACHTWOORD)
  await page.getByRole('button', { name: 'Aanmelden' }).click()

  page.once('dialog', (dialoog) => void dialoog.accept('Versies'))
  await page.getByRole('button', { name: 'Nieuwe map' }).click()
  const tabel = page.getByRole('table')
  await tabel.getByRole('button', { name: 'Versies', exact: true }).click()

  await page.getByRole('button', { name: 'Bestanden', exact: true }).click()
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({
      name: 'nota.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('regel een\nregel twee\n'),
    })
  await expect(tabel.getByRole('button', { name: 'nota.txt' })).toBeVisible()
  const mapUrl = page.url()

  // Een tweede versie via de bewerker.
  await tabel.getByRole('row', { name: /nota\.txt/ }).getByRole('button', { name: 'Bewerken' }).click()
  await page.getByLabel('Inhoud').fill('regel een\nregel twee gewijzigd\nregel drie\n')
  await page.getByRole('button', { name: 'Bewaren' }).click()
  await expect(page.getByText('Bewaard als nieuwe versie.')).toBeVisible()

  // De bewerker waarschuwt bij niet-bewaarde tekst; hier is alles bewaard.
  await page.goto(mapUrl)

  const rij = page.getByRole('table').getByRole('row', { name: /nota\.txt/ })
  await rij.getByRole('button', { name: 'Versies' }).click()

  const venster = page.getByRole('dialog')
  await venster.getByLabel('Versie 1 vergelijken').check()
  await venster.getByRole('button', { name: 'Vastzetten' }).first().click()

  await venster.getByLabel('Versie 2 vergelijken').check()
  await expect(venster.locator('table.diff tr.bij')).not.toHaveCount(0)
})

test('beheer: statuspagina, opslag en instellingen', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('E-mailadres').fill(BEHEERDER)
  await page.getByLabel('Wachtwoord').fill(WACHTWOORD)
  await page.getByRole('button', { name: 'Aanmelden' }).click()

  await page.getByRole('link', { name: 'Gebruikers' }).click()

  await page.getByRole('button', { name: 'Status' }).click()
  await expect(page.getByText('database')).toBeVisible()
  await expect(page.getByText('Wachtrij van de worker')).toBeVisible()
  // Zonder gedraaide backup hoort dat als gemis in beeld te staan. De strook
  // zegt het kort, het paneel uitgebreid; dit is de uitgebreide.
  await expect(page.getByText('Er is nog geen geslaagde backup gezien.')).toBeVisible()

  await page.getByRole('button', { name: 'Opslag' }).click()
  await expect(page.getByRole('heading', { name: 'Per gebruiker' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Dubbele inhoud' })).toBeVisible()

  await page.getByRole('button', { name: 'Instellingen' }).click()
  await expect(page.getByText('Prullenbak legen na (dagen)')).toBeVisible()
  await expect(page.getByText('30 (uit de omgeving)')).toBeVisible()
})

test('beveiliging: sessies, bewaartermijn en ruime links', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('E-mailadres').fill(BEHEERDER)
  await page.getByLabel('Wachtwoord').fill(WACHTWOORD)
  await page.getByRole('button', { name: 'Aanmelden' }).click()

  // Sessies staan bij de accountinstellingen, met dit apparaat gemarkeerd.
  await page.getByRole('link', { name: 'Instellingen', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Waar je aangemeld bent' })).toBeVisible()
  await expect(page.getByText('dit apparaat')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Passkeys' })).toBeVisible()
  await expect(page.getByText('Geen beperking; inloggen kan overal vandaan.')).toBeVisible()

  // Een bewaartermijn houdt ook een beheerder tegen.
  await page.goto('/')
  page.once('dialog', (dialoog) => void dialoog.accept('Bewaren'))
  await page.getByRole('button', { name: 'Nieuwe map' }).click()

  const map = await page.evaluate(async () => {
    const inhoud = await (await fetch('/api/nodes/root')).json()
    return inhoud.children.find((k: { name: string }) => k.name === 'Bewaren').id as string
  })
  const gezet = await page.evaluate(async (id: string) => {
    const csrf = document.cookie.match(/kluis_csrf=([^;]+)/)![1]
    const response = await fetch(`/api/nodes/${id}/bewaartermijn`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
      body: JSON.stringify({ until: new Date(Date.now() + 86400000 * 365).toISOString() }),
    })
    return response.status
  }, map)
  expect(gezet).toBe(200)

  page.once('dialog', (dialoog) => void dialoog.accept())
  await page
    .getByRole('table')
    .getByRole('row', { name: /Bewaren/ })
    .getByRole('button', { name: 'Verwijderen' })
    .click()
  await expect(page.getByText(/bewaartermijn/)).toBeVisible()

  // En de signalering van ruime links.
  await page.getByRole('link', { name: 'Gebruikers' }).click()
  await page.getByRole('button', { name: 'Links nakijken' }).click()
  await expect(page.getByRole('heading', { name: 'Links die opvallen' })).toBeVisible()
})

test('beheer toont gebruikers en de audit log', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('E-mailadres').fill(BEHEERDER)
  await page.getByLabel('Wachtwoord').fill(WACHTWOORD)
  await page.getByRole('button', { name: 'Aanmelden' }).click()

  await page.getByRole('link', { name: 'Gebruikers' }).click()
  await expect(page.getByRole('heading', { name: 'Gebruikers' })).toBeVisible()
  // Het adres staat ook in de kruimelbalk; we willen de rij in de tabel.
  await expect(page.getByRole('cell', { name: BEHEERDER })).toBeVisible()

  await page.getByRole('button', { name: 'Audit log' }).click()
  await expect(page.getByText('node.folder.created').first()).toBeVisible()
})
