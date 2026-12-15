// Todo lo que es fácil querer cambiar está aquí: modelo, carpetas, y el prompt.
export const DEFAULTS = {
  model: 'gemini-3.8-flash',
  repo: 'DGB-I/yt-conocimiento',
  branch: 'main',
  folder: 'videos',
};

export const PROMPT = `Eres un asistente que convierte vídeos de YouTube en material de estudio.
Analiza el vídeo adjunto y devuelve SOLO JSON con estos campos:
- "title": título del vídeo.
- "channel": nombre del canal, si se ve o se menciona; si no, "".
- "language": código del idioma hablado (es, en, ...).
- "summary": resumen en español, 5-8 frases, centrado en lo que se enseña y cómo funciona.
- "key_points": lista de 5-12 puntos clave en español (herramientas, pasos, configuraciones, cifras, trucos).
- "tags": 3-8 etiquetas cortas en minúsculas, en español.
- "transcript": transcripción COMPLETA y literal en el idioma original, en párrafos, cada párrafo empezando por la marca de tiempo [mm:ss] (o [h:mm:ss]). Si hay texto en pantalla, código, menús o ajustes importantes que no se dicen en voz alta, añádelos entre corchetes como [En pantalla: ...].`;

export const SCHEMA = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING' },
    channel: { type: 'STRING' },
    language: { type: 'STRING' },
    summary: { type: 'STRING' },
    key_points: { type: 'ARRAY', items: { type: 'STRING' } },
    tags: { type: 'ARRAY', items: { type: 'STRING' } },
    transcript: { type: 'STRING' },
  },
  required: ['title', 'summary', 'key_points', 'tags', 'transcript'],
};

// README que se crea en el repo de conocimiento la primera vez que guardas algo.
export const KNOWLEDGE_README = `# Conocimiento de YouTube

Un archivo por vídeo en \`videos/<tema>/<fecha>-<titulo>.md\`: metadatos, mi nota, resumen, puntos clave y transcripción completa con marcas de tiempo.

## Para una IA (Claude, ChatGPT, Gemini…)

Empieza leyendo \`index.json\` (título, canal, tema, etiquetas, resumen y ruta de cada vídeo) y abre los \`.md\` que interesen.
La sección **Mi nota** explica por qué se guardó cada vídeo y qué se quiere conseguir con él.
`;
