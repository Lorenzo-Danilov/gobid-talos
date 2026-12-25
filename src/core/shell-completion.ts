import { completionSpec, type CompletionOption, type CompletionSpec, type ValueKind } from "./completion-spec.js";
import { HELP_COLUMN, type HelpLanguage } from "./cli-help.js";

export const COMPLETION_SHELLS = ["bash", "zsh", "fish", "powershell"] as const;
export type CompletionShell = typeof COMPLETION_SHELLS[number];

const namesWith = (options: readonly CompletionOption[], ...kinds: readonly ValueKind[]): readonly string[] => options.filter(option => kinds.includes(option.value)).flatMap(option => option.names);
const posix = (text: string): string => `'${text.replace(/'/g, "'\\''")}'`;
const fishText = (text: string): string => `'${text.replace(/[\\']/g, "\\$&")}'`;
const powerText = (text: string): string => `'${text.replace(/'/g, "''").replace(/\\/g, "\\\\").replace(/[^\x20-\x7e\t]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`)}'`;

function bashScript({ options, steps }: CompletionSpec): string {
  const stepLines = steps.map(({ path, words, value }) => {
    const list = `list=${posix(words.map(([name]) => name).join(" "))}`, files = value === "folder" ? " kind=-d" : value === "file" ? " kind=-f" : "";
    return `    ${posix(path)}) ${list}${files} ;;`;
  });
  return `_talos() {
  local current="\${COMP_WORDS[COMP_CWORD]}" previous="" before="" list="" kind="" line index
  COMPREPLY=()
  for ((index = 1; index < COMP_CWORD; index++)); do
    previous="\${COMP_WORDS[index]}"
    [ "$previous" = "--" ] && return
    before="\${before:+$before }$previous"
  done
  case "$previous" in
    ${namesWith(options, "folder").join("|")}) kind=-d ;;
    ${namesWith(options, "file").join("|")}) kind=-f ;;
    ${namesWith(options, "other").join("|")}) return ;;
    *) case "$before" in
${stepLines.join("\n")}
    esac ;;
  esac
  if [[ "$current" == -* && ( -z "$before" || "$before" == -* ) && -z "$kind" ]]; then list=${posix(options.flatMap(option => option.names).join(" "))}; fi
  if [ -n "$kind" ]; then
    compopt -o filenames 2>/dev/null
    while IFS= read -r line; do COMPREPLY+=("$line"); done < <(compgen "$kind" -- "$current")
  fi
  if [ -n "$list" ]; then
    while IFS= read -r line; do COMPREPLY+=("$line"); done < <(compgen -W "$list" -- "$current")
  fi
}
complete -F _talos talos
`;
}

function zshScript({ options, steps }: CompletionSpec): string {
  const entry = (name: string, about: string): string => posix(about ? `${name}:${about}` : name);
  const stepLines = steps.map(({ path, words, value }) => [
    `    ${posix(path)})`, ...(words.length ? [`      list=(${words.map(([name, about]) => entry(name, about)).join(" ")})`] : []),
    ...(value === "folder" ? ["      _files -/"] : value === "file" ? ["      _files"] : []), "      ;;"].join("\n"));
  return `#compdef talos
_talos() {
  local before="" previous=""
  local -a list options
  if (( CURRENT > 2 )); then before="\${(j: :)words[2,CURRENT-1]}"; previous="\${words[CURRENT-1]}"; fi
  [[ " $before " == *" -- "* ]] && return 1
  case "$previous" in
    ${namesWith(options, "folder").join("|")}) _files -/; return ;;
    ${namesWith(options, "file").join("|")}) _files; return ;;
    ${namesWith(options, "other").join("|")}) return 1 ;;
  esac
  if [[ "\${words[CURRENT]}" == -* && ( -z "$before" || "$before" == -* ) ]]; then
    options=(
${options.flatMap(option => option.names.map(name => `      ${entry(name, option.about)}`)).join("\n")}
    )
    _describe -o 'talos' options
    return
  fi
  case "$before" in
${stepLines.join("\n")}
  esac
  (( $#list )) && _describe 'talos' list
}
if [ "$funcstack[1]" = "_talos" ]; then
  _talos "$@"
else
  (( $+functions[compdef] )) || { autoload -Uz compinit && compinit; }
  compdef _talos talos
fi
`;
}

