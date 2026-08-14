import { useEffect, useState } from 'react'
import { api, grootte, opgemaakt, type Version } from '../api.js'

export function Versies({ nodeId, onTeruggezet }: { nodeId: string; onTeruggezet: () => void }) {
  const [versies, setVersies] = useState<Version[]>([])

  useEffect(() => {
    void api
      .get<{ versions: Version[] }>(`/api/nodes/${nodeId}/versions`)
      .then((antwoord) => setVersies(antwoord.versions))
      .catch(() => setVersies([]))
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

  return (
    <table>
      <thead>
        <tr>
          <th>Versie</th>
          <th>Grootte</th>
          <th>Opgeslagen</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {versies.map((version) => (
          <tr key={version.id}>
            <td>
              {version.version}
              {version.current && ' (huidig)'}
              {version.scanStatus === 'infected' && ' - in quarantaine'}
            </td>
            <td className="grijs">{grootte(version.size)}</td>
            <td className="grijs">{opgemaakt.format(new Date(version.createdAt))}</td>
            <td className="tools">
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
  )
}
