export const formatDateTime = value =>
  new Date(value).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" })
