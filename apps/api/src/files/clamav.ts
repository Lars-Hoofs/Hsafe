import { connect } from 'node:net'

const POORT = 3310
const CHUNK = 64 * 1024

export type ScanUitslag = 'clean' | 'infected' | 'onbekend'

/**
 * Scant bytes met clamd via het INSTREAM-protocol.
 *
 * Het protocol is kort genoeg om zelf te schrijven: stuur `zINSTREAM\0`, dan
 * per blok vier bytes lengte gevolgd door de data, dan een lengte van nul.
 * Het antwoord eindigt op "OK" of "FOUND".
 *
 * Kan de scanner niet bereikt worden, dan is de uitslag `onbekend`. Dat is
 * bewust geen `clean`: een bestand dat niet gescand is hoort niet als schoon
 * geboekt te worden.
 */
export function scanBuffer(host: string, data: Buffer, timeoutMs = 120_000): Promise<ScanUitslag> {
  return new Promise((resolve) => {
    const socket = connect({ host, port: POORT })
    let antwoord = ''
    let klaar = false

    const af = (uitslag: ScanUitslag) => {
      if (klaar) return
      klaar = true
      socket.destroy()
      resolve(uitslag)
    }

    socket.setTimeout(timeoutMs, () => af('onbekend'))
    socket.on('error', () => af('onbekend'))
    socket.on('data', (stuk) => {
      antwoord += stuk.toString('utf8')
    })
    socket.on('close', () => {
      if (antwoord.includes('FOUND')) af('infected')
      else if (antwoord.includes('OK')) af('clean')
      else af('onbekend')
    })

    socket.on('connect', () => {
      socket.write('zINSTREAM\0')
      for (let offset = 0; offset < data.length; offset += CHUNK) {
        const blok = data.subarray(offset, offset + CHUNK)
        const lengte = Buffer.alloc(4)
        lengte.writeUInt32BE(blok.length)
        socket.write(lengte)
        socket.write(blok)
      }
      socket.write(Buffer.from([0, 0, 0, 0]))
    })
  })
}
