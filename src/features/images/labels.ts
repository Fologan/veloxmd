export interface ImageLabels {
  /** Cerrar la imagen a pantalla completa. */
  close: string
  /** Aviso al quitar el ancho puesto a mano. */
  originalSize: string
  /** Nombre de archivo de una imagen pegada (le siguen la fecha y la hora). */
  pastedImage: string
}

export const DEFAULT_IMAGE_LABELS: ImageLabels = { close: 'Close', originalSize: 'Original size', pastedImage: 'Pasted image' }
