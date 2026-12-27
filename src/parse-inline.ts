// =============================================================================
// Base Inline Parser — preserves syntax markers for 1:1 cursor mapping
// =============================================================================

import { parseInline } from './inline-engine.js'
import type { LiveSegment } from './types.js'

export function parseLiveInline(text: string): LiveSegment[] {
  return parseInline(text, { basic: true })
}
