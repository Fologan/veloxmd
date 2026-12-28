// Pegado HTML → Markdown sin bibliotecas.
import { describe, expect, it } from 'vitest'
import { htmlToMarkdown, OWN_HTML, shouldConvertHtml } from '../src/features/clipboard'

const md = htmlToMarkdown

describe('htmlToMarkdown — bloques', () => {
  it('párrafos separados por una línea en blanco', () => {
    expect(md('<p>Uno</p><p>Dos</p>')).toBe('Uno\n\nDos')
  })

  it('br es un salto de línea y no deja espacios al final', () => {
    expect(md('<p>Uno <br> dos<br></p>')).toBe('Uno\ndos')
  })

  it('encabezados h1–h6 en estilo ATX', () => {
    expect(md('<h1>Uno</h1><h3>Tres</h3><h6>Seis</h6>')).toBe('# Uno\n\n### Tres\n\n###### Seis')
  })

  it('un br dentro de un encabezado se vuelve espacio', () => {
    expect(md('<h2>Hola<br>mundo</h2>')).toBe('## Hola mundo')
  })

  it('un encabezado vacío no deja rastro', () => {
    expect(md('<h2> </h2><p>x</p>')).toBe('x')
  })

  it('hr es ---', () => {
    expect(md('<p>a</p><hr><p>b</p>')).toBe('a\n\n---\n\nb')
  })

  it('blockquote simple y anidado', () => {
    expect(md('<blockquote><p>Uno</p><p>Dos</p></blockquote>')).toBe('> Uno\n>\n> Dos')
    expect(md('<blockquote><p>Fuera</p><blockquote><p>Dentro</p></blockquote></blockquote>')).toBe('> Fuera\n>\n> > Dentro')
  })

  it('texto suelto y divs', () => {
    expect(md('Hola <div>mundo</div> adiós')).toBe('Hola\n\nmundo\n\nadiós')
  })

  it('máximo una línea en blanco seguida', () => {
    expect(md('<p>a</p><p></p><p>&nbsp;</p><br><br><p>b</p>')).toBe('a\n\nb')
  })
})

describe('htmlToMarkdown — inline', () => {
  it('negrita, cursiva, tachado, resaltado', () => {
    expect(md('<p><strong>n</strong> <b>b</b> <em>e</em> <i>i</i> <del>d</del> <s>s</s> <strike>k</strike> <mark>m</mark></p>'))
      .toBe('**n** **b** *e* *i* ~~d~~ ~~s~~ ~~k~~ ==m==')
  })

  it('los espacios quedan fuera de los delimitadores', () => {
    expect(md('<p>Hola<b> mundo </b>adiós</p>')).toBe('Hola **mundo** adiós')
  })

  it('anidados del mismo tipo no se duplican', () => {
    expect(md('<p><b>a <strong>b</strong> c</b></p>')).toBe('**a b c**')
  })

  it('combinación de negrita y cursiva', () => {
    expect(md('<p><b><i>x</i></b></p>')).toBe('***x***')
  })

  it('runs contiguos (Word) se funden', () => {
    expect(md('<p><b>Ho</b><b>la</b></p>')).toBe('**Hola**')
  })

  it('sub y sup', () => {
    expect(md('<p>H<sub>2</sub>O y x<sup>2</sup></p>')).toBe('H~2~O y x^2^')
  })

  it('código en línea', () => {
    expect(md('<p>Usa <code>npm i</code></p>')).toBe('Usa `npm i`')
  })

  it('código en línea con backticks usa más backticks', () => {
    expect(md('<p><code>a`b</code></p>')).toBe('``a`b``')
    expect(md('<p><code>`x`</code></p>')).toBe('`` `x` ``')
  })

  it('el código en línea no se escapa', () => {
    expect(md('<p><code>*a* [b]</code></p>')).toBe('`*a* [b]`')
  })
})

describe('htmlToMarkdown — enlaces e imágenes', () => {
  it('enlace con texto', () => {
    expect(md('<a href="https://example.com/a b">Ejemplo</a>')).toBe('[Ejemplo](https://example.com/a%20b)')
  })

  it('enlace cuyo texto es la URL', () => {
    expect(md('<a href="https://example.com">https://example.com</a>')).toBe('<https://example.com>')
    expect(md('<a href="mailto:a@b.c">a@b.c</a>')).toBe('<mailto:a@b.c>')
  })

  it('enlace con paréntesis y título', () => {
    expect(md('<a href="https://w.org/A_(b)" title="T">x</a>')).toBe('[x](https://w.org/A_\\(b\\) "T")')
  })

  it('enlaces sin href o javascript: dejan solo el texto', () => {
    expect(md('<a name="x">ancla</a> <a href="javascript:void(0)">js</a>')).toBe('ancla js')
  })

  it('imagen, incluida data: URL', () => {
    expect(md('<img src="a.png" alt="Un [gato]">')).toBe('![Un \\[gato\\]](a.png)')
    expect(md('<img src="data:image/png;base64,AAAA" alt="x">')).toBe('![x](data:image/png;base64,AAAA)')
    expect(md('<img alt="sin src">')).toBe('')
  })

  it('imagen dentro de un enlace', () => {
    expect(md('<a href="https://x.y"><img src="i.png" alt="i"></a>')).toBe('[![i](i.png)](https://x.y)')
  })
})

