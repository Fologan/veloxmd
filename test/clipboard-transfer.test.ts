import { describe, expect, it } from 'vitest'
import { markdownToClipboardHtml } from '../src/features/comfort'
import { transferText } from '../src/features/clipboard'

const data = (values: Record<string, string>) => ({ getData: (type: string) => values[type] ?? '' })

describe('transferText', () => {
  it('lo copiado del propio editor vuelve igual', () => {
    const text = '- [ ] a **b**'
    expect(transferText(data({ 'text/plain': text, 'text/html': markdownToClipboardHtml(text), 'text/markdown': 'otro' }))).toBe(text)
  })

  it('el Markdown que viene como tal gana al HTML', () => {
    expect(transferText(data({ 'text/plain': 'x', 'text/html': '<b>x</b>', 'text/markdown': '# x' }))).toBe('# x')
  })

  it('convierte el HTML, salvo que se apague', () => {
    const html = data({ 'text/plain': 'hola', 'text/html': '<p><b>hola</b></p>' })
    expect(transferText(html)).toBe('**hola**')
    expect(transferText(html, { convertHtml: false })).toBe('hola')
  })

  it('una dirección con título es un enlace; si es una imagen, una imagen', () => {
    expect(transferText(data({ 'text/plain': 'Portada', 'text/uri-list': '# nota\r\nhttps://a.com/x' }))).toBe('[Portada](https://a.com/x)')
    expect(transferText(data({ 'text/plain': 'Foto', 'text/uri-list': 'https://a.com/x.png?w=1' }))).toBe('![Foto](https://a.com/x.png?w=1)')
  })

  it('una dirección sin título, o varias, se quedan como texto', () => {
    expect(transferText(data({ 'text/plain': 'https://a.com/á', 'text/uri-list': 'https://a.com/%C3%A1' }))).toBe('https://a.com/á')
    expect(transferText(data({ 'text/uri-list': 'https://a.com\nhttps://b.com' }))).toBe('https://a.com\nhttps://b.com')
    expect(transferText(data({ 'text/plain': 'a\nb', 'text/uri-list': 'https://a.com\nhttps://b.com' }))).toBe('a\nb')
  })
})
