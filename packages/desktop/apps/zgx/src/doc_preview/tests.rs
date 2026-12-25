use std::fmt::Write as _;

use miniz_oxide::deflate::compress_to_vec;

use super::{
    archive::{Archive, MAX_ENTRIES, inside, plain_name},
    html, links,
    model::{Block, MAX_BLOCKS, Model, Run, Runs, Sheet, Slide, Trouble, column_name, plain},
    numbers::{Format, custom},
    office, read_archive, read_file,
    xlsx::{MAX_COLUMNS, MAX_ROWS, column_index},
};

const OFFICE: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

struct Part {
    name: String,
    data: Vec<u8>,
    size: Option<u32>,
    flags: u16,
    stored: bool,
}

fn part(name: &str, data: impl AsRef<[u8]>) -> Part {
    Part { name: name.into(), data: data.as_ref().to_vec(), size: None, flags: 0, stored: false }
}

fn zip(parts: &[Part]) -> Vec<u8> {
    let (mut out, mut central) = (Vec::new(), Vec::new());
    for part in parts {
        let packed = if part.stored { part.data.clone() } else { compress_to_vec(&part.data, 6) };
        let mut common = Vec::new();
        common.extend(20_u16.to_le_bytes());
        common.extend(part.flags.to_le_bytes());
        common.extend(if part.stored { 0_u16 } else { 8 }.to_le_bytes());
        common.extend([0; 8]);
        common.extend((packed.len() as u32).to_le_bytes());
        common.extend(part.size.unwrap_or(part.data.len() as u32).to_le_bytes());
        common.extend((part.name.len() as u16).to_le_bytes());
        common.extend(0_u16.to_le_bytes());
        let offset = out.len() as u32;
        out.extend(b"PK\x03\x04");
        out.extend(&common);
        out.extend(part.name.as_bytes());
        out.extend(&packed);
        central.extend(b"PK\x01\x02");
        central.extend(20_u16.to_le_bytes());
        central.extend(&common);
        central.extend([0; 10]);
        central.extend(offset.to_le_bytes());
        central.extend(part.name.as_bytes());
    }
    let at = out.len() as u32;
    out.extend(&central);
    out.extend(b"PK\x05\x06\0\0\0\0");
    out.extend((parts.len() as u16).to_le_bytes());
    out.extend((parts.len() as u16).to_le_bytes());
    out.extend((central.len() as u32).to_le_bytes());
    out.extend(at.to_le_bytes());
    out.extend([0, 0]);
    out
}

fn relations(list: &[(&str, &str, &str)]) -> String {
    let mut out = String::from("<?xml version=\"1.0\"?><Relationships>");
    for (id, kind, target) in list {
        let mode = if target.contains(':') { " TargetMode=\"External\"" } else { "" };
        let _ = write!(out, "<Relationship Id=\"{id}\" Type=\"{OFFICE}/{kind}\" Target=\"{target}\"{mode}/>");
    }
    out + "</Relationships>"
}

fn word_with(body: &str, prologue: &str, more: Vec<Part>) -> Vec<u8> {
    let mut parts = vec![
        part("[Content_Types].xml", "<Types/>"),
        part("_rels/.rels", relations(&[("rId1", "officeDocument", "word/document.xml")])),
        part("word/document.xml", format!("{prologue}<w:document><w:body>{body}</w:body></w:document>")),
    ];
    parts.extend(more);
    zip(&parts)
}

fn word(body: &str) -> Vec<u8> {
    word_with(body, "", Vec::new())
}

fn document(bytes: &[u8]) -> (Vec<Block>, bool) {
    match office(bytes) {
        Ok(Model::Document { blocks, truncated }) => (blocks, truncated),
        other => panic!("not a document: {other:?}"),
    }
}

fn page(text: &str) -> Vec<Block> {
    match html::read(text) {
        Model::Document { blocks, .. } => blocks,
        other => panic!("not a document: {other:?}"),
    }
}

