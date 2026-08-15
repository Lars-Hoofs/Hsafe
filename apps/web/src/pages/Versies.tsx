import { useEffect, useState } from 'react'
import { api, ApiError, grootte, opgemaakt, type Version } from '../api.js'
import { IcoonSter } from '../components/Icons.js'
import { Vergelijking } from '../components/Vergelijking.js'

export function Versies({ nodeId, onTeruggezet }: { nodeId: string; onTeruggezet: () => void }) {
  const [versies, setVersies] = useState<Version[]>([])
  const [gekozen, setGekozen] = useState<string[]>([])
  const [fout, setFout] = useState<string | null>(null)

  const laden = () =>
    api
      .get<{ versions: Version[] }>(`/api/nodes/${nodeId}/versions`)
      .then((antwoord) => setVersies(antwoord.versions))
      .catch(() => setVersies([]))

  useEffect(() => {
    void laden()
  }, [nodeId])

  async function download(version: Version) {
    const { url } = await api.get<{ url: string }>(
      `/api/nodes/${nodeId}/download-url?versionId=${version.id}`,
    )
    location.href = url
  }

  async function zetTerug(version: Version) {
    await api.post(`/api/nodes/${nodeId}/versions/${version.id}/restore`)
    onTeruggezet()
  }

  async function merk(version: Version, verandering: { label?: string | null; pinned?: boolean }) {
    try {
      await api.patch(`/api/nodes/${nodeId}/versions/${version.id}`, verandering)
      await laden()
    } catch (probleem) {
      setFout(probleem instanceof ApiError ? probleem.message : 'Wijzigen mislukt')
    }
  }

  function kies(id: string) {
    setGekozen((oud) =>
      oud.includes(id) ? oud.filter((k) => k !== id) : [...oud, id].slice(-2),
    )
  }

  return (
    <>
      {fout && <p className="fout">{fout}</p>}

      <p className="uitleg">
        Vink twee versies aan om ze naast elkaar te zetten. Een vastgezette versie blijft staan als
        de rest wordt opgeschoond.
      </p>

      <table>
        <thead>
          <tr>
            <th className="vink" />
            <th>Versie</th>
            <th>Grootte</th>
            <th>Opgeslagen</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {versies.map((version) => (
            <tr key={version.id}>
              <td className="vink">
                <input
                  type="checkbox"
                  aria-label={`Versie ${version.version} vergelijken`}
                  checked={gekozen.includes(version.id)}
                  onChange={() => kies(version.id)}
                />
              </td>
              <td>
                {version.version}
                {version.current && ' (huidig)'}
                {version.scanStatus === 'infected' && ' - in quarantaine'}
                {version.label && <span className="chip">{version.label}</span>}
              </td>
              <td className="grijs">{grootte(version.size)}</td>
              <td className="grijs">{opgemaakt.format(new Date(version.createdAt))}</td>
              <td className="gereedschap">
                <button
                  className={`ster${version.pinned ? ' aan' : ''}`}
                  aria-label={version.pinned ? 'Losmaken' : 'Vastzetten'}
                  aria-pressed={version.pinned}
                  onClick={() => void merk(version, { pinned: !version.pinned })}
                >
                  <IcoonSter size={14} gevuld={version.pinned} />
                </button>
                <button
                  className="tekstknop"
                  onClick={() => {
                    const naam = prompt('Naam voor deze versie', version.label ?? '')
                    if (naam !== null) void merk(version, { label: naam })
                  }}
                >
                  Benoemen
                </button>
                <button className="tekstknop" onClick={() => void download(version)}>
                  Downloaden
                </button>
                {!version.current && version.scanStatus !== 'infected' && (
                  <button className="tekstknop" onClick={() => void zetTerug(version)}>
                    Terugzetten
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {gekozen.length === 2 && (
        <Vergelijking nodeId={nodeId} a={gekozen[0]!} b={gekozen[1]!} />
      )}
    </>
  )
}
