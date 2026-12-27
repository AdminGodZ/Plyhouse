import { closeSync, existsSync, openSync, readSync } from 'node:fs'
import { basename, dirname } from 'node:path'

/** What the first bytes of a program or a library say about it. A script says nothing. */
export interface EngineFile {
  /** A library, such as a .dll, instead of a program that runs on its own. */
  library: boolean
  system?: 'win32' | 'darwin' | 'linux'
  /** The processors it is made for, as Node names them. */
  archs: string[]
}

const SYSTEMS = { win32: 'Windows', darwin: 'the Mac', linux: 'Linux' } as const
const PE_ARCHS: Record<number, string> = { 0x14c: 'ia32', 0x8664: 'x64', 0xaa64: 'arm64' }
const MACH_ARCHS: Record<number, string> = { 7: 'ia32', 0x1000007: 'x64', 0x100000c: 'arm64' }
const ELF_ARCHS: Record<number, string> = { 3: 'ia32', 0x3e: 'x64', 0xb7: 'arm64' }

export function readEngineFile(path: string): EngineFile {
  const file = openSync(path, 'r')
  try {
    const bytes = (position: number, length: number): Buffer => {
      const buffer = Buffer.alloc(length)
      readSync(file, buffer, 0, length, position)
      return buffer
    }
    const start = bytes(0, 64)
    if (start.toString('latin1', 0, 2) === 'MZ') {
      const header = bytes(start.readUInt32LE(60), 24)
      if (header.toString('latin1', 0, 2) !== 'PE') return { library: false, archs: [] }
      return {
        library: (header.readUInt16LE(22) & 0x2000) !== 0,
        system: 'win32',
        archs: [PE_ARCHS[header.readUInt16LE(4)] ?? 'unknown']
      }
    }
    if (start.readUInt32BE(0) === 0x7f454c46)
      return {
        // Programs for Linux say the same about themselves as libraries do.
        library: /\.so(\.|$)/.test(basename(path)),
        system: 'linux',
        archs: [ELF_ARCHS[start.readUInt16LE(18)] ?? 'unknown']
      }
    const mach = (header: Buffer): EngineFile | undefined =>
      [0xfeedface, 0xfeedfacf].includes(header.readUInt32LE(0))
        ? {
            library: [6, 8].includes(header.readUInt32LE(12)),
            system: 'darwin',
            archs: [MACH_ARCHS[header.readUInt32LE(4)] ?? 'unknown']
          }
        : undefined
    const single = mach(start)
    if (single) return single
    // One file for several kinds of Mac. Java's class files begin with the same four bytes.
    if (start.readUInt32BE(0) === 0xcafebabe && start.readUInt32BE(4) < 20) {
      const parts = Array.from({ length: start.readUInt32BE(4) }, (_, i) =>
        mach(bytes(bytes(8 + 20 * i, 20).readUInt32BE(8), 16))
      ).filter((part) => part !== undefined)
      if (parts.length) return { ...parts[0], archs: parts.flatMap(({ archs }) => archs) }
    }
    return { library: false, archs: [] }
  } finally {
    closeSync(file)
  }
}

/** Reads an engine's file, or says why this computer cannot run it. */
export function checkEngineFile(path: string): EngineFile {
  let file: EngineFile
  try {
    file = readEngineFile(path)
  } catch (error) {
    throw new Error(
      existsSync(path)
        ? `${basename(path)} cannot be read.`
        : `${basename(path)} is no longer in ${dirname(path)}. Put it back, or remove the engine and add it again.`,
      { cause: error }
    )
  }
  const problem = engineFileProblem(path, file)
  if (problem) throw new Error(problem)
  return file
}

/** Why this computer cannot run an engine's file, in words that help to find the right one. */
export function engineFileProblem(
  path: string,
  { library, system, archs }: EngineFile,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch
): string | undefined {
  const name = basename(path)
  if (system && system !== platform)
    return `${name} is made for ${SYSTEMS[system]} and cannot run on this computer. Choose a version for ${SYSTEMS[platform as keyof typeof SYSTEMS] ?? 'this system'}.`
  // The system runs programs for other processors itself, but a library must fit Plyhouse's helper.
  if (!library || !archs.length || archs.includes(arch)) return undefined
  return archs[0] === 'ia32'
    ? `${name} is a 32-bit engine. Choose its 64-bit file, usually the one with 64 in its name.`
    : `${name} is made for another kind of processor.`
}