fn run(text: &str) -> Run {
    Run { text: text.into(), ..Run::default() }
}

fn p(text: &str) -> Block {
    Block::Paragraph(vec![run(text)])
}

fn table_text(rows: &[Vec<Runs>]) -> Vec<Vec<String>> {
    rows.iter().map(|row| row.iter().map(|cell| cell.iter().map(|run| run.text.as_str()).collect()).collect()).collect()
}

fn w_p(style: &str, text: &str) -> String {
    format!("<w:p><w:pPr><w:pStyle w:val=\"{style}\"/></w:pPr><w:r><w:t>{text}</w:t></w:r></w:p>")
}

#[test]
fn a_word_document_reads_as_headings_words_lists_and_tables() {
    let styles = "<w:styles><w:style w:styleId=\"Titolo1\"><w:name w:val=\"heading 1\"/></w:style>\
        <w:style w:styleId=\"Mio\"><w:name w:val=\"Mio titolo\"/><w:basedOn w:val=\"Titolo1\"/></w:style></w:styles>";
    let numbering = "<w:numbering><w:abstractNum w:abstractNumId=\"7\"><w:lvl w:ilvl=\"0\"><w:numFmt w:val=\"decimal\"/></w:lvl>\
        <w:lvl w:ilvl=\"1\"><w:numFmt w:val=\"bullet\"/></w:lvl></w:abstractNum>\
        <w:num w:numId=\"3\"><w:abstractNumId w:val=\"7\"/></w:num></w:numbering>";
    let item = |level: u8, text: &str| {
        format!(
            "<w:p><w:pPr><w:numPr><w:ilvl w:val=\"{level}\"/><w:numId w:val=\"3\"/></w:numPr></w:pPr><w:r><w:t>{text}</w:t></w:r></w:p>"
        )
    };
    let body = [
        w_p("Titolo1", "Capitolo"),
        w_p("Mio", "Altro"),
        "<w:p><w:r><w:t xml:space=\"preserve\">Tizio &amp; Caio &#233; </w:t></w:r><w:r><w:rPr><w:b/><w:i w:val=\"0\"/></w:rPr><w:t>forte</w:t></w:r>\
         <w:hyperlink r:id=\"rId9\"><w:r><w:t>sito</w:t></w:r></w:hyperlink><w:hyperlink r:id=\"rId8\"><w:r><w:t>male</w:t></w:r></w:hyperlink>\
         <w:del><w:r><w:delText>tolto</w:delText></w:r></w:del></w:p>"
            .into(),
        item(0, "uno"),
        item(1, "dentro"),
        item(0, "due"),
        "<w:tbl><w:tr><w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc></w:tr>\
         <w:tr><w:tc><w:tcPr><w:gridSpan w:val=\"2\"/></w:tcPr><w:p><w:r><w:t>largo</w:t></w:r></w:p><w:p><w:r><w:t>sotto</w:t></w:r></w:p></w:tc></w:tr></w:tbl>"
            .into(),
    ]
    .concat();
    let bytes = word_with(
        &body,
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
        vec![
            part("word/styles.xml", styles),
            part("word/numbering.xml", numbering),
            part(
                "word/_rels/document.xml.rels",
                relations(&[
                    ("rId1", "styles", "styles.xml"),
                    ("rId2", "numbering", "/word/numbering.xml"),
                    ("rId8", "hyperlink", "file:///etc/passwd"),
                    ("rId9", "hyperlink", "https://gobidgroup.com/"),
                ]),
            ),
        ],
    );
    let (blocks, truncated) = document(&bytes);
    assert!(!truncated);
    assert_eq!(blocks[0], Block::Heading(1, vec![run("Capitolo")]));
    assert_eq!(blocks[1], Block::Heading(1, vec![run("Altro")]));
    let Block::Paragraph(words) = &blocks[2] else { panic!("{:?}", blocks[2]) };
    assert_eq!(plain(words), "Tizio & Caio é fortesitomale");
    assert!(words[1].style.bold && !words[1].style.italic);
    assert_eq!(words[2].link.as_deref(), Some("https://gobidgroup.com/"));
    assert_eq!(words[3].link, None);
    let inner = Block::List { ordered: false, start: 1, items: vec![vec![p("dentro")]] };
    assert_eq!(blocks[3], Block::List { ordered: true, start: 1, items: vec![vec![p("uno"), inner], vec![p("due")]] });
    let Block::Table(rows) = &blocks[4] else { panic!("{:?}", blocks[4]) };
    assert_eq!(table_text(rows), [["A", "B"], ["largo\nsotto", ""]]);
}

