import { formatDateTime } from "../lib/format"

export default function WarnHistory({ history }) {
  return (
    <ul className="space-y-2">
      {history.map((entry, index) => {
        const isUnwarn = entry.type === "unwarn"
        return (
          <li key={index} className="rounded-xl border border-white/5 bg-white/[0.03] px-3 py-2">
            <p className="text-xs">
              <span className={`font-bold ${isUnwarn ? "text-emerald-300" : "text-amber-300"}`}>
                {isUnwarn ? `Retrait de ${entry.count} warn(s)` : "Warn"}
              </span>
              <span className="text-slate-500">
                {entry.date
                  ? ` • ${formatDateTime(entry.date)} par ${entry.moderatorName || "inconnu"}`
                  : " • date et auteur non enregistrés"}
              </span>
            </p>
            <p className="mt-1 break-words text-sm text-slate-200">{entry.reason || "Aucune raison donnée"}</p>
          </li>
        )
      })}
    </ul>
  )
}