describe('htmlToMarkdown — listas', () => {
  it('ul y ol simples', () => {
    expect(md('<ul><li>a</li><li>b</li></ul>')).toBe('- a\n- b')
    expect(md('<ol><li>a</li><li>b</li></ol>')).toBe('1. a\n2. b')
  })

  it('ol respeta start y value', () => {
    expect(md('<ol start="9"><li>a</li><li>b</li><li value="20">c</li></ol>')).toBe('9. a\n10. b\n20. c')
  })

  it('anidadas: 2 espacios en ul, alineadas al marcador en ol', () => {
    expect(md('<ul><li>a<ul><li>b<ol><li>c<ul><li>d</li></ul></li></ol></li></ul></li></ul>'))
      .toBe('- a\n  - b\n    1. c\n       - d')
  })

  it('ol de dos cifras alinea con su marcador', () => {
    expect(md('<ol start="10"><li>a<ul><li>b</li></ul></li></ol>')).toBe('10. a\n    - b')
  })

  it('li con párrafo sigue siendo lista compacta', () => {
    expect(md('<ul><li><p>a</p><ul><li><p>b</p></li></ul></li><li><p>c</p></li></ul>')).toBe('- a\n  - b\n- c')
  })

  it('li con dos párrafos', () => {
    expect(md('<ul><li><p>a</p><p>b</p></li></ul>')).toBe('- a\n\n  b')
  })

  it('casillas de tarea', () => {
    expect(md('<ul><li><input type="checkbox" checked> hecho</li><li><input type="checkbox">pendiente</li></ul>'))
      .toBe('- [x] hecho\n- [ ] pendiente')
  })

  it('casillas estilo GitHub', () => {
    expect(md('<ul class="contains-task-list"><li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" disabled=""> uno</li></ul>'))
      .toBe('- [ ] uno')
  })

  it('una lista anidada directamente en otra (HTML inválido) cuelga del item anterior', () => {
    expect(md('<ul><li>a</li><ul><li>b</li></ul><li>c</li></ul>')).toBe('- a\n  - b\n- c')
  })

  it('código dentro de un item se sangra', () => {
    expect(md('<ul><li>a<pre><code>x\ny</code></pre></li></ul>')).toBe('- a\n\n  ```\n  x\n  y\n  ```')
  })
})

describe('htmlToMarkdown — código', () => {
  it('pre/code con lenguaje', () => {
    expect(md('<pre><code class="language-ts">const a = 1\n\n\n\nconst b = 2\n</code></pre>'))
      .toBe('```ts\nconst a = 1\n\n\n\nconst b = 2\n```')
  })

  it('pre sin lenguaje conserva espacios', () => {
    expect(md('<pre>  a  b\n    c</pre>')).toBe('```\n  a  b\n    c\n```')
  })

  it('pre con ``` dentro usa una valla más larga', () => {
    expect(md('<pre><code>```\nx\n```</code></pre>')).toBe('````\n```\nx\n```\n````')
  })

  it('bloque resaltado de GitHub', () => {
    expect(md('<div class="highlight highlight-source-python"><pre>print(1)</pre></div>')).toBe('```python\nprint(1)\n```')
  })
})

describe('htmlToMarkdown — tablas', () => {
  it('tabla con thead', () => {
    const html = '<table><thead><tr><th>A</th><th align="right">B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>'
    expect(md(html)).toBe('| A | B |\n| --- | --: |\n| 1 | 2 |')
  })

  it('tabla sin cabecera usa la primera fila; escapa | y une líneas con <br>', () => {
    const html = '<table><tr><td>x|y</td><td style="text-align:center">b</td></tr><tr><td><p>uno</p><p>dos</p></td><td><b>c</b></td></tr></table>'
    expect(md(html)).toBe('| x\\|y | b |\n| --- | :-: |\n| uno<br>dos | **c** |')
  })

  it('filas desiguales y colspan se rellenan', () => {
    expect(md('<table><tr><th colspan="2">A</th><th>B</th></tr><tr><td>1</td></tr></table>')).toBe('| A |  | B |\n| --- | --- | --- |\n| 1 |  |  |')
  })

  it('una celda con rowspan deja su hueco en las filas que ocupa, y las demás no se corren', () => {
    expect(md('<table><tr><th>A</th><th>B</th><th>C</th></tr><tr><td rowspan="2">1</td><td>2</td><td>3</td></tr><tr><td>4</td><td>5</td></tr><tr><td>6</td><td>7</td><td>8</td></tr></table>'))
      .toBe('| A | B | C |\n| --- | --- | --- |\n| 1 | 2 | 3 |\n|  | 4 | 5 |\n| 6 | 7 | 8 |')
    // Con colspan a la vez, en medio de la fila, y sin salirse de la tabla.
    expect(md('<table><tr><th>A</th><th>B</th><th>C</th><th>D</th></tr><tr><td>1</td><td rowspan="9" colspan="2">2</td><td>3</td></tr><tr><td>4</td><td>5</td></tr></table>'))
      .toBe('| A | B | C | D |\n| --- | --- | --- | --- |\n| 1 | 2 |  | 3 |\n| 4 |  |  | 5 |')
  })
})