#[test]
fn a_long_document_stops_and_says_so() {
    let (blocks, truncated) = document(&word(&"<w:p><w:r><w:t>x</w:t></w:r></w:p>".repeat(MAX_BLOCKS + 5)));
    assert_eq!(blocks.len(), MAX_BLOCKS);
    assert!(truncated);
}

fn workbook(sheet: &str, strings: &str, styles: &str) -> Vec<u8> {
    zip(&[
        part("_rels/.rels", relations(&[("rId1", "officeDocument", "xl/workbook.xml")])),
        part(
            "xl/workbook.xml",
            "<workbook><sheets><sheet name=\"Conti\" sheetId=\"1\" r:id=\"rId5\"/><sheet name=\"Note\" sheetId=\"2\" state=\"hidden\" r:id=\"rId6\"/></sheets></workbook>",
        ),
        part(
            "xl/_rels/workbook.xml.rels",
            relations(&[
                ("rId5", "worksheet", "worksheets/sheet1.xml"),
                ("rId6", "worksheet", "worksheets/sheet2.xml"),
                ("rId7", "sharedStrings", "sharedStrings.xml"),
                ("rId8", "styles", "styles.xml"),
            ]),
        ),
        part("xl/worksheets/sheet1.xml", format!("<worksheet><sheetData>{sheet}</sheetData></worksheet>")),
        part("xl/worksheets/sheet2.xml", "<worksheet><sheetData/></worksheet>"),
        part("xl/sharedStrings.xml", format!("<sst>{strings}</sst>")),
        part("xl/styles.xml", format!("<styleSheet>{styles}</styleSheet>")),
    ])
}

fn sheets(bytes: &[u8]) -> Vec<Sheet> {
    match office(bytes) {
        Ok(Model::Sheets { sheets, .. }) => sheets,
        other => panic!("not a workbook: {other:?}"),
    }
}

#[test]
fn a_workbook_reads_its_saved_values_by_sheet() {
    let bytes = workbook(
        "<row r=\"1\"><c r=\"A1\" t=\"s\"><v>0</v></c><c r=\"C1\" t=\"s\"><v>99</v></c></row>\
         <row r=\"4\"><c r=\"A4\"><f>SUM(B1:B3)</f><v>0.30000000000000004</v></c><c r=\"B4\" s=\"1\"><v>45352</v></c>\
         <c r=\"C4\" s=\"2\"><v>0.125</v></c><c r=\"D4\" t=\"b\"><v>1</v></c><c r=\"E4\" t=\"inlineStr\"><is><t>qui</t></is></c>\
         <c r=\"F4\"><f>A1+1</f></c><c r=\"G4\" t=\"e\"><v>#DIV/0!</v></c></row>",
        "<si><r><t>Voce</t></r><r><t xml:space=\"preserve\"> prima</t></r><rPh><t>no</t></rPh></si>",
        "<numFmts><numFmt numFmtId=\"164\" formatCode=\"0.0%\"/></numFmts><cellXfs><xf numFmtId=\"0\"/><xf numFmtId=\"14\"/><xf numFmtId=\"164\"/></cellXfs>",
    );
    let sheets = sheets(&bytes);
    assert_eq!((sheets[0].name.as_str(), sheets[0].hidden, sheets[1].name.as_str(), sheets[1].hidden), ("Conti", false, "Note", true));
    assert_eq!(sheets[0].columns, 7);
    assert_eq!(sheets[0].rows[0], (1, vec!["Voce prima".to_owned()]));
    assert_eq!(sheets[0].rows[1].0, 4);
    assert_eq!(sheets[0].rows[1].1, ["0.3", "2024-03-01", "12.5%", "TRUE", "qui", "=A1+1", "#DIV/0!"]);
}

