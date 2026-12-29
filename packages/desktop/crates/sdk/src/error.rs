pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("{message}")]
pub struct Error {
    message: String,
    code: Option<String>,
}

impl Error {
    pub(crate) fn new(code: &str, message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            code: Some(code.into()),
        }
    }

    pub(crate) fn told(message: Option<&str>, code: Option<&str>, otherwise: String) -> Self {
        Self {
            message: message.map_or(otherwise, Into::into),
            code: code.map(Into::into),
        }
    }

    pub fn code(&self) -> Option<&str> {
        self.code.as_deref()
    }
}

pub(crate) fn incomplete() -> Error {
    Error::new("PROTOCOL", "Risposta di Talos incompleta")
}
