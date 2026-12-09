<p align="center">
  <a href="https://gobidgroup.com">
    <img src="assets/branding/talos-logo.svg" alt="GobidGroup Talos" width="120">
  </a>
</p>
<h1 align="center">GobidGroup Talos</h1>
<p align="center">El agente de programación para tu terminal, escrito desde cero.</p>
<p align="center"><sub>de <a href="https://gobidgroup.com">GobidGroup Internal Lab</a>, creado y mantenido por <a href="https://github.com/Lorenzo-Danilov">@Lorenzo-Danilov</a></sub></p>
<p align="center">
  <img alt="Version" src="https://img.shields.io/badge/version-0.1.15-FEC426?style=flat-square" />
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

```bash
git clone git@github.com:Lorenzo-Danilov/gobid-talos.git
cd gobid-talos
bun install
npm run install:cli   # compila dist/ y enlaza el comando talos
```

> [!NOTE]
> Talos funciona con Node.js 20 o superior. [Bun](https://bun.sh) se usa para compilarlo y ejecutar las pruebas.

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
