import { readFileSync } from "node:fs";
import { join } from "node:path";
import { talosDir } from "./impostazioni.ts";

export const LINGUE = ["it", "en", "es", "de"] as const;
export type Lingua = typeof LINGUE[number];

export const CATALOGO: ReadonlyMap<string, Readonly<Record<"es" | "de", string>>> = new Map([
  ["Talos has finished", { es: "Talos ha terminado", de: "Talos ist fertig" }],
  ["Talos asks for a confirmation", { es: "Talos pide una confirmación", de: "Talos bittet um eine Bestätigung" }],
  ["Talos asks you a question", { es: "Talos te hace una pregunta", de: "Talos stellt dir eine Frage" }],
  ["Go back to the terminal.", { es: "Vuelve al terminal.", de: "Geh zurück zum Terminal." }],
  ["The turn is complete.", { es: "El turno ha terminado.", de: "Der Durchgang ist abgeschlossen." }],
  ["/notifiche              settings menu", { es: "/notifiche              menú de ajustes", de: "/notifiche              Einstellungsmenü" }],
  ["/notifiche stato        state of the notifications", { es: "/notifiche stato        estado de las notificaciones", de: "/notifiche stato        Status der Benachrichtigungen" }],
  ["/notifiche prova        sends a test notification", { es: "/notifiche prova        envía una notificación de prueba", de: "/notifiche prova        sendet eine Testbenachrichtigung" }],
  ["/notifiche on | off     turns the notifications on or off", { es: "/notifiche on | off     activa o desactiva las notificaciones", de: "/notifiche on | off     schaltet die Benachrichtigungen ein oder aus" }],
  ["/notifiche durata N     seconds on the screen (2-60)", { es: "/notifiche durata N     segundos en la pantalla (2-60)", de: "/notifiche durata N     Sekunden auf dem Bildschirm (2-60)" }],
  ["/notifiche animazione X {list}", { es: "/notifiche animazione X {list}", de: "/notifiche animazione X {list}" }],
  ["Notifications: {state}", { es: "Notificaciones: {state}", de: "Benachrichtigungen: {state}" }],
  ["on", { es: "activadas", de: "ein" }],
  ["off", { es: "desactivadas", de: "aus" }],
  ["Sound: {sound}", { es: "Sonido: {sound}", de: "Ton: {sound}" }],
  ["muted", { es: "silenciado", de: "stumm" }],
  ["active", { es: "activo", de: "aktiv" }],
  ["Duration: {n} s", { es: "Duración: {n} s", de: "Dauer: {n} s" }],
  ["Animation: {name}", { es: "Animación: {name}", de: "Animation: {name}" }],
  ["Theme: {theme} (follows /theme)", { es: "Tema: {theme} (sigue /theme)", de: "Design: {theme} (folgt /theme)" }],
  ["Last event: {event}", { es: "Último evento: {event}", de: "Letztes Ereignis: {event}" }],
  ["none", { es: "ninguno", de: "keins" }],
  ["The notifications are off. Turn them on, then try again.", { es: "Las notificaciones están desactivadas. Actívalas y vuelve a intentarlo.", de: "Die Benachrichtigungen sind aus. Schalte sie ein und versuche es erneut." }],
  ["Test notification from /notifiche.", { es: "Notificación de prueba de /notifiche.", de: "Testbenachrichtigung von /notifiche." }],
  ["Test notification sent: look at the bottom right.", { es: "Notificación de prueba enviada: mira abajo a la derecha.", de: "Testbenachrichtigung gesendet: sieh unten rechts nach." }],
  ["Mute the sound", { es: "Silenciar el sonido", de: "Ton stummschalten" }],
  ["Turn the sound on", { es: "Activar el sonido", de: "Ton einschalten" }],
  ["Notification sound · Enter plays and selects · Esc back", { es: "Sonido de las notificaciones · Intro reproduce y elige · Esc atrás", de: "Benachrichtigungston · Enter spielt ab und wählt · Esc zurück" }],
  ["Box animation (entry and exit) · Enter selects and shows a preview · Esc back", { es: "Animación del recuadro (entrada y salida) · Intro elige y muestra una vista previa · Esc atrás", de: "Animation des Fensters (Ein- und Ausblenden) · Enter wählt und zeigt eine Vorschau · Esc zurück" }],
  ["Preview: {name}.", { es: "Vista previa: {name}.", de: "Vorschau: {name}." }],
  ["Talos notifications · theme {theme}", { es: "Notificaciones de Talos · tema {theme}", de: "Talos-Benachrichtigungen · Design {theme}" }],
  ["Test notification", { es: "Notificación de prueba", de: "Testbenachrichtigung" }],
  ["Close", { es: "Cerrar", de: "Schließen" }],
  ["Time on the screen", { es: "Tiempo en la pantalla", de: "Zeit auf dem Bildschirm" }],
  ["Notifications {state} · sound {sound} · {n} s · animation {name}", { es: "Notificaciones {state} · sonido {sound} · {n} s · animación {name}", de: "Benachrichtigungen {state} · Ton {sound} · {n} s · Animation {name}" }],
  ["Talos desktop notifications work only on Windows.", { es: "Las notificaciones de escritorio de Talos solo funcionan en Windows.", de: "Die Desktop-Benachrichtigungen von Talos funktionieren nur unter Windows." }],
  ["Notifications on.", { es: "Notificaciones activadas.", de: "Benachrichtigungen ein." }],
  ["Notifications off. Use /notifiche on to turn them on again.", { es: "Notificaciones desactivadas. Usa /notifiche on para activarlas de nuevo.", de: "Benachrichtigungen aus. Mit /notifiche on schaltest du sie wieder ein." }],
  ["Use: /notifiche suono on | off", { es: "Uso: /notifiche suono on | off", de: "Verwendung: /notifiche suono on | off" }],
  ["Sound on.", { es: "Sonido activado.", de: "Ton ein." }],
  ["Sound off: the box appears without sound.", { es: "Sonido desactivado: el recuadro aparece sin sonido.", de: "Ton aus: das Fenster erscheint ohne Ton." }],
  ["Use: /notifiche animazione {list}", { es: "Uso: /notifiche animazione {list}", de: "Verwendung: /notifiche animazione {list}" }],
  ["Use: /notifiche durata N, with N an integer from 2 to 60.", { es: "Uso: /notifiche durata N, con N entero de 2 a 60.", de: "Verwendung: /notifiche durata N, mit N als ganzer Zahl von 2 bis 60." }],
  ["Unknown option: {option}", { es: "Opción desconocida: {option}", de: "Unbekannte Option: {option}" }],
  ["Talos desktop notifications: menu, state, test, on/off, sound, duration, animation", { es: "Notificaciones de escritorio de Talos: menú, estado, prueba, on/off, sonido, duración, animación", de: "Desktop-Benachrichtigungen von Talos: Menü, Status, Test, ein/aus, Ton, Dauer, Animation" }],
  ["Slides to the right", { es: "Se desliza a la derecha", de: "Gleitet nach rechts" }],
  ["Slides down", { es: "Se desliza hacia abajo", de: "Gleitet nach unten" }],
  ["Fade", { es: "Fundido", de: "Überblenden" }],
  ["No animation", { es: "Sin animación", de: "Keine Animation" }],
  ["mixed", { es: "mixta", de: "gemischt" }],
  ["Selection (Git)", { es: "Selección (Git)", de: "Auswahl (Git)" }],
  ["short electronic click", { es: "clic electrónico corto", de: "kurzer elektronischer Klick" }],
  ["Windows Calendar", { es: "Calendario de Windows", de: "Windows-Kalender" }],
  ["Windows 11 calendar notification, soft", { es: "notificación de calendario de Windows 11, suave", de: "Kalenderbenachrichtigung von Windows 11, sanft" }],
  ["Windows Messages", { es: "Mensajes de Windows", de: "Windows-Nachrichten" }],
  ["Windows 11 messages notification", { es: "notificación de mensajes de Windows 11", de: "Nachrichtenbenachrichtigung von Windows 11" }],
  ["Windows Email", { es: "Correo de Windows", de: "Windows-E-Mail" }],
  ["Windows 11 mail notification", { es: "notificación de correo de Windows 11", de: "E-Mail-Benachrichtigung von Windows 11" }],
  ["Windows Generic", { es: "Genérico de Windows", de: "Windows allgemein" }],
  ["Windows 11 system notification", { es: "notificación del sistema de Windows 11", de: "Systembenachrichtigung von Windows 11" }],
  ["Windows Proximity", { es: "Proximidad de Windows", de: "Windows-Nähe" }],
  ["connection sound, round", { es: "sonido de conexión, redondo", de: "Verbindungston, rund" }],
  ["Windows Info bar", { es: "Barra de información de Windows", de: "Windows-Infoleiste" }],
  ["very short and light touch", { es: "toque muy corto y ligero", de: "sehr kurzer, leichter Ton" }],
  ["Drop (Git)", { es: "Gota (Git)", de: "Tropfen (Git)" }],
  ["low water drop, very short", { es: "gota de agua grave, muy corta", de: "tiefer Wassertropfen, sehr kurz" }],
  ["Bongo (Git)", { es: "Bongó (Git)", de: "Bongo (Git)" }],
  ["wood hit, low and warm", { es: "golpe de madera, grave y cálido", de: "Holzschlag, tief und warm" }],
  ["Bloop (Git)", { es: "Bloop (Git)", de: "Bloop (Git)" }],
  ["soft bubble", { es: "burbuja suave", de: "weiche Blase" }],
  ["Marimba", { es: "Marimba", de: "Marimba" }],
  ["two low wooden notes", { es: "dos notas de madera, graves", de: "zwei tiefe Holztöne" }],
  ["Low marimba", { es: "Marimba grave", de: "Tiefe Marimba" }],
  ["one warm wooden note", { es: "una nota de madera, cálida", de: "ein warmer Holzton" }],
]);

export function linguaTalos(): Lingua {
  const forzata = process.env.TALOS_NOTIFICHE_LINGUA;
  if (forzata) return LINGUE.find((l) => l === forzata) ?? "it";
  try {
    const j: unknown = JSON.parse(readFileSync(join(talosDir(), "onboarding.json"), "utf8").replace(/^\uFEFF/, ""));
    const valore = j && typeof j === "object" ? (j as Record<string, unknown>).lingua : undefined;
    const base = typeof valore === "string" ? valore.trim().toLowerCase().slice(0, 2) : "";
    return LINGUE.find((l) => l === base) ?? "it";
  } catch {
    return "it";
  }
}

export function tr(italiano: string, inglese: string, valori?: Readonly<Record<string, string | number>>): string {
  const lingua = linguaTalos();
  const testo = lingua === "it" ? italiano : lingua === "en" ? inglese : CATALOGO.get(inglese)?.[lingua] ?? inglese;
  return valori ? testo.replace(/\{(\w+)\}/g, (pezzo, chiave: string) => String(valori[chiave] ?? pezzo)) : testo;
}
