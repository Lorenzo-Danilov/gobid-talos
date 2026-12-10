<p align="center">
  <a href="https://gobidgroup.com">
    <img src="assets/branding/talos-logo.svg" alt="GobidGroup Talos" width="120">
  </a>
</p>
<h1 align="center">GobidGroup Talos</h1>
<p align="center">El agente de programación para tu terminal, escrito desde cero.</p>
<p align="center"><sub>de <a href="https://gobidgroup.com">GobidGroup Internal Lab</a>, creado y mantenido por <a href="https://github.com/Lorenzo-Danilov">@Lorenzo-Danilov</a></sub></p>
<p align="center">
  <img alt="Version" src="https://img.shields.io/badge/version-0.1.17-FEC426?style=flat-square" />
  <img alt="Node" src="https://img.shields.io/badge/node-%E2%89%A520-339933?style=flat-square&logo=node.js&logoColor=white" />
  <img alt="Runtime dependencies" src="https://img.shields.io/badge/runtime%20dependencies-0-blue?style=flat-square" />
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-PolyForm%20Internal%20Use%20%7C%20Noncommercial-lightgrey?style=flat-square" /></a>
</p>

<p align="center">
  <a href="README.md">English</a> |
  <a href="README.it.md">Italiano</a> |
  <a href="README.es.md">Español</a> |
  <a href="README.de.md">Deutsch</a>
</p>

