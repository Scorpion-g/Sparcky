import { createContext, useContext } from "react"

export const LanguageContext = createContext({
  lang: "fr",
  setLang: () => {},
  t: (key, fallback) => fallback || key
})

export function useLanguage() {
  return useContext(LanguageContext)
}
