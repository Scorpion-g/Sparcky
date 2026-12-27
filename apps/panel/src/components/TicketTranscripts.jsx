import { useEffect, useState } from "react"
import { createPortal } from "react-dom"
import { apiFetch } from "../lib/api"

const formatDate = value => new Date(value).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" })

function downloadHtml(name, html) {
  const url = URL.createObjectURL(new Blob([html], { type: "text/html" }))
  const link = document.createElement("a")
  link.href = url
  link.download = `${name}.html`
  link.click()
  URL.revokeObjectURL(url)
}

function TranscriptViewer({ transcript, onClose }) {
  // Hors de la carte : son backdrop-blur empêcherait `fixed` de couvrir tout l'écran
  return createPortal(
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-950/90 p-3 backdrop-blur-sm sm:p-6" role="dialog" aria-modal="true">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="truncate font-bold text-white"># {transcript.channelName}</h3>
        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            onClick={() => downloadHtml(transcript.channelName, transcript.html)}
            className="rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/10"
          >
            Télécharger
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
          >
            Fermer
          </button>
        </div>
      </div>
      {/* Contenu rédigé par des membres : sans allow-same-origin, il n'a pas accès à la session du panel */}
      <iframe
        title={`Transcription ${transcript.channelName}`}
        srcDoc={transcript.html}
        sandbox="allow-scripts allow-popups"
        referrerPolicy="no-referrer"
        className="w-full flex-1 rounded-2xl border border-white/10 bg-[#313338]"
      />
    </div>,
    document.body
  )
}

export default function TicketTranscripts({ guildId, refreshKey }) {
  const [transcripts, setTranscripts] = useState(null) // null = chargement
  const [opened, setOpened] = useState(null)
  const [openingId, setOpeningId] = useState(null)
  const [error, setError] = useState(null)

  const basePath = `/api/guilds/${guildId}/tickets/transcripts`

  useEffect(() => {
    let ignored = false
    apiFetch(basePath).then(
      payload => {
        if (ignored) return
        setTranscripts(payload.transcripts)
        setError(null)
      },
      err => {
        if (ignored) return
        setTranscripts([])
        setError(err.message)
      }
    )
    return () => {
      ignored = true
    }
  }, [basePath, refreshKey])

  async function handleOpen(transcript) {
    setOpeningId(transcript.id)
    setError(null)
    try {
      const { html } = await apiFetch(`${basePath}/${transcript.id}`)
      setOpened({ ...transcript, html })
    } catch (err) {
      setError(err.message)
    } finally {
      setOpeningId(null)
    }
  }

  return (
    <div className="rounded-3xl border border-white/10 bg-slate-900/60 p-6 backdrop-blur-xl sm:p-8">
      <h2 className="text-lg font-bold text-white">Tickets Fermés ({transcripts?.length ?? "…"})</h2>
      <p className="mt-1 text-sm text-slate-400">
        Transcriptions des tickets et candidatures, supprimées automatiquement au bout de 6 mois.
      </p>
      {error && <p className="mt-4 text-sm text-rose-300">{error}</p>}

      <div className="mt-6 space-y-3">
        {transcripts?.map(item => (
          <div
            key={item.id}
            className="flex items-center justify-between gap-3 rounded-2xl border border-white/5 bg-slate-950/60 p-4 transition hover:border-white/15"
          >
            <div className="min-w-0">
              <p className="truncate font-semibold text-white"># {item.channelName}</p>
              <p className="mt-1 text-xs text-slate-400">
                {item.openedBy && <>Ouvert par {item.openedBy} • </>}
                Fermé par {item.closedBy} le {formatDate(item.closedAt)}
              </p>
            </div>
            <button
              type="button"
              disabled={openingId !== null}
              onClick={() => handleOpen(item)}
              className="shrink-0 rounded-xl border border-indigo-500/20 bg-indigo-500/10 px-3 py-1.5 text-xs font-semibold text-indigo-300 transition hover:bg-indigo-500/20 disabled:opacity-50"
            >
              {openingId === item.id ? "Ouverture…" : "Voir"}
            </button>
          </div>
        ))}
        {transcripts?.length === 0 && !error && (
          <div className="rounded-2xl border border-dashed border-white/10 p-8 text-center text-xs text-slate-400">
            Aucun ticket fermé pour le moment.
          </div>
        )}
      </div>

      {opened && <TranscriptViewer transcript={opened} onClose={() => setOpened(null)} />}
    </div>
  )
}
