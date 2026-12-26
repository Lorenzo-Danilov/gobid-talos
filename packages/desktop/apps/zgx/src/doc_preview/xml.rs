use quick_xml::{
    Reader, XmlVersion,
    escape::resolve_predefined_entity,
    events::{BytesStart, Event},
};

use super::model::Trouble;

pub const MAX_DEPTH: usize = 256;

pub struct Tag<'a>(BytesStart<'a>);

pub enum Node<'a> {
    Open(Tag<'a>),
    Close(String),
    Text(String),
    End,
}

pub struct Xml<'a> {
    reader: Reader<&'a [u8]>,
    depth: usize,
    rooted: bool,
}

fn local(name: &str) -> &str {
    name.rsplit_once(':').map_or(name, |(_, local)| local)
}

impl Tag<'_> {
    pub fn name(&self) -> String {
        local(self.0.name().as_ref()).to_owned()
    }

    fn find(&self, wanted: impl Fn(&str) -> bool) -> Option<String> {
        let mut attributes = self.0.attributes();
        attributes.with_checks(false);
        attributes
            .filter_map(Result::ok)
            .find(|attribute| wanted(attribute.key.as_ref()))
            .and_then(|attribute| attribute.normalized_value(XmlVersion::Implicit1_0).ok().map(|value| value.into_owned()))
    }

    pub fn attr(&self, name: &str) -> Option<String> {
        self.find(|key| local(key) == name)
    }

    pub fn relation(&self) -> Option<String> {
        self.find(|key| key.contains(':') && local(key) == "id")
    }

    pub fn on(&self) -> bool {
        !matches!(self.attr("val").as_deref(), Some("0" | "false" | "off" | "none"))
    }
}

impl<'a> Xml<'a> {
    pub fn new(bytes: &'a [u8]) -> Result<Self, Trouble> {
        let bytes = bytes.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(bytes);
        let text = std::str::from_utf8(bytes).map_err(|_| Trouble::Broken)?;
        let mut reader = Reader::from_str(text);
        reader.config_mut().expand_empty_elements = true;
        Ok(Self { reader, depth: 0, rooted: false })
    }

    pub fn next(&mut self) -> Result<Node<'a>, Trouble> {
        loop {
            match self.reader.read_event().map_err(|_| Trouble::Broken)? {
                Event::Start(tag) => {
                    self.depth += 1;
                    self.rooted = true;
                    if self.depth > MAX_DEPTH {
                        return Err(Trouble::Broken);
                    }
                    return Ok(Node::Open(Tag(tag)));
                }
                Event::End(tag) => {
                    self.depth = self.depth.checked_sub(1).ok_or(Trouble::Broken)?;
                    return Ok(Node::Close(local(tag.name().as_ref()).to_owned()));
                }
                Event::Text(text) => return Ok(Node::Text(text.xml10_content().into_owned())),
                Event::CData(text) => return Ok(Node::Text(text.xml10_content().into_owned())),
                Event::GeneralRef(entity) => {
                    if let Some(found) = entity.resolve_char_ref().map_err(|_| Trouble::Broken)? {
                        return Ok(Node::Text(found.to_string()));
                    }
                    let known = resolve_predefined_entity(&entity).ok_or(Trouble::Broken)?;
                    return Ok(Node::Text(known.to_owned()));
                }
                Event::DocType(_) => return Err(Trouble::Broken),
                Event::Eof if self.depth == 0 && self.rooted => return Ok(Node::End),
                Event::Eof => return Err(Trouble::Broken),
                Event::Empty(_) | Event::Comment(_) | Event::Decl(_) | Event::PI(_) => {}
            }
        }
    }

    pub fn skip(&mut self) -> Result<(), Trouble> {
        let outside = self.depth.saturating_sub(1);
        while self.depth > outside {
            if matches!(self.next()?, Node::End) {
                return Err(Trouble::Broken);
            }
        }
        Ok(())
    }
}
