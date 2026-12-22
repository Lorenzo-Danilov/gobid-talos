//! ACP form elicitations (`elicitation/create` with a `requestedSchema`) as Zeron questions.
//!
//! An agent such as Talos asks the user with a message and a flat JSON Schema object. Each property
//! becomes one question: a choice (`enum`/`oneOf`, or `boolean` as Yes/No), several choices (`array` of
//! such), or free text. The user's answers go back as `{ action: "accept", content }`; no answer is a
//! `decline`.

use serde_json::{Map, Value, json};
use zeron_proto::{UserInputAnswer, UserInputQuestion};

#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Kind {
    Text,
    Number { integer: bool },
    Boolean,
    Choice(Vec<(String, String)>),
    Choices(Vec<(String, String)>),
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Field {
    pub key: String,
    pub id: String,
    pub kind: Kind,
}

fn choices(schema: &Value) -> Option<Vec<(String, String)>> {
    let listed = schema.get("oneOf").or_else(|| schema.get("anyOf")).and_then(Value::as_array);
    if let Some(list) = listed {
        let out: Vec<(String, String)> = list
            .iter()
            .filter_map(|o| {
                let value = o.get("const")?;
                let value = value.as_str().map(str::to_owned).unwrap_or_else(|| value.to_string());
                let label = o.get("title").and_then(Value::as_str).map(str::to_owned).unwrap_or_else(|| value.clone());
                Some((value, label))
            })
            .collect();
        if !out.is_empty() {
            return Some(out);
        }
    }
    let values = schema.get("enum").and_then(Value::as_array).filter(|v| !v.is_empty())?;
    let names = schema.get("enumNames").and_then(Value::as_array);
    Some(
        values
            .iter()
            .enumerate()
            .map(|(i, v)| {
                let value = v.as_str().map(str::to_owned).unwrap_or_else(|| v.to_string());
                let label = names.and_then(|n| n.get(i)).and_then(Value::as_str).map(str::to_owned).unwrap_or_else(|| value.clone());
                (value, label)
            })
            .collect(),
    )
}

/// The form's fields, or `None` when the request isn't a form Zeron can ask (a URL elicitation, or a
/// property of a type it has no question for).
pub(crate) fn fields(params: &Value) -> Option<Vec<Field>> {
    if params.get("mode").and_then(Value::as_str).is_some_and(|m| m != "form") {
        return None;
    }
    let properties = params.get("requestedSchema")?.get("properties")?.as_object()?;
    let mut out = Vec::new();
    for (key, schema) in properties {
        let kind = match schema.get("type").and_then(Value::as_str) {
            Some("boolean") => Kind::Boolean,
            Some("number") => Kind::Number { integer: false },
            Some("integer") => Kind::Number { integer: true },
            Some("array") => Kind::Choices(choices(schema.get("items")?)?),
            Some("string") | None => choices(schema).map(Kind::Choice).unwrap_or(Kind::Text),
            Some(_) => return None,
        };
        out.push(Field { key: key.clone(), id: format!("elicit-{key}"), kind });
    }
    (!out.is_empty()).then_some(out)
}

fn text(schema: &Value, key: &str) -> Option<String> {
    schema.get(key).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned)
}

pub(crate) fn questions(params: &Value, fields: &[Field]) -> Vec<UserInputQuestion> {
    let message = text(params, "message").unwrap_or_else(|| "The agent needs your input.".into());
    let properties = params["requestedSchema"]["properties"].clone();
    fields
        .iter()
        .map(|field| {
            let schema = &properties[&field.key];
            let title = text(schema, "title").unwrap_or_else(|| field.key.clone());
            // One question carries the form's message; several each carry their own title.
            let question = if fields.len() == 1 { message.clone() } else { title.clone() };
            let header = if fields.len() == 1 { title } else { message.clone() };
            let (options, multi_select) = match &field.kind {
                Kind::Boolean => (vec!["Yes".to_owned(), "No".to_owned()], false),
                Kind::Choice(list) => (list.iter().map(|(_, l)| l.clone()).collect(), false),
                Kind::Choices(list) => (list.iter().map(|(_, l)| l.clone()).collect(), true),
                Kind::Text | Kind::Number { .. } => (Vec::new(), false),
            };
            let prefill = schema.get("default").and_then(|d| d.as_str().map(str::to_owned).or_else(|| d.as_number().map(|n| n.to_string())));
            UserInputQuestion {
                id: field.id.clone(),
                header,
                question,
                options,
                multi_select,
                prefill,
                multiline: false,
                note: text(schema, "description"),
            }
        })
        .collect()
}

