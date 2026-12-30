export interface Place {
  folder?: string
  site?: string
  repo?: string
  path?: string
  ref?: string
  commit?: string
}
export interface Known {
  name: string
  about: string
  catalog: string
}
export interface Found {
  asked: string
  called: string
  catalog: string
  place: Place
  entry: Record<string, unknown>
}
export interface Unpacked {
  files: number
  bytes: number
  /** what led out of the plugin */
  left: string[]
  digest: string
  commit: string
}
export function whereIs(place: Place): string
export function pathInside(path: string): string
export function readTyped(text: string, root?: string): { name?: string; catalog?: string; place?: Place }
export function knownPlugins(signal?: AbortSignal): Promise<{ plugins: Known[]; wrong: string[] }>
export function findPlugin(typed: string, about: { root?: string; signal?: AbortSignal }): Promise<Found>
export function unpack(place: Place, into: string, signal?: AbortSignal): Promise<Unpacked> | Unpacked