[![GobidGroup Talos](assets/branding/talos-screenshot.png)](https://gobidgroup.com)

---

Talos lee tu código, planifica el cambio, edita archivos, ejecuta comandos y comprueba el resultado. Tú decides cuánto puede hacer por su cuenta. Todo está escrito desde cero: ciclo del agente, proveedores, herramientas, permisos, sandbox, interfaz de terminal, sesiones y memoria, sin dependencias en tiempo de ejecución.

### Instalación

Abre la sección de tu sistema y copia el bloque tal cual: no hay nada que sustituir. Si no sabes cuál elegir, en Linux y Windows usa la primera, que arranca más rápido (ver los [benchmarks](#arranque-y-memoria)).

<details>
<summary><b>Linux (x64 y arm64) — binario nativo, recomendado</b></summary>

Un único ejecutable, sin Node.js ni Bun. Pega todo el bloque en el terminal: descarga la última versión para tu procesador, la instala en `/usr/local/bin` (te pide la contraseña para `sudo`) y muestra la versión.

```bash
mkdir -p ~/talos-install && cd ~/talos-install
VERSION=$(curl -fsSLI -o /dev/null -w '%{url_effective}' https://github.com/Lorenzo-Danilov/gobid-talos/releases/latest | sed 's#.*/v##')
ARCH=$(uname -m | sed 's/x86_64/x64/;s/aarch64/arm64/')
curl -fLO "https://github.com/Lorenzo-Danilov/gobid-talos/releases/download/v$VERSION/talos-v$VERSION-linux-$ARCH.tar.gz"
tar -xzf "talos-v$VERSION-linux-$ARCH.tar.gz"
sudo install -m 755 talos /usr/local/bin/talos
talos --version
```

Para actualizar, vuelve a ejecutar el mismo bloque. Si `talos --version` responde `command not found`, cierra y vuelve a abrir el terminal.

</details>

<details>
<summary><b>Windows (x64) — binario nativo</b></summary>

Abre **PowerShell** (no hace falta como administrador) y pega todo el bloque: descarga la última versión en `%LOCALAPPDATA%\Talos`, la añade al `PATH` de tu usuario y muestra la versión. En la misma carpeta está también la extensión de VS Code (`.vsix`).

```powershell
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
$v = (Invoke-RestMethod https://api.github.com/repos/Lorenzo-Danilov/gobid-talos/releases/latest).tag_name.TrimStart('v')
$dir = "$env:LOCALAPPDATA\Talos"
$tmp = Join-Path $env:TEMP "talos-$v"
New-Item -ItemType Directory -Force $tmp, $dir | Out-Null
Invoke-WebRequest "https://github.com/Lorenzo-Danilov/gobid-talos/releases/download/v$v/talos-$v-windows-x64.zip" -OutFile "$tmp\talos.zip"
Expand-Archive "$tmp\talos.zip" $tmp -Force
Copy-Item "$tmp\talos-$v-windows-x64\*" $dir -Recurse -Force
[IO.Directory]::Delete($tmp, $true)
$path = [Environment]::GetEnvironmentVariable('Path', 'User')
if (($path -split ';') -notcontains $dir) { [Environment]::SetEnvironmentVariable('Path', "$path;$dir", 'User') }
& "$dir\talos.exe" --version
```

Después cierra y vuelve a abrir el terminal y ejecuta `talos`. Para actualizar, vuelve a ejecutar el mismo bloque.

</details>

<details>
<summary><b>macOS y cualquier sistema con Node.js — npm</b></summary>

Necesita [Node.js](https://nodejs.org) 20 o superior. Funciona en macOS, Linux y Windows.

```bash
npm install -g gobidgroup-talos
talos --version
```

Talos instalado con npm se actualiza solo; también puedes ejecutar `talos update`.

</details>

<details>
<summary><b>Desde el código — para desarrollar</b></summary>

Necesita [Bun](https://bun.sh). El clon usa HTTPS y no requiere una clave SSH.

```bash
git clone https://github.com/Lorenzo-Danilov/gobid-talos.git
cd gobid-talos
bun install
```

Para compilar el binario nativo en tu máquina:

```bash
npm run build:native   # crea output/native/v<versión>/<sistema>/talos
```

O, para trabajar en el código (Bun arranca antes que Node.js, que sigue siendo compatible desde la versión 20):

```bash
npm run install:cli   # compila dist/ y enlaza el comando talos
bun run src/index.ts  # o ejecuta el código directamente con Bun
```

</details>

> [!TIP]
> Si tienes muchas sesiones abiertas a la vez, arráncalas con `talos --thin`: cada sesión es un cliente ligero conectado a un único proceso de agente compartido, y cada sesión extra necesita mucha menos memoria que la TUI completa (consulta [Memoria por sesion](#memoria-por-sesion)).

### Uso

```bash
talos                          # interfaz interactiva de terminal
talos -m <provider>/<model-id> # elige proveedor y modelo
talos -p "explica src/sdk.ts"  # prompt único
talos -c                       # continúa la última sesión
talos --resume                 # elige una sesión para retomar
talos --doctor                 # revisa proveedores, modelo y sesiones
```

Escribe `/` en el prompt para ver los más de 60 comandos, o ejecuta `talos --help` para todas las opciones.

### Modos de permisos

Talos tiene seis modos de permisos. Cambia entre ellos con `Shift+Tab`.

- **normal** - Predeterminado, pregunta antes de cambios y comandos
- **acceptEdits** - Aplica los cambios en archivos, sigue preguntando antes de los comandos
- **plan** - Agente de solo lectura para análisis y planificación
  - Rechaza los cambios en archivos
  - Ideal para explorar código desconocido antes de modificarlo
- **auto** - Un modelo revisor aprueba o bloquea cada acción
- **dontAsk** - Rechaza todo lo que necesitaría aprobación
- **bypassPermissions** - Ejecuta todo sin preguntar

En todos los modos siguen activas las reglas de permisos, el sandbox con filtro de red, el vault para secretos y la detección de secretos en los commits.

### Modelos

Anthropic, OpenAI, Google, OpenRouter, xAI, DeepSeek, Mistral, Together, NVIDIA, MiniMax, Ollama, LM Studio y cualquier endpoint compatible con OpenAI. También puedes iniciar sesión con tu cuenta de Claude Code, Codex o ChatGPT.

Usa `/login` para conectar un proveedor, `/model` para cambiar de modelo y `/effort` para ajustar el razonamiento.

### Agentes y extensiones

- **Subagentes y equipos** con buzones, worktrees aislados y flujos de trabajo para tareas grandes
- **Memoria** que persiste entre sesiones, además de `/rewind`, reanudación de sesiones y un plan de tareas en vivo (`/todo`)
- **MCP, plugins, skills y hooks**, compatibles con los paquetes de Claude Code y Codex
- **Interfaces**: TUI en español, inglés, italiano y alemán, SDK, servidor RPC, backend HTTP/WebSocket y `/remote`

### Editores

La [extensión para VS Code](editors/vscode/README.md) lleva Talos a VS Code, Cursor y Grok Build. Se compila con `npm run package:vscode`.

<!-- talos-bench:start -->
### Benchmarks

> **Estimaciones orientativas.** Medidas con los scripts de este repositorio en una sola maquina, con escenarios simulados y muestras pequenas. Sirven para hacerse una idea de las diferencias; no son resultados oficiales.

#### En resumen

Los tokens efectivos son la media geometrica de los 5 escenarios de abajo, relativa a Talos (1,00x); menos es mejor. En negrita el mejor valor. Detalles y advertencias en las secciones siguientes.

<p align="center">
  <img src="assets/bench/position.es.svg" alt="Dónde se sitúa Talos" width="92%">
</p>

<p align="center">
  <img src="assets/bench/tokens.es.svg" alt="Tokens efectivos por escenario" width="100%">
</p>

<p align="center">
  <img src="assets/bench/startup.es.svg" alt="Primer frame" width="49%">
  <img src="assets/bench/memory.es.svg" alt="Cada sesion extra" width="49%">
</p>

| Harness | Tokens efectivos frente a Talos | Primer frame | Cada sesion extra |
|---|---:|---:|---:|
| Talos | **1,00x** | **10,6 ms** | 34,6 MB |
| Claude Code | 2,81x | 272,0 ms | - |
| OpenCode | 1,06x | 700,6 ms | - |
| jcode | - | 22,2 ms | 9,5 MB _(solo cliente, no comparable)_ |

#### Tokens y cache del prompt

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

#### Arranque y memoria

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

#### Calidad: Terminal-Bench 2.0 (estimacion orientativa)

Estimacion orientativa: 10 tareas de Terminal-Bench 2.0 (las primeras del dataset) ejecutadas con Harbor, 1 intento cada una, modelo claude-opus-5-5 con suscripcion de Claude. Una tarea cuenta como resuelta solo si pasa su verificador; un tiempo agotado cuenta como no resuelta. Con tan pocas tareas la incertidumbre es amplia: no es comparable con la clasificacion oficial ni con Artificial Analysis.

<p align="center">
  <img src="assets/bench/quality.es.svg" alt="Terminal-Bench 2.0: tareas resueltas" width="60%">
</p>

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

#### Memoria por sesion

Suma del PSS de todos los procesos que inician las sesiones, de 1 a 3 sesiones, mediana de 3. En jcode solo se cuenta el cliente (su servidor no arranca aqui), asi que no es comparable: jcode.sh declara unos 10,4 MB por sesion extra.

| Harness | Primera sesion | Cada sesion extra | Procesos |
|---|---:|---:|---:|
| Talos (Node) | 103,5 MB | 93,3 MB | 1 |
| Talos (Bun) | 61,5 MB | 55,3 MB | 1 |
| Talos (nativo) | 87,9 MB | 34,6 MB | 1 |
| Talos (--thin) | 70,2 MB | 8,2 MB | 2 |
| jcode _(solo cliente, no comparable)_ | 66,8 MB | 9,5 MB | 2 |

#### Renderizado Mermaid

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

#### Busqueda de codigo para agentes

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
<!-- talos-bench:end -->

### Contribuir

```bash
bun run src/index.ts            # ejecuta desde el código fuente
npm run typecheck               # TypeScript sin generar archivos
npm test                        # todas las pruebas unitarias
npm run build                   # compila en dist/
```

Antes de abrir una pull request, lee las convenciones del proyecto en [AGENTS.md](AGENTS.md).

### Licencia

Talos está disponible con dos licencias, a elegir ([LICENSE](LICENSE)):

- **[PolyForm Internal Use License 1.0.0](LICENSE)**: las empresas pueden usar y modificar Talos para sus propias operaciones internas.
- **[PolyForm Noncommercial License 1.0.0](LICENSE)**: uso personal y no comercial.

Vender, distribuir u ofrecer a terceros Talos o una versión modificada, como producto o como servicio, requiere una licencia escrita aparte de GobidGroup: [l.danilov@gobidgroup.com](mailto:l.danilov@gobidgroup.com).

---

**GobidGroup Internal Lab** [gobidgroup.com](https://gobidgroup.com) | [@Lorenzo-Danilov](https://github.com/Lorenzo-Danilov)
