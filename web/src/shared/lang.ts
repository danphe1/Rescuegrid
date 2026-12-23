import { createContext, useContext } from 'react'

export type Lang = 'en' | 'ne'
export type T = (en: string, ne: string) => string
export const savedLang = (): Lang => (localStorage.getItem('rr_lang') === 'ne' ? 'ne' : 'en')
export const translator = (lang: Lang): T => (en, ne) => (lang === 'ne' ? ne : en)
export const LangContext = createContext<{ lang: Lang; setLang: (l: Lang) => void; t: T }>({ lang: 'en', setLang: () => {}, t: (en) => en })
export const useLang = () => useContext(LangContext)