#[test]
fn far_and_many_cells_never_make_a_dense_grid() {
    let far = sheets(&workbook("<row r=\"1048576\"><c r=\"XFD1048576\"><v>1</v></c><c r=\"A1048576\"><v>2</v></c></row>", "", ""));
    assert_eq!(far[0].rows, [(1_048_576, vec!["2".to_owned()])]);
    assert!(far[0].truncated && far[0].columns <= MAX_COLUMNS);
    let many = sheets(&workbook(&"<row><c><v>1</v></c></row>".repeat(MAX_ROWS + 10), "", ""));
    assert_eq!(many[0].rows.len(), MAX_ROWS);
    assert!(many[0].truncated);
}

#[test]
fn cells_and_formats_are_named_as_excel_names_them() {
    assert_eq!(column_index("A1"), Some(0));
    assert_eq!(column_index("xfd9"), Some(16_383));
    assert_eq!(column_index("AAAA1"), None);
    assert_eq!(column_index("12"), None);
    assert_eq!((column_name(0), column_name(26), column_name(16_383)), ("A".into(), "AA".into(), "XFD".into()));
    assert_eq!(custom("dd/mm/yyyy"), Format::Date);
    assert_eq!(custom("dd/mm/yyyy hh:mm"), Format::DateTime);
    assert_eq!(custom("[h]:mm"), Format::Time);
    assert_eq!(custom("[$-410]d mmmm yyyy;@"), Format::Date);
    assert_eq!(custom("#,##0.00 \"mld\""), Format::Plain);
    assert_eq!(custom("[Red]0.00"), Format::Plain);
    assert_eq!(custom("General"), Format::Plain);
}

fn deck(slides: &[(&str, &str)], order: &str) -> Vec<u8> {
    let mut parts = vec![
        part("_rels/.rels", relations(&[("rId1", "officeDocument", "ppt/presentation.xml")])),
        part("ppt/presentation.xml", format!("<p:presentation><p:sldIdLst>{order}</p:sldIdLst></p:presentation>")),
        part(
            "ppt/_rels/presentation.xml.rels",
            relations(&[("rId2", "slide", "slides/slide1.xml"), ("rId3", "slide", "slides/slide2.xml"), ("rId4", "slide", "../../fuori.xml")]),
        ),
    ];
    parts.extend(slides.iter().map(|(name, body)| part(name, format!("<p:sld>{body}</p:sld>"))));
    zip(&parts)
}

fn shape(kind: &str, paragraphs: &str) -> String {
    format!("<p:sp><p:nvSpPr><p:nvPr><p:ph type=\"{kind}\"/></p:nvPr></p:nvSpPr><p:txBody>{paragraphs}</p:txBody></p:sp>")
}

fn a_p(properties: &str, text: &str) -> String {
    format!("<a:p>{properties}<a:r><a:rPr b=\"1\"/><a:t>{text}</a:t></a:r></a:p>")
}