describe('htmlToMarkdown — limpieza y espacios', () => {
  it('ignora script, style, head, meta y comentarios', () => {
    expect(md('<html><head><title>T</title><style>p{}</style><meta charset="utf-8"></head><body><!--StartFragment--><script>x()</script><p>Hola</p><!--EndFragment--></body></html>'))
      .toBe('Hola')
  })

  it('colapsa espacios como el navegador', () => {
    expect(md('<p>  Hola \n\n   <span> mundo </span>  <b> grande </b>\t fin </p>')).toBe('Hola mundo **grande** fin')
  })

  it('nbsp cuenta como espacio', () => {
    expect(md('<p>a&nbsp;&nbsp;b</p>')).toBe('a b')
  })

  it('elementos ocultos no aparecen', () => {
    expect(md('<p>a<span style="display:none">oculto</span>b</p>')).toBe('ab')
  })
})

describe('htmlToMarkdown — escapes', () => {
  it('escapa * y _ solo donde cambian el sentido', () => {
    expect(md('<p>2 * 3 = 6, snake_case, *no* _tampoco_</p>')).toBe('2 * 3 = 6, snake_case, \\*no\\* \\_tampoco\\_')
  })

  it('escapa marcadores de bloque al principio de línea', () => {
    expect(md('<p># no título</p><p>1. no lista</p><p>- no item</p><p>&gt; no cita</p><p>+ tampoco</p>'))
      .toBe('\\# no título\n\n1\\. no lista\n\n\\- no item\n\n\\> no cita\n\n\\+ tampoco')
  })

  it('no escapa # ni números en mitad de línea', () => {
    expect(md('<p>El #1 de 2024. Precio 5 - 3</p>')).toBe('El #1 de 2024. Precio 5 - 3')
  })

  it('escapa corchetes, backticks, == y pares de ~ ^ $', () => {
    expect(md('<p>[a](b) `c` a==b ~x~ $5 y $6 2^3</p>')).toBe('\\[a\\](b) \\`c\\` a\\=\\=b \\~x\\~ \\$5 y \\$6 2^3')
  })

  it('escapa líneas que serían una regla horizontal', () => {
    expect(md('<p>a<br>---</p>')).toBe('a\n\\---')
  })

  it('escapa < que parecería HTML', () => {
    expect(md('<p>&lt;div&gt; y 3 &lt; 4</p>')).toBe('\\<div> y 3 < 4')
  })
})

describe('htmlToMarkdown — Word', () => {
  const word = `<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><meta name=Generator content="Microsoft Word 15"><style><!-- p.MsoNormal {mso-style-parent:""} --></style></head>
<body lang=ES style='tab-interval:35.4pt'><!--StartFragment-->
<h1><a name="_Toc1"></a><span lang=ES>Informe<o:p></o:p></span></h1>
<p class=MsoNormal><span lang=ES>Texto con <b style='mso-bidi-font-weight:normal'>negrita</b><b> partida</b> y <i>cursiva</i>.<o:p></o:p></span></p>
<p class=MsoNormal><o:p>&nbsp;</o:p></p>
<p class=MsoListParagraphCxSpFirst style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; </span></span></span><![endif]><span lang=ES>Uno<o:p></o:p></span></p>
<p class=MsoListParagraphCxSpMiddle style='margin-left:72.0pt;mso-list:l0 level2 lfo1'><![if !supportLists]><span style='font-family:"Courier New"'><span style='mso-list:Ignore'>o<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span></span><![endif]><span lang=ES>Uno.uno<o:p></o:p></span></p>
<p class=MsoListParagraphCxSpLast style='mso-list:l0 level1 lfo1'><![if !supportLists]><span style='mso-list:Ignore'>·<span>&nbsp;&nbsp; </span></span><![endif]><span lang=ES>Dos<o:p></o:p></span></p>
<p class=MsoListParagraph style='mso-list:l1 level1 lfo2'><![if !supportLists]><span style='mso-list:Ignore'>3.<span>&nbsp;&nbsp; </span></span><![endif]>Tercero<o:p></o:p></p>
<p class=MsoNormal><span style='mso-spacerun:yes'>&nbsp;</span>Fin<o:p></o:p></p>
<!--EndFragment--></body></html>`

  it('convierte el HTML de Word sin dejar basura', () => {
    expect(md(word)).toBe(
      '# Informe\n\nTexto con **negrita partida** y *cursiva*.\n\n- Uno\n  - Uno.uno\n- Dos\n\n3. Tercero\n\nFin',
    )
  })

  it('lo considera estructurado', () => {
    expect(shouldConvertHtml(word, 'Informe\nTexto con negrita partida y cursiva.')).toBe(true)
  })
})

