// =============================================================================
// La foto de un bloque HTML: la página se pone en marcha un momento, se le pide
// cómo se ve y se pasa a píxeles. Sin capturar la pantalla: el navegador la
// vuelve a dibujar dentro de una imagen SVG, donde el código no corre.
// =============================================================================

import { CHANNEL, SCREEN_HEIGHT } from './harness.js'
import { htmlPage } from './page.js'

export interface PagePictureOptions {
  /** Ancho de la página, en píxeles de CSS. */
  width?: number
  /** Cuántos píxeles por cada uno de CSS: a 2, las letras salen nítidas. */
  scale?: number
}

const TALLEST_PICTURE = 4000
/** Lo que se le deja para dibujarse después de cargar, y lo que se espera como mucho. */
const SETTLE = 500
const PATIENCE = 6000

let taken = 0

interface Look {
  css: string
  markup: string
  width: number
  height: number
}

/** Abre la página fuera de la vista, la deja asentarse y le pide cómo se ve. */
function takeLook(code: string, width: number): Promise<Look | null> {
  return new Promise((resolve) => {
    const frame = document.createElement('iframe')
    frame.name = `veloxmd-picture-${++taken}`
    // Dentro de la ventana aunque no se vea: fuera de ella el navegador no la anima.
    frame.style.cssText = `position:fixed;left:0;top:0;z-index:-1;width:${width}px;height:${SCREEN_HEIGHT}px;border:0;opacity:0;pointer-events:none`
    frame.setAttribute('sandbox', 'allow-scripts allow-forms')
    frame.setAttribute('aria-hidden', 'true')
    frame.tabIndex = -1
    const focused = document.activeElement as HTMLElement | null
    const finish = (look: Look | null) => {
      clearTimeout(limit)
      window.removeEventListener('message', listen)
      frame.remove()
      resolve(look)
    }
    const listen = ({ source, data }: MessageEvent) => {
      if (data?.[CHANNEL] === 'gone' && data.name === frame.name) return finish(null)
      if (source !== frame.contentWindow) return
      if (data?.[CHANNEL] === 'size' && data.height > 0) frame.style.height = `${Math.min(TALLEST_PICTURE, Number(data.height))}px`
      if (data?.[CHANNEL] === 'stuck') finish(null)
      if (data?.[CHANNEL] !== 'picture') return
      const { css, markup, height } = data
      const readable = typeof css === 'string' && typeof markup === 'string' && height > 0
      finish(readable ? { css, markup, width, height: Math.min(TALLEST_PICTURE, Math.ceil(Number(height))) } : null)
    }
    const limit = setTimeout(() => finish(null), PATIENCE)
    window.addEventListener('message', listen)
    frame.addEventListener('load', () => {
      if (document.activeElement === frame) focused?.focus({ preventScroll: true })
      setTimeout(() => frame.contentWindow?.postMessage({ [CHANNEL]: 'picture' }, '*'), SETTLE)
    }, { once: true })
    frame.srcdoc = htmlPage(code)
    document.body.append(frame)
  })
}

const XHTML = 'http://www.w3.org/1999/xhtml'

function drawingOf({ css, markup, width, height }: Look): string {
  // En la imagen la raíz es el SVG: `:root` también tiene que valer para la página.
  const rules = css.replace(/:root\b/g, ':is(:root,html)').replace(/\]\]>/g, ']]\\>')
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<style><![CDATA[html{font-family:system-ui,sans-serif}\n${rules}]]></style>`,
    `<foreignObject width="${width}" height="${height}"><div xmlns="${XHTML}" style="height:100%;overflow:hidden;background:#fff">${markup}</div></foreignObject></svg>`,
  ].join('')
}

/**
 * Cómo se ve un bloque HTML, en un PNG. `null` si no se pudo: se cuelga, tarda
 * demasiado o el navegador no deja sacar la imagen.
 */
export async function pagePicture(code: string, { width = 800, scale = 2 }: PagePictureOptions = {}): Promise<Blob | null> {
  const look = await takeLook(code, width)
  if (!look) return null
  try {
    const image = new Image()
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(drawingOf(look))}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = look.width * scale
    canvas.height = look.height * scale
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) return null
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
  } catch {
    return null
  }
}