#[test]
fn slides_come_in_the_decks_order_with_their_words() {
    let first = shape("ctrTitle", &a_p("", "Fine"));
    let second = [
        shape("title", &a_p("", "Inizio")),
        shape("body", &(a_p("", "uno") + &a_p("<a:pPr lvl=\"1\"/>", "dentro") + &a_p("<a:pPr><a:buNone/></a:pPr>", "libero"))),
        shape("sldNum", &a_p("", "7")),
        "<p:graphicFrame><a:tbl><a:tr><a:tc><a:txBody><a:p><a:r><a:t>X</a:t></a:r></a:p></a:txBody></a:tc></a:tr></a:tbl></p:graphicFrame>".into(),
    ]
    .concat();
    let order = "<p:sldId id=\"256\" r:id=\"rId3\"/><p:sldId id=\"257\" r:id=\"rId2\"/>";
    let bytes = deck(&[("ppt/slides/slide1.xml", &first), ("ppt/slides/slide2.xml", &second)], order);
    let Ok(Model::Slides { slides, truncated }) = office(&bytes) else { panic!("not a deck") };
    assert!(!truncated);
    let named = |slide: &Slide| (slide.number, slide.title.clone());
    assert_eq!(slides.iter().map(named).collect::<Vec<_>>(), [(1, "Inizio".into()), (2, "Fine".into())]);
    let blocks = &slides[0].blocks;
    assert_eq!(blocks.len(), 3, "{blocks:?}");
    assert!(matches!(&blocks[0], Block::List { ordered: false, items, .. } if items.len() == 1 && items[0].len() == 2));
    assert!(matches!(&blocks[1], Block::Paragraph(runs) if plain(runs) == "libero" && runs[0].style.bold));
    assert!(matches!(&blocks[2], Block::Table(rows) if table_text(rows) == [["X"]]));
}

#[test]
fn a_slide_outside_the_archive_is_refused() {
    let bytes = deck(&[("ppt/slides/slide1.xml", "")], "<p:sldId id=\"1\" r:id=\"rId4\"/>");
    assert_eq!(office(&bytes), Err(Trouble::Broken));
}

#[test]
fn names_that_leave_the_archive_are_never_followed() {
    for name in ["../a.xml", "/etc/passwd", "a//b", "a/./b", "a\\b", "C:/a", "", "a/../b"] {
        assert!(!plain_name(name), "{name}");
    }
    assert!(plain_name("word/document.xml"));
    assert_eq!(inside("word", "media/a.png").as_deref(), Some("word/media/a.png"));
    assert_eq!(inside("word", "/xl/b.xml").as_deref(), Some("xl/b.xml"));
    assert_eq!(inside("word", "../c.xml").as_deref(), Some("c.xml"));
    assert_eq!(inside("word", "../../etc/passwd"), None);
    assert_eq!(inside("word", "file:///etc/passwd"), None);
    assert_eq!(inside("word", "..\\..\\a"), None);
    let hostile = zip(&[part("../word/document.xml", "<w:document/>"), part("/word/document.xml", "<w:document/>")]);
    assert_eq!(office(&hostile), Err(Trouble::Broken));
}

#[test]
fn a_zip_bomb_is_stopped_while_it_inflates() {
    let zeros = vec![b' '; 3 * 1024 * 1024];
    let honest = zip(&[part("word/document.xml", &zeros)]);
    let archive = Archive::with_limits(&honest, 1024 * 1024, 8 * 1024 * 1024).unwrap();
    assert_eq!(archive.read("word/document.xml"), Err(Trouble::TooLarge));
    let lying = zip(&[Part { size: Some(10), ..part("word/document.xml", &zeros) }]);
    let archive = Archive::with_limits(&lying, 1024 * 1024, 8 * 1024 * 1024).unwrap();
    assert_eq!(archive.read("word/document.xml"), Err(Trouble::TooLarge));
    let many = zip(&[part("a", &zeros), part("b", &zeros), part("c", &zeros)]);
    let archive = Archive::with_limits(&many, 4 * 1024 * 1024, 7 * 1024 * 1024).unwrap();
    assert!(archive.read("a").is_ok() && archive.read("b").is_ok());
    assert_eq!(archive.read("c"), Err(Trouble::TooLarge));
}

#[test]
fn too_many_entries_are_refused() {
    let parts: Vec<Part> = (0..=MAX_ENTRIES).map(|n| part(&format!("a{n}"), "")).collect();
    assert_eq!(office(&zip(&parts)), Err(Trouble::TooLarge));
}

