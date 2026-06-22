// Nombre del caché (cambiar la versión para forzar actualización)
const CACHE_NAME = 'cryptrader-v1';

// Archivos imprescindibles para el modo offline
const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/manifest.json',
  'https://unpkg.com/dexie@3.2.4/dist/dexie.js',
  'https://cdn.jsdelivr.net/npm/bootstrap@5.3.0/dist/css/bootstrap.min.css',
  'https://cdn.jsdelivr.net/npm/bootstrap@5.3.0/dist/js/bootstrap.bundle.min.js'
];

// Instalación: precache de recursos
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(PRECACHE_URLS))
  );
  self.skipWaiting();
});

// Activación: limpiar cachés antiguos
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))
    )
  );
  self.clients.claim();
});

// Estrategia de caché: Cache First (offline primero)
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  event.respondWith(
    caches.match(event.request).then(cached => cached || fetch(event.request))
  );
});

// ====== PERIODIC BACKGROUND SYNC ======
self.addEventListener('periodicsync', event => {
  if (event.tag === 'deepseek-analysis') {
    event.waitUntil(ejecutarAnalisisProgramado());
  }
});

// Función que se ejecuta en segundo plano
async function ejecutarAnalisisProgramado() {
  try {
    // Leer configuración desde IndexedDB (Dexie en el SW)
    const db = await abrirBD();
    const config = await db.config.get('config');
    if (!config || !config.apiKeyCifrada) {
      console.warn('No hay API Key configurada');
      return;
    }

    // Descifrar la API Key
    const apiKey = await descifrar(config.apiKeyCifrada, config.iv, config.salt);
    if (!apiKey) throw new Error('No se pudo descifrar la API Key');

    // Preparar la pregunta (usar la guardada o la por defecto)
    const pregunta = config.pregunta || 'Deepseek, actúa como un trader profesional...';
    const moneda = config.moneda || 'BTC';

    // Llamar a la API de DeepSeek
    const respuesta = await llamarDeepSeek(apiKey, pregunta, moneda);

    // Guardar en el historial
    await db.historial.add({
      fecha: new Date().toISOString(),
      moneda,
      pregunta,
      respuesta,
      timestamp: Date.now()
    });

    // Mostrar notificación
    const titulo = `Análisis de ${moneda}/USDT completado`;
    const opciones = {
      body: respuesta.length > 150 ? respuesta.substring(0, 150) + '...' : respuesta,
      icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text y=".9em" font-size="90">📈</text></svg>',
      tag: 'deepseek-analysis'
    };
    self.registration.showNotification(titulo, opciones);

  } catch (error) {
    self.registration.showNotification('Error en análisis', {
      body: error.message,
      icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text y=".9em" font-size="90">⚠️</text></svg>'
    });
  }
}

// IndexedDB en el Service Worker (usando Dexie desde el scope global)
function abrirBD() {
  importScripts('https://unpkg.com/dexie@3.2.4/dist/dexie.js');
  const db = new Dexie('CryptraderDB');
  db.version(1).stores({
    config: 'key',
    historial: '++id, timestamp'
  });
  return db.open();
}

// Descifrado AES-GCM usando Web Crypto API
async function descifrar(ciphertextBase64, ivBase64, saltBase64) {
  const claveFrase = 'cryptrader-default-secret-2025'; // Cambiar por algo personal
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw', enc.encode(claveFrase), 'PBKDF2', false, ['deriveBits', 'deriveKey']
  );
  const salt = Uint8Array.from(atob(saltBase64), c => c.charCodeAt(0));
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );
  const iv = Uint8Array.from(atob(ivBase64), c => c.charCodeAt(0));
  const ciphertext = Uint8Array.from(atob(ciphertextBase64), c => c.charCodeAt(0));
  const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  return new TextDecoder().decode(decrypted);
}

// Llamada a la API de DeepSeek (debe ser rápida, < 30 s)
async function llamarDeepSeek(apiKey, pregunta, moneda) {
  const url = 'https://openrouter.ai/api/v1/chat/completions';
  const prompt = pregunta.replace('{moneda}', moneda);
  const body = JSON.stringify({
    model: 'deepseek/deepseek-chat',
    messages: [
      { role: 'system', content: 'Eres un trader profesional experto en criptomonedas.' },
      { role: 'user', content: prompt }
    ],
    temperature: 0.7,
    max_tokens: 1000
  });
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
      'HTTP-Referer': 'https://yosue0048.github.io',
      'X-Title': 'Crypto Trader PWA'
    },
    body
  });
  if (!response.ok) {
    const err = await response.json();
    throw new Error(err.error?.message || `Error HTTP: ${response.status}`);
  }
  const data = await response.json();
  return data.choices[0].message.content;
}
