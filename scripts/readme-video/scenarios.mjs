const pick = (lang, table) => table[lang] ?? table.en;
const call = (tool, args) => ({ name: "execute", input: { mode: "call", revision: "$REV", tool, args } });
const resolve = names => ({ name: "resolve", input: { names } });
const panel = /△/;

const shopFiles = () => ({
  "package.json": JSON.stringify({ name: "shop", version: "2.4.0", type: "module", bin: { shop: "src/cli.js" }, scripts: { test: "node --test" } }, null, 2) + "\n",
  "src/cli.js": "#!/usr/bin/env node\nconst args = process.argv.slice(2);\n\nif (args.includes(\"--help\")) {\n  console.log(\"usage: shop [--help]\");\n  process.exit(0);\n}\n\nconsole.log(\"shop ready\");\n",
  "test/cli.test.js": "import { test } from \"node:test\";\nimport assert from \"node:assert/strict\";\nimport { execFileSync } from \"node:child_process\";\n\nconst shop = (...args) => execFileSync(\"node\", [\"src/cli.js\", ...args], { encoding: \"utf8\" }).trim();\n\ntest(\"help\", () => {\n  assert.match(shop(\"--help\"), /usage/);\n});\n",
  "README.md": "# shop\n\nA tiny store CLI.\n",
});

