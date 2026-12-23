import { FUNCTIONS_URL, post, type Json } from '../shared/http'

export const call = (fn: string, body: Json, token = '', timeout?: number) =>
  post(`${FUNCTIONS_URL}/${fn}`, body, token ? { 'x-device-token': token } : {}, timeout)
export const tracker = (body: Json, token = '', timeout?: number) => call('rescue-tracker-api', body, token, timeout)
export const deviceLabel = () => navigator.userAgent.slice(0, 100)