#[test]
fn a_broken_file_is_an_error_never_a_panic() {
    let good = word("<w:p><w:r><w:t>ciao</w:t></w:r></w:p>");
    assert!(office(&good).is_ok());
    assert_eq!(office(b""), Err(Trouble::Broken));
    assert_eq!(office(b"not a zip at all, only words"), Err(Trouble::Broken));
    assert_eq!(office(&[0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]), Err(Trouble::Protected));
    for end in 0..good.len() {
        assert!(office(&good[..end]).is_err(), "cut at {end}");
    }
    for at in 0..good.len() {
        let mut bad = good.clone();
        bad[at] ^= 0xff;
        let _ = office(&bad);
    }
    assert_eq!(office(&word_with("", "", vec![part("WORD/document.xml", "<w:document/>")])), Err(Trouble::Broken));
    assert_eq!(office(&word("<w:p>")), Err(Trouble::Broken));
    let locked = zip(&[Part { flags: 1, ..part("word/document.xml", "<w:document/>") }]);
    assert_eq!(office(&locked), Err(Trouble::Protected));
    let stored = zip(&[Part { stored: true, ..part("word/document.xml", "<w:document/>") }]);
    assert_eq!(document(&stored), (Vec::new(), false));
}

#[test]
fn entities_and_doctypes_are_refused() {
    let outside = "<!DOCTYPE d [<!ENTITY x SYSTEM \"file:///etc/passwd\">]>";
    assert_eq!(office(&word_with("<w:p><w:r><w:t>&x;</w:t></w:r></w:p>", outside, Vec::new())), Err(Trouble::Broken));
    let laughs = "<!DOCTYPE d [<!ENTITY a \"ha\"><!ENTITY b \"&a;&a;&a;&a;\">]>";
    assert_eq!(office(&word_with("<w:p><w:r><w:t>&b;</w:t></w:r></w:p>", laughs, Vec::new())), Err(Trouble::Broken));
    assert_eq!(office(&word("<w:p><w:r><w:t>&unknown;</w:t></w:r></w:p>")), Err(Trouble::Broken));
}

#[test]
fn deep_nesting_is_refused_without_overflowing() {
    let deep = "<w:x>".repeat(100_000) + &"</w:x>".repeat(100_000);
    assert_eq!(office(&word(&deep)), Err(Trouble::Broken));
    let tables = "<w:tbl><w:tr><w:tc>".repeat(60) + "<w:p><w:r><w:t>fondo</w:t></w:r></w:p>" + &"</w:tc></w:tr></w:tbl>".repeat(60);
    let (blocks, _) = document(&word(&tables));
    assert!(matches!(&blocks[..], [Block::Table(rows)] if table_text(rows) == [["fondo"]]));
}

#[test]
fn macros_are_never_read() {
    let bytes = word_with("<w:p><w:r><w:t>testo</w:t></w:r></w:p>", "", vec![Part { flags: 1, ..part("word/vbaProject.bin", "Sub Auto()") }]);
    let archive = Archive::open(&bytes).unwrap();
    assert!(read_archive(&archive).is_ok());
    assert_eq!(archive.read("word/vbaProject.bin"), Err(Trouble::Protected));
}

#[test]
fn a_file_is_read_whole_or_refused_by_size_and_kind() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("a.docx");
    std::fs::write(&path, word("<w:p><w:r><w:t>ciao</w:t></w:r></w:p>")).unwrap();
    assert!(read_file(&path).is_ok());
    std::fs::File::create(&path).unwrap().set_len(super::MAX_FILE + 1).unwrap();
    assert_eq!(read_file(&path), Err(Trouble::TooLarge));
    assert_eq!(read_file(dir.path()), Err(Trouble::Unsupported));
    assert_eq!(read_file(&dir.path().join("none")), Err(Trouble::Broken));
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
}

