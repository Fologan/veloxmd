// =============================================================================
// De un bloque ```html de la nota al documento que se dibuja: el mismo código,
// con su puesta en marcha delante, los bucles con freno y sin salida a internet.
// Puro.
// =============================================================================

import { FULL, SCREEN_HEIGHT, SCREEN_UNIT, harness } from './harness.js'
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
/** Lo que hay que cambiar en unos estilos, o algo donde esas letras no son lo que parecen: un comentario, un texto o los datos de una foto. */
const SCREEN_WORDS = /\/\*[\s\S]*?\*\/|url\((?:"[^"]*"|'[^']*'|[^)]*)\)|"[^"\n]*"|'[^'\n]*'|(?<query>@(?:media|container)\b[^{;]*)|(?<full>:(?:fullscreen|-webkit-full-screen|-moz-full-screen)\b)|(?<![\w#-])(?<amount>[+-]?\d*\.?\d+)[sld]?vh\b/gi
const QUERY_UNIT = /(\d*\.?\d+)[sld]?vh\b/gi

const pixels = (amount: string) => +((Number(amount) * SCREEN_HEIGHT) / 100).toFixed(2)

/**
 * El bloque crece hasta lo que mide su contenido, así que «el alto de la
 * ventana» no puede depender de él: crecería sin parar. Es siempre el mismo,
 * salvo a pantalla completa, donde `harness.ts` da el de verdad. Una condición
 * (`@media`) no admite variables y se queda con el fijo.
 */
const fixedScreen = (css: string) => css.replace(SCREEN_WORDS, (whole, ...rest) => {
  const { query, full, amount } = rest[rest.length - 1] as Partial<Record<'query' | 'full' | 'amount', string>>
  if (query) return query.replace(QUERY_UNIT, (_, value: string) => `${pixels(value)}px`)
  if (full) return `[${FULL}]`
  return amount ? `calc(var(${SCREEN_UNIT}, ${SCREEN_HEIGHT / 100}px) * ${Number(amount)})` : whole
})

/** Lo mismo que hace el navegador con un elemento a pantalla completa. */
const FULL_LOOK = `[${FULL}]:not(html){${[
  'position:fixed', 'inset:0', 'z-index:2147483647', 'box-sizing:border-box', 'margin:0', 'transform:none',
  'width:100%', 'min-width:0', 'max-width:none', 'height:100%', 'min-height:0', 'max-height:none',
].map((rule) => `${rule}!important`).join(';')};object-fit:contain}`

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
    `<style>html{font-family:system-ui,sans-serif;scrollbar-width:none}${FULL_LOOK}</style>`,
    `<script>${harness(asked)}</script>`,
    body,
  ].join('\n')
}
