import { extname } from "node:path";


const HINTS: Readonly<Record<string, string>> = {
  ".pdf": "pdftotext -layout FILE - | head -200 (poppler-utils)",
  ".docx": "unzip -p FILE word/document.xml | sed -e 's/<[^>]*>/ /g' | head -200, oppure pandoc FILE -t plain",
  ".odt": "pandoc FILE -t plain, oppure unzip -p FILE content.xml",
  ".xlsx": "unzip -l FILE per i fogli; python3 -c con openpyxl per i valori",
  ".pptx": "unzip -l FILE; unzip -p FILE 'ppt/slides/slide1.xml'",
  ".zip": "unzip -l FILE (elenco) e unzip -p FILE percorso/interno (un file)",
  ".jar": "unzip -l FILE",
  ".tar": "tar -tf FILE",
  ".gz": "gzip -dc FILE | head -200 (tar -tzf FILE se e' un .tar.gz)",
  ".tgz": "tar -tzf FILE",
  ".bz2": "bzip2 -dc FILE | head -200",
  ".xz": "xz -dc FILE | head -200",
  ".7z": "7z l FILE",
  ".sqlite": "sqlite3 FILE '.tables' e sqlite3 FILE '.schema'",
  ".db": "file FILE; se e' SQLite: sqlite3 FILE '.tables'",
  ".parquet": "python3 -c \"import pyarrow.parquet as p; print(p.read_schema('FILE'))\"",
  ".wasm": "wasm-objdump -x FILE, oppure file FILE",
  ".class": "javap -c FILE",
  ".so": "file FILE; nm -D FILE | head",
  ".dylib": "file FILE; nm -gU FILE | head",
  ".exe": "file FILE; strings -n 8 FILE | head -100",
  ".dll": "file FILE; strings -n 8 FILE | head -100",
  ".o": "file FILE; nm FILE | head",
  ".mp3": "ffprobe -hide_banner FILE",
  ".mp4": "ffprobe -hide_banner FILE",
  ".mov": "ffprobe -hide_banner FILE",
  ".wav": "ffprobe -hide_banner FILE",
  ".ttf": "fc-scan FILE",
  ".otf": "fc-scan FILE",
  ".woff2": "file FILE",
  ".ico": "file FILE",
  ".heic": "file FILE; convertila in PNG per guardarla (sips/magick)",
  ".tiff": "file FILE; convertila in PNG per guardarla (magick FILE out.png)",
};

function quote(path: string): string {
  return "'" + path.replace(/'/g, "'\\''") + "'";
}

export function binaryReadHint(path: string): string {
  const ext = extname(path).toLowerCase();
  const hint = HINTS[ext] ?? "file FILE per il tipo, poi lo strumento adatto (strings -n 8 FILE | head per il testo contenuto)";
  return `Per questo formato prova con bash: ${hint.replace(/FILE/g, quote(path))}`;
}

export function binaryReadError(rel: string, abs: string): string {
  return `${rel} e' un file binario (contiene byte NUL): read_file lavora solo su testo. ${binaryReadHint(abs)}`;
}
