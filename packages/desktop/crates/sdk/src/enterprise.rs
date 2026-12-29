use std::collections::BTreeMap;
use std::fmt;
use std::time::Duration;

use serde_json::{Value, json};
use url::{Host, Url};

use crate::error::{Error, Result, incomplete};
use crate::follow::Follow;

const TIMEOUT: Duration = Duration::from_secs(120);
const PAGE: u64 = 1_000;

#[derive(Clone)]
pub struct Enterprise {
    base: String,
    token: String,
    local: bool,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Graph {
    pub nodes: Vec<Value>,
    pub edges: Vec<Value>,
    pub groups: Vec<Value>,
}

impl fmt::Debug for Enterprise {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        out.debug_struct("Enterprise")
            .field("base", &self.base)
            .finish_non_exhaustive()
    }
}

impl Enterprise {
    pub fn new(address: &str, token: &str) -> Result<Self> {
        let parsed = Url::parse(address)
            .map_err(|_| Error::new("ADDRESS", format!("Indirizzo non valido: {address}")))?;
        let local = parsed.scheme() == "http" && here(&parsed);
        if parsed.scheme() != "https" && !local {
            return Err(Error::new(
                "INSECURE",
                "Fuori da questo computer serve un indirizzo https",
            ));
        }
        if token.is_empty() {
            return Err(Error::new("TOKEN", "Manca il token"));
        }
        Ok(Self {
            base: format!("{}/api/admin", address.trim_end_matches('/')),
            token: token.into(),
            local,
        })
    }

    pub fn operations(&self) -> Result<Vec<Value>> {
        let mut told = self.send(self.agent(TIMEOUT).get(&self.url("/operations")), None)?;
        serde_json::from_value(told["operations"].take()).map_err(|_| incomplete())
    }

    pub fn call(&self, operation: &str, mut fields: Value) -> Result<Value> {
        if !fields.is_object() {
            return Err(Error::new("invalid", "I campi devono essere un oggetto"));
        }
        fields["operation"] = json!(operation);
        let request = self.agent(TIMEOUT).post(&self.url("/operations"));
        Ok(self.send(request, Some(fields))?["result"].take())
    }

    pub fn graph(&self, project: &str, chat: Option<&str>) -> Result<Graph> {
        let mut graph = Graph::default();
        let mut groups = BTreeMap::new();
        let mut next = Some(0);
        while let Some(offset) = next {
            let mut fields = json!({ "project": project, "offset": offset, "limit": PAGE });
            if let Some(chat) = chat {
                fields["chat"] = json!(chat);
            }
            let mut page = self.call("memory.graph", fields)?;
            graph.nodes.append(&mut list(&mut page, "nodes")?);
            graph.edges.append(&mut list(&mut page, "edges")?);
            for group in list(&mut page, "groups")? {
                groups.insert(group["id"].as_u64(), group);
            }
            next = page["next"].as_u64().filter(|next| *next > offset);
        }
        graph.groups = groups.into_values().collect();
        Ok(graph)
    }

    pub fn follow(&self, project: &str, chat: &str, after: Option<&str>) -> Follow {
        Follow::new(self.clone(), project, chat, after)
    }

    pub(crate) fn url(&self, path: &str) -> String {
        format!("{}{path}", self.base)
    }

    pub(crate) fn agent(&self, silence: Duration) -> ureq::Agent {
        ureq::AgentBuilder::new()
            .redirects(0)
            .try_proxy_from_env(!self.local)
            .timeout_connect(TIMEOUT)
            .timeout_read(silence)
            .timeout_write(TIMEOUT)
            .build()
    }

    pub(crate) fn open(
        &self,
        request: ureq::Request,
        body: Option<Value>,
    ) -> Result<ureq::Response> {
        let request = request.set("authorization", &format!("Bearer {}", self.token));
        let answer = match body {
            Some(body) => request.send_json(body),
            None => request.call(),
        };
        match answer {
            Ok(response) if response.status() < 300 => Ok(response),
            Ok(response) | Err(ureq::Error::Status(_, response)) => {
                let status = response.status();
                let told: Value = response.into_json().unwrap_or_default();
                Err(Error::told(
                    told["error"].as_str(),
                    told["code"].as_str(),
                    format!("errore {status}"),
                ))
            }
            Err(ureq::Error::Transport(error)) => Err(Error::new(
                "OFFLINE",
                format!(
                    "Talos Enterprise non risponde: avvia talos enterprise serve ({})",
                    error.kind()
                ),
            )),
        }
    }

    fn send(&self, request: ureq::Request, body: Option<Value>) -> Result<Value> {
        self.open(request, body)?
            .into_json()
            .map_err(|_| incomplete())
    }
}

fn here(address: &Url) -> bool {
    match address.host() {
        Some(Host::Domain(name)) => name == "localhost",
        Some(Host::Ipv4(ip)) => ip.is_loopback(),
        Some(Host::Ipv6(ip)) => ip.is_loopback(),
        None => false,
    }
}

fn list(page: &mut Value, name: &str) -> Result<Vec<Value>> {
    serde_json::from_value(page[name].take()).map_err(|_| incomplete())
}
