# Páginas HTML

Un bloque ```` ```html ```` se dibuja como una página: su HTML, su CSS y su
JavaScript, todo dentro del bloque. Se activa con `hooks.htmlPages`; sin él, es
código como cualquier otro. Con ```` ```html código ```` (o `code`) se queda
siempre como código.

Solo corre al leer la nota (`LiveViewer`). Al editarla, el bloque es una tarjeta
con el `<title>` de la página, su código y un botón que lleva a verla (`show`).

```ts
new LiveViewer(container, { hooks: { htmlPages: {
  openLink: (url) => window.open(url, '_blank', 'noopener'),
  askLink: async (url) => (confirm(`¿Abrir ${url}?`) ? 'open' : 'ignore'),
} } })
```

## Qué puede y qué no puede

La página corre en un `<iframe sandbox="allow-scripts allow-forms">`: para el
navegador es de otro sitio. No ve la nota, ni la app, ni sus datos guardados.
Una política de contenido corta lo que pide a internet: estilos, código, fotos y
`fetch`. Lo que no se cargó se dice debajo del bloque.

Para abrir una dirección de fuera, con un enlace o con `window.open`, pregunta a
la app (`askLink`), que contesta `open`, `ignore` o `block`. Con `block` se paran
todas las páginas de la nota; la app puede recordarlo (`blocked`, `unblock`). Sin
`askLink` solo se abre lo que alguien acaba de pulsar.

Queda una salida que un marco no puede cerrarse a sí mismo: cambiar su propia
dirección (`location = …`), que hace una petición antes de que se note. La cierra
la página que contiene el editor, y Zafiro lo hace:

```html
<meta http-equiv="Content-Security-Policy" content="frame-src 'none'">
```

## Qué pasa si…

- **…se queda en un bucle.** `loop-guard.ts` añade a cada `while` y `for` una
  llamada que lo corta a los 2 s. Lo que se le escape (un `onclick`, un cálculo
  dentro de una biblioteca) lo ve `blocks.ts`: pregunta a cada página cada 2 s y
  para la que lleva 6 s sin contestar. Si alguien pulsó en la página o en «Volver
  a probar», los dos plazos son de 90 s: un juego puede tardar en cargar, y en un
  teléfono lento, el triple que en una computadora.
- **…hay muchos.** Solo están en marcha los que se ven, los cercanos y los cuatro
  últimos que se vieron. Al volver a uno que se paró, empieza de nuevo.
- **…crece con la ventana.** El bloque mide lo que su contenido, así que `100vh`
  vale siempre 600 px. A partir de 1600 px se recorre por dentro.
- **…quiere el cursor.** Se le devuelve a quien escribe, salvo que haya pulsado
  dentro. Con `Escape` se vuelve a la nota.

## Su foto

`pagePicture(code)` da un PNG de la página. No captura la pantalla: la pone en
marcha un momento fuera de la vista, le pide su documento tal como está (sin
código, con los lienzos ya dibujados y las animaciones quietas) y lo pinta dentro
de un SVG. `prepareNotePng(text, { drawPage: pagePicture })` las pone en la hoja
de la nota; su sitio va en la valla, ```` ```html #xywh=… ````, y al abrir el PNG
se vuelve al código.

En navegadores que no dejan leer un lienzo con ese SVG dentro, `pagePicture` da
`null` y el PNG lleva solo el código.
