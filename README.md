# yt-transcriptor

App (PWA) para guardar vídeos de YouTube como conocimiento. Se instala en el móvil desde Brave y aparece en el menú *Compartir* de YouTube; en escritorio se pega el enlace.

- El código está en `docs/` (HTML + JS, sin dependencias ni compilación) y se sirve con GitHub Pages.
- Los vídeos **no** se guardan aquí, sino en el repo privado `yt-conocimiento`: `videos/<tema>/<fecha>-<titulo>.md` + `index.json`.
- Gemini "ve" el vídeo por su URL y devuelve transcripción, resumen, puntos clave y etiquetas.
- Las claves (Gemini y GitHub) se guardan solo en el navegador de cada dispositivo, nunca en ningún repo.
- Para cambiar el modelo, el prompt o el repo por defecto: `docs/config.js`.
