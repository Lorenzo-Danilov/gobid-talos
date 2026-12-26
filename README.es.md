<h1 align="center">
  <a href="https://gobidgroup.com"><img src="assets/branding/talos-logo.svg" alt="GobidGroup Talos" width="64" valign="middle" /></a> GobidGroup Talos
</h1>

<p align="center">
  <img alt="Version" src="https://img.shields.io/badge/version-0.1.31-FEC426?style=flat-square" />
  <img alt="Node" src="https://img.shields.io/badge/node-%E2%89%A520-339933?style=flat-square&logo=node.js&logoColor=white" />
  <img alt="Runtime dependencies" src="https://img.shields.io/badge/runtime%20dependencies-0-blue?style=flat-square" />
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-PolyForm%20Internal%20Use-lightgrey?style=flat-square" /></a>
  <img alt="Platforms" src="https://img.shields.io/badge/Linux%20%7C%20macOS%20%7C%20Windows-4493F8?style=flat-square" />
</p>

<p align="center">
  <a href="README.md">English</a> |
  <a href="README.it.md">Italiano</a> |
  <a href="README.es.md">Español</a> |
  <a href="README.de.md">Deutsch</a>
</p>

<h2 align="center">El agente de programación que recuerda tu proyecto y gasta menos tokens.</h2>

<p align="center">
  Escrito desde cero, sin dependencias en tiempo de ejecución. Usa cualquier modelo: Claude, GPT, Gemini, uno local o tu cuenta de Claude Code / ChatGPT. Talos lee, planifica, edita y verifica; tú decides cuánto hace por su cuenta.
</p>

<h3 align="center"><a href="#empieza-en-un-minuto"><ins>Instalar Talos</ins></a> &nbsp;·&nbsp; <a href="editors/vscode/README.md"><ins>Extensión para VS Code →</ins></a></h3>

<p align="center">
  <img src="assets/video/session.es.svg" alt="Una sesión real de Talos: la petición, el plan, un cambio aprobado en el panel de permisos y las pruebas ejecutadas" width="960" />
</p>

<p align="center">
  <b>~11 ms</b> hasta el primer frame &nbsp;·&nbsp; <b>2,8x</b> menos tokens que Claude Code &nbsp;·&nbsp; <b>0</b> dependencias en ejecución &nbsp;·&nbsp; <b>12+</b> proveedores de modelos
</p>

<p align="center"><sub>de <a href="https://gobidgroup.com">GobidGroup Internal Lab</a>, creado y mantenido por <a href="https://github.com/Lorenzo-Danilov">@Lorenzo-Danilov</a></sub></p>

## Funciones

<p><sub>Cada clip de abajo es una grabación real del terminal de Talos, regenerada con <code>node scripts/readme-video.mjs</code>.</sub></p>

<table>
<tr>
<td width="50%" valign="middle">

### Un plan que ves avanzar

Las tareas grandes tienen un tablero de tareas en vivo. La columna lateral muestra la sesión, el contexto en uso y cada paso mientras pasa de <code>[ ]</code> a <code>[•]</code> a <code>[✓]</code>. Cada trabajo tiene su propia lista en lugar de una sola que no deja de crecer, y puedes preparar por adelantado varias listas futuras en orden: cada una empieza cuando termina la anterior.

</td>
<td width="50%">
  <img src="assets/video/board.es.svg" alt="Tres listas de tareas en cola en la columna lateral, cada una empieza cuando termina la anterior" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Secretos que nunca ve

Talos pide el token en un campo privado, lo guarda en el vault cifrado y se lo pasa al script como variable de entorno. El script lo imprime; al modelo y al chat llega <code>&lt;vault:redacted&gt;</code>.

</td>
<td width="50%">
  <img src="assets/video/vault.es.svg" alt="Talos pide un token en un campo privado, despliega con él y el token impreso aparece enmascarado" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Nada arriesgado sin preguntar

Un push forzado se detiene en el panel de permisos: el comando exacto, las opciones una al lado de otra, <kbd>Esc</kbd> para rechazar. El modelo recibe el rechazo y cambia de rumbo.

