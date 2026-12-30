type File = string | Buffer | { raw?: string; text?: string; link?: string; type?: string; runs?: boolean; size?: number }
export type Files = Record<string, File>
export interface Repo {
  commit: string
  files: Files
  commits?: Record<string, Files>
  branches?: string[]
  archive?: Buffer
}
export function archiveOf(files: Files, about?: { commit?: string; top?: string; comment?: string | null; end?: boolean }): Buffer
export function commitOf(text: unknown): string
export function fakeGitHub(repos: Record<string, Repo>): Promise<{ url: string; asked: string[]; close: () => void }>
export function skill(name: string, body?: string, more?: string): string
export function plugin(name: string, more?: Files): Files
export function under(folder: string, files: Files): Files
export function catalog(...plugins: unknown[]): string