const session = {
  name: "session", cols: 140, rows: 36, files: shopFiles,
  title: { en: "Add --version flag", it: "Flag --version", es: "Opción --version", de: "--version-Flag" },
  scripts: lang => {
    const t = pick(lang, {
      en: { look: "Let me look at the CLI first.", edit: "I'll read the version from package.json and add a test for it.",
        done: "Done. `shop --version` now prints the version from package.json.\n\n- **src/cli.js**: new `--version` flag, read at runtime so it never drifts\n- **test/cli.test.js**: new test that compares the output with package.json\n\n`node --test`: 2 tests, both passing." },
      it: { look: "Guardo prima la CLI.", edit: "Leggo la versione da package.json e aggiungo un test.",
        done: "Fatto. `shop --version` ora stampa la versione di package.json.\n\n- **src/cli.js**: nuovo flag `--version`, letto a runtime così non resta indietro\n- **test/cli.test.js**: nuovo test che confronta l'output con package.json\n\n`node --test`: 2 test, tutti verdi." },
      es: { look: "Primero miro la CLI.", edit: "Leo la versión de package.json y añado una prueba.",
        done: "Hecho. `shop --version` ahora imprime la versión de package.json.\n\n- **src/cli.js**: nueva opción `--version`, leída en tiempo de ejecución\n- **test/cli.test.js**: nueva prueba que compara la salida con package.json\n\n`node --test`: 2 pruebas, todas en verde." },
      de: { look: "Ich schaue mir zuerst die CLI an.", edit: "Ich lese die Version aus package.json und füge einen Test hinzu.",
        done: "Fertig. `shop --version` gibt jetzt die Version aus package.json aus.\n\n- **src/cli.js**: neues `--version`-Flag, zur Laufzeit gelesen\n- **test/cli.test.js**: neuer Test, der die Ausgabe mit package.json vergleicht\n\n`node --test`: 2 Tests, beide grün." },
    });
    return [{ replies: [
      { text: t.look, tool: resolve(["read_file", "edit_file", "bash"]) },
      { tool: call("read_file", { path: "src/cli.js" }), think: 400 },
      { text: t.edit, tool: call("edit_file", { path: "src/cli.js", edits: [
        { old_string: "const args = process.argv.slice(2);\n", new_string: "import { readFileSync } from \"node:fs\";\n\nconst args = process.argv.slice(2);\n" },
        { old_string: "if (args.includes(\"--help\")) {", new_string: "if (args.includes(\"--version\")) {\n  const pkg = new URL(\"../package.json\", import.meta.url);\n  console.log(JSON.parse(readFileSync(pkg, \"utf8\")).version);\n  process.exit(0);\n}\n\nif (args.includes(\"--help\")) {" },
      ] }) },
      { tool: call("edit_file", { path: "test/cli.test.js", old_string: "  assert.match(shop(\"--help\"), /usage/);\n});\n",
        new_string: "  assert.match(shop(\"--help\"), /usage/);\n});\n\ntest(\"version\", () => {\n  const pkg = JSON.parse(readFileSync(\"package.json\", \"utf8\"));\n  assert.equal(shop(\"--version\"), pkg.version);\n});\n" }), think: 500 },
      { tool: call("edit_file", { path: "test/cli.test.js", old_string: "import { execFileSync } from \"node:child_process\";\n",
        new_string: "import { execFileSync } from \"node:child_process\";\nimport { readFileSync } from \"node:fs\";\n" }), think: 300 },
      { tool: call("bash", { command: "node --test" }), think: 500 },
      { text: t.done, pace: 30 },
    ] }];
  },
  steps: lang => [
    { until: /›/ }, { wait: 1200 },
    { type: pick(lang, { en: "add a --version flag to the CLI that prints the version from package.json, and test it",
      it: "aggiungi alla CLI un flag --version che stampa la versione di package.json, e testalo",
      es: "añade a la CLI una opción --version que imprima la versión de package.json, y pruébala",
      de: "füge der CLI ein --version-Flag hinzu, das die Version aus package.json ausgibt, und teste es" }) },
    { wait: 500 }, { key: "Enter" },
    { until: panel, timeout: 30000 }, { wait: 1600 }, { key: "Right", pause: 700 }, { key: "Enter" },
    { until: /\$ node --test/, timeout: 30000 }, { wait: 1400 }, { key: "Enter" },
    { until: /node --test`?:? 2/, timeout: 30000 }, { wait: 4000 },
  ],
};

const prompt = (lang, table) => [{ type: pick(lang, table) }, { wait: 450 }, { key: "Enter" }];
const start = [{ until: /›/ }, { wait: 1100 }];

const deployFiles = () => ({
  ...shopFiles(),
  "deploy.sh": "#!/bin/sh\necho \"auth: Bearer $STAGING_TOKEN\"\necho \"Deploying shop 2.4.0 to staging\"\nsleep 1\necho \"Uploaded 14 files (212 KB)\"\necho \"Live at https://staging.shop.example\"\n",
});

const vault = {
  name: "vault", cols: 140, rows: 36, files: deployFiles,
  title: { en: "Deploy to staging", it: "Deploy in staging", es: "Despliegue en staging", de: "Deploy auf Staging" },
  scripts: lang => {
    const t = pick(lang, {
      en: { ask: "I need the staging token. I'll ask for it in a private field: the value goes to the vault, never to me.", reason: "API token for the staging deploy",
        done: "Deployed to **https://staging.shop.example**. The token reached `deploy.sh` as `STAGING_TOKEN`; the script printed it, and Talos masked it before it got to me." },
      it: { ask: "Mi serve il token di staging. Lo chiedo in un campo privato: il valore va nel vault, mai a me.", reason: "Token API per il deploy in staging",
        done: "Pubblicato su **https://staging.shop.example**. Il token è arrivato a `deploy.sh` come `STAGING_TOKEN`; lo script l'ha stampato e Talos l'ha mascherato prima che arrivasse a me." },
      es: { ask: "Necesito el token de staging. Lo pido en un campo privado: el valor va al vault, nunca a mí.", reason: "Token API para el despliegue en staging",
        done: "Publicado en **https://staging.shop.example**. El token llegó a `deploy.sh` como `STAGING_TOKEN`; el script lo imprimió y Talos lo enmascaró antes de que me llegara." },
      de: { ask: "Ich brauche das Staging-Token. Ich frage es in einem privaten Feld ab: Der Wert geht in den Vault, nie an mich.", reason: "API-Token für das Staging-Deploy",
        done: "Veröffentlicht auf **https://staging.shop.example**. Das Token kam als `STAGING_TOKEN` bei `deploy.sh` an; das Skript hat es ausgegeben und Talos hat es maskiert, bevor es bei mir ankam." },
    });
    return [{ replies: [
      { text: t.ask, tool: resolve(["vault_request", "bash"]) },
      { tool: call("vault_request", { name: "STAGING_TOKEN", reason: t.reason }), think: 400 },
      { tool: call("bash", { command: "./deploy.sh", vault_env: { STAGING_TOKEN: "STAGING_TOKEN" } }), think: 500 },
      { text: t.done, pace: 32 },
    ] }];
  },
  steps: lang => [...start,
    ...prompt(lang, { en: "deploy the shop to staging, the API token is in my password manager",
      it: "pubblica lo shop in staging, il token API è nel mio password manager",
      es: "publica la tienda en staging, el token API está en mi gestor de contraseñas",
      de: "veröffentliche den Shop auf Staging, das API-Token ist in meinem Passwortmanager" }),
    { until: /1\/2/, timeout: 30000 }, { wait: 1500 }, { key: "Enter" },
    { until: /2\/2/ }, { wait: 1200 }, { type: "stg_live_7Hq2kP9xW4mZr81TfLc3", pace: 25 }, { wait: 900 }, { key: "Enter" },
    { until: /\$ \.\/deploy\.sh/, timeout: 30000 }, { wait: 1300 }, { key: "Enter" },
    { until: /staging\.shop\.example\*?\*?\./, timeout: 30000 }, { wait: 2500 },
    { type: "/voult" }, { wait: 500 }, { key: "Enter" }, { wait: 1600 }, { key: "Down", pause: 3200 }, { key: "Escape" }, { wait: 1500 },
  ],
};

const safety = {
  name: "safety", cols: 140, rows: 36, files: shopFiles,
  title: { en: "Release", it: "Rilascio", es: "Publicación", de: "Release" },
  scripts: lang => {
    const t = pick(lang, {
      en: { go: "The branch is ready. Pushing it to main.", stop: "Understood, nothing was pushed. I'll open a pull request instead, so the push goes through review." },
      it: { go: "Il ramo è pronto. Lo pubblico su main.", stop: "Ricevuto, non ho pubblicato nulla. Apro invece una pull request, così il push passa dalla revisione." },
      es: { go: "La rama está lista. La publico en main.", stop: "Entendido, no se publicó nada. Abriré una pull request para que el push pase por revisión." },
      de: { go: "Der Branch ist fertig. Ich pushe ihn nach main.", stop: "Verstanden, es wurde nichts gepusht. Ich öffne stattdessen einen Pull Request, damit der Push durch das Review geht." },
    });
    return [{ replies: [
      { text: t.go, tool: resolve(["bash"]) },
      { tool: call("bash", { command: "git push --force origin main", description: "push to main" }), think: 400 },
      { text: t.stop },
    ] }];
  },
  steps: lang => [...start,
    ...prompt(lang, { en: "ship it", it: "pubblicalo", es: "publícalo", de: "veröffentliche es" }),
    { until: panel, timeout: 30000 }, { wait: 1800 }, { key: "Right", pause: 650 }, { key: "Right", pause: 650 }, { key: "Left", pause: 900 }, { key: "Escape" },
    { until: /(review|revisione|revisión|Review geht)\./, timeout: 30000 }, { wait: 3500 },
  ],
};

const releaseFiles = () => ({
  ...shopFiles(),
  "CHANGELOG.md": "# Changelog\n\n## 2.4.0\n\n- Faster checkout\n",
});

const board = {
  name: "board", cols: 140, rows: 36, files: releaseFiles,
  title: { en: "Release 2.5.0", it: "Rilascio 2.5.0", es: "Versión 2.5.0", de: "Release 2.5.0" },
  scripts: lang => {
    const t = pick(lang, {
      en: { plan: "One list per job: the release first, then the release notes and the announcement queued after it.", tasks: ["Write the 2.5.0 changelog entry", "Bump the version in package.json", "Add --version to the README"],
        notes: "Release notes", notesTasks: ["Write RELEASE_NOTES.md"], announce: "Announcement", announceTasks: ["Draft ANNOUNCEMENT.md"],
        next: "The release list is done, so the queued release notes start now.", last: "Last list in the queue: the announcement.",
        notesBody: "# Shop 2.5.0\n\n- New `shop --version` flag\n", announceBody: "Shop 2.5.0 is out: run `shop --version` to check yours.\n",
        done: "All three lists are done in order: release, notes and announcement. Tag it with `git tag v2.5.0` when you are ready." },
      it: { plan: "Una lista per lavoro: prima il rilascio, poi note di rilascio e annuncio in coda.", tasks: ["Scrivere la voce 2.5.0 del changelog", "Aggiornare la versione in package.json", "Aggiungere --version al README"],
        notes: "Note di rilascio", notesTasks: ["Scrivere RELEASE_NOTES.md"], announce: "Annuncio", announceTasks: ["Preparare ANNOUNCEMENT.md"],
        next: "La lista del rilascio è finita: ora parte quella in coda, le note di rilascio.", last: "Ultima lista in coda: l'annuncio.",
        notesBody: "# Shop 2.5.0\n\n- Nuovo flag `shop --version`\n", announceBody: "Shop 2.5.0 è uscito: prova `shop --version`.\n",
        done: "Le tre liste sono finite in ordine: rilascio, note e annuncio. Crea il tag con `git tag v2.5.0` quando vuoi." },
      es: { plan: "Una lista por trabajo: primero la versión, luego las notas y el anuncio en cola.", tasks: ["Escribir la entrada 2.5.0 del changelog", "Subir la versión en package.json", "Añadir --version al README"],
        notes: "Notas de la versión", notesTasks: ["Escribir RELEASE_NOTES.md"], announce: "Anuncio", announceTasks: ["Preparar ANNOUNCEMENT.md"],
        next: "La lista de la versión está terminada: ahora empieza la siguiente en cola, las notas.", last: "Última lista en cola: el anuncio.",
        notesBody: "# Shop 2.5.0\n\n- Nuevo flag `shop --version`\n", announceBody: "Shop 2.5.0 ya está aquí: prueba `shop --version`.\n",
        done: "Las tres listas están terminadas en orden: versión, notas y anuncio. Crea la etiqueta con `git tag v2.5.0` cuando quieras." },
      de: { plan: "Eine Liste pro Arbeit: zuerst das Release, danach Release Notes und Ankündigung in der Warteschlange.", tasks: ["Changelog-Eintrag für 2.5.0 schreiben", "Version in package.json erhöhen", "--version in der README ergänzen"],
        notes: "Release Notes", notesTasks: ["RELEASE_NOTES.md schreiben"], announce: "Ankündigung", announceTasks: ["ANNOUNCEMENT.md entwerfen"],
        next: "Die Release-Liste ist fertig, jetzt startet die nächste in der Warteschlange: die Release Notes.", last: "Letzte Liste in der Warteschlange: die Ankündigung.",
        notesBody: "# Shop 2.5.0\n\n- Neues Flag `shop --version`\n", announceBody: "Shop 2.5.0 ist da: probiere `shop --version`.\n",
        done: "Alle drei Listen sind der Reihe nach fertig: Release, Notes und Ankündigung. Tagge es mit `git tag v2.5.0`, wenn du so weit bist." },
    });
    const mark = (group, task, status, next) => call("gobidgroup_mark", { group, task, status, ...(next ? { next } : {}), ...(status === "completed" ? { evidence: "diff checked" } : {}) });
    return [{ replies: [
      { text: t.plan, tool: resolve(["gobidgroup_plan", "gobidgroup_mark", "edit_file", "write_file"]) },
      { tool: call("gobidgroup_plan", { group: "release", title: pick(lang, board.title), tasks: t.tasks }), think: 400 },
      { tool: call("gobidgroup_plan", { group: "notes", title: t.notes, after: "release", tasks: t.notesTasks }), think: 400 },
      { tool: call("gobidgroup_plan", { group: "announce", title: t.announce, after: "notes", tasks: t.announceTasks }), think: 400 },
      { tool: mark("release", "T01", "running"), think: 400 },
      { tool: call("edit_file", { path: "CHANGELOG.md", old_string: "# Changelog\n", new_string: "# Changelog\n\n## 2.5.0\n\n- New `shop --version` flag\n" }), think: 800 },
      { tool: mark("release", "T01", "completed", "T02"), think: 500 },
      { tool: call("edit_file", { path: "package.json", old_string: "\"version\": \"2.4.0\"", new_string: "\"version\": \"2.5.0\"" }), think: 800 },
      { tool: mark("release", "T02", "completed", "T03"), think: 500 },
      { tool: call("edit_file", { path: "README.md", old_string: "A tiny store CLI.\n", new_string: "A tiny store CLI.\n\nRun `shop --version` to print the installed version.\n" }), think: 800 },
      { tool: mark("release", "T03", "completed"), think: 500 },
      { text: t.next, tool: mark("notes", "T01", "running"), think: 600 },
      { tool: call("write_file", { path: "RELEASE_NOTES.md", content: t.notesBody }), think: 800 },
      { tool: mark("notes", "T01", "completed"), think: 500 },
      { text: t.last, tool: mark("announce", "T01", "running"), think: 600 },
      { tool: call("write_file", { path: "ANNOUNCEMENT.md", content: t.announceBody }), think: 800 },
      { tool: mark("announce", "T01", "completed"), think: 500 },
      { text: t.done },
    ] }];
  },
  steps: lang => [...start, { key: "BTab", pause: 900 },
    ...prompt(lang, { en: "prepare release 2.5.0, then queue the release notes and the announcement",
      it: "prepara il rilascio 2.5.0, poi metti in coda note di rilascio e annuncio",
      es: "prepara la versión 2.5.0 y deja en cola las notas y el anuncio",
      de: "bereite Release 2.5.0 vor, danach Release Notes und Ankündigung einplanen" }),
    { until: /v2\.5\.0/, timeout: 90000 }, { wait: 4000 },
  ],
};

const commands = {
  name: "commands", cols: 140, rows: 30, files: shopFiles,
  scripts: () => [],
  steps: () => [...start, { type: "/" }, { wait: 1600 }, { key: "Down", pause: 450 }, { key: "Down", pause: 450 }, { key: "Down", pause: 450 },
    { key: "Down", pause: 900 }, { type: "re", pace: 220 }, { wait: 1500 }, { key: "Down", pause: 700 }, { key: "Down", pause: 1600 },
    { key: "BSpace", pause: 200 }, { key: "BSpace", pause: 300 }, { type: "the", pace: 220 }, { wait: 2200 }, { key: "Escape" }, { wait: 1000 }],
};

const memory = {
  name: "memory", cols: 140, rows: 36, files: shopFiles,
  title: { en: "Deploy days", it: "Giorni di deploy", es: "Días de despliegue", de: "Deploy-Tage" },
  scripts: lang => {
    const t = pick(lang, {
      en: { saved: "Saved to project memory: it will be there in every future session.", description: "Deploys only on Fridays, never on Mondays",
        body: "Deploy only on Fridays after 4 pm, never on Mondays.\n\n**Why:** the user's rule for this project.\n\n**How to apply:** check the day before any deploy.",
        answer: "Not today. Project memory says deploys happen **only on Fridays after 4 pm, never on Mondays** (*Deploy days*, saved earlier). I can prepare everything now and you deploy on Friday." },
      it: { saved: "Salvato nella memoria del progetto: ci sarà in ogni sessione futura.", description: "Deploy solo il venerdì, mai il lunedì",
        body: "Deploy solo il venerdì dopo le 16, mai il lunedì.\n\n**Why:** regola dell'utente per questo progetto.\n\n**How to apply:** controllare il giorno prima di ogni deploy.",
        answer: "Oggi no. La memoria del progetto dice che i deploy si fanno **solo il venerdì dopo le 16, mai il lunedì** (*Giorni di deploy*, salvata prima). Posso preparare tutto adesso e pubblichi venerdì." },
      es: { saved: "Guardado en la memoria del proyecto: estará en cada sesión futura.", description: "Despliegues solo los viernes, nunca los lunes",
        body: "Desplegar solo los viernes después de las 16, nunca los lunes.\n\n**Why:** regla del usuario para este proyecto.\n\n**How to apply:** comprobar el día antes de cada despliegue.",
        answer: "Hoy no. La memoria del proyecto dice que se despliega **solo los viernes después de las 16, nunca los lunes** (*Días de despliegue*, guardada antes). Puedo prepararlo todo ahora y despliegas el viernes." },
      de: { saved: "Im Projektgedächtnis gespeichert: Es ist in jeder künftigen Sitzung da.", description: "Deploys nur freitags, nie montags",
        body: "Deploys nur freitags nach 16 Uhr, nie montags.\n\n**Why:** Regel des Nutzers für dieses Projekt.\n\n**How to apply:** vor jedem Deploy den Tag prüfen.",
        answer: "Heute nicht. Das Projektgedächtnis sagt: Deploys **nur freitags nach 16 Uhr, nie montags** (*Deploy-Tage*, früher gespeichert). Ich kann jetzt alles vorbereiten und du deployst am Freitag." },
    });
    const title = pick(lang, memory.title);
    return [
      { when: /deploy|despleg|pubblic|veröffentl/i, replies: [{ text: t.answer }] },
      { replies: [
        { tool: resolve(["memory_save"]) },
        { tool: call("memory_save", { name: "deploy-days", title, description: t.description, type: "project", body: t.body }), think: 400 },
        { text: t.saved },
      ] },
    ];
  },
  steps: lang => [...start,
    ...prompt(lang, { en: "remember: we only ship on Fridays after 4 pm, never on Mondays",
      it: "ricorda: rilasciamo solo il venerdì dopo le 16, mai il lunedì",
      es: "recuerda: solo lanzamos los viernes después de las 16, nunca los lunes",
      de: "merke dir: wir liefern nur freitags nach 16 Uhr aus, nie montags" }),
    { until: /(future|futura|künftigen)/, timeout: 30000 }, { wait: 1800 },
    { type: "/memory" }, { wait: 400 }, { key: "Enter" }, { wait: 3800 }, { key: "Escape" }, { wait: 900 },
    { type: "/new" }, { wait: 400 }, { key: "Enter" }, { wait: 1500 },
    ...prompt(lang, { en: "it's Monday, can we deploy the new checkout today?",
      it: "è lunedì, possiamo pubblicare oggi il nuovo checkout?",
      es: "es lunes, ¿podemos desplegar hoy el nuevo checkout?",
      de: "es ist Montag, können wir den neuen Checkout heute veröffentlichen?" }),
    { until: /(Friday\.|venerdì\.|viernes\.|Freitag\.)/, timeout: 30000 }, { wait: 4000 },
  ],
};

export const SCENARIOS = { session, board, vault, safety, memory, commands };
