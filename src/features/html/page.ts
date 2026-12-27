// =============================================================================
// De un bloque ```html de la nota al documento que se dibuja: el mismo código,
// con su puesta en marcha delante, los bucles con freno y sin salida a internet.
// Puro.
// =============================================================================

import { SCREEN_HEIGHT, harness } from './harness.js'
import { guardLoops } from './loop-guard.js'

/**
 * Todo va dentro del bloque: estilos, código e imágenes `data:`. Nada entra de
 * internet ni sale hacia él.
 */
const POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'media-src data: blob:',
  'font-src data:',
  "form-action 'none'",
  "base-uri 'none'",
].join('; ')

const SCRIPT = /(<script\b[^>]*>)([\s\S]*?)(<\/script\b)/gi
const SCRIPT_TYPE = /\btype\s*=\s*["']?([^"'\s>]*)/i
const STYLE = /(<style\b[^>]*>)([\s\S]*?)(<\/style\b)/gi
const STYLE_ATTRIBUTE = /(\sstyle\s*=\s*)(["'])([\s\S]*?)\2/gi
/** Una medida en `vh`, o algo donde esas letras no son una medida: un comentario, un texto o los datos de una foto. */
const SCREEN_UNIT = /\/\*[\s\S]*?\*\/|url\((?:"[^"]*"|'[^']*'|[^)]*)\)|"[^"\n]*"|'[^'\n]*'|(?<![\w#])(\d*\.?\d+)[sld]?vh\b/gi

/**
 * El bloque crece hasta lo que mide su contenido, así que «el alto de la
 * ventana» no puede depender de él: crecería sin parar. Es siempre el mismo.
 */
const fixedScreen = (css: string) => css.replace(SCREEN_UNIT, (whole, amount?: string) => (amount ? `${+((Number(amount) * SCREEN_HEIGHT) / 100).toFixed(2)}px` : whole))

function isJavaScript(tag: string): boolean {
  const type = SCRIPT_TYPE.exec(tag)?.[1].toLowerCase() ?? ''
  return !type || type === 'module' || /^(text|application)\/(x-)?(java|ecma)script$/.test(type)
}

/** El documento completo para el `srcdoc` de un `<iframe>`. Con `asked`, tiene más tiempo para arrancar. */
export function htmlPage(code: string, asked = false): string {
  const body = code
    .replace(SCRIPT, (whole, tag: string, script: string, end: string) => (isJavaScript(tag) ? tag + guardLoops(script) + end : whole))
    .replace(STYLE, (_, tag: string, css: string, end: string) => tag + fixedScreen(css) + end)
    .replace(STYLE_ATTRIBUTE, (_, name: string, quote: string, css: string) => name + quote + fixedScreen(css) + quote)
  return [
    '<!doctype html><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${POLICY}">`,
    '<meta name="viewport" content="width=device-width">',
    '<style>html{font-family:system-ui,sans-serif;scrollbar-width:none}</style>',
    `<script>${harness(asked)}</script>`,
    body,
  ].join('\n')
}
