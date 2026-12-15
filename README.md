# yt-transcriptor

Biblioteca personal de conocimiento sacado de vídeos de YouTube.

- **`docs/`**: la app (PWA). Se instala en el móvil desde Brave y aparece en el menú *Compartir* de YouTube.
- **`videos/<tema>/<fecha>-<titulo>.md`**: un archivo por vídeo, con metadatos, mi nota, resumen, puntos clave y transcripción completa.
- **`index.json`**: lista de todos los vídeos guardados (título, canal, tema, etiquetas, resumen y ruta).

## Para una IA (Claude, ChatGPT, Gemini…)

Empieza leyendo `index.json` para ver qué hay y luego abre los `.md` que interesen.
La sección **Mi nota** de cada archivo explica por qué se guardó ese vídeo y qué se quiere conseguir con él.

## Cómo funciona

1. Compartes un vídeo desde YouTube a la app.
2. Gemini "ve" el vídeo por su URL y devuelve transcripción + resumen + puntos clave + etiquetas.
3. La app guarda el `.md` en este repo con la API de GitHub y actualiza `index.json`.

Las claves (Gemini y GitHub) se guardan solo en el navegador de cada dispositivo, nunca en el repo.
Para cambiar el modelo o el prompt: `docs/config.js`.
