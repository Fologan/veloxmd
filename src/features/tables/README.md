# Tables

Feature de tablas Markdown y de texto plano de VeloxMD.

## Limite

Esta carpeta contiene todo el comportamiento propio de tablas:

- `types.ts` y `model.ts`: modelo compartido y estilos de borde.
- `parse.ts` y `line.ts`: sintaxis, clases y rangos del parser Markdown canónico; no existe un segundo parser de documentos.
- `unicode-width.ts`: segmentacion por grafemas y medicion con la fuente activa.
- `live-render.ts`: representacion editable medida. Las columnas enteras crecen con espacios; sólo las métricas fraccionarias usan anclas con tab de dos celdas.
- `portable-render.ts`: salida Unicode por celdas, normalizada y sin tabs.
- `clipboard.ts`: selección completa, Copiar y Copy Code sobre la salida portable.
- `static-render.ts` y `overlay.ts`: tabla HTML de lectura y montaje `hybrid` sin foco.
- `controller.ts` y `toolbar.ts`: adaptadores del editor y del portapapeles.
- `ops.ts`: operaciones puras sobre `TableModel` (filas, columnas, alineación, orden natural, rangos, pegar bloques TSV/Markdown/HTML) y formato alineado.
- `actions.ts`: API por posición (`tableActionsAt`, `tableActionsAtCell`) para menús y paletas; funciona en `source` y `hybrid`, enfocada o no.
- `interaction-styles.ts`: estilos inyectados de la selección de celdas, asas y botones "+".

La vista `source` nunca monta el overlay HTML. Conserva el dibujo textual real
y usa la calibración de RATIO: 14 px, `line-height: 1.5`, ligaduras y kerning
desactivados, `white-space: pre` y `tab-size: 2`. Las barras decorativas y la
atenuación del separador pertenecen únicamente a `hybrid`.

`Enter` dentro de una celda conserva la edición estructural de filas. En cambio, `Enter` antes del primer poste de la cabecera o después del último poste de la última fila crea una línea Markdown exterior, mueve allí el caret y desactiva la tabla. Las líneas medidas se renderizan como fuente literal para que sus espacios de alineación no se interpreten como hard breaks al salir del bloque.

El botón Table abre un menú contextual de tamaño constante, independiente del número de columnas. El caret determina la celda activa; desde el menú se selecciona su fila, su columna o la tabla completa. Insertar arriba/abajo o antes/después opera respecto de esa selección, y los cuatro botones de alineación aplican el formato al alcance seleccionado. No se añaden controles ni overlays dentro del Markdown.

VeloxMD conserva el cálculo puro y la edición Markdown. Zafiro sólo instancia el editor y reenvía el evento de carga de fuentes mediante `refreshTableFontMetrics()`; la feature no conoce Tauri, vaults, backlinks, búsqueda, SQLite, memoria ni embeddings.

## Dos salidas

El mismo `TableModel` produce dos representaciones deliberadamente distintas:

1. `renderTableText`: salida viva. Mide grafemas con un `span` oculto configurado desde la fuente computada del editor y usa Canvas como fallback.
2. `renderPortableTable`: salida para copiar o exportar. Calcula anchuras Unicode enteras, toma el máximo por columna, rellena sólo con U+0020 y nunca emite U+0009.

`portableTableTextForSelection` recibe `parseLiveDocumentPlus` como dependencia. Así, Ctrl+C sobre una tabla completa reutiliza el parser canónico y no duplica la sintaxis de tablas.

## Bordes y alineaciones

Ambos renderizadores soportan `markdown`, `box`, `double` y `ascii`, además de `left`, `right`, `center` y `justify`. La barra contextual expone los cuatro bordes; las tablas nuevas usan `box` (Box Drawing) por defecto y una tabla existente conserva el estilo detectado en su fuente. Cambiar de borde mantiene las alineaciones del modelo activo. VeloxMD conserva `::---::` como marcador propio de justificado para que esa alineación sobreviva al ciclo de edición.

## Fuente

La implementación adapta un motor propio anterior (ancho Unicode, tabla de texto
y tabla portable) y su calibración tipográfica.

## Interacción tipo Obsidian

- Con la tabla en edición (cualquier modo): Mayús+flechas en el borde de una celda, arrastrar o Mayús+clic entre celdas crean una selección de celdas, pintada con la API de resaltados de CSS (no se toca el texto). Con selección: Mayús+flechas la amplían, las flechas la recogen en su esquina, Esc vuelve a la celda ancla, Ctrl+A selecciona todo, Supr/Retroceso borran como Obsidian (filas o columnas completas se quitan; si no, se vacían), y copiar/cortar/pegar trabajan por rango (texto Markdown + HTML al copiar; TSV, Markdown o `<table>` HTML al pegar, ampliando la tabla).
- En `hybrid` sin foco, el overlay HTML es interactivo cuando el editor pasa `onEdit`: un clic abre la celda pulsada, arrastrar o Mayús+clic seleccionan celdas (el teclado va a un `textarea` oculto que no deja escapar eventos al documento), las asas de fila y columna se arrastran para moverlas y los botones "+" añaden fila al final y columna a la derecha.
- Todo cambio llega al editor como un único reemplazo de líneas, es decir, un único paso de deshacer.