describe('htmlToMarkdown — Google Docs', () => {
  const docs = '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1234-abcd">'
    + '<h2 dir="ltr" style="line-height:1.38;"><span style="font-size:16pt;font-weight:400;">Título</span></h2>'
    + '<p dir="ltr" style="line-height:1.38;margin-top:0pt;"><span style="font-size:11pt;font-weight:400;font-style:normal;text-decoration:none;white-space:pre-wrap;">Texto </span>'
    + '<span style="font-size:11pt;font-weight:700;white-space:pre-wrap;">fuerte</span>'
    + '<span style="font-weight:400;font-style:italic;"> y suave</span>'
    + '<span style="text-decoration:line-through;"> tachado</span>'
    + '<span style="vertical-align:super;">1</span></p>'
    + '<br>'
    + '<ul style="margin-top:0;"><li dir="ltr" style="list-style-type:disc;" aria-level="1"><p dir="ltr" role="presentation"><span>Item</span></p></li>'
    + '<ul><li aria-level="2"><p role="presentation"><span>Sub</span></p></li></ul></ul>'
    + '<p dir="ltr"><a href="https://ejemplo.com" style="text-decoration:none;"><span style="color:#1155cc;text-decoration:underline;">enlace</span></a></p>'
    + '</b><br class="Apple-interchange-newline">'

  it('el <b> envoltorio no es negrita y los estilos sí cuentan', () => {
    expect(md(docs)).toBe('## Título\n\nTexto **fuerte** *y suave* ~~tachado~~^1^\n\n- Item\n  - Sub\n\n[enlace](https://ejemplo.com)')
  })

  it('texto normal de Google Docs no se convierte', () => {
    const plain = '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-x"><span style="font-weight:400;">Solo texto</span></b>'
    expect(md(plain)).toBe('Solo texto')
    expect(shouldConvertHtml(plain, 'Solo texto')).toBe(false)
  })
})

describe('shouldConvertHtml', () => {
  it('false si lleva la marca de Zafiro', () => {
    expect(shouldConvertHtml(`${OWN_HTML}<h1>Hola</h1>`, '# Hola')).toBe(false)
  })

  it('false para texto plano envuelto (editor de código)', () => {
    const vscode = '<div style="color: #d4d4d4;background-color: #1e1e1e;font-family: Consolas;white-space: pre;"><div><span style="color: #569cd6;">const</span><span> a = </span><span style="color: #b5cea8;">1</span></div></div>'
    expect(shouldConvertHtml(vscode, 'const a = 1')).toBe(false)
  })

  it('false para un único pre', () => {
    expect(shouldConvertHtml('<pre><code>x = 1</code></pre>', 'x = 1')).toBe(false)
  })

  it('false si no hay HTML', () => {
    expect(shouldConvertHtml('', 'hola')).toBe(false)
    expect(shouldConvertHtml('<p>hola</p>', 'hola')).toBe(false)
  })

  it('true con encabezados, listas, enlaces, énfasis, tablas, imágenes o código', () => {
    expect(shouldConvertHtml('<h1>Hola</h1>', 'Hola')).toBe(true)
    expect(shouldConvertHtml('<ul><li>a</li></ul>', 'a')).toBe(true)
    expect(shouldConvertHtml('<a href="https://x.y">x</a>', 'x')).toBe(true)
    expect(shouldConvertHtml('<p>a <em>b</em></p>', 'a b')).toBe(true)
    expect(shouldConvertHtml('<table><tr><td>a</td></tr></table>', 'a')).toBe(true)
    expect(shouldConvertHtml('<img src="a.png">', '')).toBe(true)
    expect(shouldConvertHtml('<p>usa <code>x</code></p>', 'usa x')).toBe(true)
  })

  it('false con varios párrafos sin formato', () => {
    expect(shouldConvertHtml('<p>texto</p><p>más</p>', 'texto\n\nmás')).toBe(false)
  })
})
