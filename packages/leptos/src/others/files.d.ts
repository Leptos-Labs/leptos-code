import type { Stats } from "node:fs"

export function plain(text: unknown): string
export function shown(text: unknown): string
export function onOneLine(text: unknown): string
export function cutTo(text: string, most: number): string
export function sizeText(bytes: number): string
export function statOf(path: string): Stats | null
export function isWithin(folder: string, path: string): boolean
export function tilde(path: string): string
export function fileBehind(path: string): string
export function replaceFile(file: string, text: string): void