fn value_of(label: &str, list: &[(String, String)]) -> String {
    list.iter().find(|(_, l)| l == label).map(|(v, _)| v.clone()).unwrap_or_else(|| label.to_owned())
}

/// The elicitation's reply for the user's answers.
pub(crate) fn result(fields: &[Field], answers: &[UserInputAnswer]) -> Value {
    let mut content = Map::new();
    for field in fields {
        let Some(answer) = answers.iter().find(|a| a.question_id == field.id) else {
            continue;
        };
        let first = answer.labels.first().map(String::as_str).unwrap_or_default();
        let value = match &field.kind {
            Kind::Text => json!(first),
            Kind::Boolean => json!(first.eq_ignore_ascii_case("yes")),
            Kind::Number { integer: true } => match first.trim().parse::<i64>() {
                Ok(n) => json!(n),
                Err(_) => continue,
            },
            Kind::Number { integer: false } => match first.trim().parse::<f64>() {
                Ok(n) => json!(n),
                Err(_) => continue,
            },
            Kind::Choice(list) => json!(value_of(first, list)),
            Kind::Choices(list) => json!(answer.labels.iter().map(|l| value_of(l, list)).collect::<Vec<_>>()),
        };
        content.insert(field.key.clone(), value);
    }
    if content.is_empty() {
        return json!({ "action": "decline" });
    }
    json!({ "action": "accept", "content": content })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn answer(id: &str, labels: &[&str]) -> UserInputAnswer {
        UserInputAnswer { question_id: id.into(), labels: labels.iter().map(|s| s.to_string()).collect() }
    }

    #[test]
    fn a_choice_is_asked_and_its_value_goes_back() {
        let params = json!({
            "mode": "form",
            "message": "Quale database?",
            "requestedSchema": { "type": "object", "properties": {
                "db": { "type": "string", "title": "Database", "oneOf": [
                    { "const": "pg", "title": "Postgres" }, { "const": "sqlite", "title": "SQLite" }
                ] }
            } }
        });
        let fields = fields(&params).unwrap();
        let asked = questions(&params, &fields);
        assert_eq!(asked[0].question, "Quale database?");
        assert_eq!(asked[0].options, ["Postgres", "SQLite"]);
        let reply = result(&fields, &[answer(&asked[0].id, &["SQLite"])]);
        assert_eq!(reply, json!({ "action": "accept", "content": { "db": "sqlite" } }));
        assert_eq!(result(&fields, &[]), json!({ "action": "decline" }));
    }

    #[test]
    fn text_booleans_numbers_and_many_choices() {
        let params = json!({
            "message": "Dettagli",
            "requestedSchema": { "properties": {
                "name": { "type": "string", "default": "app" },
                "ok": { "type": "boolean" },
                "n": { "type": "integer" },
                "tags": { "type": "array", "items": { "enum": ["a", "b"] } }
            } }
        });
        let fields = fields(&params).unwrap();
        let asked = questions(&params, &fields);
        assert_eq!(asked.iter().find(|q| q.id == "elicit-name").unwrap().prefill.as_deref(), Some("app"));
        assert!(asked.iter().find(|q| q.id == "elicit-tags").unwrap().multi_select);
        let reply = result(
            &fields,
            &[answer("elicit-name", &["web"]), answer("elicit-ok", &["Yes"]), answer("elicit-n", &["3"]), answer("elicit-tags", &["a", "b"])],
        );
        assert_eq!(reply["content"], json!({ "name": "web", "ok": true, "n": 3, "tags": ["a", "b"] }));
        assert!(super::fields(&json!({ "mode": "url", "url": "https://x" })).is_none());
    }
}