#[test]
fn a_page_reads_as_its_words_without_scripts_or_styles() {
    let blocks = page(
        "<!doctype html><html><head><title>T</title><style>p{}</style><script>if (a < b) alert('<p>no</p>')</script></head>\
         <body onload=\"x()\"><h2>Aste &amp; lotti</h2><p>Un   <b>testo</b>\n con <a href=\"https://gobidgroup.com/a?b=1&amp;c\">link</a> e \
         <a href=\"javascript:alert(1)\">trappola</a>.<p>Secondo<br>riga<svg><text>no</text></svg>\
         <ul><li>uno<ul><li>dentro</ul><li>due</ul><pre>a\n  b</pre><table><tr><th>K<th>V<tr><td>1<td>2</table>\
         <img src=\"https://spia.example/p.gif\" alt=\"foto\"><iframe src=\"https://x\">no</iframe><hr>",
    );
    assert_eq!(blocks[0], Block::Heading(2, vec![run("Aste & lotti")]));
    let Block::Paragraph(words) = &blocks[1] else { panic!("{:?}", blocks[1]) };
    assert_eq!(words.iter().map(|run| run.text.as_str()).collect::<String>(), "Un testo con link e trappola.");
    assert!(words[1].style.bold);
    assert_eq!(words[3].link.as_deref(), Some("https://gobidgroup.com/a?b=1&c"));
    assert!(words[4..].iter().all(|run| run.link.is_none()));
    assert_eq!(blocks[2], p("Secondo\nriga"));
    let inner = Block::List { ordered: false, start: 1, items: vec![vec![p("dentro")]] };
    assert_eq!(blocks[3], Block::List { ordered: false, start: 1, items: vec![vec![p("uno"), inner], vec![p("due")]] });
    assert_eq!(blocks[4], Block::Code("a\n  b".into()));
    assert!(matches!(&blocks[5], Block::Table(rows) if table_text(rows) == [["K", "V"], ["1", "2"]]));
    assert_eq!(blocks[6], Block::Paragraph(vec![Run { text: "foto".into(), picture: true, ..Run::default() }]));
    assert_eq!(blocks[7], Block::Rule);
    assert_eq!(blocks.len(), 8);
}

#[test]
fn links_go_only_to_the_web_mail_or_a_file_beside() {
    assert_eq!(links::page(" HTTPS://a.it/x ").as_deref(), Some("https://a.it/x"));
    assert_eq!(links::page("mailto:a@b.it").as_deref(), Some("mailto:a@b.it"));
    assert_eq!(links::page("../altro.html#capo").as_deref(), Some("../altro.html#capo"));
    for bad in ["javascript:alert(1)", "java\nscript:x", "data:text/html,x", "file:///etc/passwd", "zeron-file:a", "//a.it", "/etc", "#capo", "", "https://", "a\\b", "vbscript:x"] {
        assert_eq!(links::page(bad), None, "{bad}");
    }
    assert_eq!(links::web("altro.html"), None);
}

#[test]
fn hostile_pages_end_quickly() {
    let started = std::time::Instant::now();
    for text in [
        "<a x=\"".repeat(500_000),
        "<div>".repeat(500_000),
        "<ul><li>".repeat(200_000) + "x",
        "<table><tr><td>".repeat(100_000) + "x",
        "<b>".repeat(500_000) + "x",
        "<".repeat(2_000_000),
        "&".repeat(2_000_000),
        "<!--".repeat(500_000),
        "<script>".repeat(300_000),
        "<i>a</i>".repeat(300_000),
    ] {
        html::read(&text).value();
    }
    assert!(started.elapsed().as_secs() < 20, "{:?}", started.elapsed());
}

#[test]
fn an_attribute_that_starts_with_an_accent_is_read_past() {
    let read = html::read("<a èx=1 href=\"https://example.com\">link</a>");
    let found = read.value();
    assert!(format!("{found:?}").contains("https://example.com"));
}
