// =============================================================================
// Extended Inline Parser — CommonMark + GFM + Obsidian (ver inline-engine.ts)
// =============================================================================

import { parseInline, type InlineOptions } from './inline-engine.js'
import type { LiveSegment } from './types.js'

export function parseLiveInlinePlus(text: string, options: Omit<InlineOptions, 'basic'> = {}): LiveSegment[] {
  return parseInline(text, options)
}