function fishScript({ options, steps }: CompletionSpec): string {
  const folders = "-x -a '(__fish_complete_directories)'", values: Readonly<Record<ValueKind, string>> = { none: "", optional: "", folder: folders, file: "-r -F", other: "-x" };
  const join = (...parts: readonly string[]): string => ["complete -c talos", ...parts].filter(Boolean).join(" ");
  const about = (text: string): string => text ? `-d ${fishText(text)}` : "";
  const stepLines = steps.flatMap(({ path, words, value }) => {
    const when = `-n ${fishText(`__talos_at "${path}"`)}`;
    return [...words.map(([name, text]) => join(when, name.startsWith("--") ? `-l ${name.slice(2)}` : `-a ${name}`, about(text))), ...(value === "folder" ? [join(when, folders)] : value === "file" ? [join(when, "-F")] : [])];
  });
  const optionLines = options.map(({ names, value, about: text }) => join("-n __talos_options", ...names.map(name => name.startsWith("--") ? `-l ${name.slice(2)}` : `-s ${name.slice(1)}`), values[value], about(text)));
  return `function __talos_at
  set -l words (commandline -opc)
  set -e words[1]
  test "$words" = "$argv[1]"
end
function __talos_options
  set -l words (commandline -opc)
  set -e words[1]
  contains -- -- $words; and return 1
  test (count $words) -eq 0; or string match -q -- '-*' $words[1]
end
complete -c talos -e
complete -c talos -f
${[...stepLines, ...optionLines].join("\n")}
`;
}

function powershellScript({ options, steps }: CompletionSpec): string {
  const entry = (name: string, about: string): string => powerText(`${name}\t${about}`), list = (names: readonly string[]): string => names.map(name => `'${name}'`).join(", ");
  const stepLines = steps.filter(step => step.words.length).map(({ path, words }) => `    ${powerText(path)} { $list = @(${words.map(([name, about]) => entry(name, about)).join(", ")}) }`);
  return `Register-ArgumentCompleter -Native -CommandName 'talos', 'talos.cmd', 'talos.ps1' -ScriptBlock {
  param($wordToComplete, $commandAst, $cursorPosition)
  $words = @($commandAst.CommandElements | Select-Object -Skip 1 | Where-Object { $_.Extent.EndOffset -lt $cursorPosition } | ForEach-Object { $_.Extent.Text })
  $before = $words -join ' '
  if ($words -ccontains '--') { return }
  if ($words.Count -and @(${list(namesWith(options, "folder", "file", "other"))}) -ccontains $words[-1]) { return }
  $list = @()
  switch -CaseSensitive ($before) {
${stepLines.join("\n")}
  }
  if ("$wordToComplete".StartsWith('-') -and ($before -eq '' -or $before.StartsWith('-'))) {
    $list = @(
${options.flatMap(option => option.names.map(name => `      ${entry(name, option.about)}`)).join("\n")}
    )
  }
  foreach ($item in $list) {
    $name, $about = [regex]::Unescape($item) -split "\`t", 2
    if (-not $about) { $about = $name }
    if ($name.StartsWith("$wordToComplete", [StringComparison]::Ordinal)) { [System.Management.Automation.CompletionResult]::new($name, $name, 'ParameterValue', $about) }
  }
}
`;
}

const SCRIPTS: Readonly<Record<CompletionShell, (spec: CompletionSpec) => string>> = { bash: bashScript, zsh: zshScript, fish: fishScript, powershell: powershellScript };

export function completionScript(shell: CompletionShell, language: HelpLanguage = "en"): string { return SCRIPTS[shell](completionSpec(language)); }

const HOW_TO: readonly (readonly [CompletionShell, string])[] = [
  ["bash", "echo 'eval \"$(talos completion bash)\"' >> ~/.bashrc"],
  ["zsh", "echo 'eval \"$(talos completion zsh)\"' >> ~/.zshrc"],
  ["fish", "mkdir -p ~/.config/fish/completions && talos completion fish > ~/.config/fish/completions/talos.fish"],
  ["powershell", "if (!(Test-Path $PROFILE)) { New-Item $PROFILE -Force }; Add-Content $PROFILE 'talos completion powershell | Out-String | Invoke-Expression'"],
];
const INTRO = ["Per completare i comandi con Tab, esegui una volta la riga della tua shell e riaprila:", "To complete commands with Tab, run your shell's line once and reopen it:",
  "Para completar los comandos con Tab, ejecuta una vez la línea de tu shell y vuelve a abrirla:", "Um Befehle mit Tab zu vervollständigen, führe die Zeile deiner Shell einmal aus und öffne sie neu:"] as const;
const UNKNOWN = ["Shell non prevista", "Unsupported shell", "Shell no compatible", "Nicht unterstützte Shell"] as const;

export function runCompletionCommand(args: readonly string[], language: HelpLanguage, write: (text: string) => void): number {
  const wanted = args[0] === "pwsh" ? "powershell" : args[0], shell = COMPLETION_SHELLS.find(name => name === wanted), column = HELP_COLUMN[language];
  if (shell) { write(completionScript(shell, language)); return 0; }
  const known = !wanted || wanted === "help" || wanted.startsWith("-");
  write([...(known ? [] : [`${UNKNOWN[column]}: ${wanted}`, ""]), INTRO[column], "", ...HOW_TO.map(([name, line]) => `  ${name.padEnd(12)}${line}`), ""].join("\n"));
  return known ? 0 : 2;
}
