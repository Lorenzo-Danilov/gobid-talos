# Backend Computer Use incorporato

Moduli nativi Computer Use incorporati in Talos CLI, indipendenti da Electron.

I file JavaScript mantengono CommonJS e il codice upstream. Dipendenze: soltanto built-in Node e PowerShell/Windows UI Automation. Non aggiungere dipendenze runtime. Il consenso, la serializzazione, l'isolamento sessioni e la conversione immagini sono gestiti da `src/tools/computer-use.ts`. I tool RAC che richiedono l'host non vengono esposti.

`node scripts/copy-computer-use.mjs` copia questi asset in `dist/vendor/computer-use` durante la build. Aggiornare lo snapshot in modo esplicito, rivedendo dipendenze e test; nessun caricamento dal repository fratello in produzione.
