import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
const IMPORT = /^@import ['"](.+?)['"];\r?$/gm

/** El CSS de `path` con sus `@import` sustituidos por su contenido, en el mismo orden. */
async function bundle(path) {
  const source = await readFile(path, 'utf8')
  const parts = []
  let at = 0
  for (const match of source.matchAll(IMPORT)) {
    parts.push(source.slice(at, match.index), await bundle(resolve(dirname(path), match[1])))
    at = match.index + match[0].length
  }
  parts.push(source.slice(at))
  return parts.map(part => part.trim()).filter(Boolean).join('\n\n')
}

const output = await bundle(resolve(root, 'src/styles.css'))
await mkdir(resolve(root, 'dist'), { recursive: true })
await writeFile(resolve(root, 'dist/styles.css'), `${output}\n`, 'utf8')