[Modos de permisos →](#cómo-funciona)

</td>
<td width="50%">
  <img src="assets/video/safety.es.svg" alt="Un git push --force detenido por el panel de permisos y rechazado con Esc" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Recuerda tu proyecto

Dices una regla una vez. Queda en la memoria del proyecto y una sesión nueva ya la conoce, sin que la repitas.

[Dentro de .talosmem →](#dentro-de-talosmem)

</td>
<td width="50%">
  <img src="assets/video/memory.es.svg" alt="Una regla guardada en la memoria del proyecto y usada en una sesión nueva" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Todo a un <code>/</code> de distancia

Más de 60 comandos slash para modelos, sesiones, rewind, memoria, plugins y temas, filtrados mientras escribes. En español, inglés, italiano y alemán, en el terminal o en VS Code y Cursor.

[Extensión para VS Code →](editors/vscode/README.md)

</td>
<td width="50%">
  <img src="assets/video/commands.es.svg" alt="El menú / filtrando comandos mientras escribes" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Sesiones largas que siguen siendo baratas

El inicio de cada petición se mantiene idéntico byte a byte, así los proveedores lo cobran desde la caché del prompt, y las salidas grandes de las herramientas pasan al disco. Unas 2,8 veces menos tokens efectivos que Claude Code en nuestras pruebas.

[Benchmarks →](#benchmarks)

</td>
<td width="50%">
  <img src="assets/architecture/turn.es.svg" alt="Un turno pensado para la caché del prompt" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Cien herramientas, cero tokens de más

En lugar de todos los esquemas de herramientas, el modelo recibe dos: <code>resolve</code> y <code>execute</code>. Busca lo que necesita y lo ejecuta, incluso dentro de un breve programa JavaScript. Los servidores MCP ya no inflan el prompt.

[Cómo funciona →](#cómo-funciona)

</td>
<td width="50%">
  <img src="assets/architecture/tools.es.svg" alt="Herramientas bajo demanda" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Un equipo, no solo un agente

Pide varios agentes y cada línea de trabajo recibe su propio colaborador, con contexto, modelo y, si quieres, worktree git propios. Comparten el tablero de tareas, se escriben por buzones y te informan.

</td>
<td width="50%">
  <img src="assets/architecture/team.es.svg" alt="Agentes trabajando en paralelo" width="100%" />
</td>
</tr>
</table>

**Y además:**

- **Cualquier modelo**: más de 12 proveedores, cualquier endpoint compatible con OpenAI o tus cuentas de Claude Code, Codex y ChatGPT, con effort por modelo y un modelo asesor.
- **Paquetes de Claude Code y Codex**: servidores MCP, plugins, marketplaces, skills y hooks se instalan tal cual.
- **Rewind y árbol de sesiones**: vuelve a cualquier turno, retoma donde lo dejaste, ramifica una sesión.
- **Mapa de código**: un grafo de archivos, símbolos e imports con notas wiki, actualizado cuando cambian los archivos.
- **Navegador y computer use**: Talos maneja páginas web y apps de escritorio cuando no hay CLI ni API.
- **Procesos en segundo plano**: las compilaciones largas siguen en marcha y despiertan al agente al terminar.
- **Cliente ligero**: <code>talos --thin</code>: cada sesión adicional ocupa unos 8 MB en lugar de 35-90 MB.
- **SDK, RPC, HTTP/WebSocket y <code>/remote</code>**: maneja Talos desde otros procesos y dispositivos.
- **Actualizaciones a tu manera**: desactivadas, solo aviso o automáticas.

---

## Modelos compatibles

<p>
  <a href="https://www.anthropic.com"><kbd><img src="assets/provider-icons/anthropic.svg" alt="" width="16" valign="middle" /> Anthropic</kbd></a> &nbsp;
  <a href="https://openai.com"><kbd><img src="assets/provider-icons/openai.svg" alt="" width="16" valign="middle" /> OpenAI</kbd></a> &nbsp;
  <a href="https://ai.google.dev"><kbd><img src="https://www.google.com/s2/favicons?domain=ai.google.dev&sz=64" alt="" width="16" valign="middle" /> Google</kbd></a> &nbsp;
  <a href="https://openrouter.ai"><kbd><img src="https://www.google.com/s2/favicons?domain=openrouter.ai&sz=64" alt="" width="16" valign="middle" /> OpenRouter</kbd></a> &nbsp;
  <a href="https://x.ai"><kbd><img src="https://www.google.com/s2/favicons?domain=x.ai&sz=64" alt="" width="16" valign="middle" /> xAI</kbd></a> &nbsp;
  <a href="https://www.deepseek.com"><kbd><img src="https://www.google.com/s2/favicons?domain=deepseek.com&sz=64" alt="" width="16" valign="middle" /> DeepSeek</kbd></a> &nbsp;
  <a href="https://mistral.ai"><kbd><img src="https://www.google.com/s2/favicons?domain=mistral.ai&sz=64" alt="" width="16" valign="middle" /> Mistral</kbd></a> &nbsp;
  <a href="https://www.together.ai"><kbd><img src="https://www.google.com/s2/favicons?domain=together.ai&sz=64" alt="" width="16" valign="middle" /> Together</kbd></a> &nbsp;
  <a href="https://build.nvidia.com"><kbd><img src="https://www.google.com/s2/favicons?domain=nvidia.com&sz=64" alt="" width="16" valign="middle" /> NVIDIA</kbd></a> &nbsp;
  <a href="https://www.antgroup.com"><kbd><img src="https://www.google.com/s2/favicons?domain=antgroup.com&sz=64" alt="" width="16" valign="middle" /> Ant Ling</kbd></a> &nbsp;
  <a href="https://www.minimax.io"><kbd><img src="https://www.google.com/s2/favicons?domain=minimax.io&sz=64" alt="" width="16" valign="middle" /> MiniMax</kbd></a> &nbsp;
  <a href="https://ollama.com"><kbd><img src="https://www.google.com/s2/favicons?domain=ollama.com&sz=64" alt="" width="16" valign="middle" /> Ollama</kbd></a> &nbsp;
  <a href="https://lmstudio.ai"><kbd><img src="https://www.google.com/s2/favicons?domain=lmstudio.ai&sz=64" alt="" width="16" valign="middle" /> LM Studio</kbd></a>
</p>

También funciona cualquier endpoint compatible con OpenAI. O inicia sesión con la cuenta que ya tienes:

<p>
  <a href="https://www.anthropic.com/claude-code"><kbd><img src="assets/provider-icons/anthropic.svg" alt="" width="16" valign="middle" /> Claude Code</kbd></a> &nbsp;
  <a href="https://github.com/openai/codex"><kbd><img src="assets/provider-icons/openai.svg" alt="" width="16" valign="middle" /> Codex</kbd></a> &nbsp;
  <a href="https://chatgpt.com"><kbd><img src="assets/provider-icons/openai.svg" alt="" width="16" valign="middle" /> ChatGPT</kbd></a>
</p>

## Empieza en un minuto

**1. Instala**

<details open>
<summary><b>Con npm (cualquier sistema)</b></summary>

Necesita [Node.js](https://nodejs.org) 20 o superior.

```bash
npm install -g gobidgroup-talos
```

Talos instalado con npm se actualiza solo.

</details>

<details>
<summary><b>Linux, sin Node.js</b></summary>

Un único ejecutable nativo para x64 y arm64, instalado en `~/.local/bin` sin `sudo`.

```bash
curl -fsSL https://raw.githubusercontent.com/Lorenzo-Danilov/gobid-talos/Production/install.sh | sh
```

Vuelve a ejecutarlo para actualizar.

</details>

<details>
<summary><b>Windows, sin Node.js</b></summary>

En **PowerShell**, sin permisos de administrador. Instala en `%LOCALAPPDATA%\Talos`, lo añade al `PATH` e incluye la extensión de VS Code.

```powershell
irm https://raw.githubusercontent.com/Lorenzo-Danilov/gobid-talos/Production/install.ps1 | iex
```

Después abre un terminal nuevo. Vuelve a ejecutarlo para actualizar.

</details>

<details>
<summary><b>Desde el código</b></summary>

Necesita [Bun](https://bun.sh).

```bash
git clone https://github.com/Lorenzo-Danilov/gobid-talos.git
cd gobid-talos
bun install
npm run install:cli
```

Para el binario nativo usa `npm run build:native` en lugar de la última línea.

</details>

<details>
<summary><b>Qué verifica cada instalación</b></summary>

- **npm**: antes de instalar una actualización, Talos comprueba la firma del registro npm con una clave incluida en Talos y después el SHA-512 del archivo. Si alguna comprobación falla, no instala nada. La firma es del registro, no una firma de GobidGroup como editor.
- **Instaladores de Linux y Windows**: la descarga se compara con el archivo `SHA256SUMS` de la misma release de GitHub. Detecta una descarga dañada; la autenticidad depende de HTTPS. Todavía no hay firma del editor.
- **Desde el código**: `talos update` toma el tag de la release del repositorio oficial de GitHub y exige que esté en la rama `Production`. La autenticidad depende de HTTPS o SSH hacia GitHub; las firmas de los tags no se comprueban.

Detrás de un proxy que inspecciona TLS, solo la actualización por npm conserva una comprobación que no depende de la conexión.

</details>

**2. Ábrelo en tu proyecto**

```bash
cd my-project
talos
```

La primera vez, `/login` conecta un proveedor (clave API o acceso con tu cuenta) y `/model` elige el modelo.

**3. Pide**

Escribe lo que necesitas con tus palabras, por ejemplo *“añade el modo oscuro a la página de ajustes y pruébalo”*. Talos explora el código, en los trabajos grandes te muestra un plan, edita y verifica. Escribe `/` para ver todos los comandos.

<details>
<summary><b>Otras formas de arrancarlo</b></summary>

```bash
talos -c                       # continúa la última sesión
talos --resume                 # elige una sesión para retomar
talos -p "explica src/sdk.ts"  # respuesta única, sin interfaz
talos -m <provider>/<model-id> # arranca con un modelo concreto
talos --thin                   # cliente ligero para muchas sesiones
talos --doctor                 # revisa proveedores, modelo y sesiones
talos completion               # completa los comandos con Tab en tu shell
talos -p "..." --max-cost 1    # se detiene al gasto indicado
```

`talos --help` muestra todas las opciones.

</details>

<details>
<summary><b>Empresas y automatización</b></summary>

- [Reglas de empresa](docs/regole-aziendali.md): un archivo decide para todos los modos de permiso, modelos, servidores MCP, hooks, sandbox y límites de gasto.
- [Acción de GitHub](docs/azione-github.md): ejecuta Talos en un workflow, con un límite de gasto.
- [Variables de entorno](docs/variabili-ambiente.md): certificados internos, proxy, trazas OpenTelemetry, Claude en Amazon Bedrock y Google Vertex, OpenAI en Azure.
- `/pr`: la pull request de GitHub o la merge request de GitLab de la rama, con comprobaciones y revisión. Necesita `gh` o `glab`.

Estas guías están en italiano.

</details>

## Cómo funciona

Talos está escrito desde cero en TypeScript, sin dependencias en tiempo de ejecución. Un solo bucle del agente sirve a todas las interfaces, habla con cualquier modelo y llega a sus herramientas con un único protocolo pequeño. Todo lo que aprende de un proyecto vive en disco, así la ventana del modelo sigue siendo pequeña.

<p align="center">
  <img src="assets/architecture/overview.es.svg" alt="Cómo funciona" width="100%">
</p>

### Cómo recuerda Talos

<p align="center">
  <img src="assets/memory/memory.es.svg" alt="Cómo recuerda Talos: ventana del modelo y disco" width="100%">
</p>

En el pie ves dos números. **Activos** es lo que el modelo lee en cada turno y lo que pagas. **Archivo** es todo lo que Talos guarda en disco fuera de la ventana: turnos antiguos, salidas grandes de herramientas y su texto completo. El archivo puede superar la ventana del modelo sin gastar tokens: Talos recupera solo la parte que necesita, por id o con una búsqueda.

- **Las sesiones largas siguen siendo baratas**: las salidas viejas y grandes se cambian por una referencia corta y, cuando la ventana se llena, el historial se resume. No se pierde nada: `/rewind` y `output_page` llegan a los originales.
- **Memoria del proyecto**: decisiones, preferencias y referencias viven en `~/.talos/projects/<proyecto>/memory/`, un archivo Markdown cada una. Solo el breve índice `MEMORY.md` se carga siempre.
- **Code map**: un grafo de archivos, símbolos e imports con notas de wiki, que se actualiza solo cuando cambian los archivos.
- **Vault**: contraseñas y claves API se cifran (AES-256-GCM). El modelo solo ve sus nombres; los comandos reciben los valores como variables de entorno y cualquier eco se enmascara.

### Dentro de `.talosmem`

Recall y la búsqueda en el code map no recorren archivos de texto: consultan un grafo guardado en archivos `.talosmem`, uno por ámbito de sesión y uno por code map. El archivo solo crece por el final y resiste caídas; una pregunta ordena todos los elementos con sus palabras y luego pasa la puntuación por los enlaces, incluso a elementos sin ninguna palabra en común. También se enlazan los elementos que tocaron el mismo archivo, y el code map aprende de la historia de git: las palabras de los commits pasados llevan a los archivos que cambiaron.

<p align="center">
  <img src="assets/memory/talosmem.es.svg" alt="Dentro de un archivo .talosmem" width="100%">
</p>

<p align="center">
  <img src="assets/architecture/safety.es.svg" alt="Seguridad por capas" width="100%">
</p>

<details>
<summary><b>Modos de permisos</b></summary>

Se cambian con `Shift+Tab`.

| | |
|---|---|
| `normal` | predeterminado: pregunta antes de cambios y comandos |
| `acceptEdits` | aplica los cambios, sigue preguntando antes de comandos |
| `plan` | solo lectura, para explorar y planificar |
| `auto` | un modelo revisor aprueba o bloquea cada acción |
| `dontAsk` | deniega todo lo que necesitaría aprobación |
| `bypassPermissions` | ejecuta todo sin preguntar |

Las reglas de permisos, la sandbox, el vault y el control de secretos siguen activos en todos los modos.

</details>

### Dónde se sitúa Talos

<p align="center">
  <img src="assets/bench/position.es.svg" alt="Dónde se sitúa Talos" width="100%">
</p>

<!-- talos-bench:start -->
## Benchmarks

> **Estimaciones orientativas.** Medidas con los scripts de este repositorio en una sola maquina, con escenarios simulados y muestras pequenas. Sirven para hacerse una idea de las diferencias; no son resultados oficiales.

### En resumen

<p align="center">
  <img src="assets/bench/summary.es.svg" alt="En resumen" width="100%">
</p>

<details>
<summary><b>Tokens y cache del prompt</b> · Claude Code 2,81x · OpenCode 1,06x</summary>

<p align="center">
  <img src="assets/bench/tokens.es.svg" alt="Tokens efectivos por escenario" width="100%">
</p>

**3 turnos**

Mismo escenario para cada harness: 3 turnos con una llamada a la shell cada uno, API de Anthropic simulada, modelo claude-sonnet-4-6, mediana de 5 ejecuciones.

| Harness | Version | Tokens de entrada | Tokens efectivos | Leidos de la cache | Roturas de cache |
|---|---|---:|---:|---:|---:|
| Talos | 0.1.15 | 46.869 | **12.958** | 84,7% | 0 |
| Claude Code | 2.1.332 | 132.057 | **38.769** | 83,2% | 0 |
| OpenCode | 1.19.6 | 47.029 | **14.317** | 81,9% | 0 |

**8 turnos**

Mismo escenario para cada harness: 8 turnos con una llamada a la shell cada uno, API de Anthropic simulada, modelo claude-sonnet-4-6, mediana de 3 ejecuciones.

| Harness | Version | Tokens de entrada | Tokens efectivos | Leidos de la cache | Roturas de cache |
|---|---|---:|---:|---:|---:|
| Talos | 0.1.15 | 123.747 | **21.672** | 93,5% | 0 |
| Claude Code | 2.1.332 | 359.840 | **62.689** | 93,6% | 0 |
| OpenCode | 1.19.6 | 128.914 | **23.156** | 93,0% | 0 |

**16 turnos**

Mismo escenario para cada harness: 16 turnos con una llamada a la shell cada uno, API de Anthropic simulada, modelo claude-sonnet-4-6, mediana de 2 ejecuciones.

| Harness | Version | Tokens de entrada | Tokens efectivos | Leidos de la cache | Roturas de cache |
|---|---|---:|---:|---:|---:|
| Talos | 0.1.15 | 261.784 | **36.788** | 96,5% | 0 |
| Claude Code | 2.1.332 | 744.994 | **103.107** | 96,7% | 0 |
| OpenCode | 1.19.6 | 271.731 | **38.485** | 96,3% | 0 |

**8 turnos · peticiones de longitud realista (unas 60 palabras)**

Mismo escenario para cada harness: 8 turnos con una llamada a la shell cada uno, API de Anthropic simulada, modelo claude-sonnet-4-6, mediana de 2 ejecuciones.

| Harness | Version | Tokens de entrada | Tokens efectivos | Leidos de la cache | Roturas de cache |
|---|---|---:|---:|---:|---:|
| Talos | 0.1.15 | 130.936 | **23.231** | 93,3% | 0 |
| Claude Code | 2.1.332 | 365.504 | **63.977** | 93,5% | 0 |
| OpenCode | 1.19.6 | 134.659 | **24.524** | 92,8% | 0 |

**16 turnos · peticiones de longitud realista (unas 60 palabras)**

Mismo escenario para cada harness: 16 turnos con una llamada a la shell cada uno, API de Anthropic simulada, modelo claude-sonnet-4-6, mediana de 2 ejecuciones.

| Harness | Version | Tokens de entrada | Tokens efectivos | Leidos de la cache | Roturas de cache |
|---|---|---:|---:|---:|---:|
| Talos | 0.1.15 | 286.333 | **40.805** | 96,3% | 0 |
| Claude Code | 2.1.332 | 766.370 | **106.688** | 96,6% | 0 |
| OpenCode | 1.19.6 | 293.188 | **42.147** | 96,1% | 0 |

Tokens efectivos = sin cache + 1,25 x escrituras en cache (2 x con TTL de 1 h) + 0,1 x lecturas de cache, las proporciones de precio de Anthropic. Los tokens se estiman como bytes UTF-8 / 4, igual para todos.

</details>

<details>
<summary><b>Arranque y memoria</b> · Talos 10,6 ms · Claude Code 272,0 ms</summary>

<p align="center">
  <img src="assets/bench/startup.es.svg" alt="Primer frame" width="70%">
</p>

Arranques interactivos en un pseudoterminal de 120x40: el primer frame es el primer caracter visible, la primera entrada es cuando la app dibuja el texto escrito.

| Harness | Version | Primer frame | Primera entrada | Memoria (PSS) | |
|---|---|---:|---:|---:|---|
| Talos | 0.1.15 (native) | 10,6 ms | 11,3 ms | 79,8 MB | n=10 |
| Talos (Node) | 0.1.15 | 28,3 ms | 29,1 ms | 59,4 MB | n=10 |
| Talos (Bun) | 0.1.15 | 20,4 ms | 21,8 ms | 45,3 MB | n=10 |
| Claude Code | 2.1.332 | 272,0 ms | _el texto escrito al arrancar no aparece_ | _el texto escrito al arrancar no aparece_ | n=10 |
| OpenCode | 1.19.6 | 700,6 ms | _el texto escrito al arrancar no aparece_ | _el texto escrito al arrancar no aparece_ | n=10 |
| jcode | 1.5.0 | 22,2 ms | _el texto escrito al arrancar no aparece_ | _el texto escrito al arrancar no aparece_ | n=10 |

El primer frame de Talos es un marcador dibujado antes de cargar la app; las teclas escritas mientras tanto se muestran y se pasan a la TUI. El tiempo hasta la TUI completa aun no se mide.

</details>

<details>
<summary><b>Calidad: Terminal-Bench 2.0 (estimacion orientativa)</b> · Talos 7/10</summary>

<p align="center">
  <img src="assets/bench/quality.es.svg" alt="Terminal-Bench 2.0: tareas resueltas" width="70%">
</p>

Estimacion orientativa: 10 tareas de Terminal-Bench 2.0 (las primeras del dataset) ejecutadas con Harbor, 1 intento cada una, modelo claude-opus-5-5 con suscripcion de Claude. Una tarea cuenta como resuelta solo si pasa su verificador; un tiempo agotado cuenta como no resuelta. Con tan pocas tareas la incertidumbre es amplia: no es comparable con la clasificacion oficial ni con Artificial Analysis.

| Harness | Version | Resueltas | Tiempo del agente |
|---|---|---:|---:|
| Talos | 0.1.15 | **7/10** | 3,7 min |

| Tarea | Talos |
|---|---|
| adaptive-rejection-sampler | resuelta |
| bn-fit-modify | no resuelta |
| break-filter-js-from-html | resuelta |
| build-cython-ext | resuelta |
| build-pmars | resuelta |
| build-pov-ray | no resuelta |
| caffe-cifar-10 | error |
| cancel-async-tasks | resuelta |
| chess-best-move | resuelta |
| circuit-fibsqrt | resuelta |

</details>

<details>
<summary><b>Memoria por sesion</b> · Talos --thin 8,2 MB</summary>

<p align="center">
  <img src="assets/bench/memory.es.svg" alt="Cada sesion extra" width="70%">
</p>

Suma del PSS de todos los procesos que inician las sesiones, de 1 a 3 sesiones, mediana de 3. En jcode solo se cuenta el cliente (su servidor no arranca aqui), asi que no es comparable: jcode.sh declara unos 10,4 MB por sesion extra.

| Harness | Primera sesion | Cada sesion extra | Procesos |
|---|---:|---:|---:|
| Talos (Node) | 103,5 MB | 93,3 MB | 1 |
| Talos (Bun) | 61,5 MB | 55,3 MB | 1 |
| Talos (nativo) | 87,9 MB | 34,6 MB | 1 |
| Talos (--thin) | 70,2 MB | 8,2 MB | 2 |
| jcode _(solo cliente, no comparable)_ | 66,8 MB | 9,5 MB | 2 |

</details>

<details>
<summary><b>Renderizado Mermaid</b> · Talos SVG 0,14 ms · mmdr binario 87,2 ms</summary>

<p align="center">
  <img src="assets/bench/mermaid.es.svg" alt="Renderizado Mermaid" width="100%">
</p>

Milisegundos por render dentro del mismo proceso, media de 200 (node v24.19.0). Los valores de la libreria mmdr son sus cifras Criterion publicadas; el binario mmdr incluye el arranque del proceso. Talos cubre 4 tipos de diagrama, mmdr 23.

| Diagrama | Talos SVG | Talos terminal | mmdr libreria (declarado) | mmdr binario |
|---|---:|---:|---:|---:|
| class | 0,101 ms | 0,117 ms | 2,51 ms | 4,9 ms |
| class_medium | 0,174 ms | 0,239 ms | - | 9,0 ms |
| class_tiny | 0,023 ms | 0,019 ms | - | 4,6 ms |
| flowchart | 0,143 ms | 0,155 ms | 1,49 ms | 87,2 ms |
| flowchart_asymmetric_components | 0,119 ms | 0,124 ms | - | 113,6 ms |
| flowchart_backedges_subgraphs | 0,127 ms | 0,159 ms | - | 178,9 ms |
| flowchart_component_packing | 0,136 ms | 0,220 ms | - | 213,0 ms |
| flowchart_direction_conflict | 0,169 ms | 0,222 ms | - | 217,2 ms |
| flowchart_fanout_returns | 0,145 ms | 0,163 ms | - | 277,2 ms |
| flowchart_flow_direction_backtrack | 0,115 ms | 0,136 ms | - | 183,7 ms |
| flowchart_grid_feedback | 0,139 ms | 0,203 ms | - | 322,8 ms |
| flowchart_label_collision | 0,099 ms | 0,187 ms | - | 217,5 ms |
| flowchart_lanes_crossfeed | 0,096 ms | 0,122 ms | - | 247,5 ms |
| flowchart_large | 1,474 ms | 1,011 ms | - | 430,4 ms |
| flowchart_long_edge_labels | 0,132 ms | 0,210 ms | - | 433,7 ms |
| flowchart_medium | 0,300 ms | 0,324 ms | - | 150,2 ms |
| flowchart_mega_braid_feedback | 0,151 ms | 0,181 ms | - | 502,8 ms |
| flowchart_mega_crosslane_subgraphs | 0,233 ms | 0,297 ms | - | 360,2 ms |
| flowchart_mega_event_mesh | 0,309 ms | 0,439 ms | - | 569,4 ms |
| flowchart_mega_multihub_control | 0,232 ms | 0,317 ms | - | 565,0 ms |
| flowchart_mega_nested_regions | 0,188 ms | 0,203 ms | - | 694,5 ms |
| flowchart_nested_clusters | 0,091 ms | 0,109 ms | - | 190,6 ms |
| flowchart_parallel_edges_bundle | 0,084 ms | 0,090 ms | - | 227,3 ms |
| flowchart_parallel_label_stack | 0,086 ms | 0,111 ms | - | 187,3 ms |
| flowchart_parallel_merges | 0,103 ms | 0,150 ms | - | 149,7 ms |
| flowchart_path_occlusion_maze | 0,354 ms | 0,495 ms | - | 1.013,2 ms |
| flowchart_port_alignment_matrix | 0,230 ms | 0,321 ms | - | 300,5 ms |
| flowchart_ports_heavy | 0,169 ms | 0,239 ms | - | 633,2 ms |
| flowchart_selfloop_bidi | 0,168 ms | 0,207 ms | - | 464,5 ms |
| flowchart_small | 0,081 ms | 0,089 ms | - | 34,5 ms |
| flowchart_sparse_components | 0,074 ms | 0,095 ms | - | 118,2 ms |
| flowchart_subgraph_boundary_intrusion | 0,113 ms | 0,139 ms | - | 693,4 ms |
| flowchart_tiny | 0,021 ms | 0,023 ms | - | 6,3 ms |
| flowchart_weave | 0,124 ms | 0,132 ms | - | 760,4 ms |
| sequence | 0,034 ms | 0,067 ms | 0,07 ms | 5,4 ms |
| sequence_medium | 0,058 ms | 0,141 ms | - | 6,7 ms |
| sequence_tiny | 0,010 ms | 0,013 ms | - | 4,7 ms |
| state | 0,055 ms | 0,069 ms | 2,04 ms | 6,4 ms |
| state_forkjoin | 0,040 ms | 0,048 ms | - | 5,8 ms |
| state_medium | 0,083 ms | 0,099 ms | - | 8,3 ms |
| state_tiny | 0,013 ms | 0,013 ms | - | 4,7 ms |

</details>

<details>
<summary><b>Busqueda de codigo para agentes</b> · grep 6,0 ms</summary>

<p align="center">
  <img src="assets/bench/search.es.svg" alt="Busqueda de codigo para agentes" width="100%">
</p>

Repositorio de 1615 archivos, media de 20, bun 1.4.2. Talos se ejecuta dentro del proceso del agente tras construir los vocabularios en segundo plano; agentgrep y rg son procesos externos, asi que su tiempo incluye el arranque.

| Operacion | Talos en caliente | Talos en frio | agentgrep (proceso) | rg (proceso) |
|---|---:|---:|---:|---:|
| grep | 5,96 ms | 90,0 ms | 14,6 ms | 9,0 ms |
| find | 8,85 ms | 87,7 ms | 14,5 ms | - |
| outline | 0,09 ms | 0,5 ms | 1,7 ms | - |

Repositorio de 1615 archivos, media de 20, node v24.19.0. Talos se ejecuta dentro del proceso del agente tras construir los vocabularios en segundo plano; agentgrep y rg son procesos externos, asi que su tiempo incluye el arranque.

| Operacion | Talos en caliente | Talos en frio | agentgrep (proceso) | rg (proceso) |
|---|---:|---:|---:|---:|
| grep | 11,68 ms | 64,2 ms | 18,5 ms | 12,6 ms |
| find | 20,71 ms | 122,3 ms | 17,6 ms | - |
| outline | 0,12 ms | 0,5 ms | 4,6 ms | - |

</details>

<details>
<summary><b>Tabla resumen, máquina y cómo reproducir</b></summary>

Los tokens efectivos son la media geometrica de los 5 escenarios de abajo, relativa a Talos (1,00x); menos es mejor. En negrita el mejor valor. Detalles y advertencias en las secciones siguientes.

| Harness | Tokens efectivos frente a Talos | Primer frame | Cada sesion extra |
|---|---:|---:|---:|
| Talos | **1,00x** | **10,6 ms** | 34,6 MB |
| Claude Code | 2,81x | 272,0 ms | - |
| OpenCode | 1,06x | 700,6 ms | - |
| jcode | - | 22,2 ms | 9,5 MB _(solo cliente, no comparable)_ |

Maquina: AMD Ryzen 5 7530U with Radeon Graphics, linux 6.18.33.2-microsoft-standard-WSL2 · Medido el 2026-12-09

Reproducir:

```sh
node scripts/bench-tokens.mjs --runs 5 --turns 3 --save-results bench/results.json
node scripts/bench-tokens.mjs --runs 3 --turns 8 --save-results bench/results.json
node scripts/bench-tokens.mjs --runs 2 --turns 16 --save-results bench/results.json
node scripts/bench-tokens.mjs --runs 2 --turns 8 --realistic --save-results bench/results.json
node scripts/bench-tokens.mjs --runs 2 --turns 16 --realistic --save-results bench/results.json
node scripts/bench-jcode.mjs --runs 10 --warm --jcode <bin> --cmd claude=<bin> --cmd opencode=<bin> --save-results bench/results.json
node scripts/bench-memory.mjs --sessions 3 --rounds 3 --settle 4
node scripts/bench-mermaid.mjs --fixtures <mmdr>/benches/fixtures --mmdr <bin>
bun scripts/bench-code-search.mjs --runs 20 --agentgrep <bin>
node scripts/bench-harbor.mjs --job talos=<jobs> --job claude=<jobs> --save-results bench/results.json
node scripts/bench-readme.mjs
```

</details>
<!-- talos-bench:end -->

## Contribuir

```bash
bun run src/index.ts            # ejecuta desde el código fuente
npm run typecheck               # TypeScript sin generar archivos
npm test                        # todas las pruebas unitarias
npm run build                   # compila en dist/
```

Antes de abrir una pull request, lee las convenciones del proyecto en [AGENTS.md](AGENTS.md).

## Licencia

Talos está disponible con la **[PolyForm Internal Use License 1.0.0](LICENSE)**: las empresas pueden usar y modificar Talos para sus propias operaciones internas.

Vender, distribuir u ofrecer a terceros Talos o una versión modificada, como producto o como servicio, requiere una licencia escrita aparte de GobidGroup: [l.danilov@gobidgroup.com](mailto:l.danilov@gobidgroup.com).

---

**GobidGroup Internal Lab** [gobidgroup.com](https://gobidgroup.com) | [@Lorenzo-Danilov](https://github.com/Lorenzo-Danilov)
